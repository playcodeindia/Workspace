/**
 * PlaycodeX shared financial bridge — callable Cloud Functions.
 * Deploy ONCE to the shared Firebase project used by Finance and Workspace.
 * Never bundle service account credentials into web assets.
 * IMPORTANT: Production requires hardened RTDB rules. Old `auth != null` writes bypass client authorization.
 */
'use strict';
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const crypto = require('node:crypto');
initializeApp();
const db = getDatabase();
const OPT = { region: 'asia-south1', maxInstances: 10, timeoutSeconds: 60 };
const ADMIN_PATH = 'adminAuthUids';
const MAX_PAYOUT_RUPEES = 100000;
function err(code, message) { throw new HttpsError(code, message); }
function accountNumber(raw) { const v = String(raw || ''); if (!/^\d{10}$/.test(v)) err('invalid-argument', 'Invalid customer account.'); return v; }
function loanKey(raw) { const v = String(raw || '').trim(); if (!/^LN[A-Za-z0-9_-]{4,40}$/.test(v)) err('invalid-argument', 'Enter a valid loan number.'); return v; }
function moneyCents(raw) { const n = Number(raw); if(!Number.isFinite(n)||n<0 || Math.round(n*100)!==n*100 && Math.abs(Math.round(n*100)-n*100)>1e-6) err('invalid-argument', 'Invalid amount.'); return Math.round(n*100); }
function rupees(cents) { return cents / 100; }
function vpa(raw) { const v=String(raw||'').trim().toLowerCase(); if(v.length<5||v.length>100||!/^[a-z0-9][a-z0-9._-]{1,}@[a-z0-9][a-z0-9.-]{1,}$/i.test(v)) err('invalid-argument','Enter a valid UPI ID.'); return v; }
async function requireUser(req) { if (!req.auth || !req.auth.uid) err('unauthenticated','Please sign in using your linked Google account.'); return req.auth.uid; }
async function requireAdmin(req) {
 const uid = await requireUser(req);
 const snap=await db.ref(`${ADMIN_PATH}/${uid}`).get();
 if(snap.val() !== true) err('permission-denied','Your Firebase UID is not in the secure admin allowlist.');
 return uid;
}
async function linkedAccount(uid, acc) {
 const snap = await db.ref(`users/${acc}`).get();
 if(!snap.exists()) err('not-found','Customer account does not exist.');
 const user = snap.val() || {};
 if(user.googleUid !== uid) err('permission-denied','Sign in with the Google account linked to your PlaycodeX account.');
 return user;
}
function notification(acc, id, title, message, iconType='transaction') {
 return [`userNotifications/${acc}/${id}`, {
  id, audience:'all', targetAccNo:acc, senderLabel:'PlaycodeX Finance', title, message, iconType,
  read:false, createdAt:new Date().toISOString()
 }];
}
function patchTransactionFields(loan, balanceAfter) {
 return {
  transactionId:`TXLOAN_${loan.loanId}`, accNo:String(loan.accNo), type:'loan_credit', loanId:loan.loanId,
  amount:rupees(moneyCents(loan.amount)), description:`Loan disbursed to PlaycodeX wallet · ${loan.loanId}`,
  loanType:loan.type || 'Personal', tenure:Number(loan.tenure)||0, emi:Number(loan.emi)||0,
  interestRate:Number(loan.interestRate)||0, processingFee:Number(loan.processingFee)||0,
  date:new Date().toISOString(), balanceAfter, referenceId:loan.loanId, status:'Completed',
  source:'PlaycodeX Finance'
 };
}
/** Atomic move of wallet balance and persistent operation marker at users/account.
 * Retried call returns the original marker, never reapplies the same operation.
 */
