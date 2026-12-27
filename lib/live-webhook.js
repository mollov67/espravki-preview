import {liveConfiguration,verifyLiveWebhook} from './live-payment.js';
import {liveDb,updatePayment,notifyPaid,webhookEventSeen,rememberWebhookEvent} from './live-storage.js';
export async function handleLiveWebhook(req,env=process.env,deps={liveDb,verifyLiveWebhook,updatePayment,notifyPaid,webhookEventSeen,rememberWebhookEvent}){
 const response=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 if(req.method!=='POST')return response({error:'Method not allowed'},405);
 const c=liveConfiguration(env).checks;
 // A checkout pause must not prevent processing payments already in flight.
 if(!c.production||!c.stripe||!c.webhook||!c.database||!c.email||!c.dataKey)return response({error:'Not configured'},503);
 const signature=req.headers.get('stripe-signature');
 if(!signature)return response({error:'Invalid signature'},400);
 let result;
 try{
  const raw=await req.text();
  if(Buffer.byteLength(raw)>1048576)return response({error:'Too large'},413);
  result=deps.verifyLiveWebhook(raw,signature,env);
 }catch{return response({error:'Invalid signature'},400);}
 if(!result)return response({received:true});
 try{
  const sql=await deps.liveDb(env);
  const seen=deps.webhookEventSeen||webhookEventSeen,remember=deps.rememberWebhookEvent||rememberWebhookEvent;
  if(result.eventId&&await seen(sql,result.eventId))return response({received:true});
  if(!await deps.updatePayment(sql,result))return response({error:'Order mismatch'},409);
  if(result.state==='paid')await deps.notifyPaid(sql,result.orderId,env);
  if(result.eventId)await remember(sql,result.eventId,result.orderId);
  return response({received:true});
 }catch{return response({error:'Retry required'},503);}
}
