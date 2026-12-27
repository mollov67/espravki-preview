import assert from 'node:assert/strict';
import {handler} from '../api/live-order.js';
import {encryptDetails} from '../lib/live-storage.js';

const env={VERCEL_ENV:'production',ESPRAVKI_LIVE_DATABASE_URL:'postgresql://live:live@ep-live.region.neon.tech/live?sslmode=require',DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test?sslmode=require',ESPRAVKI_LIVE_DATA_KEY:'a'.repeat(64),ESPRAVKI_LIVE_ADMIN_TOKEN:'a'.repeat(48)};
const id='11111111-1111-4111-8111-111111111111';
const details={email:'fake.one@example.invalid',subject:'0000000000',subjectType:'person',region:'Ямбол'};
const row={id,service:'regional',status:'paid',amount:500,encrypted_details:encryptDetails(id,details,env.ESPRAVKI_LIVE_DATA_KEY),created_at:'2026-12-20T10:00:00Z',paid_at:'2026-12-20T10:01:00Z'};
async function sql(strings,...values){
 const text=strings.join('?');
 if(text.includes("SELECT * FROM espravki_live_orders WHERE status='paid'"))return [row];
 if(text.includes('SELECT * FROM espravki_live_orders WHERE id='))return values[0]===id?[row]:[];
 throw Error('unexpected query: '+text);
}
const deps={checkRateLimit:async()=>({allowed:true,retryAfter:60}),liveDb:async()=>sql};
const auth={authorization:'Bearer '+env.ESPRAVKI_LIVE_ADMIN_TOKEN,origin:'https://www.espravki.bg','Content-Type':'application/json'};

const listed=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:''})}),env,deps);
assert.equal(listed.status,200);
const orders=(await listed.json()).orders;
assert.equal(orders.length,1);
assert.equal(orders[0].customer_email,'f•••@e•••');
assert.equal(orders[0].subject_sample,'••••••0000');
assert.equal(JSON.stringify(orders).includes('fake.one@example.invalid'),false);
assert.equal(JSON.stringify(orders).includes('0000000000'),false);

const found=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:'0000000000'})}),env,deps);
assert.equal((await found.json()).orders.length,1);
const missed=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin',{method:'POST',headers:auth,body:JSON.stringify({q:'няма-такова'})}),env,deps);
assert.equal((await missed.json()).orders.length,0);

const revealed=await handler(new Request('https://www.espravki.bg/api/live-order?action=admin-reveal&id='+id,{method:'POST',headers:auth}),env,deps);
assert.equal(revealed.status,200);
const full=(await revealed.json()).order;
assert.equal(full.customer_email,'fake.one@example.invalid');
assert.equal(full.subject_sample,'0000000000');
console.log('PASS: admin list is masked, search uses full values, reveal is explicit');
