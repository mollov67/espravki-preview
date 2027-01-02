import Stripe from 'stripe';
import {totpConfigured} from './live-totp.js';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const CATALOG=Object.freeze({
 regional:Object.freeze({name:'Справка за лице / фирма — избрана област',amount:500}),
 national:Object.freeze({name:'Справка за лице / фирма — всички области',amount:500}),
 property:Object.freeze({name:'Справка за имот',amount:2000})
});
export const validOrderAmount=(service,amount)=>Object.hasOwn(CATALOG,service)&&(amount===CATALOG[service].amount||(service==='national'&&amount===900));
export const ORIGIN='https://www.espravki.bg';
export const PURPOSE='espravki_live_v1';
export function isolatedDatabase(live,test){
 try{
  const a=new URL(live),b=new URL(test);
  const host=u=>u.hostname.toLowerCase().replace(/-pooler(?=\.)/,'');
  return ['postgres:','postgresql:'].includes(a.protocol)&&['postgres:','postgresql:'].includes(b.protocol)&&host(a)!==host(b)&&a.searchParams.get('sslmode')==='require';
 }catch{return false;}
}
export function liveConfiguration(env=process.env){
 const checks={
  production:env.VERCEL_ENV==='production',
  enabled:env.ESPRAVKI_LIVE_ENABLED==='true',
  stripe:/^rk_live_[A-Za-z0-9]+$/.test(env.STRIPE_LIVE_KEY||''),
  webhook:/^whsec_[A-Za-z0-9]+$/.test(env.STRIPE_LIVE_WEBHOOK_SECRET||''),
  database:isolatedDatabase(env.ESPRAVKI_LIVE_DATABASE_URL,env.DATABASE_URL),
  email:!!env.ESPRAVKI_LIVE_RESEND_API_KEY,
  dataKey:/^[a-f0-9]{64}$/i.test(env.ESPRAVKI_LIVE_DATA_KEY||''),
  adminReady:env.ESPRAVKI_LIVE_ADMIN_READY==='true'&&/^[a-zA-Z0-9_-]{32,128}$/.test(env.ESPRAVKI_LIVE_ADMIN_TOKEN_V2||''),
  totpReady:totpConfigured(env),
  privacyReady:env.ESPRAVKI_LIVE_PRIVACY_READY==='true',
  accountingReady:env.ESPRAVKI_LIVE_ACCOUNTING_READY==='true'
 };
 return {ready:Object.values(checks).every(Boolean),checks};
}
function liveStripe(env){if(env.VERCEL_ENV!=='production'||!/^rk_live_[A-Za-z0-9]+$/.test(env.STRIPE_LIVE_KEY||''))throw Error('Live Stripe configuration incomplete');return new Stripe(env.STRIPE_LIVE_KEY,{apiVersion:'2026-11-18.endive'});}
export function sessionParams(order){
 if(!UUID.test(order?.id||'')||!Object.hasOwn(CATALOG,order?.service)||typeof order?.email!=='string'||order.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.email)||order.start!==true||order.ack!==true||order.consentVersion!=='live-v1')throw Error('Invalid internal order');
 const p=CATALOG[order.service];
 return {mode:'payment',customer_email:order.email,line_items:[{price_data:{currency:'eur',unit_amount:order.service==='national'&&order.amount===900?900:p.amount,product_data:{name:p.name}},quantity:1}],adaptive_pricing:{enabled:false},success_url:ORIGIN+'/?session_id={CHECKOUT_SESSION_ID}',cancel_url:ORIGIN+'/?cancelled=1',integration_identifier:'espravki-live-pqnvkczm',metadata:{purpose:PURPOSE,order_id:order.id}};
}
export async function createLiveSession(order,env=process.env,clientFactory=liveStripe){
 if(!liveConfiguration(env).ready)throw Error('Live payment configuration incomplete');
 const session=await clientFactory(env).checkout.sessions.create(sessionParams(order),{idempotencyKey:PURPOSE+'-'+order.id});
 if(session.livemode!==true||!/^cs_live_[A-Za-z0-9]+$/.test(session.id||'')||!session.url)throw Error('Unexpected non-live session');
 const url=new URL(session.url);
 if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com')throw Error('Unexpected checkout URL');
 return {id:session.id,url:url.href};
}
export function eventResult(event){
 if(event?.livemode!==true||!/^evt_[A-Za-z0-9]+$/.test(event?.id||''))return null;
 const s=event.data?.object;
 if(s?.livemode!==true||s.metadata?.purpose!==PURPOSE||!UUID.test(s.metadata.order_id||'')||!/^cs_live_[A-Za-z0-9]+$/.test(s.id||'')||s.currency!=='eur'||!Number.isSafeInteger(s.amount_total)||s.amount_total<=0)return null;
 const state=['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)&&s.payment_status==='paid'?'paid':event.type==='checkout.session.async_payment_failed'?'failed':null;
 return state?{eventId:event.id,orderId:s.metadata.order_id,sessionId:s.id,amount:s.amount_total,currency:s.currency,state}:null;
}
export function matchesOrder(result,order){
 return !!result&&!!order&&result.orderId===order.id&&result.sessionId===order.sessionId&&validOrderAmount(order.service,order.amount)&&result.amount===order.amount&&(!result.currency||result.currency==='eur');
}
export function verifyLiveWebhook(raw,signature,env=process.env,clientFactory=liveStripe){
 const c=liveConfiguration(env).checks;
 if(!c.production||!c.stripe||!c.webhook)throw Error('Live webhook configuration incomplete');
 return eventResult(clientFactory(env).webhooks.constructEvent(raw,signature,env.STRIPE_LIVE_WEBHOOK_SECRET));
}

