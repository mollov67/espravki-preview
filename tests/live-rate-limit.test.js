import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {bucketKey,clientAddress,consumeRateLimit,deriveRateLimitKey,RATE_LIMITS} from '../lib/live-rate-limit.js';
import {maskEmail,maskSubject} from '../lib/live-storage.js';

const secret='a'.repeat(64);
const req=new Request('https://www.espravki.bg/api/live-order?action=health',{headers:{'x-forwarded-for':'203.0.113.10, 10.0.0.1','x-real-ip':'198.51.100.20'}});
assert.equal(clientAddress(req),'198.51.100.20');
assert.equal(clientAddress(new Request('https://www.espravki.bg/')),'unknown');
const key=bucketKey(secret,'checkout','203.0.113.10');
assert.equal(key.length,64);
assert.notEqual(key,bucketKey(secret,'checkout','203.0.113.11'));
assert.equal(key.includes('203.0.113.10'),false);
assert.notEqual(deriveRateLimitKey(secret).toString('hex'),secret);
assert.notEqual(key,createHmac('sha256',secret).update('rate-v1:checkout:203.0.113.10').digest('hex'));
assert.throws(()=>bucketKey('short','checkout','203.0.113.10'));
assert.equal(maskEmail('fake.one@example.invalid'),'f•••@e•••');
assert.equal(maskSubject('person','0000000000'),'••••••0000');

const store=new Map();
async function sql(strings,...values){
 const text=strings.join('?');
 if(text.includes('DELETE FROM espravki_live_rate_limits'))return [];
 if(text.includes('INSERT INTO espravki_live_rate_limits')){
  const [bucket,,windowSec]=values;
  const now=Date.now();
  const row=store.get(bucket);
  if(!row||row.windowStart<=now-windowSec*1000)store.set(bucket,{windowStart:now,hitCount:1});
  else row.hitCount+=1;
  return [{hit_count:store.get(bucket).hitCount}];
 }
 throw Error('unexpected query');
}
const first=await consumeRateLimit(sql,key,2,600);
const second=await consumeRateLimit(sql,key,2,600);
const third=await consumeRateLimit(sql,key,2,600);
assert.equal(first.allowed,true);
assert.equal(second.allowed,true);
assert.equal(third.allowed,false);
assert.equal([...store.keys()][0],key);
assert.equal(JSON.stringify([...store.values()]).includes('203.0.113.10'),false);
assert.equal(RATE_LIMITS.checkout.limit>0,true);

const webhook=readFileSync(new URL('../lib/live-webhook.js',import.meta.url),'utf8')+readFileSync(new URL('../api/live-webhook.js',import.meta.url),'utf8');
assert.doesNotMatch(webhook,/rate-limit|checkRateLimit|consumeRateLimit/);
const storage=readFileSync(new URL('../lib/live-storage.js',import.meta.url),'utf8');
assert.doesNotMatch(storage,/ADD COLUMN IF NOT EXISTS request_id/);
assert.doesNotMatch(storage,/espravki_live_rate_limits/);
assert.doesNotMatch(storage,/espravki_live_webhook_events[\s\S]*CREATE TABLE/);
assert.match(readFileSync(new URL('../migrations/20261227_hardening.sql',import.meta.url),'utf8'),/CREATE TABLE IF NOT EXISTS espravki_live_webhook_events/);
assert.match(readFileSync(new URL('../migrations/20261227_sessions.sql',import.meta.url),'utf8'),/ADD COLUMN IF NOT EXISTS claim_token/);
assert.match(readFileSync(new URL('../migrations/20261227_sessions.sql',import.meta.url),'utf8'),/CREATE TABLE IF NOT EXISTS espravki_live_admin_sessions/);
assert.doesNotMatch(readFileSync(new URL('../lib/live-storage.js',import.meta.url),'utf8'),/CREATE TABLE IF NOT EXISTS espravki_live_admin_sessions/);
assert.match(readFileSync(new URL('../migrations/20261227_totp.sql',import.meta.url),'utf8'),/CREATE TABLE IF NOT EXISTS espravki_live_admin_totp/);
assert.doesNotMatch(readFileSync(new URL('../lib/live-admin.js',import.meta.url),'utf8'),/CREATE TABLE IF NOT EXISTS espravki_live_admin_totp/);
for(const file of ['../api/live-order.js','../api/live-webhook.js','../lib/live-webhook.js','../lib/live-storage.js','../lib/live-payment.js','../lib/live-rate-limit.js','../lib/live-admin.js','../lib/live-totp.js']){
 const src=readFileSync(new URL(file,import.meta.url),'utf8');
 assert.doesNotMatch(src,/console\.(log|info|warn|error|debug)/);
}
console.log('PASS: hashed rate-limit keys, no raw IP storage, webhook excluded, no server logging');
