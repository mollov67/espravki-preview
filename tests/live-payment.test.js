import assert from 'node:assert/strict';
import {liveConfiguration,sessionParams,createLiveSession,eventResult,matchesOrder,verifyLiveWebhook} from '../lib/live-payment.js';
const env={VERCEL_ENV:'production',ESPRAVKI_LIVE_ENABLED:'true',STRIPE_LIVE_KEY:'rk_live_'+'FakeFixture',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_'+'FakeFixture',ESPRAVKI_LIVE_DATABASE_URL:'postgresql://live:live@ep-live.region.neon.tech/live?sslmode=require',DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test?sslmode=require',ESPRAVKI_LIVE_RESEND_API_KEY:'fake-resend',ESPRAVKI_LIVE_DATA_KEY:'a'.repeat(64),ESPRAVKI_LIVE_ADMIN_READY:'true',ESPRAVKI_LIVE_ADMIN_TOKEN_V2:'a'.repeat(48),ESPRAVKI_LIVE_ADMIN_TOTP_READY:'true',ESPRAVKI_LIVE_ADMIN_TOTP_SECRET:'JBSWY3DPEHPK3PXP',ESPRAVKI_LIVE_PRIVACY_READY:'true',ESPRAVKI_LIVE_ACCOUNTING_READY:'true'};
const order={id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',service:'regional',email:'test@example.invalid',start:true,ack:true,consentVersion:'live-v1',amount:500,sessionId:'cs_live_FakeFixture'};
const session={id:order.sessionId,livemode:true,url:'https://checkout.stripe.com/c/pay/fake'};
let calls=0;
const factory=()=>({checkout:{sessions:{create:async()=>{calls++;return session}}}});
assert.equal(liveConfiguration(env).ready,true);
for(const [k,v] of [['VERCEL_ENV','preview'],['ESPRAVKI_LIVE_ENABLED','false'],['STRIPE_LIVE_KEY','rk_test_FakeFixture'],['ESPRAVKI_LIVE_DATABASE_URL',env.DATABASE_URL],['ESPRAVKI_LIVE_DATABASE_URL','fake-live-db'],['ESPRAVKI_LIVE_DATABASE_URL',env.ESPRAVKI_LIVE_DATABASE_URL.replace('require','disable')],['ESPRAVKI_LIVE_ADMIN_READY','false'],['ESPRAVKI_LIVE_ADMIN_TOKEN_V2','a'.repeat(200)],['ESPRAVKI_LIVE_ADMIN_TOKEN_V2','short'],['ESPRAVKI_LIVE_ADMIN_TOTP_READY','false'],['ESPRAVKI_LIVE_ADMIN_TOTP_SECRET',''],['ESPRAVKI_LIVE_PRIVACY_READY','false'],['ESPRAVKI_LIVE_ACCOUNTING_READY','false']]){
 const bad={...env,[k]:v};assert.equal(liveConfiguration(bad).ready,false);await assert.rejects(createLiveSession(order,bad,factory));
}
assert.equal(calls,0);
const p=sessionParams({...order,amount:1});assert.equal(p.line_items[0].price_data.unit_amount,500);assert.equal(p.success_url.startsWith('https://www.espravki.bg/'),true);assert.equal(p.cancel_url.startsWith('https://www.espravki.bg/'),true);assert.deepEqual(Object.keys(p.metadata).sort(),['order_id','purpose']);assert.throws(()=>sessionParams({...order,ack:false}));
assert.equal((await createLiveSession(order,env,factory)).id,session.id);assert.equal(calls,1);
await assert.rejects(createLiveSession(order,env,()=>({checkout:{sessions:{create:async()=>({...session,livemode:false})}}})));
assert.equal(sessionParams({...order,service:'national',amount:500}).line_items[0].price_data.unit_amount,500);
assert.equal(sessionParams({...order,service:'national',amount:900}).line_items[0].price_data.unit_amount,900);
const event={id:'evt_fixture',livemode:true,type:'checkout.session.completed',data:{object:{livemode:true,id:session.id,metadata:p.metadata,currency:'eur',amount_total:500,payment_status:'paid'}}};
assert.equal(matchesOrder(eventResult(event),order),true);
assert.equal(matchesOrder(eventResult(event),{...order,sessionId:'cs_live_Other'}),false);
assert.equal(eventResult({...event,livemode:false}),null);
assert.equal(eventResult({...event,id:'bad'}),null);
assert.equal(eventResult({...event,data:{object:{...event.data.object,currency:'usd'}}}),null);
assert.equal(eventResult({...event,data:{object:{...event.data.object,amount_total:0}}}),null);
assert.equal(eventResult({...event,data:{object:{...event.data.object,payment_status:'unpaid'}}}),null);
assert.equal(eventResult({...event,type:'checkout.session.async_payment_failed'}).state,'failed');
assert.equal(matchesOrder({...eventResult(event),amount:900},order),false);
assert.equal(matchesOrder({...eventResult(event),amount:900},{...order,service:'national',amount:900}),true);
assert.equal(matchesOrder({...eventResult(event),amount:900},{...order,service:'national',amount:500}),false);
assert.throws(()=>verifyLiveWebhook('raw','bad',env,()=>({webhooks:{constructEvent(){throw Error('Invalid signature')}}})));
assert.equal(verifyLiveWebhook('raw','valid',env,()=>({webhooks:{constructEvent(){return event}}})).state,'paid');
console.log('PASS: production guard, test key rejection, database isolation guard, server-side prices, consent, live checkout, webhook signature and order matching');

