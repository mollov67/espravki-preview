import {createHmac} from 'node:crypto';

export const RATE_LIMITS=Object.freeze({
 health:Object.freeze({limit:60,windowSec:600}),
 checkout:Object.freeze({limit:8,windowSec:600}),
 status:Object.freeze({limit:60,windowSec:600}),
 'withdraw-link':Object.freeze({limit:6,windowSec:900}),
 'withdraw-confirm':Object.freeze({limit:12,windowSec:900}),
 admin:Object.freeze({limit:180,windowSec:600}),
 'admin-auth':Object.freeze({limit:8,windowSec:900})
});

export function clientAddress(req){
 for(const name of ['x-vercel-forwarded-for','x-real-ip','x-forwarded-for']){
  const value=req.headers.get(name);
  if(!value)continue;
  const first=value.split(',')[0].trim();
  if(first)return first.slice(0,128);
 }
 return 'unknown';
}

export function bucketKey(secret,scope,address){
 if(!/^[a-f0-9]{64}$/i.test(secret||''))throw Error('Missing rate-limit configuration');
 return createHmac('sha256',secret).update('rate-v1:'+scope+':'+address).digest('hex');
}

export async function consumeRateLimit(sql,key,limit,windowSec){
 const rows=await sql`INSERT INTO espravki_live_rate_limits (bucket_key, window_start, hit_count)
  VALUES (${key}, now(), 1)
  ON CONFLICT (bucket_key) DO UPDATE SET
   hit_count = CASE WHEN espravki_live_rate_limits.window_start <= now() - (${windowSec} * interval '1 second') THEN 1 ELSE espravki_live_rate_limits.hit_count + 1 END,
   window_start = CASE WHEN espravki_live_rate_limits.window_start <= now() - (${windowSec} * interval '1 second') THEN now() ELSE espravki_live_rate_limits.window_start END
  RETURNING hit_count`;
 const count=Number(rows[0]?.hit_count||limit+1);
 return {allowed:count<=limit,remaining:Math.max(0,limit-count),retryAfter:windowSec,count};
}

export async function checkRateLimit(req,env,scope,sql){
 const rule=RATE_LIMITS[scope];
 if(!rule)throw Error('Unknown rate-limit scope');
 const key=bucketKey(env.ESPRAVKI_LIVE_DATA_KEY,scope,clientAddress(req));
 return consumeRateLimit(sql,key,rule.limit,rule.windowSec);
}
