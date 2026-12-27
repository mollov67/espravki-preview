import {liveConfiguration,verifyLiveWebhook} from './live-payment.js';
import {liveDb,updatePayment,notifyPaid,claimWebhookEvent,finishWebhookEvent,failWebhookEvent,missingSchema} from './live-storage.js';
export async function handleLiveWebhook(req,env=process.env,deps={liveDb,verifyLiveWebhook,updatePayment,notifyPaid,claimWebhookEvent,finishWebhookEvent,failWebhookEvent}){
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
 let sql,claimed=false;
 const claim=deps.claimWebhookEvent||claimWebhookEvent,finish=deps.finishWebhookEvent||finishWebhookEvent,fail=deps.failWebhookEvent||failWebhookEvent;
 try{
  sql=await deps.liveDb(env);
  if(result.eventId){
   const state=await claim(sql,result.eventId,result.orderId);
   if(state==='processed')return response({received:true});
   if(state!=='claimed')return response({error:'Retry required'},503);
   claimed=true;
  }
  if(!await deps.updatePayment(sql,result)){
   if(claimed)await fail(sql,result.eventId);
   return response({error:'Order mismatch'},409);
  }
  if(result.state==='paid'&&!await deps.notifyPaid(sql,result.orderId,env)){
   if(claimed)await fail(sql,result.eventId);
   return response({error:'Retry required'},503);
  }
  if(claimed)await finish(sql,result.eventId);
  return response({received:true});
 }catch(err){
  if(claimed&&sql)try{await fail(sql,result.eventId)}catch{}
  if(missingSchema(err))return response({error:'Retry required'},503);
  return response({error:'Retry required'},503);
 }
}
