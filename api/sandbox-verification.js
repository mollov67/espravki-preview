// Read-only preview probe. Never creates a checkout, charge or refund, never
// reads a live credential or returns Stripe identifiers, customer data or keys.
import Stripe from 'stripe';
const validId=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'[A-Za-z0-9]+$').test(x);
const supported=new Set([500,900,2000]);
const createClient=key=>new Stripe(key,{apiVersion:'2026-12-16.endive'});
export async function handler(req,env=process.env,makeClient=createClient){
 const res=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Robots-Tag':'noindex, nofollow'}});
 if(req.method!=='GET')return res({error:'Method not allowed'},405);
 if(env.VERCEL_ENV!=='preview'||!/^([rs])k_test_[A-Za-z0-9]+$/.test(env.STRIPE_TEST_KEY||''))return res({error:'Sandbox unavailable'},503);
 try{
  const c=makeClient(env.STRIPE_TEST_KEY),page=await c.checkout.sessions.list({limit:20});
  const candidates=page.data.filter(s=>s.livemode===false&&validId(s.id,'cs_test_')&&s.mode==='payment'&&s.currency==='eur'&&supported.has(s.amount_total)&&s.payment_status==='paid'&&validId(s.payment_intent,'pi_'));
  for(const s of candidates.slice(0,5)){
   const pi=await c.paymentIntents.retrieve(s.payment_intent);
   if(pi.livemode!==false||pi.id!==s.payment_intent||pi.status!=='succeeded'||pi.amount_received!==s.amount_total||pi.currency!=='eur'||!validId(pi.latest_charge,'ch_'))continue;
   const ch=await c.charges.retrieve(pi.latest_charge);
   if(ch.livemode!==false||ch.id!==pi.latest_charge||ch.payment_intent!==pi.id||!ch.paid||!ch.captured||ch.status!=='succeeded'||ch.currency!=='eur'||ch.amount!==s.amount_total||ch.amount_captured!==s.amount_total||ch.payment_method_details?.type!=='card')continue;
   return res({sandboxReachable:true,testPaymentVerified:true,amountEUR:(s.amount_total/100).toFixed(2),currency:'EUR',checkout:true,paymentIntent:true,charge:true,readOnly:true});
  }
  return res({sandboxReachable:true,testPaymentVerified:false,readOnly:true});
 }catch(e){const kind=['StripeAuthenticationError','StripePermissionError','StripeInvalidRequestError','StripeConnectionError','StripeRateLimitError','StripeAPIError'].includes(e?.type)?e.type:'Unavailable';return res({error:'Sandbox read check failed',kind},503)}
}
export default {fetch:req=>handler(req)};
