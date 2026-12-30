import assert from 'node:assert/strict';
import {handler} from '../api/live-order.js';

const env={VERCEL_ENV:'production',ESPRAVKI_LIVE_ENABLED:'false',STRIPE_LIVE_KEY:'rk_live_FakeFixture',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_FakeFixture',ESPRAVKI_LIVE_DATABASE_URL:'postgresql://live:live@ep-live.region.neon.tech/live?sslmode=require',DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test?sslmode=require',ESPRAVKI_LIVE_RESEND_API_KEY:'fake-resend',ESPRAVKI_LIVE_DATA_KEY:'a'.repeat(64),ESPRAVKI_LIVE_ADMIN_READY:'true',ESPRAVKI_LIVE_ADMIN_TOKEN_V2:'a'.repeat(48),ESPRAVKI_LIVE_PRIVACY_READY:'true',ESPRAVKI_LIVE_ACCOUNTING_READY:'true'};
let opened=0;
const deps={liveDb:async()=>{opened++;throw Error('db should not open')},checkRateLimit:async()=>{opened++;throw Error('rate limit should not run')}};

const health=await handler(new Request('https://www.espravki.bg/api/live-order?action=health'),env,deps);
assert.equal(health.status,200);
assert.deepEqual(await health.json(),{ready:false});
assert.equal(opened,0);

const checkout=await handler(new Request('https://www.espravki.bg/api/live-order?action=checkout',{method:'POST',headers:{origin:'https://www.espravki.bg','Content-Type':'application/json'},body:JSON.stringify({service:'regional'})}),env,deps);
assert.equal(checkout.status,503);
assert.equal((await checkout.json()).error,'Онлайн плащанията още не са активни.');
assert.equal(opened,0);
console.log('PASS: production health and disabled checkout do not open the database');
