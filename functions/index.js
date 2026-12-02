'use strict';
const {onCall,HttpsError}=require('firebase-functions/v2/https');
const {initializeApp}=require('firebase-admin/app');
const {getDatabase}=require('firebase-admin/database');
const {calculate}=require('./cashback-policy');
initializeApp();
const round=n=>Math.round(n*100)/100;
exports.manageCodeCashback=onCall({region:'us-central1'},async request=>{
  if(!request.auth || request.auth.token.playcodeAdmin!==true)throw new HttpsError('permission-denied','A verified PlaycodeX administrator is required.');
  const {action,orderId,redeemCode}=request.data||{};
  if(!['complete','manual','refund'].includes(action)||typeof orderId!=='string'||!/^ORD[A-Za-z0-9_-]+$/.test(orderId)||orderId.length>128)throw new HttpsError('invalid-argument','Invalid order request.');
  if(action==='complete'&&(typeof redeemCode!=='string'||!redeemCode.trim()||redeemCode.length>256))throw new HttpsError('invalid-argument','Enter a valid redeem code.');
  const date=new Date().toISOString(), id='CB'+orderId, refundId='RF'+orderId;
  let reason='Order could not be changed.', result;
  const rootRef=getDatabase().ref();
  await rootRef.once('value');
  const tx=await rootRef.transaction(root=>{
    result=null;reason='Order could not be changed.';
    const o=root?.orders?.[orderId];const u=o&&root?.users?.[o.accNo];
    if(!o||!u){reason='Order or account not found.';return;}
    if(!Object.values(root.users).some(x=>x&&x.googleUid===request.auth.uid&&String(x.role).toLowerCase()==='admin')){reason='Admin account is not authorized.';return;}
    const balance=Number(u.balance);if(!Number.isFinite(balance)||balance<0){reason='Invalid wallet balance.';return;}
    const existing=root.transactions?.[id];
    if(o.cashbackTransactionId||existing){reason='Cashback already issued for this order.';return;}
    if(action==='refund'){
      if(o.status!=='Pending'||root.transactions?.[refundId]){reason='Only pending orders can be refunded.';return;}
      let policy;try{policy=calculate(o.amount);}catch(e){reason=e.message;return;}
      u.balance=round(balance+policy.orderAmount);o.status='Cancelled';o.cancelledAt=date;
      root.transactions=root.transactions||{};root.transactions[refundId]={transactionId:refundId,accNo:o.accNo,type:'refund',amount:policy.orderAmount,description:'Order refund',date,balanceAfter:u.balance,referenceId:orderId};result={amount:policy.orderAmount,transactionId:refundId};return root;
    }
    if(action==='complete'&&o.status!=='Pending'){reason='Only pending orders can be completed.';return;}
    if(action==='manual'&&o.status!=='Completed'){reason='Only completed orders qualify for cashback.';return;}
    let policy;try{policy=calculate(o.amount);}catch(e){reason=e.message;return;}
    if(action==='complete'){o.status='Completed';o.redeemCode=redeemCode.trim();o.completedAt=date;}
    u.balance=round(balance+policy.amount);o.cashbackTransactionId=id;o.cashbackIssuedAt=date;
    root.transactions=root.transactions||{};root.transactions[id]={transactionId:id,accNo:o.accNo,type:'cashback',amount:policy.amount,description:'PlaycodeX Cashback',date,balanceAfter:u.balance,referenceId:orderId,cashback:policy,source:action==='complete'?'automatic':'manual'};
    result={amount:policy.amount,transactionId:id};return root;
  },undefined,false);
  if(!tx.committed)throw new HttpsError('failed-precondition',reason);
  return result;
});
