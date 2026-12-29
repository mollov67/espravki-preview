import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';

export const ADMIN_IDLE_SEC=15*60;
export const ADMIN_ABSOLUTE_SEC=8*60*60;
const SESSION_TOKEN=/^[A-Za-z0-9_-]{32,128}$/;
const STATIC_TOKEN=/^[a-zA-Z0-9_-]{32,128}$/;

export function hashAdminSecret(value){
 return createHash('sha256').update(String(value||''),'utf8').digest('hex');
}
export function newAdminSessionToken(){
 return randomBytes(32).toString('base64url');
}
export function bearerToken(req){
 const header=req.headers.get('authorization')||'';
 return header.startsWith('Bearer ')?header.slice(7):'';
}
export function staticAdminAuthorized(req,env=process.env){
 const expected=env.ESPRAVKI_LIVE_ADMIN_TOKEN_V2||'',presented=bearerToken(req);
 if(!STATIC_TOKEN.test(expected)||!STATIC_TOKEN.test(presented))return false;
 const a=Buffer.from(presented),b=Buffer.from(expected);
 return a.length===b.length&&timingSafeEqual(a,b);
}
const SESSION_CLEANUP_LIMIT=25;
export async function cleanupExpiredAdminSessions(sql){
 await sql`DELETE FROM espravki_live_admin_sessions WHERE id IN (
  SELECT id FROM espravki_live_admin_sessions
  WHERE expires_at < now()
  ORDER BY expires_at
  LIMIT ${SESSION_CLEANUP_LIMIT}
 )`;
}
export async function createAdminSession(sql){
 const token=newAdminSessionToken(),id=randomUUID(),tokenHash=hashAdminSecret(token);
 await sql`INSERT INTO espravki_live_admin_sessions(id, token_hash, expires_at)
  VALUES (${id}, ${tokenHash}, now() + (${ADMIN_IDLE_SEC} * interval '1 second'))`;
 try{await cleanupExpiredAdminSessions(sql)}catch{}
 return {token,expiresIn:ADMIN_IDLE_SEC};
}
export async function readAdminSession(sql,token){
 if(!SESSION_TOKEN.test(token||''))return null;
 const tokenHash=hashAdminSecret(token);
 const rows=await sql`UPDATE espravki_live_admin_sessions
  SET last_seen_at=now(),
      expires_at=LEAST(created_at + (${ADMIN_ABSOLUTE_SEC} * interval '1 second'), now() + (${ADMIN_IDLE_SEC} * interval '1 second'))
  WHERE token_hash=${tokenHash}
    AND expires_at > now()
    AND created_at > now() - (${ADMIN_ABSOLUTE_SEC} * interval '1 second')
  RETURNING id`;
 return rows[0]||null;
}
export async function revokeAdminSession(sql,token){
 if(!SESSION_TOKEN.test(token||''))return;
 const tokenHash=hashAdminSecret(token);
 await sql`UPDATE espravki_live_admin_sessions SET expires_at=now() WHERE token_hash=${tokenHash} AND expires_at > now()`;
}
