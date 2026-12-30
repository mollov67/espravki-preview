// Internal reconciliation only, not a fiscal receipt, tax return or legal XML.
// Monetary values are signed integer euro cents from verified Stripe balance
// transactions, not fee estimates or numbers supplied by a browser.
const id=/^[a-z][a-z0-9_]*_[A-Za-z0-9]+$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const validCents=n=>Number.isSafeInteger(n);
export function reconcileOrder({orderId,expectedGross,entries}){
 if(!uuid.test(orderId??'')||!validCents(expectedGross)||expectedGross<=0||!Array.isArray(entries)||!entries.length)throw Error('Missing order or payment details');
 const seen=new Set();let gross=0,fee=0,net=0,refunds=0,charges=0;
 for(const e of entries){
  if(e?.currency!=='eur'||!id.test(e.balanceTransactionId??'')||!e.balanceTransactionId.startsWith('txn_')||seen.has(e.balanceTransactionId))throw Error('Invalid or duplicate balance transaction');
  if(!['charge','refund'].includes(e.type)||!validCents(e.amount)||!validCents(e.fee)||!validCents(e.net)||e.amount-e.fee!==e.net)throw Error('Balance transaction amounts do not reconcile');
  if(e.type==='charge'){
   if(e.amount!==expectedGross||++charges!==1||e.fee<0)throw Error('Charge differs from approved price');
   gross+=e.amount;
  }else{
   if(e.amount>=0)throw Error('Invalid refund');
   refunds-=e.amount;
  }
  seen.add(e.balanceTransactionId);fee+=e.fee;net+=e.net;
  if(![gross,refunds,fee,net].every(validCents))throw Error('Amount overflow');
 }
 if(charges!==1||refunds>gross||gross-refunds-fee!==net)throw Error('Order does not reconcile');
 return {orderId,currency:'eur',gross,refunds,fee,net,transactionCount:seen.size};
}
