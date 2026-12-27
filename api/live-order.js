import {randomUUID,timingSafeEqual,createHash,createHmac} from 'node:crypto';
import {CATALOG,liveConfiguration,createLiveSession,ORIGIN} from '../lib/live-payment.js';
import {liveDb,encryptDetails,decryptDetails,notifyPaid} from '../lib/live-storage.js';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const regions='Благоевград,Бургас,Варна,Велико Търново,Видин,Враца,Габрово,Добрич,Кърджали,Кюстендил,Ловеч,Монтана,Пазарджик,Перник,Плевен,Пловдив,Разград,Русе,Силистра,Сливен,Смолян,София-град,Софийска област,Стара Загора,Търговище,Хасково,Шумен,Ямбол'.split(',');
const response=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}});
const isEmail=e=>typeof e==='string'&&e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const authorized=(req,env)=>/^[a-zA-Z0-9_-]{32,128}$/.test(env.ESPRAVKI_LIVE_ADMIN_TOKEN||'')&&equal(req.headers.get('authorization')||'','Bearer '+env.ESPRAVKI_LIVE_ADMIN_TOKEN);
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
 else if(b.subjectType==='name'){if(!/^\d{4}$/.test(subject)||name.length>120||name.split(/\s+/).length<3||!/^\p{L}[\p{L}\p{M} .'-]+$/u.test(name))return null;value=name+' / '+subject;}
 else return null;
 return {service:b.service,email:b.email.trim(),region:b.service==='regional'?b.region:null,subjectType:b.subjectType,subject:value,start:true,ack:true,terms:true,authority:true,consentVersion:'live-v1'};
}
async function mail(env,payload,key){const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.ESPRAVKI_LIVE_RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({from:'eSpravki.bg <no-reply@espravki.bg>',...payload})});if(!r.ok)throw Error('mail failed')}
async function notifyWithdrawal(sql,o,env){const d=decryptDetails(o.id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);const msg='Регистриран отказ от заявка '+o.id+'. Ще бъде обработен съгласно приложимите условия.';
 if(!o.withdrawal_customer_notified_at){await mail(env,{to:[d.email],subject:'Потвърждение на отказ eSpravki.bg',text:msg},'live-withdraw-customer-'+o.id);await sql`UPDATE espravki_live_orders SET withdrawal_customer_notified_at=now() WHERE id=${o.id}`;}
 if(!o.withdrawal_admin_notified_at){await mail(env,{to:['elhovodocs@gmail.com'],subject:'Получен отказ eSpravki.bg',text:msg},'live-withdraw-admin-'+o.id);await sql`UPDATE espravki_live_orders SET withdrawal_admin_notified_at=now() WHERE id=${o.id}`;}}
export async function handler(req,env=process.env,deps={liveDb,createLiveSession}){
 const url=new URL(req.url),action=url.searchParams.get('action')||'',c=liveConfiguration(env);
 if(action==='health'&&req.method==='GET')return response({ready:c.ready});
 if(!c.checks.production||!c.checks.database||!c.checks.dataKey)return response({error:'Услугата все още не е активна.'},503);
 if(req.method==='POST'&&!validOrigin(req))return response({error:'Недопустим произход.'},403);
 const admin=['admin','deliver','notify','withdraw-notify'].includes(action);
 if(admin&&!authorized(req,env))return response({error:'Невалиден достъп.'},401);
 try{
  if(action==='checkout'&&req.method==='POST'){
   if(!c.ready)return response({error:'Онлайн плащанията още не са активни.'},503);
   if(!req.headers.get('content-type')?.includes('application/json'))return response({error:'Невалидна заявка.'},400);
   const raw=await req.text();if(Buffer.byteLength(raw)>4096)return response({error:'Невалидна заявка.'},400);
   let b;try{b=validateOrder(JSON.parse(raw))}catch{}if(!b)return response({error:'Проверете данните и отметките.'},400);
   const sql=await deps.liveDb(env),id=randomUUID(),encrypted=encryptDetails(id,b,env.ESPRAVKI_LIVE_DATA_KEY),amount=CATALOG[b.service].amount;
   await sql`INSERT INTO espravki_live_orders(id,service,amount,encrypted_details,consent_version) VALUES (${id},${b.service},${amount},${encrypted},'live-v1')`;
   const session=await deps.createLiveSession({...b,id},env);
   await sql`UPDATE espravki_live_orders SET session_id=${session.id} WHERE id=${id}`;
   return response({url:session.url});
  }
  if(action==='status'&&req.method==='GET'){
   const sid=url.searchParams.get('session_id');if(!/^cs_live_[a-zA-Z0-9]+$/.test(sid||''))return response({error:'Невалиден номер.'},400);
   const sql=await deps.liveDb(env),o=(await sql`SELECT status FROM espravki_live_orders WHERE session_id=${sid}`)[0];
   return o?response({orderStatus:o.status}):response({error:'Няма заявка.'},404);
  }
  if(action==='admin'&&req.method==='GET'){
   const sql=await deps.liveDb(env);const rows=await sql`SELECT * FROM espravki_live_orders WHERE status='paid' ORDER BY created_at DESC LIMIT 100`;
   return response({orders:rows.map(o=>{const d=decryptDetails(o.id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);return {id:o.id,service:o.service,status:o.status,amount:o.amount,region:d.region,subject_type:d.subjectType,subject_sample:d.subject,customer_email:d.email,created_at:o.created_at,paid_at:o.paid_at,admin_notified_at:o.admin_notified_at,customer_notified_at:o.customer_notified_at,pdf_sent_at:o.pdf_sent_at,withdrawal_requested_at:o.withdrawal_requested_at,withdrawal_client_notified_at:o.withdrawal_customer_notified_at,withdrawal_admin_notified_at:o.withdrawal_admin_notified_at}})});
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
 }catch{return response({error:'Възникна грешка. Опитайте отново или се свържете с нас.'},503)}
}
export default {async fetch(req){return handler(req)}};
