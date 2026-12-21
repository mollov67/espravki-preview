import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {neon} from '@neondatabase/serverless';
import {CATALOG, matchesOrder} from './live-payment.js';

export function isolatedDatabase(live,test){
 try{
  const a=new URL(live),b=new URL(test);
  const host=u=>u.hostname.toLowerCase().replace(/-pooler(?=\.)/,'');
  return ['postgres:','postgresql:'].includes(a.protocol)&&['postgres:','postgresql:'].includes(b.protocol)&&host(a)!==host(b)&&a.searchParams.get('sslmode')==='require';
 }catch{return false;}
}
function key(secret){if(!/^[a-f0-9]{64}$/i.test(secret||''))throw Error('Missing encryption configuration');return Buffer.from(secret,'hex');}
export function encryptDetails(id,details,secret){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(secret),iv);
 cipher.setAAD(Buffer.from('espravki-live-v1:'+id));
 const bytes=Buffer.concat([cipher.update(JSON.stringify(details),'utf8'),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');
}
export function decryptDetails(id,encrypted,secret){
 const bytes=Buffer.from(encrypted,'base64');
 if(bytes.length<29)throw Error('Invalid encrypted data');
 const decipher=createDecipheriv('aes-256-gcm',key(secret),bytes.subarray(0,12));
 decipher.setAAD(Buffer.from('espravki-live-v1:'+id));
 decipher.setAuthTag(bytes.subarray(12,28));
 return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
}
export async function liveDb(env=process.env){
 if(!isolatedDatabase(env.ESPRAVKI_LIVE_DATABASE_URL,env.DATABASE_URL))throw Error('Isolated database required');
 const sql=neon(env.ESPRAVKI_LIVE_DATABASE_URL);
 await sql`CREATE TABLE IF NOT EXISTS espravki_live_orders (
 id uuid PRIMARY KEY, service text NOT NULL, amount integer NOT NULL,
 encrypted_details text NOT NULL, consent_version text NOT NULL,
 session_id text UNIQUE, status text NOT NULL DEFAULT 'pending',
 created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz,
 admin_notified_at timestamptz, customer_notified_at timestamptz,
 pdf_sent_at timestamptz, pdf_digest text, withdrawal_requested_at timestamptz, withdrawal_link_sent_at timestamptz, withdrawal_customer_notified_at timestamptz, withdrawal_admin_notified_at timestamptz)`;
 return sql;
}
export async function updatePayment(sql,result){
 const rows=await sql`SELECT id, service, amount, session_id AS "sessionId" FROM espravki_live_orders WHERE id=${result.orderId}`;
 if(!matchesOrder(result,rows[0]))return false;
 if(result.state==='paid'){
  const updated=await sql`UPDATE espravki_live_orders SET status='paid',paid_at=COALESCE(paid_at,now()) WHERE id=${result.orderId} AND session_id=${result.sessionId} AND amount=${result.amount} RETURNING id`;
  return updated.length===1;
 }
 if(result.state==='failed'){
  await sql`UPDATE espravki_live_orders SET status='failed' WHERE id=${result.orderId} AND session_id=${result.sessionId} AND amount=${result.amount} AND status='pending'`;
  return true;
 }
 return false;
}
export async function notifyPaid(sql,id,env=process.env,send=fetch){
 const o=(await sql`SELECT * FROM espravki_live_orders WHERE id=${id} AND status='paid'`)[0];
 if(!o)return false;
 const d=decryptDetails(id,o.encrypted_details,env.ESPRAVKI_LIVE_DATA_KEY);
 const product=CATALOG[o.service];
 if(!product||o.amount!==product.amount||typeof d.email!=='string')throw Error('Invalid order');
 async function mail(to,subject,text,suffix){
  const res=await send('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.ESPRAVKI_LIVE_RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'espravki-live-'+id+'-'+suffix},body:JSON.stringify({from:'eSpravki.bg <no-reply@espravki.bg>',to:[to],subject,text})});
  if(!res.ok)throw Error('Mail delivery failed');
 }
 const details='Номер на заявка: '+id+'\nУслуга: '+product.name+'\nСума: '+(o.amount/100).toFixed(2).replace('.',',')+' €';
 if(!o.admin_notified_at){
  await mail('elhovodocs@gmail.com','Нова платена заявка eSpravki.bg',details+'\nДанните за справката са достъпни само през защитения административен панел.','admin');
  await sql`UPDATE espravki_live_orders SET admin_notified_at=COALESCE(admin_notified_at,now()) WHERE id=${id}`;
 }
 if(!o.customer_notified_at){
  await mail(d.email,'Потвърждение за заявка eSpravki.bg','Здравейте,\nПлащането е потвърдено.\n'+details+'\nОчакван срок за изпълнение: до 1 работен ден.\nТова е автоматично съобщение.','customer');
  await sql`UPDATE espravki_live_orders SET customer_notified_at=COALESCE(customer_notified_at,now()) WHERE id=${id}`;
 }
 return true;
}
