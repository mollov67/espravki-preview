import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';

// Foundation for the operator-reviewed checkout. Call issue/revoke only after
// authenticated operator review of identity, entitlement and the exact scope.
const services=Object.freeze({regional:500,national:900,property:2000});
const regions=new Set('Благоевград,Бургас,Варна,Велико Търново,Видин,Враца,Габрово,Добрич,Кърджали,Кюстендил,Ловеч,Монтана,Пазарджик,Перник,Плевен,Пловдив,Разград,Русе,Силистра,Сливен,Смолян,София-град,Софийска област,Стара Загора,Търговище,Хасково,Шумен,Ямбол'.split(','));
const bases=new Set(['self','representation','documented-lawful-basis']);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const tokenPattern=/^[a-f0-9]{64}$/;
function emailOf(s){return typeof s==='string' && s.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)?s.toLowerCase():null}
function sameEmail(a,b){if(!a||!b)return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)}
export function approvalDigest(token){
 if(typeof token!=='string'||!tokenPattern.test(token))return null;
 return createHash('sha256').update('espravki-approval-v1:'+token).digest('hex');
}
export function normalizeVerifiedScope(b){
 if(!b||b.identityVerified!==true||b.scopeVerified!==true||!bases.has(b.basis)||!Object.hasOwn(services,b.service))return null;
 const email=emailOf(typeof b.email==='string'?b.email.trim():'');
 if(!email)return null;
 const subject=typeof b.subject==='string'?b.subject.trim():'';
 const region=b.service==='regional'?b.region:null;
 if(b.service==='regional'&&!regions.has(region))return null;
 if(b.service==='property'){
  if(b.subjectType!=='property'||subject.length>60||!/^\d{5}\.\d+\.\d+(?:\.\d+){0,2}$/.test(subject))return null;
 }else if(b.subjectType==='person'){
  if(!/^\d{10}$/.test(subject))return null;
 }else if(b.subjectType==='company'){
  if(!/^(\d{9}|\d{13})$/.test(subject))return null;
 }else return null; // No ambiguous name/four digits lookup at limited launch.
 return {service:b.service,email,region,subjectType:b.subjectType,subject,basis:b.basis};
}
export function validCheckoutConsent(b){
 return !!b&&b.terms===true&&b.start===true&&b.ack===true&&b.authority===true;
}
export async function issueApproval(sql,body,{encrypt,secret}){
 const scope=normalizeVerifiedScope(body);
 if(!scope)return null;
 const id=randomUUID(),token=randomBytes(32).toString('hex'),hash=approvalDigest(token);
 const sealed=encrypt(id,scope,secret);
 const rows=await sql`INSERT INTO espravki_live_approvals(id,token_hash,scope_ciphertext,expires_at)
  VALUES (${id},${hash},${sealed},now()+interval '24 hours')
  RETURNING expires_at`;
 if(rows.length!==1)throw Error('Approval not saved');
 return {id,token,expiresAt:rows[0].expires_at};
}
export async function revokeApproval(sql,id){
 if(typeof id!=='string'||!uuid.test(id))return false;
 const rows=await sql`UPDATE espravki_live_approvals SET revoked_at=now(),scope_ciphertext=NULL
  WHERE id=${id} AND redeemed_at IS NULL AND revoked_at IS NULL RETURNING id`;
 return rows.length===1;
}
export async function redeemApproval(sql,body,{encrypt,decrypt,secret}){
 const hash=approvalDigest(body?.approvalCode),email=emailOf(typeof body?.email==='string'?body.email.trim():'');
 if(!hash||!email||!validCheckoutConsent(body)||!Object.hasOwn(services,body.expectedService))return null;
 // The caller must not provide a substitute target/service/region.
 if(['service','subject','subjectType','region','name'].some(k=>Object.hasOwn(body,k)))return null;
 const rows=await sql`SELECT id,scope_ciphertext FROM espravki_live_approvals WHERE token_hash=${hash}
  AND expires_at>now() AND revoked_at IS NULL AND redeemed_at IS NULL`;
 const approval=rows[0];if(!approval||!uuid.test(approval.id))return null;
 const scope=decrypt(approval.id,approval.scope_ciphertext,secret);
 if(scope?.service!==body.expectedService||!sameEmail(email,scope?.email)||!normalizeVerifiedScope({...scope,identityVerified:true,scopeVerified:true}))return null;
 const details={...scope,start:true,ack:true,terms:true,authority:true,consentVersion:'live-v1'};
 const sealed=encrypt(approval.id,details,secret),amount=services[scope.service];
 // Atomic claim and order insertion. No new order on replay, expiry or race.
 // Existing accounting/order rows are never removed here.
 const inserted=await sql`WITH claimed AS (
  UPDATE espravki_live_approvals SET redeemed_at=now(),scope_ciphertext=NULL
  WHERE id=${approval.id} AND token_hash=${hash} AND expires_at>now()
    AND redeemed_at IS NULL AND revoked_at IS NULL RETURNING id
 ) INSERT INTO espravki_live_orders(id,service,amount,encrypted_details,consent_version)
  SELECT id,${scope.service},${amount},${sealed},'live-v1' FROM claimed
  RETURNING id`;
 return inserted.length===1?{id:approval.id,details,amount}:null;
}

// Resume the same pending order after a transient checkout failure. This does
// not create an order and refuses paid, expired or changed-scope requests.
export async function resumeApproval(sql,body,{decrypt,secret}){
 const hash=approvalDigest(body?.approvalCode),email=emailOf(typeof body?.email==='string'?body.email.trim():'');
 if(!hash||!email||!validCheckoutConsent(body)||!Object.hasOwn(services,body.expectedService))return null;
 if(['service','subject','subjectType','region','name'].some(k=>Object.hasOwn(body,k)))return null;
 const [order]=await sql`SELECT o.id,o.service,o.amount,o.encrypted_details,o.session_id
  FROM espravki_live_approvals a JOIN espravki_live_orders o ON o.id=a.id
  WHERE a.token_hash=${hash} AND a.expires_at>now() AND a.redeemed_at IS NOT NULL
    AND a.revoked_at IS NULL AND o.status='pending'`;
 if(!order||order.service!==body.expectedService||order.amount!==services[order.service])return null;
 const details=decrypt(order.id,order.encrypted_details,secret);
 if(!sameEmail(email,details.email)||details.service!==order.service||!validCheckoutConsent(details))return null;
 return {id:order.id,details,amount:order.amount,session_id:order.session_id};
}
