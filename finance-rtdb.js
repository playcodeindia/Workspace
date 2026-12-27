/* PlaycodeX Finance RTDB-only bridge (no Cloud Functions).
 * Shared by both static sites. Transactions protect against accidental retries,
 * NOT against a malicious authenticated browser with overly broad RTDB rules.
 * Secure production funds require strict database rules and independent reconciliation.
 */
(function (root) {
  'use strict';
  const MAX_PAYOUT = 100000;
  const money = n => {
    const value = Number(n);
    if (!Number.isFinite(value) || value < 0 || value > 1e10 || Math.abs(Math.round(value*100)-value*100) > 0.000001)
      throw new Error('Invalid rupee amount.');
    return Math.round(value * 100);
  };
  const round = cents => cents / 100;
  const accKey = x => { const s=String(x||''); if(!/^\d{10}$/.test(s)) throw new Error('Invalid customer account number.'); return s; };
  const loanKey = x => { const s=String(x||'').trim().toUpperCase(); if(!/^LN[A-Z0-9_-]{4,40}$/.test(s)) throw new Error('Enter a valid loan number.'); return s; };
  const payoutKey = x => {const s=String(x||''); if(!/^UPI[0-9a-f]{30}$/.test(s)) throw new Error('Invalid payout request.');return s;};
  function context(){
    if(!root.firebase || !root.firebase.apps.length)throw new Error('Firebase has not initialized.');
    const user=root.firebase.auth().currentUser;
    if(!user)throw new Error('Sign in with your PlaycodeX Google account first.');
    return {db:root.firebase.database(),uid:user.uid};
  }
  /* Firebase Realtime Database may initially invoke a transaction with null
     when the value exists remotely but is not cached locally.  A live value
     listener primes the cache and remains attached throughout the transaction,
     so returning undefined for an actually-missing record does not abort a
     valid loan before the server's value is available. */
  async function transactionOnExistingNode(ref, transform, notFoundMessage){
    let listener=null;
    const loaded=new Promise((resolve,reject)=>{
      listener=snapshot=>resolve(snapshot);
      ref.on('value',listener,reject);
    });
    try {
      const current=await loaded;
      if(!current.exists())throw new Error(notFoundMessage||'Record not found.');
      return await ref.transaction(transform,undefined,false);
    } finally {
      if(listener)ref.off('value',listener);
    }
  }
  async function getAccount(db,acc){
    const snap=await db.ref('users/'+accKey(acc)).once('value');
    if(!snap.exists())throw new Error('PlaycodeX customer account not found.');
    return snap.val()||{};
  }
  async function requireAdmin(c){
    const {db,uid}=c;
    const [allow,ctx] = await Promise.all([
      db.ref('adminAuthUids/'+uid).once('value'),
      Promise.resolve(c.accountNo ? getAccount(db,c.accountNo) : null)
    ]);
    if(allow.val()===true)return uid;
    if(ctx && ctx.googleUid===uid && String(ctx.role||'').toLowerCase()==='admin')return uid;
    throw new Error('Admin access denied: this Google account is not an authorized PlaycodeX administrator.');
  }
  async function requireOwner(c,acc){
    const record=await getAccount(c.db,acc);
    if(String(record.googleUid||'')!==c.uid)throw new Error('This Firebase login does not own the customer account.');
    return record;
  }
  async function readLoan(db,id){
    const snap=await db.ref('loans/'+loanKey(id)).once('value');
    if(!snap.exists())throw new Error('Loan number not found.');
    const l=snap.val()||{};
    if(l.loanId && String(l.loanId).toUpperCase()!==id)throw new Error('Loan number mismatch.');
    accKey(l.accNo);if(money(l.amount)<1)throw new Error('Loan amount is invalid.');
    return {...l,loanId:id};
  }
  function notify(acc,id,title,message,iconType){
    return ['userNotifications/'+acc+'/'+id,{ id,audience:'all',targetAccNo:acc,senderLabel:'PlaycodeX Finance',
      title,message,iconType:iconType||'transaction',read:false,createdAt:new Date().toISOString()}];
  }
  function transaction(loan,balanceAfter){
    return {transactionId:'TXLOAN_'+loan.loanId,accNo:String(loan.accNo),type:'loan_credit',loanId:loan.loanId,
      amount:round(money(loan.amount)),description:'Loan disbursed to PlaycodeX wallet · '+loan.loanId,
      loanType:loan.type||'Personal',tenure:Number(loan.tenure)||0,emi:Number(loan.emi)||0,
      interestRate:Number(loan.interestRate)||0,processingFee:Number(loan.processingFee)||0,
      date:new Date().toISOString(),balanceAfter,referenceId:loan.loanId,status:'Completed',source:'PlaycodeX Finance'};
  }
  /* One customer sub-tree transaction updates balance + durable idempotency marker together.
     If a later ledger write fails, running the same request again recovers it safely. */
  async function moveWallet(db,acc,op,delta,meta){
    acc=accKey(acc);
    const ref=db.ref('users/'+acc);
    let reason='';
    const result=await transactionOnExistingNode(ref,user=>{
      if(!user || typeof user!=='object'){reason='Customer account no longer exists.';return;}
      const ops=user.financeWalletOps||{};
      if(ops[op])return;
      const old=Number(user.balance||0);
      if(!Number.isFinite(old) || old<0){reason='Current wallet balance is invalid.';return;}
      const base=money(old);const after=base+delta;
      if(!Number.isSafeInteger(after) || after<0){reason=delta<0?'Insufficient available balance.':'Invalid balance result.';return;}
      return {...user,balance:round(after), financeWalletOps:{...ops,[op]:{
        amount:round(delta),balanceAfter:round(after),at:Date.now(),...meta}}};
    },'Customer account not found.');
    const final=result.snapshot&&result.snapshot.val();
    const marker=final?.financeWalletOps?.[op];
    if(!marker)throw new Error(reason || 'Wallet operation was rejected by Firebase. Check your database permissions.');
    if(money(Math.abs(marker.amount))!==Math.abs(delta) || Math.sign(Number(marker.amount))!==Math.sign(delta))
      throw new Error('Operation token conflict; wallet was not credited again.');
    return {balanceAfter:Number(marker.balanceAfter),alreadyApplied:!result.committed};
  }
  async function lockLoan(c,id,mode){
    let reason='';
    const result=await transactionOnExistingNode(c.db.ref('loans/'+id),l=>{
      if(!l){reason='Loan not found.';return;}
      const status=String(l.status||'');
      if(mode==='approve' && status!=='Pending'){reason='Only pending loans can be approved.';return;}
      if(mode==='reconcile' && !['Approved','Completed','Settled'].includes(status)){reason='Only previously approved loans can be reconciled.';return;}
      if(l.walletCreditStatus==='credited'){reason='Loan has already been credited.';return;}
      const lock=l.financeProcessing;
      if(lock && lock.uid!==c.uid && (Date.now()-Number(lock.at||0))<90000){reason='Another administrator is processing this loan.';return;}
      return {...l,financeProcessing:{uid:c.uid,action:mode,at:Date.now()}};
    },'Loan number not found.');
    if(!result.committed)throw new Error(reason||'Loan operation was not accepted.');
    return {...result.snapshot.val(),loanId:id};
  }
  async function loanCreditStatus(c,id){
    const loan=await readLoan(c.db,id), acc=accKey(loan.accNo);
    const [m,t]=await Promise.all([
      c.db.ref('users/'+acc+'/financeWalletOps/loan_'+id).once('value'),
      c.db.ref('transactions/TXLOAN_'+id).once('value')]);
    const marker=m.val(),tx=t.val();
    const recorded=!!marker && !!tx;
    return {loanId:id,account:acc,status:loan.status,amount:Number(loan.amount),tenure:Number(loan.tenure||0),
      emi:Number(loan.emi||0),interestRate:Number(loan.interestRate||0),processingFee:Number(loan.processingFee||0),
      recorded,partial:Boolean(marker)!==Boolean(tx),transactionId:tx?.transactionId||null,
      creditStatus:recorded?'Wallet credit recorded':marker?'Wallet marker exists but transaction entry is missing':tx?'Transaction entry exists but wallet marker is missing':'No recorded wallet credit found',
      eligibleToCredit:!marker && !tx && ['Approved','Completed','Settled'].includes(loan.status),source:'rtdb'};
  }
  async function creditLoan(c,id,historical){
    await requireAdmin(c);
    const original=await readLoan(c.db,id),acc=accKey(original.accNo);
    await getAccount(c.db,acc);
    const status=await loanCreditStatus(c,id);
    if(status.recorded)return {loanId:id,status:'credited',amount:Number(original.amount),
      alreadyCredited:true,transactionId:status.transactionId};
    if(status.partial){
      // A previous operation may have credited the wallet but failed before recording ledger.
      // A marker only is recoverable. A transaction without a marker requires manual review.
      if(!historical && status.transactionId)throw new Error('Existing ledger transaction has no wallet marker. Manual review required.');
      if(status.transactionId)throw new Error('Loan transaction exists without wallet credit marker. Review previous payments before attempting credit.');
    }
    if(historical ? !['Approved','Completed','Settled'].includes(original.status) : original.status!=='Pending')
      throw new Error(historical?'This loan is not previously approved.':'This loan is not pending.');
    const locked=await lockLoan(c,id,historical?'reconcile':'approve');
    const user=await getAccount(c.db,acc);
    if(original.uid && user.googleUid && original.uid!==user.googleUid)
      throw new Error('Loan owner does not match the linked PlaycodeX account.');
    const moved=await moveWallet(c.db,acc,'loan_'+id,money(locked.amount),{kind:'loan',loanId:id});
    const tx=transaction(locked,moved.balanceAfter),date=new Date().toISOString();
    const [np,nv]=notify(acc,'NTFLOAN_'+id,'Loan amount added to wallet',
      `Loan ${id}: ₹${Number(locked.amount).toFixed(2)} added to your PlaycodeX wallet. Tenure ${locked.tenure} months · Estimated EMI ₹${Number(locked.emi||0).toFixed(2)} · Interest ${locked.interestRate}% p.a. · Processing fee ₹${Number(locked.processingFee||0).toFixed(2)}.`, 'success');
    const updates={
      ['loans/'+id+'/status']:historical?locked.status:'Approved',
      ['loans/'+id+'/isActive']:historical?Boolean(locked.isActive):true,
      ['loans/'+id+'/approvedDate']:locked.approvedDate||date,
      ['loans/'+id+'/walletCreditStatus']:'credited',
      ['loans/'+id+'/walletCreditTransactionId']:tx.transactionId,
      ['loans/'+id+'/walletCreditedAt']:date,
      ['loans/'+id+'/financeProcessing']:null,
      ['transactions/'+tx.transactionId]:tx,[np]:nv};
    await c.db.ref().update(updates);
    return {loanId:id,status:'credited',amount:tx.amount,alreadyCredited:moved.alreadyApplied,
      balanceAfter:moved.balanceAfter,transactionId:tx.transactionId};
  }
  async function rejectLoan(c,id){
    await requireAdmin(c);
    let reason='';
    const result=await transactionOnExistingNode(c.db.ref('loans/'+id),l=>{
      if(!l || l.status!=='Pending'){reason='Only pending loans can be rejected.';return;}
      if(l.financeWalletOps || l.walletCreditStatus==='credited' || l.financeProcessing){reason='This loan is already being processed.';return;}
      return {...l,status:'Rejected',isActive:false,decisionDate:new Date().toISOString()};
    },'Loan number not found.');
    if(!result.committed)throw new Error(reason||'Unable to reject loan.');
    const loan=result.snapshot.val(),acc=accKey(loan.accNo);
    const [np,nv]=notify(acc,'NTFLOANREJECT_'+id,'Loan application declined',
      `Loan ${id} for ₹${Number(loan.amount).toFixed(2)}, tenure ${loan.tenure} months, was declined. No loan funds were credited.`,'warning');
    await c.db.ref(np).set(nv);
    return {loanId:id,status:'Rejected'};
  }
  async function submitPayout(c,p){
    const acc=accKey(p.accountNo);
    await requireOwner(c,acc);
    const amountCents=money(p.amount);
    if(amountCents<100 || amountCents>MAX_PAYOUT*100)throw new Error('Amount must be ₹1–₹1,00,000.');
    const upi=String(p.upiId||'').trim().toLowerCase();
    if(!/^[a-z0-9][a-z0-9._-]{1,}@[a-z0-9][a-z0-9.-]{1,}$/i.test(upi))throw new Error('Enter a valid UPI ID.');
    const key=String(p.requestKey||'');
    if(!/^[0-9a-f]{30,64}$/.test(key))throw new Error('Invalid payout request token.');
    const id='UPI'+key.slice(0,30);
    const old=(await c.db.ref('upiPayoutRequests/'+id).once('value')).val();
    if(old){
      if(old.accNo!==acc||old.upiId!==upi||money(old.amount)!==amountCents)throw new Error('Request ID already used.');
      return {requestId:id,status:old.status,amount:Number(old.amount),alreadyRequested:true};
    }
    const moved=await moveWallet(c.db,acc,'payout_'+id,-amountCents,{kind:'payout',requestId:id});
    const date=new Date().toISOString(),amount=round(amountCents);
    const request={id,accNo:acc,userUid:c.uid,upiId:upi,amount,status:'Pending',createdAt:date,
      estimatedReviewBy:new Date(Date.now()+86400000).toISOString(),
      note:'Wallet funds reserved; external UPI transfer is not automatic.',transactionId:'TXUPI_'+id};
    const tx={transactionId:'TXUPI_'+id,accNo:acc,type:'upi_payout',amount,description:`UPI payout requested · ${upi} · awaiting admin processing`,date,
      upiId:upi,payoutId:id,balanceAfter:moved.balanceAfter,status:'Pending'};
    const [np,nv]=notify(acc,'NTFUPI_'+id,'UPI payout request received',
      `Request ${id} for ₹${amount.toFixed(2)} to ${upi} received. Funds reserved; transfer requires external approval. Processing target: 24 hours, not guaranteed.`, 'transaction');
    await c.db.ref().update({['upiPayoutRequests/'+id]:request,['transactions/'+tx.transactionId]:tx,[np]:nv});
    return {requestId:id,status:'Pending',amount,balanceAfter:moved.balanceAfter};
  }
  async function listPayouts(c){
    await requireAdmin(c);
    const s=await c.db.ref('upiPayoutRequests').limitToLast(150).once('value');
    const rows=[];s.forEach(ch=>{rows.push({id:ch.key,...ch.val()});});
    return {requests:rows.reverse()};
  }
  async function finalizePayout(c,p){
    await requireAdmin(c);
    const id=payoutKey(p.requestId),action=String(p.action||'');
    if(!['paid','failed'].includes(action))throw new Error('Invalid payout action.');
    const utr=String(p.externalUtr||'').trim();
    if(action==='paid' && !/^[A-Za-z0-9-]{8,40}$/.test(utr))throw new Error('Enter an externally verified UPI/bank reference.');
    const ref=c.db.ref('upiPayoutRequests/'+id),oldSnap=await ref.once('value');
    if(!oldSnap.exists())throw new Error('Payout request not found.');
    const before=oldSnap.val(),acc=accKey(before.accNo);
    if((action==='paid' && before.status==='Paid')||(action==='failed' && before.status==='Failed'))return {requestId:id,status:before.status,alreadyFinal:true};
    let reason='';
    const lock=await transactionOnExistingNode(ref,v=>{
      if(!v){reason='Payout request not found.';return;}
      if(v.status==='Processing' && v.processing?.uid===c.uid && v.processing?.action===action)return v;
      if(v.status!=='Pending'){reason='Payout is already being reviewed.';return;}
      return {...v,status:'Processing',processing:{uid:c.uid,action,at:Date.now()}};
    },'Payout request not found.');
    if(!lock.committed)throw new Error(reason||'Payout request is no longer pending.');
    const date=new Date().toISOString(),base='upiPayoutRequests/'+id;
    if(action==='paid'){
      const [np,nv]=notify(acc,'NTFUPIPAID_'+id,'UPI payout recorded',
        `Payout ${id}: ₹${Number(before.amount).toFixed(2)} to ${before.upiId} marked paid after external bank confirmation. Reference ${utr}. Verify receipt in your bank statement.`, 'success');
      await c.db.ref().update({[base+'/status']:'Paid',[base+'/externalUtr']:utr,[base+'/reviewedBy']:c.uid,
        [base+'/reviewedAt']:date,[base+'/processing']:null,['transactions/TXUPI_'+id+'/status']:'Paid',
        ['transactions/TXUPI_'+id+'/referenceId']:utr,[np]:nv});
      return {requestId:id,status:'Paid',externalUtr:utr};
    }
    const moved=await moveWallet(c.db,acc,'refund_'+id,money(before.amount),{kind:'payout_refund',requestId:id});
    const [np,nv]=notify(acc,'NTFUPIREFUND_'+id,'UPI payout cancelled and refunded',
      `Payout ${id} could not be completed. ₹${Number(before.amount).toFixed(2)} returned to your PlaycodeX wallet.`, 'warning');
    await c.db.ref().update({[base+'/status']:'Failed',[base+'/reviewedBy']:c.uid,[base+'/reviewedAt']:date,[base+'/processing']:null,
      ['transactions/TXUPI_'+id+'/status']:'Failed',
      ['transactions/TXUPIREFUND_'+id]:{transactionId:'TXUPIREFUND_'+id,accNo:acc,type:'upi_refund',amount:Number(before.amount),
        payoutId:id,date,balanceAfter:moved.balanceAfter,status:'Completed',description:'UPI payout refund · '+id},[np]:nv});
    return {requestId:id,status:'Failed',refunded:Number(before.amount)};
  }
  async function call(name,payload={},opts={}){
    const c={...context(),...opts};
    // The UID must always come from the Firebase session, never caller input.
    c.uid=root.firebase.auth().currentUser.uid;
    switch(name){
      case 'financeApproveAndCredit':return creditLoan(c,loanKey(payload.loanId),false);
      case 'financeReconcileOldLoan':
        if(payload.confirmLegacyCredit!==true)throw new Error('Confirm the older loan has not already received a payment.');
        return creditLoan(c,loanKey(payload.loanId),true);
      case 'financeDeclineLoan':return rejectLoan(c,loanKey(payload.loanId));
      case 'financeCheckLoanCredit':await requireAdmin(c);return loanCreditStatus(c,loanKey(payload.loanId));
      case 'financeRequestUpiPayout':return submitPayout(c,payload);
      case 'financeListUpiPayouts':return listPayouts(c);
      case 'financeSetUpiPayoutState':return finalizePayout(c,payload);
      case 'financeHealthCheck':await requireAdmin(c);return {connected:true,provider:'Realtime Database',cloudFunctions:false};
      default:throw new Error('Unknown PlaycodeX Finance operation.');
    }
  }
  root.FinanceRTDB={call, version:'5.1.0',mode:'realtime-database-only'};
})(typeof window==='undefined'?globalThis:window);
