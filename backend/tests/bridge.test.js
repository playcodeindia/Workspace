'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const nativeRequire = require;
const account='2315836214';
function build() {
 const data={
  adminAuthUids:{admin1:true},
  users:{[account]:{accNo:account,googleUid:'user1',fullName:'A Customer',balance:100}},
  loans:{LN1234567890:{loanId:'LN1234567890',accNo:account,uid:'user1',name:'A Customer',amount:2500,emi:230,
   tenure:12,interestRate:16,processingFee:249.75,type:'Personal',status:'Pending',appliedDate:new Date().toISOString()}}
 };
 const get=p=>p.split('/').filter(Boolean).reduce((x,k)=>x?.[k],data);
 function set(p,val){const parts=p.split('/').filter(Boolean); if(!parts.length)throw Error('no root replacement');let cur=data;for(let i=0;i<parts.length-1;i++){cur[parts[i]]??={};cur=cur[parts[i]];}if(val===null)delete cur[parts.at(-1)];else cur[parts.at(-1)]=JSON.parse(JSON.stringify(val));}
 const snap=(p,v)=>({val:()=>JSON.parse(JSON.stringify(v===undefined?get(p)??null:v)),exists:()=>get(p)!=null,key:p.split('/').at(-1),forEach:cb=>{const o=get(p)||{};for(const [key,val] of Object.entries(o)){cb({key,val:()=>val});}}});
 const ref=p=>({get:async()=>snap(p||''),transaction:async cb=>{
  const before=JSON.parse(JSON.stringify(get(p)||null));const result=cb(before);if(result===undefined)return{committed:false,snapshot:snap(p||'')};
  set(p,result);return{committed:true,snapshot:snap(p||'')};
 },update:async changes=>{for(const [k,v] of Object.entries(changes))set(k,v);},push:()=>({key:'mockPush'})});
 const api={};
 const sandbox={exports:api,require:m=>{
  if(m==='firebase-functions/v2/https') return {onCall:(_opts,fn)=>fn,HttpsError:class HttpsError extends Error{constructor(code,message){super(message);this.code=code}}};
  if(m==='firebase-admin/app') return {initializeApp:()=>{}};
  if(m==='firebase-admin/database')return {getDatabase:()=>({ref})};
  if(m==='node:crypto')return nativeRequire('node:crypto');
  throw Error(m);
 },Date,Math,Number,String,Object,RegExp,JSON,Promise,console};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','functions','index.js'),'utf8'),sandbox,{filename:'functions/index.js'});
 return {data,api};
}
const admin={auth:{uid:'admin1'},data:{loanId:'LN1234567890'}};
test('approval credits once and creates detailed transaction',async()=>{
 const {data,api}=build();
 const first=await api.financeApproveAndCredit(admin);
 assert.equal(first.status,'credited');assert.equal(data.users[account].balance,2600);
 assert.equal(data.loans.LN1234567890.walletCreditTransactionId,'TXLOAN_LN1234567890');
 assert.equal(data.transactions.TXLOAN_LN1234567890.tenure,12);
 assert.equal(data.transactions.TXLOAN_LN1234567890.emi,230);
 assert.equal(data.loans.LN1234567890.processingFee,249.75);
 assert.equal(data.loans.LN1234567890.interestRate,16);
 const again=await api.financeApproveAndCredit(admin);
 assert.equal(again.alreadyCredited,true);
 assert.equal(data.users[account].balance,2600);
});
test('payout reserves wallet once, creates pending request and records UTR only after admin',async()=>{
 const {api,data}=build();await api.financeApproveAndCredit(admin);
 const key='a'.repeat(32);
 const request={auth:{uid:'user1'},data:{accountNo:account,upiId:'demo@upi',amount:300,requestKey:key}};
 const first=await api.financeRequestUpiPayout(request);
 assert.equal(first.status,'Pending');assert.equal(data.users[account].balance,2300);
 const again=await api.financeRequestUpiPayout(request);
 assert.equal(again.alreadyRequested,true);assert.equal(data.users[account].balance,2300);
 await api.financeSetUpiPayoutState({auth:{uid:'admin1'},data:{requestId:first.requestId,action:'paid',externalUtr:'987654321001'}});
 assert.equal(data.upiPayoutRequests[first.requestId].status,'Paid');
 assert.equal(data.transactions['TXUPI_'+first.requestId].referenceId,'987654321001');
 assert.equal(data.users[account].balance,2300);
});
test('failed payout refunds exactly once and rejects overspending',async()=>{
 const {api,data}=build();
 const key='b'.repeat(32);
 const request={auth:{uid:'user1'},data:{accountNo:account,upiId:'demo@upi',amount:40,requestKey:key}};
 const p=await api.financeRequestUpiPayout(request);
 assert.equal(data.users[account].balance,60);
 await api.financeSetUpiPayoutState({auth:{uid:'admin1'},data:{requestId:p.requestId,action:'failed'}});
 assert.equal(data.users[account].balance,100);
 await api.financeSetUpiPayoutState({auth:{uid:'admin1'},data:{requestId:p.requestId,action:'failed'}});
 assert.equal(data.users[account].balance,100);
 await assert.rejects(api.financeRequestUpiPayout({auth:{uid:'user1'},data:{accountNo:account,upiId:'demo@upi',amount:200,requestKey:'c'.repeat(32)}}),/Insufficient/);
});
test('only allowlisted admin may approve or reconcile; customer must own account',async()=>{
 const {api,data}=build();
 await assert.rejects(api.financeApproveAndCredit({auth:{uid:'user1'},data:admin.data}),/allowlist/);
 await assert.rejects(api.financeRequestUpiPayout({auth:{uid:'intruder'},data:{accountNo:account,upiId:'demo@upi',amount:5,requestKey:'d'.repeat(32)}}),/linked/);
 data.loans.LN1234567890.status='Approved';
 const r=await api.financeCheckLoanCredit(admin);
 assert.equal(r.recorded,false);assert.equal(r.eligibleToCredit,true);
 await api.financeReconcileOldLoan({auth:{uid:'admin1'},data:{loanId:'LN1234567890',confirmLegacyCredit:true}});
 assert.equal(data.users[account].balance,2600);
});
