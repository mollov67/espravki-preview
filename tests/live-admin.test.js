import assert from 'node:assert/strict';
import {handler} from '../api/live-order.js';
import {encryptDetails} from '../lib/live-storage.js';
import {hashAdminSecret,staticAdminAuthorized} from '../lib/live-admin.js';
import {totpCode} from '../lib/live-totp.js';

const totpSecret='JBSWY3DPEHPK3PXP';
const env={VERCEL_ENV:'production',ESPRAVKI_LIVE_DATABASE_URL:'postgresql://live:live@ep-live.region.neon.tech/live?sslmode=require',DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test?sslmode=require',ESPRAVKI_LIVE_DATA_KEY:'a'.repeat(64),ESPRAVKI_LIVE_ADMIN_TOKEN_V2:'a'.repeat(48),ESPRAVKI_LIVE_ADMIN_TOTP_READY:'true',ESPRAVKI_LIVE_ADMIN_TOTP_SECRET:totpSecret};
const id='11111111-1111-4111-8111-111111111111';
const older='22222222-2222-4222-8222-222222222222';
const details={email:'fake.one@example.invalid',subject:'0000000000',subjectType:'person',region:'Ямбол'};
const olderDetails={email:'older.two@example.invalid',subject:'1111111111',subjectType:'person',region:'Бургас'};
const row={id,service:'regional',status:'paid',amount:500,encrypted_details:encryptDetails(id,details,env.ESPRAVKI_LIVE_DATA_KEY),created_at:'2026-12-20T10:00:00Z',paid_at:'2026-12-20T10:01:00Z'};
const oldRow={id:older,service:'national',status:'paid',amount:900,encrypted_details:encryptDetails(older,olderDetails,env.ESPRAVKI_LIVE_DATA_KEY),created_at:'2026-11-01T10:00:00Z',paid_at:'2026-11-01T10:01:00Z'};
const paidRows=[row,...Array.from({length:50},(_,i)=>{const oid=i===0?older:('33333333-3333-4333-8333-'+String(i+1).padStart(12,'a'));return {...oldRow,id:oid,encrypted_details:encryptDetails(oid,olderDetails,env.ESPRAVKI_LIVE_DATA_KEY)}})];
const sessions=new Map();
let lastTotp=null,cleaned=0;
async function sql(strings,...values){
 const text=strings.join('?');
 if(text.includes('INSERT INTO espravki_live_admin_totp')){
  const counter=Number(values[0]);
  if(lastTotp!=null&&!(lastTotp<counter))return [];
  lastTotp=counter;
  return [{last_counter:counter}];
 }
 if(text.includes('INSERT INTO espravki_live_admin_sessions')){
  sessions.set(values[1],{id:values[0],token_hash:values[1],expires:Date.now()+15*60*1000,created:Date.now()});
  return [];
 }
 if(text.includes('DELETE FROM espravki_live_admin_sessions')){cleaned++;return []}
 if(text.includes('UPDATE espravki_live_admin_sessions')&&text.includes('RETURNING id')){
  const hash=values.find(v=>typeof v==='string'&&v.length===64);
  const rowSession=sessions.get(hash);
  if(!rowSession||rowSession.expires<=Date.now())return [];
  rowSession.expires=Date.now()+15*60*1000;
  return [{id:rowSession.id}];
 }
 if(text.includes('UPDATE espravki_live_admin_sessions SET expires_at=now()')){
  const hash=values.find(v=>typeof v==='string'&&v.length===64);
  const rowSession=sessions.get(hash);
  if(rowSession)rowSession.expires=0;
  return [];
 }
 if(text.includes('COUNT(*)'))return [{n:paidRows.length}];
 if(text.includes("SELECT * FROM espravki_live_orders WHERE status='paid' ORDER BY created_at DESC LIMIT")){
  const limit=values[0],offset=values[1]||0;
  return paidRows.slice(offset,offset+limit);
 }
 if(text.includes("SELECT * FROM espravki_live_orders WHERE status='paid'"))return paidRows;
 if(text.includes('SELECT * FROM espravki_live_orders WHERE id='))return paidRows.filter(r=>r.id===values[0]);
 throw Error('unexpected query: '+text+' '+JSON.stringify(values));
}
const deps={checkRateLimit:async()=>({allowed:true,retryAfter:60}),liveDb:async()=>sql};
const staticAuth={authorization:'Bearer '+env.ESPRAVKI_LIVE_ADMIN_TOKEN_V2,origin:'https://www.espravki.bg','Content-Type':'application/json'};

// The old credential is never a fallback after rotation.
const oldEnv={...env,ESPRAVKI_LIVE_ADMIN_TOKEN:'b'.repeat(48)};
const oldReq=new Request('https://www.espravki.bg/api/live-order?action=admin-login',{headers:{authorization:'Bearer '+'b'.repeat(48)}});
assert.equal(staticAdminAuthorized(oldReq,oldEnv),false);
assert.equal(staticAdminAuthorized(new Request('https://www.espravki.bg/api/live-order?action=admin-login',{headers:staticAuth}),{...oldEnv,ESPRAVKI_LIVE_ADMIN_TOKEN_V2:''}),false);

const deniedStatic=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:staticAuth,body:JSON.stringify({q:''})}),env,deps);
assert.equal(deniedStatic.status,401);

