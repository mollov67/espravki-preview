import {createHmac,timingSafeEqual} from 'node:crypto';

const BASE32=/^[A-Z2-7]{16,64}$/;
const STEP_SEC=30;
const DIGITS=6;
const WINDOW=1;

export function normalizeTotpSecret(value){
 return String(value||'').replace(/\s+/g,'').toUpperCase();
}
export function totpConfigured(env=process.env){
 return env.ESPRAVKI_LIVE_ADMIN_TOTP_READY==='true'&&BASE32.test(normalizeTotpSecret(env.ESPRAVKI_LIVE_ADMIN_TOTP_SECRET));
}
function base32Decode(secret){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 let bits=0,value=0;
 const out=[];
 for(const ch of secret){
  const idx=alphabet.indexOf(ch);
  if(idx<0)throw Error('Invalid TOTP secret');
  value=(value<<5)|idx;
  bits+=5;
  if(bits>=8){
   out.push((value>>>(bits-8))&255);
   bits-=8;
  }
 }
 return Buffer.from(out);
}
function hotp(secret,counter){
 const buf=Buffer.alloc(8);
 buf.writeBigUInt64BE(BigInt(counter));
 const hmac=createHmac('sha1',base32Decode(secret)).update(buf).digest();
 const offset=hmac[hmac.length-1]&15;
 const bin=((hmac[offset]&127)<<24)|((hmac[offset+1]&255)<<16)|((hmac[offset+2]&255)<<8)|(hmac[offset+3]&255);
 return String(bin%10**DIGITS).padStart(DIGITS,'0');
}
export function totpCounter(now=Date.now()){
 return Math.floor(now/1000/STEP_SEC);
}
export function totpCode(secret,now=Date.now()){
 return hotp(normalizeTotpSecret(secret),totpCounter(now));
}
export function matchTotp(secret,code,now=Date.now()){
 const normalized=normalizeTotpSecret(secret),presented=String(code||'');
 if(!BASE32.test(normalized)||!/^\d{6}$/.test(presented))return null;
 const current=totpCounter(now);
 for(let offset=-WINDOW;offset<=WINDOW;offset++){
  const counter=current+offset;
  if(counter<0)continue;
  const expected=hotp(normalized,counter);
  const a=Buffer.from(presented),b=Buffer.from(expected);
  if(a.length===b.length&&timingSafeEqual(a,b))return counter;
 }
 return null;
}
export async function consumeAdminTotp(sql,secret,code,now=Date.now()){
 const counter=matchTotp(secret,code,now);
 if(counter==null)return false;
 const rows=await sql`INSERT INTO espravki_live_admin_totp(id, last_counter)
  VALUES ('admin', ${counter})
  ON CONFLICT (id) DO UPDATE SET last_counter=${counter}
  WHERE espravki_live_admin_totp.last_counter < ${counter}
  RETURNING last_counter`;
 return rows.length===1;
}
