'use strict';
const {onCall,HttpsError}=require('firebase-functions/v2/https');
const {initializeApp}=require('firebase-admin/app');
const {getDatabase}=require('firebase-admin/database');
const {calculate}=require('./cashback-policy');
initializeApp();
const round=n=>Math.round(n*100)/100;
const userCashbackBalance=(root,accNo)=>{
  const user=root?.users?.[accNo];
  const direct=Number(user?.cashbackBalance);
  if(Number.isFinite(direct)&&direct>=0)return round(direct);
  let earned=0,used=0;
  for(const tx of Object.values(root?.transactions||{})){if(tx?.accNo===accNo&&tx?.type==='cashback')earned+=Number(tx.amount||0);}
  for(const order of Object.values(root?.orders||{})){if(order?.accNo===accNo)used+=Number(order.cashbackUsed||0);}
  return round(Math.max(0,earned-used));
};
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
    const cashbackBalance=userCashbackBalance(root,o.accNo);
    const existing=root.transactions?.[id];
    if(o.cashbackTransactionId||existing){reason='Cashback already issued for this order.';return;}
    if(action==='refund'){
      if(o.status!=='Pending'||root.transactions?.[refundId]){reason='Only pending orders can be refunded.';return;}
      let policy;try{policy=calculate(o.amount);}catch(e){reason=e.message;return;}
      const refundAmount=round(Number(o.payableAmount ?? policy.orderAmount));
      const cashbackRestore=round(Number(o.cashbackUsed||0));
      u.balance=round(balance+refundAmount);u.cashbackBalance=round(cashbackBalance+cashbackRestore);o.status='Cancelled';o.cancelledAt=date;
      root.transactions=root.transactions||{};root.transactions[refundId]={transactionId:refundId,accNo:o.accNo,type:'refund',amount:refundAmount,description:'Order refund',date,balanceAfter:u.balance,referenceId:orderId,cashbackRestored:cashbackRestore,cashbackBalanceAfter:u.cashbackBalance};result={amount:refundAmount,transactionId:refundId};return root;
    }
    if(action==='complete'&&o.status!=='Pending'){reason='Only pending orders can be completed.';return;}
    if(action==='manual'&&o.status!=='Completed'){reason='Only completed orders qualify for cashback.';return;}
    let policy;try{policy=calculate(o.amount);}catch(e){reason=e.message;return;}
    if(action==='complete'){o.status='Completed';o.redeemCode=redeemCode.trim();o.completedAt=date;}
    u.cashbackBalance=round(cashbackBalance+policy.amount);o.cashbackTransactionId=id;o.cashbackIssuedAt=date;
    root.transactions=root.transactions||{};root.transactions[id]={transactionId:id,accNo:o.accNo,type:'cashback',amount:policy.amount,description:'PlaycodeX Cashback',date,balanceAfter:u.balance,cashbackBalanceAfter:u.cashbackBalance,referenceId:orderId,cashback:policy,source:action==='complete'?'automatic':'manual'};
    result={amount:policy.amount,transactionId:id};return root;
  },undefined,false);
  if(!tx.committed)throw new HttpsError('failed-precondition',reason);
  return result;
});
