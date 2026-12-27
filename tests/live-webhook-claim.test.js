import assert from 'node:assert/strict';
import {updatePayment,claimWebhookEvent,finishWebhookEvent,failWebhookEvent,touchWebhookEvent} from '../lib/live-storage.js';

const orderId='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const result={orderId,sessionId:'cs_live_FakeFixture',amount:500,currency:'eur',state:'paid'};
let order={id:orderId,service:'regional',amount:500,sessionId:null,status:'pending'};
async function paySql(strings,...values){
 const text=strings.join('?');
 if(text.includes('SELECT id, service, amount, status, session_id AS'))return [{...order}];
 if(text.includes('SET session_id=')&&text.includes('AND session_id IS NULL')){
  if(!order.sessionId)order.sessionId=values[0];
  return [];
 }
 if(text.includes("SET status='paid'")){
  if(order.id===values[0]&&order.sessionId===values[1]&&order.amount===values[2]){order.status='paid';return [{id:order.id}]}
  return [];
 }
 throw Error('unexpected query: '+text+' '+JSON.stringify(values));
}
assert.equal(await updatePayment(paySql,result),true);
assert.equal(order.sessionId,result.sessionId);
assert.equal(order.status,'paid');
assert.equal(await updatePayment(paySql,result),true);

order={id:orderId,service:'regional',amount:500,sessionId:null,status:'pending'};
assert.equal(await updatePayment(paySql,{...result,amount:900}),false);
assert.equal(order.sessionId,null);
assert.equal(await updatePayment(paySql,{...result,currency:'usd'}),false);
assert.equal(order.sessionId,null);

order={id:orderId,service:'regional',amount:500,sessionId:'cs_live_OtherSession',status:'pending'};
assert.equal(await updatePayment(paySql,result),false);
assert.equal(order.status,'pending');

const events=new Map();
async function eventSql(strings,...values){
 const text=strings.join('?');
 if(text.includes('INSERT INTO espravki_live_webhook_events')){
  const [eventId,order,token]=[values[0],values[1],values[2]];
  const current=events.get(eventId);
  if(!current){events.set(eventId,{event_id:eventId,order_id:order,status:'processing',claimed_at:Date.now(),claim_token:token});return [{event_id:eventId,claimToken:token}]}
  if(current.status==='failed'||(current.status==='processing'&&current.claimed_at<Date.now()-120000)){
   current.status='processing';current.claimed_at=Date.now();current.claim_token=token;current.order_id=order;
   return [{event_id:eventId,claimToken:token}];
  }
  return [];
 }
 if(text.includes('SELECT status FROM espravki_live_webhook_events'))return events.has(values[0])?[{status:events.get(values[0]).status}]:[];
 if(text.includes('SET claimed_at=now()')){
  const row=events.get(values[0]);
  if(row&&row.claim_token===values[1]&&row.status==='processing'){row.claimed_at=Date.now();return [{event_id:row.event_id}]}
  return [];
 }
 if(text.includes("SET status='processed'")){
  const row=events.get(values[0]);
  if(row&&row.claim_token===values[1]&&row.status==='processing'){row.status='processed';return [{event_id:row.event_id}]}
  return [];
 }
 if(text.includes("SET status='failed'")){
  const row=events.get(values[0]);
  if(row&&row.claim_token===values[1]&&row.status==='processing'){row.status='failed';return [{event_id:row.event_id}]}
  return [];
 }
 throw Error('unexpected query: '+text+' '+JSON.stringify(values));
}

const first=await claimWebhookEvent(eventSql,'evt_fixture',orderId);
assert.equal(first.status,'claimed');
assert.equal((await claimWebhookEvent(eventSql,'evt_fixture',orderId)).status,'busy');
events.get('evt_fixture').claimed_at=Date.now()-1000;
assert.equal(await touchWebhookEvent(eventSql,'evt_fixture',first.token),true);
assert.equal((await claimWebhookEvent(eventSql,'evt_fixture',orderId)).status,'busy');
assert.equal(await finishWebhookEvent(eventSql,'evt_fixture','other-owner'),false);
assert.equal(events.get('evt_fixture').status,'processing');
assert.equal(await finishWebhookEvent(eventSql,'evt_fixture',first.token),true);
assert.equal((await claimWebhookEvent(eventSql,'evt_fixture',orderId)).status,'processed');

const retry=await claimWebhookEvent(eventSql,'evt_retry',orderId);
assert.equal(await failWebhookEvent(eventSql,'evt_retry','stale'),false);
assert.equal(events.get('evt_retry').status,'processing');
assert.equal(await failWebhookEvent(eventSql,'evt_retry',retry.token),true);
const second=await claimWebhookEvent(eventSql,'evt_retry',orderId);
assert.equal(second.status,'claimed');
assert.notEqual(second.token,retry.token);
assert.equal(await finishWebhookEvent(eventSql,'evt_retry',retry.token),false);
assert.equal(await finishWebhookEvent(eventSql,'evt_retry',second.token),true);
console.log('PASS: webhook binds missing session_id, keeps amount checks, and only the claim owner can finish');
