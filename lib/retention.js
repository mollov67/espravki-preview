// SQL invoked only by a separately authorized scheduled job after migration.
// No deletion of accounting records, Stripe references or order metadata.
export async function purgeCompleted(sql){
 const orders=await sql`UPDATE espravki_live_orders
 SET encrypted_details='PURGED',pdf_digest=NULL,report_ciphertext=NULL,report_token_hash=NULL,report_token_expires_at=NULL,purged_at=now()
 WHERE completed_at <= now()-interval '30 days' AND retention_hold=false
 AND purged_at IS NULL RETURNING id`;
 const approvals=await sql`UPDATE espravki_live_approvals SET revoked_at=now(),scope_ciphertext=NULL
 WHERE expires_at<=now() AND revoked_at IS NULL AND redeemed_at IS NULL RETURNING id`;
 return {orders:orders.length,approvals:approvals.length};
}