const missingTotp=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-login',{method:'POST',headers:staticAuth,body:JSON.stringify({totp:totpCode(totpSecret)})}),{...env,ESPRAVKI_LIVE_ADMIN_TOTP_READY:'false'},deps);
assert.equal(missingTotp.status,503);
assert.equal((await missingTotp.json()).error.includes('Двуфакторната защита'),true);

const login=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-login',{method:'POST',headers:staticAuth,body:JSON.stringify({totp:totpCode(totpSecret)})}),env,deps);
assert.equal(login.status,200);
const loginBody=await login.json();
assert.equal(loginBody.mode,'session');
assert.equal(typeof loginBody.session,'string');
assert.equal([...sessions.values()][0].token_hash,hashAdminSecret(loginBody.session));
assert.equal(JSON.stringify([...sessions.values()]).includes(loginBody.session),false);
assert.equal(cleaned>0,true);

const reused=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-login',{method:'POST',headers:staticAuth,body:JSON.stringify({totp:totpCode(totpSecret)})}),env,deps);
assert.equal(reused.status,401);

const auth={authorization:'Bearer '+loginBody.session,origin:'https://www.espravki.bg','Content-Type':'application/json'};
const listed=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:''})}),env,deps);
assert.equal(listed.status,200);
const listedBody=await listed.json();
const orders=listedBody.orders;
assert.equal(orders.length,50);
assert.equal(listedBody.total,51);
assert.equal(listedBody.pages,2);
assert.equal(orders[0].customer_email,'f•••@e•••');
assert.equal(orders[0].subject_sample,'••••••0000');
assert.equal(orders.some(o=>o.customer_email==='fake.one@example.invalid'||o.subject_sample==='0000000000'),false);
assert.equal(orders.every(o=>o.masked===true),true);

const page2=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:'',page:2})}),env,deps);
assert.equal((await page2.json()).orders.length,1);

const found=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:'0000000000'})}),env,deps);
assert.equal((await found.json()).orders.length,1);
const olderFound=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:'older.two@example.invalid'})}),env,deps);
assert.equal((await olderFound.json()).total,50);
const missed=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:'няма-такова'})}),env,deps);
assert.equal((await missed.json()).orders.length,0);

const revealed=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-reveal&id='+id,{method:'POST',headers:auth}),env,deps);
assert.equal(revealed.status,200);
const full=(await revealed.json()).order;
assert.equal(full.customer_email,'fake.one@example.invalid');
assert.equal(full.subject_sample,'0000000000');

const logout=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-logout',{method:'POST',headers:auth,body:'{}'}),env,deps);
assert.equal(logout.status,200);
const afterLogout=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:''})}),env,deps);
assert.equal(afterLogout.status,401);

async function missingSql(){const err=Error('relation "espravki_live_admin_sessions" does not exist');err.code='42P01';throw err}
const missing=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-login',{method:'POST',headers:staticAuth,body:JSON.stringify({totp:totpCode(totpSecret,Date.now()+30000)})}),env,{...deps,liveDb:async()=>missingSql,consumeAdminTotp:async()=>{throw Object.assign(Error('relation "espravki_live_admin_totp" does not exist'),{code:'42P01'})}});
assert.equal(missing.status,503);
assert.equal((await missing.json()).error.includes('миграцията'),true);
console.log('PASS: admin login needs TOTP and a server session; list stays masked, paginated and searchable');