async function walletMove(acc, opId, deltaCents, extra={}) {
 const ref=db.ref(`users/${accountNumber(acc)}`);
 let rejected='';
 const result=await ref.transaction(user=>{
  if(!user || typeof user!=='object') { rejected='Account not found.'; return; }
  const current=Number(user.balance || 0);
  if(!Number.isFinite(current)||current<0) { rejected='Invalid current balance.'; return; }
  const ops=user.financeWalletOps || {};
  if(ops[opId]) return; // transaction abort; call below reads existing marker
  const before=moneyCents(current);
  if(before+deltaCents<0) { rejected='Insufficient available wallet balance.'; return; }
  const after=before+deltaCents;
  if(!Number.isSafeInteger(after)) { rejected='Wallet amount out of range.'; return; }
  const next={...user, balance:rupees(after), financeWalletOps:{...ops,[opId]:{amount:rupees(deltaCents),balanceAfter:rupees(after),at:Date.now(),...extra}}};
  return next;
 },undefined,false);
 const marker=result.snapshot?.val()?.financeWalletOps?.[opId];
 if(!marker) err('failed-precondition',rejected||'Unable to apply wallet transaction.');
 if(Number(marker.amount)!==rupees(deltaCents)) err('failed-precondition','Wallet operation ID conflict.');
 return { balanceAfter:Number(marker.balanceAfter), alreadyApplied:!result.committed };
}
async function loanRecord(id) {
 const snap=await db.ref(`loans/${id}`).get();
 if(!snap.exists()) err('not-found','Loan number not found.');
 const l=snap.val() || {};
 if(String(l.loanId || id)!==id) err('failed-precondition','Loan ID mismatch.');
 accountNumber(l.accNo);
 const cents=moneyCents(l.amount);
 if(cents<=0) err('failed-precondition','Loan amount is invalid.');
 return {...l, loanId:id};
}
async function loanState(id, proposed, adminUid) {
 let denied='';
 const result=await db.ref(`loans/${id}`).transaction(l=>{
  if(!l){denied='Loan not found.';return;}
  if(proposed==='approve'){
   if(l.status==='Approved' && l.walletCreditStatus==='credited') return;
   if(l.status!=='Pending'){denied='Only pending loans can be approved here.';return;}
  } else if(proposed==='reconcile') {
   if(!['Approved','Completed','Settled'].includes(l.status)){denied='Only previously approved loans can be reconciled.';return;}
   if(l.walletCreditStatus==='credited')return;
  } else if(proposed==='reject') {
   if(l.status!=='Pending'){denied='Only pending loans can be declined.';return;}
  }
  if(l.financeProcessing && l.financeProcessing.uid!==adminUid){denied='Another admin is reviewing this loan.';return;}
  return {...l,financeProcessing:{uid:adminUid,action:proposed,at:Date.now()}};
 },undefined,false);
 if(!result.committed && denied)err('failed-precondition',denied);
 return result.snapshot.val();
}
async function creditLoan(id, req, historical=false) {
 const uid=await requireAdmin(req);
 const original=await loanRecord(id);
 if(original.walletCreditStatus==='credited') {
  const marker=(await db.ref(`users/${original.accNo}/financeWalletOps/loan_${id}`).get()).val();
  return {loanId:id, status:'credited', alreadyCredited:true,balanceAfter:marker?.balanceAfter??null};
 }
 if(historical ? !['Approved','Completed','Settled'].includes(original.status) : original.status!=='Pending') {
  err('failed-precondition',historical?'Loan was not previously approved.':'Loan is not pending.');
 }
 const locked=await loanState(id,historical?'reconcile':'approve',uid);
 if(locked.walletCreditStatus==='credited')return {loanId:id,status:'credited',alreadyCredited:true};
 const acc=accountNumber(locked.accNo);
 // Force existence and ownership binding. Approval without a linked owner is blocked.
 const user=(await db.ref(`users/${acc}`).get()).val();
 if(!user || !user.googleUid || (locked.uid && user.googleUid!==locked.uid)) err('failed-precondition','Loan account does not match a linked PlaycodeX user.');
 const move=await walletMove(acc,`loan_${id}`,moneyCents(locked.amount),{kind:'loan',loanId:id});
 const now=new Date().toISOString();
 const finalStatus=historical?locked.status:'Approved';
 const trans=patchTransactionFields(locked,move.balanceAfter);
 const [np,nv]=notification(acc,`NTFLOAN_${id}`,'Loan amount credited',
  `Loan ${id} approved: ₹${Number(locked.amount).toFixed(2)} credited to your PlaycodeX wallet. `+
  `Tenure ${locked.tenure} months · Estimated EMI ₹${Number(locked.emi||0).toFixed(2)} · `+
  `Interest ${locked.interestRate}% p.a. · Processing fee ₹${Number(locked.processingFee||0).toFixed(2)}.`, 'success');
 await db.ref().update({
  [`loans/${id}/status`]:finalStatus,
  [`loans/${id}/isActive`]:finalStatus==='Approved',
  [`loans/${id}/approvedDate`]:locked.approvedDate || now,
  [`loans/${id}/walletCreditStatus`]:'credited',
  [`loans/${id}/walletCreditTransactionId`]:trans.transactionId,
  [`loans/${id}/walletCreditedAt`]:now,
  [`loans/${id}/financeProcessing`]:null,
  [`transactions/${trans.transactionId}`]:trans,
  [np]:nv
 });
 return {loanId:id, status:'credited', amount:trans.amount,alreadyCredited:move.alreadyApplied,balanceAfter:move.balanceAfter,transactionId:trans.transactionId};
}
// Non-financial connectivity diagnostic; never modifies a customer balance.
exports.financeHealthCheck = onCall(OPT, async req=>{
 const uid=await requireUser(req);
 const [adminSnap, loanSnap]=await Promise.all([
  db.ref(`${ADMIN_PATH}/${uid}`).get(),db.ref('loans').limitToFirst(1).get()
 ]);
 return {deployed:true,region:'asia-south1',adminAuthorized:adminSnap.val()===true,loansReadable:true};
});
exports.financeApproveAndCredit = onCall(OPT, async req=>creditLoan(loanKey(req.data?.loanId),req,false));
exports.financeReconcileOldLoan = onCall(OPT, async req=>{
 if(req.data?.confirmLegacyCredit!==true)err('invalid-argument','Explicit legacy-loan confirmation required.');
 return creditLoan(loanKey(req.data?.loanId),req,true);
});
exports.financeDeclineLoan = onCall(OPT, async req=>{
 const uid=await requireAdmin(req); const id=loanKey(req.data?.loanId);
 await loanRecord(id);
 const locked=await loanState(id,'reject',uid);
 if(locked.status!=='Pending')err('failed-precondition','Loan is not pending.');
 const acc=accountNumber(locked.accNo);
 const [np,nv]=notification(acc,`NTFLOANREJECT_${id}`,'Loan application declined',
  `Loan ${id} was declined. Amount ₹${Number(locked.amount).toFixed(2)}, tenure ${locked.tenure} months. No funds were credited.`, 'warning');
 await db.ref().update({[`loans/${id}/status`]:'Rejected',[`loans/${id}/isActive`]:false,[`loans/${id}/financeProcessing`]:null,[np]:nv});
 return {loanId:id,status:'Rejected'};
});
exports.financeCheckLoanCredit = onCall(OPT,async req=>{
 await requireAdmin(req);const id=loanKey(req.data?.loanId);const loan=await loanRecord(id);
 const acc=accountNumber(loan.accNo);
 const [marker,tx]=await Promise.all([db.ref(`users/${acc}/financeWalletOps/loan_${id}`).get(),db.ref(`transactions/TXLOAN_${id}`).get()]);
 const recorded=!!marker.val() && !!tx.val();
 return {loanId:id,account:acc,status:loan.status,amount:Number(loan.amount),tenure:Number(loan.tenure||0),emi:Number(loan.emi||0),
  interestRate:Number(loan.interestRate||0),processingFee:Number(loan.processingFee||0),recorded,
  transactionId:tx.val()?.transactionId||null,creditStatus:recorded?'Wallet credit found':'No verified PlaycodeX wallet credit found',
  eligibleToCredit:!recorded&&['Approved','Completed','Settled'].includes(loan.status)};
});
exports.financeListLegacyLoans = onCall(OPT,async req=>{
 await requireAdmin(req);
 const cursor=String(req.data?.cursor||'');
 if(cursor && !/^LN[A-Za-z0-9_-]{4,40}$/.test(cursor))err('invalid-argument','Invalid page cursor.');
 const snap=await db.ref('loans').orderByKey().startAt(cursor || '').limitToFirst(151).get();
 const entries=[];
 snap.forEach(ch=>{if(ch.key!==cursor)entries.push({key:ch.key,value:ch.val()||{}});});
 const batch=entries.slice(0,100);
 const rows=batch.filter(e=>/^LN[A-Za-z0-9_-]{4,40}$/.test(e.key) &&
  ['Approved','Completed','Settled'].includes(e.value.status) && e.value.walletCreditStatus!=='credited')
  .map(e=>({loanId:e.key,accNo:String(e.value.accNo||''),amount:Number(e.value.amount||0),status:e.value.status}));
 return {loans:rows,nextCursor:entries.length>100 ? batch[batch.length-1].key : null,
  note:'Review each older loan before crediting; historical payments may predate this ledger.'};
});

