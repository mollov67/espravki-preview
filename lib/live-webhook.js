import {liveConfiguration,verifyLiveWebhook} from './live-payment.js';
import {liveDb,updatePayment,notifyPaid,claimWebhookEvent,touchWebhookEvent,finishWebhookEvent,failWebhookEvent,missingSchema} from './live-storage.js';
const HEARTBEAT_MS=30000;
function claimState(value){
 if(value==='processed'||value==='busy'||value==='claimed')return {status:value,token:null};
 if(value&&typeof value==='object')return {status:value.status,token:value.token||null};
 return {status:'busy',token:null};
}
export async function handleLiveWebhook(req,env=process.env,deps={liveDb,verifyLiveWebhook,updatePayment,notifyPaid,claimWebhookEvent,touchWebhookEvent,finishWebhookEvent,failWebhookEvent}){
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
 let sql,claimed=false,claimToken=null,heartbeat=0,lost=false;
 const claim=deps.claimWebhookEvent||claimWebhookEvent,touch=deps.touchWebhookEvent||touchWebhookEvent,finish=deps.finishWebhookEvent||finishWebhookEvent,fail=deps.failWebhookEvent||failWebhookEvent;
 const stopHeartbeat=()=>{if(heartbeat){clearInterval(heartbeat);heartbeat=0;}};
 const stillOwner=async()=>{
  if(!claimed)return true;
  if(lost)return false;
  try{
   const ok=await touch(sql,result.eventId,claimToken);
   if(!ok)lost=true;
   return ok;
  }catch{lost=true;return false;}
 };
 const failIfOwner=async()=>{
  if(!claimed||!sql||lost)return;
  try{if(await stillOwner())await fail(sql,result.eventId,claimToken)}catch{}
 };
 try{
  sql=await deps.liveDb(env);
  if(result.eventId){
   const state=claimState(await claim(sql,result.eventId,result.orderId));
   if(state.status==='processed')return response({received:true});
   if(state.status!=='claimed'||!state.token)return response({error:'Retry required'},503);
   claimed=true;claimToken=state.token;
   heartbeat=setInterval(()=>{touch(sql,result.eventId,claimToken).then(ok=>{if(!ok)lost=true}).catch(()=>{lost=true})},deps.heartbeatMs||HEARTBEAT_MS);
   if(typeof heartbeat.unref==='function')heartbeat.unref();
  }
  if(!await stillOwner())return response({error:'Retry required'},503);
  if(!await deps.updatePayment(sql,result)){
   if(!await stillOwner())return response({error:'Retry required'},503);
   await failIfOwner();
   return response({error:'Retry required'},503);
  }
  if(!await stillOwner())return response({error:'Retry required'},503);
  if(result.state==='paid'&&!await deps.notifyPaid(sql,result.orderId,env)){
   if(!await stillOwner())return response({error:'Retry required'},503);
   await failIfOwner();
   return response({error:'Retry required'},503);
  }
  if(!await stillOwner())return response({error:'Retry required'},503);
  if(claimed&&!await finish(sql,result.eventId,claimToken))return response({error:'Retry required'},503);
  return response({received:true});
 }catch(err){
  await failIfOwner();
  if(missingSchema(err))return response({error:'Retry required'},503);
  return response({error:'Retry required'},503);
 }finally{stopHeartbeat();}
}
