'use strict';
const assert=require('node:assert/strict');
const {run,mutate}=require('../cashback-rtdb');
const req={action:'complete',orderId:'ORDtest',redeemCode:'TEST-CODE',adminAcc:'admin',uid:'admin-uid',date:'2026-12-02T00:00:00Z'};
const fixture=()=>({users:{admin:{googleUid:'admin-uid',role:'admin'},customer:{balance:80,cashbackBalance:10}},orders:{ORDtest:{accNo:'customer',amount:30,status:'Pending',payableAmount:25,cashbackUsed:5}},transactions:{}});
const copy=x=>JSON.parse(JSON.stringify(x));
function mock(initial,{nullFirst=false,retry=false,deny=false,denyRead=false,emptyCommit=false}={}){
 let data=copy(initial),attached=false,detached=false,attempts=0;
 return {on(event,handler,onError){attached=true;if(denyRead)onError(Object.assign(new Error('Permission denied'),{code:'PERMISSION_DENIED'}));else handler({exists:()=>!!data,val:()=>copy(data)});},off(){attached=false;detached=true;},async transaction(fn){assert(attached,'listener detached before transaction');if(deny)throw Object.assign(new Error('Permission denied'),{code:'PERMISSION_DENIED'});if(nullFirst){assert.equal(fn(null),null);attempts++;if(emptyCommit)return {committed:true};}let value=fn(copy(data));attempts++;if(value===undefined)return {committed:false};if(retry){data.users.customer.cashbackBalance+=2;value=fn(copy(data));attempts++;if(value===undefined)return {committed:false};}data=value;return {committed:true};},get data(){return data;},get detached(){return detached;},get attempts(){return attempts;}};
}
(async()=>{
 let ref=mock(fixture(),{nullFirst:true,retry:true});let result=await run(ref,req);assert.equal(result.amount,3.3);assert.equal(ref.data.users.customer.cashbackBalance,15.3);assert.equal(ref.data.users.customer.balance,80);assert.equal(ref.data.orders.ORDtest.status,'Completed');assert.equal(ref.attempts,3);assert(ref.detached);assert.equal(Object.keys(ref.data.transactions).length,1);
 await assert.rejects(run(ref,req),/already issued/);assert.equal(ref.data.users.customer.cashbackBalance,15.3);
 ref=mock(fixture());result=await run(ref,{...req,action:'refund'});assert.equal(result.amount,25);assert.equal(ref.data.users.customer.balance,105);assert.equal(ref.data.users.customer.cashbackBalance,15);await assert.rejects(run(ref,{...req,action:'refund'}),/pending orders/);
 ref=mock(fixture(),{deny:true});await assert.rejects(run(ref,req),/Permission denied/);assert(ref.detached);
 ref=mock(fixture(),{denyRead:true});await assert.rejects(run(ref,req),/Permission denied/);assert(ref.detached);
 ref=mock(fixture(),{nullFirst:true,emptyCommit:true});await assert.rejects(run(ref,req),/not loaded/);assert(ref.detached);
 ref=mock(fixture());await assert.rejects(run(ref,req,()=>false),/session changed/);assert.equal(ref.data.orders.ORDtest.status,'Pending');
 let data=fixture();data.orders.ORDtest.status='Completed';ref=mock(data);await run(ref,{...req,action:'manual'});assert.equal(ref.data.users.customer.cashbackBalance,13.3);
 console.log('PASS: null retry, concurrent update, completion, duplicate rejection, split refund, read/write denial, empty commit, session change, manual credit');
})().catch(e=>{console.error(e);process.exitCode=1;});
