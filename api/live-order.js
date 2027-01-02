import {randomUUID,timingSafeEqual,createHash,createHmac} from 'node:crypto';
import {CATALOG,liveConfiguration,createLiveSession,ORIGIN} from '../lib/live-payment.js';
import {liveDb,encryptDetails,decryptDetails,notifyPaid,missingSchema,maskEmail,maskSubject} from '../lib/live-storage.js';
import {checkRateLimit} from '../lib/live-rate-limit.js';
import {bearerToken,staticAdminAuthorized,createAdminSession,readAdminSession,revokeAdminSession} from '../lib/live-admin.js';
import {totpConfigured,consumeAdminTotp} from '../lib/live-totp.js';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const regions='Благоевград,Бургас,Варна,Велико Търново,Видин,Враца,Габрово,Добрич,Кърджали,Кюстендил,Ловеч,Монтана,Пазарджик,Перник,Плевен,Пловдив,Разград,Русе,Силистра,Сливен,Смолян,София-град,Софийска област,Стара Загора,Търговище,Хасково,Шумен,Ямбол'.split(',');
const response=(body,status=200,extra={})=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex',...extra}});
const limited=retryAfter=>response({error:'Твърде много заявки. Опитайте по-късно.'},429,{'Retry-After':String(retryAfter||60)});
const isEmail=e=>typeof e==='string'&&e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const ADMIN_ACTIONS=['admin','admin-reveal','admin-login','admin-logout','deliver','notify','withdraw-notify'];
const PAGE_SIZE=50;
const validOrigin=req=>['https://espravki.bg','https://www.espravki.bg'].includes(req.headers.get('origin'));
const withdrawalToken=(id,env)=>createHmac('sha256',env.ESPRAVKI_LIVE_DATA_KEY).update('withdraw-v1:'+id).digest('hex');
export function validateOrder(b){
 if(!b||typeof b!=='object'||!Object.hasOwn(CATALOG,b.service)||!isEmail(b.email)||b.start!==true||b.ack!==true||b.terms!==true||b.authority!==true)return null;
 if(b.service==='regional'&&!regions.includes(b.region))return null;
 const subject=typeof b.subject==='string'?b.subject.trim():'',name=typeof b.name==='string'?b.name.trim():'';
 let value=subject;
 if(b.service==='property'){if(b.subjectType!=='property'||!/^\d{5}\.\d+\.\d+(?:\.\d+){0,2}$/.test(subject)||subject.length>60)return null;}
 else if(b.subjectType==='person'){if(!/^\d{10}$/.test(subject))return null;}
 else if(b.subjectType==='company'){if(!/^(\d{9}|\d{13})$/.test(subject))return null;}
 else if(b.subjectType==='name'){if(b.service!=='regional'||!/^\d{4}$/.test(subject)||name.length>120||name.split(/\s+/).length<2||!/^\p{L}[\p{L}\p{M} .'-]+$/u.test(name))return null;value=name+' / '+subject;}
 else return null;
 return {service:b.service,email:b.email.trim(),region:b.service==='regional'?b.region:null,subjectType:b.subjectType,subject:value,start:true,ack:true,terms:true,authority:true,consentVersion:'live-v1'};
}
async function mail(env,payload,key){const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.ESPRAVKI_LIVE_RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({from:'eSpravki.bg <no-reply@espravki.bg>',...payload})});if(!r.ok)throw Error('mail failed')}
async function notifyWithdrawal(sql,o,env){const d=decryptDetails(o.id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);const msg='Регистриран отказ от заявка '+o.id+'. Ще бъде обработен съгласно приложимите условия.';
 if(!o.withdrawal_customer_notified_at){await mail(env,{to:[d.email],subject:'Потвърждение на отказ eSpravki.bg',text:msg},'live-withdraw-customer-'+o.id);await sql`UPDATE espravki_live_orders SET withdrawal_customer_notified_at=now() WHERE id=${o.id}`;}
 if(!o.withdrawal_admin_notified_at){await mail(env,{to:['elhovodocs@gmail.com'],subject:'Получен отказ eSpravki.bg',text:msg},'live-withdraw-admin-'+o.id);await sql`UPDATE espravki_live_orders SET withdrawal_admin_notified_at=now() WHERE id=${o.id}`;}}
async function enforceLimit(req,env,scope,deps){
 if(typeof deps.checkRateLimit==='function')return deps.checkRateLimit(req,env,scope);
 const sql=await (deps.liveDb||liveDb)(env);
 return checkRateLimit(req,env,scope,sql);
}
function sameCheckout(order,details,body){
 return order&&details&&order.service===body.service&&details.email===body.email&&details.subject===body.subject&&details.subjectType===body.subjectType&&(details.region||null)===(body.region||null);
}
async function checkoutUrl(sql,order,details,env,deps){
 const session=await deps.createLiveSession({...details,id:order.id,service:order.service,amount:order.amount},env);
 if(order.session_id&&order.session_id!==session.id)throw Error('Checkout session mismatch');
 if(!order.session_id)await sql`UPDATE espravki_live_orders SET session_id=${session.id} WHERE id=${order.id} AND session_id IS NULL`;
 return session.url;
}
function orderView(o,d,reveal=false){
 return {id:o.id,service:o.service,status:o.status,amount:o.amount,region:d.region,subject_type:d.subjectType,subject_sample:reveal?d.subject:maskSubject(d.subjectType,d.subject),customer_email:reveal?d.email:maskEmail(d.email),masked:!reveal,created_at:o.created_at,paid_at:o.paid_at,admin_notified_at:o.admin_notified_at,customer_notified_at:o.customer_notified_at,pdf_sent_at:o.pdf_sent_at,withdrawal_requested_at:o.withdrawal_requested_at,withdrawal_client_notified_at:o.withdrawal_customer_notified_at,withdrawal_admin_notified_at:o.withdrawal_admin_notified_at};
}
function matchesSearch(o,d,q){
 if(!q)return true;
 return [o.id,o.service,d.region,d.subject,d.email].some(v=>String(v||'').toLocaleLowerCase('bg').includes(q));
}
function orderState(o){return o.withdrawal_requested_at?'withdrawn':o.pdf_sent_at?'done':o.status==='paid'?'paid':'pending'}
function clampPage(value){const n=Number.parseInt(value,10);return Number.isSafeInteger(n)&&n>0?Math.min(n,10000):1}
async function readAdminQuery(req){
 const empty={q:'',page:1,pageSize:PAGE_SIZE,filter:'all',service:'all'};
 if(req.method==='GET')return empty;
 if(!req.headers.get('content-type')?.includes('application/json'))return empty;
 const raw=await req.text();
 if(Buffer.byteLength(raw)>2048)throw Error('bad admin query');
 if(!raw)return empty;
 const body=JSON.parse(raw);
 return {
  q:typeof body?.q==='string'?body.q.toLocaleLowerCase('bg').trim().slice(0,120):'',
  page:clampPage(body?.page),
  pageSize:PAGE_SIZE,
  filter:['all','paid','done','withdrawn'].includes(body?.filter)?body.filter:'all',
  service:['all','regional','national','property'].includes(body?.service)?body.service:'all'
 };
}
function pageResult(orders,page,pageSize,total){
 const pages=Math.max(1,Math.ceil(total/pageSize)||1),safePage=Math.min(page,pages);
 return {orders,page:safePage,pageSize,total,pages};
}
async function readJsonBody(req,limit=2048){
 if(!req.headers.get('content-type')?.includes('application/json'))return {};
 const raw=await req.text();
 if(Buffer.byteLength(raw)>limit)throw Error('bad admin body');
 if(!raw)return {};
 const body=JSON.parse(raw);
 return body&&typeof body==='object'?body:{};
}
async function authorizeAdminSession(req,env,deps){
 const token=bearerToken(req);
 if(!/^[A-Za-z0-9_-]{32,128}$/.test(token))return {ok:false};
 const sql=await (deps.liveDb||liveDb)(env);
 try{
  const session=await (deps.readAdminSession||readAdminSession)(sql,token);
  return session?{ok:true,mode:'session',sql}:{ok:false,sql};
 }catch(err){
  if(missingSchema(err))return {ok:false,sql,missing:true};
  throw err;
 }
}
export async function handler(req,env=process.env,deps={liveDb,createLiveSession}){
 const url=new URL(req.url),action=url.searchParams.get('action')||'',c=liveConfiguration(env);
 if(action==='health'&&req.method==='GET')return response({ready:c.ready});
 if(!c.checks.production||!c.checks.database||!c.checks.dataKey)return response({error:'Услугата все още не е активна.'},503);
 if(req.method==='POST'&&!validOrigin(req))return response({error:'Недопустим произход.'},403);
 if(action==='checkout'&&req.method==='POST'&&!c.ready)return response({error:'Онлайн плащанията още не са активни.'},503);
 const admin=ADMIN_ACTIONS.includes(action);
 try{
  if(action==='admin-login'&&req.method==='POST'){
   const gate=await enforceLimit(req,env,'admin-auth',deps);
   if(!gate.allowed)return limited(gate.retryAfter);
   if(!staticAdminAuthorized(req,env))return response({error:'Невалиден достъп.'},401);
   if(!totpConfigured(env))return response({error:'Двуфакторната защита не е настроена. Входът е отказан.'},503);
   let body;try{body=await readJsonBody(req)}catch{return response({error:'Невалидна заявка.'},400)}
   const sql=await deps.liveDb(env);
   try{
    if(!await (deps.consumeAdminTotp||consumeAdminTotp)(sql,env.ESPRAVKI_LIVE_ADMIN_TOTP_SECRET,body.totp))return response({error:'Невалиден или вече използван код.'},401);
    const session=await (deps.createAdminSession||createAdminSession)(sql);
    return response({session:session.token,expiresIn:session.expiresIn,mode:'session'});
   }catch(err){
    if(missingSchema(err))return response({error:'Админ сесиите не са активирани. Приложете миграцията и опитайте отново.'},503);
    throw err;
   }
  }
  if(admin){
   const access=await authorizeAdminSession(req,env,deps);
   if(!access.ok){
    const gate=await enforceLimit(req,env,'admin-auth',deps);
    if(!gate.allowed)return limited(gate.retryAfter);
    if(access.missing)return response({error:'Админ сесиите не са активирани. Приложете миграцията и опитайте отново.'},503);
    return response({error:'Невалиден достъп.'},401);
   }
   const gate=await enforceLimit(req,env,'admin',deps);
   if(!gate.allowed)return limited(gate.retryAfter);
   if(action==='admin-logout'&&req.method==='POST'){
    const sql=access.sql||await deps.liveDb(env);
    try{await (deps.revokeAdminSession||revokeAdminSession)(sql,bearerToken(req))}catch(err){if(!missingSchema(err))throw err}
    return response({ok:true});
   }
  }else if(['checkout','status','withdraw-link','withdraw-confirm'].includes(action)){
   const gate=await enforceLimit(req,env,action,deps);
   if(!gate.allowed)return limited(gate.retryAfter);
  }
  if(action==='checkout'&&req.method==='POST'){
   if(!req.headers.get('content-type')?.includes('application/json'))return response({error:'Невалидна заявка.'},400);
   const raw=await req.text();if(Buffer.byteLength(raw)>4096)return response({error:'Невалидна заявка.'},400);
   let parsed;try{parsed=JSON.parse(raw)}catch{return response({error:'Проверете данните и отметките.'},400)}
   const b=validateOrder(parsed);if(!b)return response({error:'Проверете данните и отметките.'},400);
   const requestId=typeof parsed?.requestId==='string'?parsed.requestId.toLowerCase():'';
   if(requestId&&!UUID.test(requestId))return response({error:'Невалидна заявка.'},400);
   const sql=await deps.liveDb(env),amount=CATALOG[b.service].amount;
   if(requestId){
    let existing;
    try{existing=(await sql`SELECT * FROM espravki_live_orders WHERE request_id=${requestId}`)[0]}
    catch(err){if(missingSchema(err))return response({error:'Услугата все още не е активна.'},503);throw err}
    if(existing){
     const details=decryptDetails(existing.id,existing.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);
     if(!sameCheckout(existing,details,b))return response({error:'Заявката вече е изпратена с други данни.'},409);
     return response({url:await checkoutUrl(sql,existing,details,env,deps)});
    }
   }
   const id=randomUUID(),encrypted=encryptDetails(id,b,env.ESPRAVKI_LIVE_DATA_KEY);
   try{
    if(requestId)await sql`INSERT INTO espravki_live_orders(id,service,amount,encrypted_details,consent_version,request_id) VALUES (${id},${b.service},${amount},${encrypted},'live-v1',${requestId})`;
    else await sql`INSERT INTO espravki_live_orders(id,service,amount,encrypted_details,consent_version) VALUES (${id},${b.service},${amount},${encrypted},'live-v1')`;
   }catch(err){
    if(missingSchema(err))return response({error:'Услугата все още не е активна.'},503);
    if(!(err&&(err.code==='23505'||/duplicate key|unique/i.test(String(err.message||'')))))throw err;
    const raced=(await sql`SELECT * FROM espravki_live_orders WHERE request_id=${requestId}`)[0];
    if(!raced)throw err;
    const details=decryptDetails(raced.id,raced.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);
    if(!sameCheckout(raced,details,b))return response({error:'Заявката вече е изпратена с други данни.'},409);
    return response({url:await checkoutUrl(sql,raced,details,env,deps)});
   }
   const session=await deps.createLiveSession({...b,id},env);
   await sql`UPDATE espravki_live_orders SET session_id=${session.id} WHERE id=${id} AND session_id IS NULL`;
   const saved=(await sql`SELECT session_id FROM espravki_live_orders WHERE id=${id}`)[0];
   if(saved?.session_id&&saved.session_id!==session.id)throw Error('Checkout session mismatch');
   return response({url:session.url});
  }
  if(action==='status'&&req.method==='GET'){
   const sid=url.searchParams.get('session_id');if(!/^cs_live_[a-zA-Z0-9]+$/.test(sid||''))return response({error:'Невалиден номер.'},400);
   const sql=await deps.liveDb(env),o=(await sql`SELECT status FROM espravki_live_orders WHERE session_id=${sid}`)[0];
   return o?response({orderStatus:o.status}):response({error:'Няма заявка.'},404);
  }
  if(action==='admin'&&(req.method==='GET'||req.method==='POST')){
   let query;try{query=await readAdminQuery(req)}catch{return response({error:'Невалидна заявка.'},400)}
   const sql=await deps.liveDb(env);
   const view=o=>{const d=decryptDetails(o.id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);return matchesSearch(o,d,query.q)&& (query.filter==='all'||orderState(o)===query.filter)&&(query.service==='all'||o.service===query.service)?orderView(o,d,false):null};
   if(query.q||query.filter!=='all'||query.service!=='all'){
    const rows=await sql`SELECT * FROM espravki_live_orders WHERE status='paid' ORDER BY created_at DESC`;
    const matched=rows.flatMap(o=>{const item=view(o);return item?[item]:[]});
    const pages=Math.max(1,Math.ceil(matched.length/query.pageSize)||1),page=Math.min(query.page,pages),start=(page-1)*query.pageSize;
    return response(pageResult(matched.slice(start,start+query.pageSize),page,query.pageSize,matched.length));
   }
   const total=Number((await sql`SELECT COUNT(*)::int AS n FROM espravki_live_orders WHERE status='paid'`)[0]?.n||0);
   const pages=Math.max(1,Math.ceil(total/query.pageSize)||1),page=Math.min(query.page,pages),offset=(page-1)*query.pageSize;
   const rows=await sql`SELECT * FROM espravki_live_orders WHERE status='paid' ORDER BY created_at DESC LIMIT ${query.pageSize} OFFSET ${offset}`;
   return response(pageResult(rows.flatMap(o=>{const item=view(o);return item?[item]:[]}),page,query.pageSize,total));
  }
  if(action==='admin-reveal'&&req.method==='POST'){
   const id=url.searchParams.get('id');if(!UUID.test(id||''))return response({error:'Невалиден номер.'},400);
   const sql=await deps.liveDb(env),o=(await sql`SELECT * FROM espravki_live_orders WHERE id=${id} AND status='paid'`)[0];
   if(!o)return response({error:'Няма платена заявка.'},404);
   return response({order:orderView(o,decryptDetails(o.id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY),true)});
  }
  if(['notify','deliver','withdraw-notify'].includes(action)&&req.method==='POST'){
   const id=url.searchParams.get('id');if(!UUID.test(id||''))return response({error:'Невалиден номер.'},400);
   const sql=await deps.liveDb(env),o=(await sql`SELECT * FROM espravki_live_orders WHERE id=${id} AND status='paid'`)[0];if(!o)return response({error:'Няма платена заявка.'},404);
   if(action==='notify'){await notifyPaid(sql,id,env);return response({ok:true});}
   if(action==='withdraw-notify'){if(!o.withdrawal_requested_at)return response({error:'Няма отказ.'},404);await notifyWithdrawal(sql,o,env);return response({ok:true});}
   if(o.withdrawal_requested_at||o.pdf_sent_at)return response({error:'Заявката вече е приключена или отказана.'},409);
   if(Number(req.headers.get('content-length')||0)>2000000||req.headers.get('content-type')!=='application/pdf')return response({error:'Само PDF до 2 MB.'},400);
   const bytes=Buffer.from(await req.arrayBuffer());if(bytes.length>2000000||bytes.subarray(0,5).toString()!=='%PDF-')return response({error:'Невалиден PDF.'},400);
   const digest=createHash('sha256').update(bytes).digest('hex');
   const locked=await sql`UPDATE espravki_live_orders SET pdf_digest=${digest} WHERE id=${id} AND withdrawal_requested_at IS NULL AND pdf_sent_at IS NULL AND (pdf_digest IS NULL OR pdf_digest=${digest}) RETURNING id`;
   if(!locked.length)return response({error:'Отказана или вече обработвана заявка.'},409);
   const d=decryptDetails(id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);
   await mail(env,{to:[d.email],subject:'Готова справка eSpravki.bg',text:'Здравейте,\nПрилагаме готовия информационен документ по заявка '+id+'.',attachments:[{filename:'espravki.pdf',content:bytes.toString('base64')}]},'live-pdf-'+id);
   await sql`UPDATE espravki_live_orders SET pdf_sent_at=COALESCE(pdf_sent_at,now()) WHERE id=${id}`;return response({ok:true});
  }
  if(['withdraw-link','withdraw-confirm'].includes(action)&&req.method==='POST'){
   if(!req.headers.get('content-type')?.includes('application/json'))return response({error:'Невалидни данни.'},400);
   const raw=await req.text();if(Buffer.byteLength(raw)>2048)return response({error:'Невалидни данни.'},400);
   let b;try{b=JSON.parse(raw)}catch{return response({error:'Невалидни данни.'},400)}
   if(!b||typeof b!=='object'||typeof b.id!=='string'||!UUID.test(b.id))return response({error:'Невалиден номер.'},400);
   const id=b.id.toLowerCase(),sql=await deps.liveDb(env);
   if(action==='withdraw-link'){
    if(!isEmail(b.email))return response({error:'Невалиден имейл.'},400);
    const o=(await sql`SELECT * FROM espravki_live_orders WHERE id=${id} AND status='paid'`)[0];
    if(o&&decryptDetails(id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY).email.toLowerCase()===b.email.toLowerCase()){
     const updated=await sql`UPDATE espravki_live_orders SET withdrawal_link_sent_at=now() WHERE id=${id} AND (withdrawal_link_sent_at IS NULL OR withdrawal_link_sent_at<now()-interval '15 minutes') RETURNING withdrawal_link_sent_at`;
     if(updated.length)await mail(env,{to:[b.email],subject:'Линк за отказ eSpravki.bg',text:'Потвърдете отказа: '+ORIGIN+'/withdraw.html#'+id+'.'+withdrawalToken(id,env)},'live-withdraw-link-'+id+'-'+new Date(updated[0].withdrawal_link_sent_at).getTime());
    }return response({ok:true});
   }
   if(b.confirm!==true||!equal(b.token,withdrawalToken(id,env)))return response({error:'Невалидно потвърждение.'},400);
   const o=(await sql`UPDATE espravki_live_orders SET withdrawal_requested_at=COALESCE(withdrawal_requested_at,now()) WHERE id=${id} AND status='paid' AND pdf_digest IS NULL RETURNING *`)[0];
   if(!o)return response({error:'Свържете се с нас на elhovodocs@gmail.com за обработка на отказа.'},409);
   try{await notifyWithdrawal(sql,o,env);return response({ok:true,notified:true})}catch{return response({ok:true,notified:false})}
  }
  return response({error:'Невалидна операция.'},404);
 }catch(err){if(missingSchema(err))return response({error:'Услугата все още не е активна.'},503);return response({error:'Възникна грешка. Опитайте отново или се свържете с нас.'},503)}
}
export default {async fetch(req){return handler(req)}};
