// Test-mode-only bridge. Never accepts live Stripe objects or real identifiers.
// Called by the signature-verified sandbox event consumer; no live route.
import {CATALOG} from './live-payment.js';
import {salePdf,auditXml,sofiaTime} from './n18.js';
const isId=(value,prefix)=>typeof value==='string'&&new RegExp('^'+prefix+'[A-Za-z0-9]+$').test(value);
export function verifyTestCharge({session,intent,charge},order){
 if(!session||!intent||!charge||!order||session.livemode!==false||intent.livemode!==false||charge.livemode!==false||
 !isId(session.id,'cs_test_')||order.session_id!==session.id||!isId(intent.id,'pi_')||session.payment_intent!==intent.id||
 !isId(charge.id,'ch_')||intent.latest_charge!==charge.id||charge.payment_intent!==intent.id||
 session.payment_status!=='paid'||intent.status!=='succeeded'||charge.status!=='succeeded'||charge.paid!==true||charge.captured!==true||
 session.metadata?.order_id!==order.id||session.metadata?.purpose!=='espravki_test_n18'||
 !Object.hasOwn(CATALOG,order.service)||order.amount!==CATALOG[order.service].amount||
 [session.amount_total,intent.amount_received,charge.amount,charge.amount_captured].some(x=>x!==order.amount)||
 [session.currency,intent.currency,charge.currency].some(x=>x!=='eur')||charge.payment_method_details?.type!=='card'||
 !Number.isSafeInteger(charge.created)||charge.created<=0)throw Error('Unverified synthetic/test payment');
 return {chargeId:charge.id,issuedAt:new Date(charge.created*1000).toISOString()};
}
export async function issueTestReceipt(sql,order,provider,merchant){
 if(merchant.eik!=='000000000'||merchant.shopNumber!=='RF0000000')throw Error('Synthetic merchant required');
 const verified=verifyTestCharge(provider,order);
 const [n]=await sql`SELECT espravki_n18_register(${order.id},${verified.chargeId},${order.amount},${verified.issuedAt},${JSON.stringify(merchant)}::jsonb) AS number`;
 const [row]=await sql`SELECT * FROM espravki_n18_sales WHERE order_id=${order.id}`;
 if(!row||Number(n.number)!==Number(row.doc_number)||row.merchant_snapshot.eik!=='000000000')throw Error('Invalid test ledger');
 if(row.test_receipt_pdf)return Buffer.from(row.test_receipt_pdf,'base64');
 const pdf=await salePdf(row.merchant_snapshot,{number:String(row.doc_number).padStart(10,'0'),orderId:order.id,transaction:row.charge_id,service:order.service,amount:row.amount,orderedAt:order.created_at,issuedAt:row.issued_at});
 // Idempotently persist the very first bytes (PDF metadata can vary per render).
 await sql`UPDATE espravki_n18_sales SET test_receipt_pdf=${pdf.toString('base64')} WHERE order_id=${order.id} AND test_receipt_pdf IS NULL`;
 const [saved]=await sql`SELECT test_receipt_pdf FROM espravki_n18_sales WHERE order_id=${order.id}`;
 return Buffer.from(saved.test_receipt_pdf,'base64');
}
export async function monthTestAudit(sql,merchant,month,createdDate){
 if(merchant.eik!=='000000000'||merchant.shopNumber!=='RF0000000')throw Error('Synthetic merchant required');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('Invalid month');
 const rows=await sql`SELECT s.*,o.service,o.created_at FROM espravki_n18_sales s JOIN espravki_live_orders o ON o.id=s.order_id
 WHERE to_char(s.delivered_at AT TIME ZONE 'Europe/Sofia','YYYY-MM')=${month} ORDER BY s.doc_number`;
 const refunds=await sql`SELECT r.* FROM espravki_n18_refunds r
 WHERE to_char(r.refunded_at AT TIME ZONE 'Europe/Sofia','YYYY-MM')=${month} ORDER BY r.refunded_at,r.refund_id`;
 if(rows.some(r=>r.merchant_snapshot.eik!==merchant.eik||r.merchant_snapshot.shopNumber!==merchant.shopNumber))throw Error('Unexpected merchant');
 return auditXml(merchant,{month,createdDate,sales:rows.map(r=>({number:String(r.doc_number).padStart(10,'0'),orderId:r.order_id,transaction:r.charge_id,service:r.service,amount:r.amount,orderedAt:r.created_at,issuedAt:r.issued_at,deliveredAt:r.delivered_at})),refunds:refunds.map(r=>({id:r.refund_id,orderId:r.order_id,date:sofiaTime(r.refunded_at).date,amount:r.amount,status:'succeeded'}))});
}