exports.financeRequestUpiPayout = onCall(OPT,async req=>{
 const uid=await requireUser(req);const acc=accountNumber(req.data?.accountNo);await linkedAccount(uid,acc);
 const amountCents=moneyCents(req.data?.amount);
 if(amountCents<100||amountCents>MAX_PAYOUT_RUPEES*100)err('invalid-argument','Amount must be between ₹1 and ₹1,00,000.');
 const upi=vpa(req.data?.upiId);
 const clientKey=String(req.data?.requestKey||'');
 if(!/^[A-Za-z0-9_-]{20,64}$/.test(clientKey))err('invalid-argument','Invalid payout request token.');
 const id='UPI'+crypto.createHash('sha256').update(uid+'|'+clientKey).digest('hex').slice(0,30);
 const existing=(await db.ref(`upiPayoutRequests/${id}`).get()).val();
 if(existing && (existing.accNo!==acc || existing.upiId!==upi || moneyCents(existing.amount)!==amountCents))err('already-exists','Request token is already used.');
 if(existing) return {requestId:id,status:existing.status,amount:Number(existing.amount),alreadyRequested:true};
 const move=await walletMove(acc,`payout_${id}`,-amountCents,{kind:'payout',requestId:id});
 const date=new Date().toISOString();
 const request={id,accNo:acc,userUid:uid,upiId:upi,amount:rupees(amountCents),status:existing?.status||'Pending',
  createdAt:existing?.createdAt||date,estimatedReviewBy:existing?.estimatedReviewBy||new Date(Date.now()+24*3600e3).toISOString(),
  note:'Wallet debited / funds reserved. UPI transfer requires an external payout confirmation.',transactionId:`TXUPI_${id}`};
 const tx={transactionId:`TXUPI_${id}`,accNo:acc,type:'upi_payout',amount:rupees(amountCents),
  description:`UPI payout requested · ${upi} · awaiting admin processing`,date:request.createdAt,
  upiId:upi,payoutId:id,balanceAfter:move.balanceAfter,status:request.status};
 const [np,nv]=notification(acc,`NTFUPI_${id}`,'UPI payout request received',
   `Request ${id} for ₹${request.amount.toFixed(2)} to ${upi} received. Wallet funds are reserved. `+
   'Processing target: 24 hours; settlement is not guaranteed until externally confirmed.');
 await db.ref().update({[`upiPayoutRequests/${id}`]:{...existing,...request},[`transactions/${tx.transactionId}`]:{...tx,status:request.status},[np]:nv});
 return {requestId:id,status:request.status,balanceAfter:move.balanceAfter,amount:request.amount};
});
exports.financeListUpiPayouts = onCall(OPT,async req=>{
 await requireAdmin(req);
 const snap=await db.ref('upiPayoutRequests').limitToLast(150).get();const list=[];
 snap.forEach(s=>{const v=s.val()||{};list.push({id:s.key,accNo:v.accNo,upiId:v.upiId,amount:Number(v.amount||0),status:v.status,
  createdAt:v.createdAt,externalUtr:v.externalUtr||null});});
 return {requests:list.reverse()};
});
exports.financeSetUpiPayoutState = onCall(OPT,async req=>{
 const uid=await requireAdmin(req);const id=String(req.data?.requestId||'');
 if(!/^UPI[0-9a-f]{30}$/.test(id))err('invalid-argument','Invalid payout request ID.');
 const action=String(req.data?.action||'');
 if(!['paid','failed'].includes(action))err('invalid-argument','Invalid payout action.');
 const utr=String(req.data?.externalUtr||'').trim();
 if(action==='paid' && !/^[A-Za-z0-9-]{8,40}$/.test(utr))err('invalid-argument','Enter the externally verified UPI/bank transaction reference.');
 const ref=db.ref(`upiPayoutRequests/${id}`);
 const snap=await ref.get();if(!snap.exists())err('not-found','Payout request not found.');
 const payout=snap.val();const acc=accountNumber(payout.accNo);
 if(payout.status==='Paid'&&action==='paid')return {requestId:id,status:'Paid',alreadyFinal:true};
 if(payout.status==='Failed'&&action==='failed')return {requestId:id,status:'Failed',alreadyFinal:true};
 if(payout.status!=='Pending')err('failed-precondition','This payout has already been finalized.');
 // Claim one finalization path: prevents simultaneous Paid and Refunded processing.
 let lockError='';
 const lock=await ref.transaction(v=>{
  if(!v){lockError='Payout not found.';return;}
  if(v.status==='Processing' && v.processing?.uid===uid && v.processing?.action===action) return v;
  if(v.status!=='Pending'){lockError='Payout is already being processed.';return;}
  return {...v,status:'Processing',processing:{uid,action,at:Date.now()}};
 },undefined,false);
 if(!lock.committed && lockError)err('failed-precondition',lockError);
 if(action==='paid'){
  const [np,nv]=notification(acc,`NTFUPIPAID_${id}`,'UPI payout marked paid',
   `Payout ${id} for ₹${Number(payout.amount).toFixed(2)} to ${payout.upiId} was manually marked paid. `+
   `Bank reference ${utr}. Check your UPI/bank statement to confirm receipt.`, 'success');
  await db.ref().update({[`upiPayoutRequests/${id}/status`]:'Paid',
   [`upiPayoutRequests/${id}/processing`]:null,
   [`upiPayoutRequests/${id}/externalUtr`]:utr,[`upiPayoutRequests/${id}/reviewedBy`]:uid,
   [`upiPayoutRequests/${id}/reviewedAt`]:new Date().toISOString(),
   [`transactions/TXUPI_${id}/status`]:'Paid',
   [`transactions/TXUPI_${id}/referenceId`]:utr,[np]:nv});
  return {requestId:id,status:'Paid',externalUtr:utr};
 }
 const move=await walletMove(acc,`refund_${id}`,moneyCents(payout.amount),{kind:'payout_refund',requestId:id});
 const date=new Date().toISOString();
 const [np,nv]=notification(acc,`NTFUPIREFUND_${id}`,'UPI payout cancelled and refunded',
  `Payout ${id} could not be completed. ₹${Number(payout.amount).toFixed(2)} returned to your PlaycodeX wallet.`, 'warning');
 await db.ref().update({[`upiPayoutRequests/${id}/status`]:'Failed',
  [`upiPayoutRequests/${id}/processing`]:null,
  [`upiPayoutRequests/${id}/reviewedBy`]:uid,[`upiPayoutRequests/${id}/reviewedAt`]:date,
  [`transactions/TXUPI_${id}/status`]:'Failed',
  [`transactions/TXUPIREFUND_${id}`]:{transactionId:`TXUPIREFUND_${id}`,accNo:acc,type:'upi_refund',amount:Number(payout.amount),
   payoutId:id,date,balanceAfter:move.balanceAfter,status:'Completed',description:`UPI payout refund · ${id}`},[np]:nv});
 return {requestId:id,status:'Failed',refunded:Number(payout.amount)};
});
