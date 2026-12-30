// Stripe Sandbox consumer. No HTTP route or production integration is enabled.
// Inject an isolated test SQL connection and a Stripe test-account client.
// Only verified event signatures and freshly retrieved provider objects qualify.
import Stripe from 'stripe';
import {issueTestReceipt,verifyTestCharge} from './test-accounting-flow.js';
const validId=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'[A-Za-z0-9]+$').test(x);
export function createSandboxClient(env=process.env){
 const key=env.ESPRAVKI_STRIPE_SANDBOX_KEY;
 if(env.VERCEL_ENV==='production'||!/^rk_test_[A-Za-z0-9]+$/.test(key||''))throw Error('Restricted sandbox key required');
 return new Stripe(key,{apiVersion:'2026-12-16.endive'});
}
export function parseSandboxEvent(raw,signature,secret,webhooks){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>1048576||!signature||typeof secret!=='string'||!secret.startsWith('whsec_'))throw Error('Invalid event envelope');
 const event=webhooks.constructEvent(raw,signature,secret);
 if(event.livemode!==false||!validId(event.id,'evt_'))throw Error('Live or invalid event');
 return event;
}
export async function consumeSandboxPayment({sql,client,raw,signature,secret,merchant}){
 if(merchant?.eik!=='000000000'||merchant?.shopNumber!=='RF0000000')throw Error('Synthetic merchant required');
 const event=parseSandboxEvent(raw,signature,secret,client.webhooks);
 if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))return {ignored:true};
 const e=event.data?.object;
 if(e?.livemode!==false||!validId(e.id,'cs_test_')||e.metadata?.purpose!=='espravki_test_n18')throw Error('Wrong sandbox event');
 if(e.payment_status!=='paid')return {ignored:true};
 const session=await client.checkout.sessions.retrieve(e.id);
 if(!validId(session.payment_intent,'pi_')||session.id!==e.id||
    session.metadata?.order_id!==e.metadata?.order_id||session.livemode!==false)throw Error('Session mismatch');
 const intent=await client.paymentIntents.retrieve(session.payment_intent);
 if(!validId(intent.latest_charge,'ch_'))throw Error('Charge missing');
 const charge=await client.charges.retrieve(intent.latest_charge);
 const [order]=await sql`SELECT * FROM espravki_live_orders WHERE session_id=${session.id}`;
 if(!order||order.id!==session.metadata.order_id||!['pending','paid'].includes(order.status))throw Error('Unknown approved order');
 const verified=verifyTestCharge({session,intent,charge},order);
 await sql`SELECT espravki_n18_test_paid(${order.id},${session.id},${verified.chargeId},${order.amount},${verified.issuedAt},${JSON.stringify(merchant)}::jsonb)`;
 const pdf=await issueTestReceipt(sql,order,{session,intent,charge},merchant);
 return {orderId:order.id,pdf};
}
export async function consumeSandboxRefund({sql,client,raw,signature,secret}){
 const event=parseSandboxEvent(raw,signature,secret,client.webhooks);
 if(!['refund.created','refund.updated'].includes(event.type))return {ignored:true};
 const e=event.data?.object;
 if(e?.livemode!==false||!validId(e.id,'re_'))throw Error('Wrong refund event');
 const refund=await client.refunds.retrieve(e.id);
 if(refund.id!==e.id||refund.livemode!==false||!validId(refund.charge,'ch_')||!validId(refund.payment_intent,'pi_')||refund.currency!=='eur'||
    !Number.isSafeInteger(refund.amount)||refund.amount<=0||!Number.isSafeInteger(refund.created)||refund.created<=0)throw Error('Invalid refund');
 if(refund.status!=='succeeded')return {ignored:true};
 const charge=await client.charges.retrieve(refund.charge);
 if(charge.id!==refund.charge||charge.livemode!==false||charge.payment_intent!==refund.payment_intent||charge.currency!=='eur'||!Number.isSafeInteger(charge.amount_refunded)||charge.amount_refunded<refund.amount)throw Error('Refund charge mismatch');
 const [sale]=await sql`SELECT * FROM espravki_n18_sales WHERE charge_id=${charge.id}`;
 if(!sale||sale.merchant_snapshot?.eik!=='000000000'||sale.merchant_snapshot?.shopNumber!=='RF0000000'||sale.amount!==charge.amount)throw Error('Unknown test sale');
 const [r]=await sql`SELECT espravki_n18_test_refund(${sale.order_id},${charge.id},${refund.id},${refund.amount},${new Date(refund.created*1000).toISOString()}) AS inserted`;
 return {orderId:sale.order_id,inserted:r.inserted};
}
