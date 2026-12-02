/* Pure mutation helpers for the admin-only RTDB transaction. No Cloud Functions. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./cashback-policy'):root.PlaycodeCashback);if(typeof module==='object'&&module.exports)module.exports=api;else root.PlaycodeRTDB=api;})(typeof globalThis!=='undefined'?globalThis:this,function(policy){
'use strict';
const money=n=>{if(typeof n!=='number'||!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>0.00001)throw new Error('Invalid stored wallet amount.');return Math.round(n*100);};
function mutate(root,{action,orderId,redeemCode,adminAcc,uid,date}){
 if(!root||!root.users)throw new Error('Database unavailable.');
 const admin=root.users[adminAcc];
 if(!uid||!admin||admin.googleUid!==uid||String(admin.role).toLowerCase()!=='admin')throw new Error('Administrator authorization required.');
 if(!['complete','manual','refund'].includes(action)||typeof orderId!=='string'||!/^ORD[A-Za-z0-9_-]{1,125}$/.test(orderId))throw new Error('Invalid order request.');
 const o=root.orders?.[orderId],u=o&&root.users[o.accNo];if(!o||!u)throw new Error('Order or account not found.');
 const p=policy.calculate(o.amount),balance=money(u.balance??0),cb=money(u.cashbackBalance??0),id='CB'+orderId,rf='RF'+orderId;
 root.transactions=root.transactions||{};
 if(o.cashbackTransactionId||root.transactions[id])throw new Error('Cashback already issued for this order.');
 if(action==='refund'){
  if(o.status!=='Pending'||root.transactions[rf])throw new Error('Only pending orders can be refunded once.');
  const used=money(o.cashbackUsed??0),paid=money(o.payableAmount??p.orderAmount);
  if(paid+used!==money(p.orderAmount))throw new Error('Order payment breakdown is inconsistent. Check the ledger.');
  u.balance=(balance+paid)/100;u.cashbackBalance=(cb+used)/100;o.status='Cancelled';o.cancelledAt=date;
  root.transactions[rf]={transactionId:rf,accNo:o.accNo,type:'refund',amount:paid/100,description:'Order refund',date,balanceAfter:u.balance,referenceId:orderId,cashbackRestored:used/100,cashbackBalanceAfter:u.cashbackBalance};
  return {amount:paid/100,cashbackRestored:used/100,transactionId:rf};
 }
 if(action==='complete'&&o.status!=='Pending')throw new Error('Only pending orders can be completed.');
 if(action==='manual'&&o.status!=='Completed')throw new Error('Only completed orders qualify for cashback.');
 if(action==='complete'){
  if(typeof redeemCode!=='string'||!redeemCode.trim()||redeemCode.length>256)throw new Error('Enter a valid redeem code.');
  o.status='Completed';o.redeemCode=redeemCode.trim();o.completedAt=date;
 }
 u.cashbackBalance=(cb+money(p.amount))/100;o.cashbackTransactionId=id;o.cashbackIssuedAt=date;
 root.transactions[id]={transactionId:id,accNo:o.accNo,type:'cashback',amount:p.amount,description:'PlaycodeX Cashback',date,balanceAfter:balance/100,cashbackBalanceAfter:u.cashbackBalance,referenceId:orderId,cashback:p,source:action==='complete'?'automatic':'manual'};
 return {amount:p.amount,transactionId:id};
}
// Keep the root listener attached while running the transaction. Firebase may
// initially supply null even when remote data exists. Returning undefined would
// abort immediately. Never substitute a previously read snapshot for null.
async function run(ref,request,isAuthorized=()=>true){
 let listener, timer, rejectRead, listenerError;
 try{
  const initial=await new Promise((resolve,reject)=>{
   rejectRead=reject;
   timer=setTimeout(()=>reject(new Error('Database connection timed out. Check your internet and try again.')),15000);
   listener=snapshot=>resolve(snapshot);
   ref.on('value',listener,error=>{listenerError=error;reject(error);});
  });
  clearTimeout(timer);
  if(!initial.exists()||!initial.val()?.users)throw new Error('Database has no account records. Check your Firebase project.');
  if(listenerError)throw listenerError;
  let result=null,reason='Order could not be changed.';
  const tx=await ref.transaction(root=>{
   result=null;
   if(!isAuthorized()){reason='Admin session changed. Sign in again.';return undefined;}
   if(root==null){reason='Database data has not loaded.';return null;}
   try{
    const next=JSON.parse(JSON.stringify(root));
    result=mutate(next,request);
    return next;
   }catch(e){reason=e.message;return undefined;}
  },undefined,false);
  if(!tx.committed||!result)throw new Error(reason);
  return result;
 }finally{
  clearTimeout(timer);
  if(listener)ref.off('value',listener);
 }
}
return {mutate,run};
});
