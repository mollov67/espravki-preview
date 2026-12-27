import assert from 'node:assert/strict';
import {consumeAdminTotp,matchTotp,totpCode,totpConfigured,totpCounter} from '../lib/live-totp.js';

const secret='JBSWY3DPEHPK3PXP';
const now=1_700_000_000_000;
assert.equal(totpConfigured({ESPRAVKI_LIVE_ADMIN_TOTP_READY:'true',ESPRAVKI_LIVE_ADMIN_TOTP_SECRET:secret}),true);
assert.equal(totpConfigured({ESPRAVKI_LIVE_ADMIN_TOTP_READY:'false',ESPRAVKI_LIVE_ADMIN_TOTP_SECRET:secret}),false);
assert.equal(totpConfigured({ESPRAVKI_LIVE_ADMIN_TOTP_READY:'true',ESPRAVKI_LIVE_ADMIN_TOTP_SECRET:'short'}),false);
const code=totpCode(secret,now);
assert.equal(/^\d{6}$/.test(code),true);
assert.equal(matchTotp(secret,code,now),totpCounter(now));
assert.equal(matchTotp(secret,'000000',now),null);
assert.equal(matchTotp(secret,totpCode(secret,now-30000),now),totpCounter(now)-1);

let last=null;
async function sql(strings,...values){
 const text=strings.join('?');
 if(text.includes('INSERT INTO espravki_live_admin_totp')){
  const counter=Number(values[0]);
  if(last!=null&&!(last<counter))return [];
  last=counter;
  return [{last_counter:counter}];
 }
 throw Error('unexpected query: '+text);
}
assert.equal(await consumeAdminTotp(sql,secret,code,now),true);
assert.equal(await consumeAdminTotp(sql,secret,code,now),false);
assert.equal(await consumeAdminTotp(sql,secret,totpCode(secret,now+30000),now+30000),true);
console.log('PASS: TOTP verification rejects reuse and unconfigured secrets');
