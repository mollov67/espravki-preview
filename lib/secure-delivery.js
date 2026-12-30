import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {encryptDetails,decryptDetails} from './live-storage.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const digest=value=>createHash('sha256').update(value).digest('hex');
const validToken=t=>typeof t==='string'&&/^[a-f0-9]{64}$/.test(t);
const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)};
const validEmail=e=>typeof e==='string'&&e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const sealed=(id,bytes,key)=>encryptDetails('report:'+id,{pdf:bytes.toString('base64')},key);
export async function publishReport(sql,id,bytes,key){
 if(!uuid.test(id||'')||!Buffer.isBuffer(bytes)||bytes.length<5||bytes.length>2000000||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid report');
 const token=randomBytes(32).toString('hex'),hash=digest(token),fileHash=digest(bytes),data=sealed(id,bytes,key);
 // Only a paid order with a registered sales document, and no withdrawal or
 // hold, can release a report. A retry/reissue must be the identical file.
 const [row]=await sql`UPDATE espravki_live_orders o SET report_ciphertext=${data},
  pdf_digest=${fileHash}, report_token_hash=${hash}, report_token_expires_at=now()+interval '24 hours',
  report_available_at=COALESCE(report_available_at,now())
  WHERE id=${id} AND status='paid' AND withdrawal_requested_at IS NULL
  AND retention_hold=false AND purged_at IS NULL AND encrypted_details<>'PURGED'
  AND (completed_at IS NULL OR completed_at>now()-interval '30 days')
  AND (pdf_digest IS NULL OR pdf_digest=${fileHash})
  AND EXISTS(SELECT 1 FROM espravki_n18_sales s WHERE s.order_id=o.id)
  RETURNING report_token_expires_at`;
 return row?{token,expiresAt:row.report_token_expires_at}:null;
}
export async function downloadReport(sql,{id,token,email},key){
 if(!uuid.test(id||'')||!validToken(token)||!validEmail(email))return null;
 const h=digest(token);
 const [o]=await sql`SELECT encrypted_details,report_ciphertext,pdf_digest FROM espravki_live_orders
 WHERE id=${id} AND report_token_hash=${h} AND report_token_expires_at>now()
 AND status='paid' AND withdrawal_requested_at IS NULL AND retention_hold=false AND purged_at IS NULL AND (completed_at IS NULL OR completed_at>now()-interval '30 days')`;
 if(!o?.report_ciphertext||o.encrypted_details==='PURGED')return null;
 const expected=decryptDetails(id,o.encrypted_details,key).email;
 if(!equal(expected?.trim().toLowerCase(),email.trim().toLowerCase()))return null;
 const bytes=Buffer.from(decryptDetails('report:'+id,o.report_ciphertext,key).pdf,'base64');
 if(!equal(digest(bytes),o.pdf_digest))throw Error('Report integrity failure');
 // Consume token, record delivery and close request in ONE SQL statement.
 // Concurrent attempts cannot both claim it, and the financial record persists.
 const rows=await sql`WITH claimed AS (
  UPDATE espravki_live_orders o SET report_token_hash=NULL,report_token_expires_at=NULL,
   completed_at=COALESCE(completed_at,now()),pdf_sent_at=COALESCE(pdf_sent_at,now())
  WHERE id=${id} AND report_token_hash=${h} AND report_token_expires_at>now()
   AND pdf_digest=${o.pdf_digest} AND withdrawal_requested_at IS NULL
   AND status='paid' AND retention_hold=false AND purged_at IS NULL
   AND (completed_at IS NULL OR completed_at>now()-interval '30 days')
   AND EXISTS(SELECT 1 FROM espravki_n18_sales s WHERE s.order_id=o.id)
  RETURNING id,pdf_sent_at
 ) UPDATE espravki_n18_sales s SET delivered_at=COALESCE(s.delivered_at,c.pdf_sent_at)
 FROM claimed c WHERE s.order_id=c.id RETURNING s.order_id`;
 return rows.length===1?bytes:null;
}
export async function purgeSecureReports(sql){
 // Clear expired access tokens independently of the order's retention clock.
 const expired=await sql`UPDATE espravki_live_orders SET report_token_hash=NULL,report_token_expires_at=NULL
  WHERE report_token_expires_at<=now() AND report_token_hash IS NOT NULL RETURNING id`;
 // The general purge also clears the original scope. No ledger deletion.
 return {expiredTokens:expired.length};
}
