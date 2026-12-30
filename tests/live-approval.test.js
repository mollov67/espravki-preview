import assert from 'node:assert/strict';
import {approvalDigest,normalizeVerifiedScope,issueApproval,redeemApproval,revokeApproval} from '../lib/live-approval.js';
const scope={service:'regional',region:'Ямбол',subjectType:'person',subject:'0000000000',email:'Client@example.invalid',basis:'self',identityVerified:true,scopeVerified:true};
const consents={terms:true,start:true,ack:true,authority:true};
assert.equal(normalizeVerifiedScope({...scope,identityVerified:false}),null);
assert.equal(normalizeVerifiedScope({...scope,scopeVerified:false}),null);
assert.equal(normalizeVerifiedScope({...scope,basis:'unspecified'}),null);
assert.equal(normalizeVerifiedScope({...scope,subjectType:'name'}),null);
assert.equal(normalizeVerifiedScope({...scope,region:'invalid'}),null);
assert.equal(normalizeVerifiedScope(scope).email,'client@example.invalid');
assert.equal(approvalDigest('short'),null);
const args={encrypt:(_id,x)=>JSON.stringify(x),decrypt:(_id,x)=>JSON.parse(x),secret:'synthetic-fixture'};
let saved,order,claims=0;
const sql=async (parts,...values)=>{
 const q=parts.join('?');
 if(q.includes('INSERT INTO espravki_live_approvals')){saved={id:values[0],hash:values[1],scope_ciphertext:values[2],expires_at:'2026-12-31T12:00:00Z'};return [{expires_at:saved.expires_at}]}
 if(q.includes('SELECT id,scope_ciphertext'))return saved&&!saved.used&&!saved.revoked&&!saved.expired&&values[0]===saved.hash?[saved]:[];
 if(q.includes('WITH claimed AS')){
  assert.match(q,/expires_at>now\(\)/);assert.match(q,/redeemed_at IS NULL/);assert.match(q,/INSERT INTO espravki_live_orders/);
  if(saved.used||saved.revoked||saved.expired)return [];
  saved.used=true;saved.scope_ciphertext=null;claims++;order={id:values[0],service:values[2],amount:values[3],details:JSON.parse(values[4])};return [{id:values[0]}];
 }
 if(q.includes('SET revoked_at')){if(!saved||saved.used||saved.revoked)return [];saved.revoked=true;saved.scope_ciphertext=null;return [{id:values[0]}]}
 throw Error('Unexpected SQL '+q);
};
assert.equal(await issueApproval(sql,{...scope,identityVerified:false},args),null);
const a=await issueApproval(sql,scope,args);
assert.match(a.token,/^[0-9a-f]{64}$/);
assert.equal(saved.hash,approvalDigest(a.token));
assert.notEqual(saved.hash,a.token);
const request={expectedService:'regional',approvalCode:a.token,email:'client@example.invalid',...consents};
assert.equal(await redeemApproval(sql,{...request,email:'other@example.invalid'},args),null);
assert.equal(await redeemApproval(sql,{...request,subject:'1111111111'},args),null);
assert.equal(await redeemApproval(sql,{...request,expectedService:'national'},args),null);
assert.equal(await redeemApproval(sql,{...request,terms:false},args),null);
assert.equal(await redeemApproval(sql,{...request,approvalCode:'0'.repeat(64)},args),null);
saved.expired=true;assert.equal(await redeemApproval(sql,request,args),null);saved.expired=false;
const [first,second]=await Promise.all([redeemApproval(sql,request,args),redeemApproval(sql,request,args)]);
assert.equal([first,second].filter(Boolean).length,1);assert.equal(claims,1);
assert.equal(order.amount,500);assert.equal(order.details.subject,scope.subject);assert.equal(saved.scope_ciphertext,null);
assert.equal(await redeemApproval(sql,request,args),null);
const b=await issueApproval(sql,scope,args);assert.equal(await revokeApproval(sql,b.id),true);
assert.equal(await redeemApproval(sql,{...request,approvalCode:b.token},args),null);
console.log('Approval foundation tests passed (mock SQL; isolated database integration still required).');
