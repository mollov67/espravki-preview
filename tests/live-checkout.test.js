import assert from 'node:assert/strict';
import {handler} from '../api/live-order.js';

const env={VERCEL_ENV:'production',ESPRAVKI_LIVE_ENABLED:'true',STRIPE_LIVE_KEY:'rk_live_FakeFixture',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_FakeFixture',ESPRAVKI_LIVE_DATABASE_URL:'postgresql://live:live@ep-live.region.neon.tech/live?sslmode=require',DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test?sslmode=require',ESPRAVKI_LIVE_RESEND_API_KEY:'fake-resend',ESPRAVKI_LIVE_DATA_KEY:'a'.repeat(64),ESPRAVKI_LIVE_ADMIN_READY:'true',ESPRAVKI_LIVE_ADMIN_TOKEN_V2:'a'.repeat(48),ESPRAVKI_LIVE_ADMIN_TOTP_READY:'true',ESPRAVKI_LIVE_ADMIN_TOTP_SECRET:'JBSWY3DPEHPK3PXP',ESPRAVKI_LIVE_PRIVACY_READY:'true',ESPRAVKI_LIVE_ACCOUNTING_READY:'true'};
import {issueApproval} from '../lib/live-approval.js';
import {encryptDetails} from '../lib/live-storage.js';
const scope={service:'regional',region:'Ямбол',email:'fake@example.invalid',subjectType:'person',subject:'0000000000',basis:'self',identityVerified:true,scopeVerified:true};
const consents={start:true,ack:true,terms:true,authority:true};
const allow={checkRateLimit:async()=>({allowed:true,retryAfter:60})};
const rows=[];let approval;
function sql(strings,...values){
 const text=strings.join('?');
 if(text.includes('INSERT INTO espravki_live_approvals')){
  approval={id:values[0],hash:values[1],scope_ciphertext:values[2],used:false,expires_at:'2026-12-31T12:00:00Z'};return [{expires_at:approval.expires_at}];
 }
 if(text.includes('SELECT id,scope_ciphertext'))return approval&&!approval.used&&!approval.expired&&values[0]===approval.hash?[approval]:[];
 if(text.includes('WITH claimed AS')){
  if(approval.used||approval.expired)return [];
  approval.used=true;approval.scope_ciphertext=null;
  rows.push({id:approval.id,service:values[2],amount:values[3],encrypted_details:values[4],session_id:null,status:'pending'});
  return [{id:approval.id}];
 }
 if(text.includes('FROM espravki_live_approvals a JOIN')){
  return approval?.used&&!approval.expired&&values[0]===approval.hash?rows.filter(r=>r.id===approval.id&&r.status==='pending'):[];
 }
 if(text.includes('UPDATE espravki_live_orders SET session_id')){
  const found=rows.find(r=>r.id===values[1]);
  if(found&&!found.session_id)found.session_id=values[0];
  return [];
 }
 if(text.includes('SELECT session_id FROM espravki_live_orders WHERE id=')){
  const found=rows.find(r=>r.id===values[0]);return found?[{session_id:found.session_id}]:[];
 }
 throw Error('unexpected query: '+text);
}
let created=0,failFirst=true;
const deps={...allow,liveDb:async()=>sql,createLiveSession:async order=>{created++;assert.equal(order.subject,scope.subject);assert.equal(order.email,scope.email);if(failFirst){failFirst=false;throw Error('simulated Stripe interruption')}return {id:'cs_live_FakeSession',url:'https://checkout.stripe.com/c/pay/fake'}}};
const post=body=>handler(new Request('https://www.espravki.bg/api/live-order?action=checkout',{method:'POST',headers:{origin:'https://www.espravki.bg','Content-Type':'application/json'},body:JSON.stringify(body)}),env,deps);
const a=await issueApproval(sql,scope,{encrypt:encryptDetails,secret:env.ESPRAVKI_LIVE_DATA_KEY});
const request={approvalCode:a.token,expectedService:'regional',email:scope.email,...consents};
assert.equal((await post({...scope,...consents})).status,409);
assert.equal((await post({...request,subject:'1111111111'})).status,409);
assert.equal((await post({...request,expectedService:'national'})).status,409);
assert.equal((await post({...request,email:'other@example.invalid'})).status,409);
assert.equal(rows.length,0);
assert.equal((await post(request)).status,503);
assert.equal(rows.length,1);assert.equal(created,1);
const result=await post(request);assert.equal(result.status,200);assert.equal((await result.json()).url.startsWith('https://checkout.stripe.com/'),true);
assert.equal(rows.length,1);
assert.equal((await post(request)).status,200);assert.equal(rows.length,1);assert.equal(created,3);
rows[0].status='paid';assert.equal((await post(request)).status,409);
const limited=await handler(new Request('https://www.espravki.bg/api/live-order?action=checkout',{method:'POST',headers:{origin:'https://www.espravki.bg','Content-Type':'application/json'},body:JSON.stringify(request)}),env,{...deps,checkRateLimit:async()=>({allowed:false,retryAfter:120})});
assert.equal(limited.status,429);
const unauth=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-issue-approval',{method:'POST',headers:{origin:'https://www.espravki.bg','Content-Type':'application/json'},body:JSON.stringify(scope)}),env,deps);
assert.equal(unauth.status,401);
console.log('PASS: approved scope, checkout retry without duplicate order, rate limit, unauthenticated approval rejected');
