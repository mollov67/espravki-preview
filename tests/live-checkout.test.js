import assert from 'node:assert/strict';
import {handler} from '../api/live-order.js';

const env={VERCEL_ENV:'production',ESPRAVKI_LIVE_ENABLED:'true',STRIPE_LIVE_KEY:'rk_live_FakeFixture',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_FakeFixture',ESPRAVKI_LIVE_DATABASE_URL:'postgresql://live:live@ep-live.region.neon.tech/live?sslmode=require',DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test?sslmode=require',ESPRAVKI_LIVE_RESEND_API_KEY:'fake-resend',ESPRAVKI_LIVE_DATA_KEY:'a'.repeat(64),ESPRAVKI_LIVE_ADMIN_READY:'true',ESPRAVKI_LIVE_ADMIN_TOKEN_V2:'a'.repeat(48),ESPRAVKI_LIVE_ADMIN_TOTP_READY:'true',ESPRAVKI_LIVE_ADMIN_TOTP_SECRET:'JBSWY3DPEHPK3PXP',ESPRAVKI_LIVE_PRIVACY_READY:'true',ESPRAVKI_LIVE_ACCOUNTING_READY:'true'};
const order={service:'regional',region:'Ямбол',email:'fake@example.invalid',start:true,ack:true,terms:true,authority:true,subjectType:'person',subject:'0000000000',requestId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'};
const allow={checkRateLimit:async()=>({allowed:true,retryAfter:60})};
const rows=[];
function sql(strings,...values){
 const text=strings.join('?');
 if(text.includes('SELECT * FROM espravki_live_orders WHERE request_id'))return rows.filter(r=>r.request_id===values[0]);
 if(text.includes('INSERT INTO espravki_live_orders')){
  const requestId=text.includes('request_id')?values[4]:null;
  if(requestId&&rows.some(r=>r.request_id===requestId)){const err=Error('duplicate key');err.code='23505';throw err}
  rows.push({id:values[0],service:values[1],amount:values[2],encrypted_details:values[3],request_id:requestId,session_id:null,status:'pending'});
  return [];
 }
 if(text.includes('UPDATE espravki_live_orders SET session_id')){
  const found=rows.find(r=>r.id===values[1]);
  if(found&&(!text.includes('AND session_id IS NULL')||!found.session_id))found.session_id=values[0];
  return [];
 }
 if(text.includes('SELECT session_id FROM espravki_live_orders WHERE id=')){
  const found=rows.find(r=>r.id===values[0]);
  return found?[{session_id:found.session_id}]:[];
 }
 throw Error('unexpected query: '+text);
}
let created=0;
const deps={...allow,liveDb:async()=>sql,createLiveSession:async()=>{created++;return {id:'cs_live_FakeSession',url:'https://checkout.stripe.com/c/pay/fake'}}};
const post=body=>handler(new Request('https://www.espravki.bg/api/live-order?action=checkout',{method:'POST',headers:{origin:'https://www.espravki.bg','Content-Type':'application/json'},body:JSON.stringify(body)}),env,deps);

const missing=await post({...order,requestId:undefined});
assert.equal(missing.status,200);
assert.equal(rows.length,1);
rows.length=0;created=0;
const first=await post(order);
assert.equal(first.status,200);
assert.equal((await first.json()).url.startsWith('https://checkout.stripe.com/'),true);
assert.equal(rows.length,1);
assert.equal(created,1);
const second=await post(order);
assert.equal(second.status,200);
assert.equal((await second.json()).url.startsWith('https://checkout.stripe.com/'),true);
assert.equal(rows.length,1);
assert.equal(created,2);
const conflict=await post({...order,email:'other@example.invalid'});
assert.equal(conflict.status,409);
assert.equal(rows.length,1);

const limited=await handler(new Request('https://www.espravki.bg/api/live-order?action=checkout',{method:'POST',headers:{origin:'https://www.espravki.bg','Content-Type':'application/json'},body:JSON.stringify(order)}),env,{...deps,checkRateLimit:async()=>({allowed:false,retryAfter:120})});
assert.equal(limited.status,429);
console.log('PASS: checkout idempotency, duplicate protection and checkout rate limit');
