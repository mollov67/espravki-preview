import {timingSafeEqual} from 'node:crypto';
import {liveDb} from '../lib/live-storage.js';
import {purgeCompleted} from '../lib/retention.js';
import {purgeSecureReports} from '../lib/secure-delivery.js';
export async function handler(req,env=process.env,deps={liveDb,purgeCompleted,purgeSecureReports}){
 const response=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}});
 if(req.method!=='GET')return response({error:'Method not allowed'},405);
 // Preview builds and unapproved production are never allowed to mutate data.
 if(env.VERCEL_ENV!=='production'||env.ESPRAVKI_RETENTION_READY!=='true')return response({error:'Disabled'},503);
 const secret=env.CRON_SECRET||'',header=req.headers.get('authorization')||'';
 if(!/^[A-Za-z0-9_-]{32,128}$/.test(secret))return response({error:'Disabled'},503);
 const a=Buffer.from(header),b=Buffer.from('Bearer '+secret);
 if(a.length!==b.length||!timingSafeEqual(a,b))return response({error:'Unauthorized'},401);
 try{const sql=await deps.liveDb(env);return response({...await deps.purgeCompleted(sql),...await deps.purgeSecureReports(sql)},200)}catch{return response({error:'Retry required'},503)}
}
export default {async fetch(req){return handler(req)}};
