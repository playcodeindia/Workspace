/* PlaycodeX Workspace — Finance wallet & UPI payout UI.
 * All financial mutations occur in deployed callable Cloud Functions.
 * The static website does not send money through UPI on its own.
 */
'use strict';
let financeUpiDraftKey = null;
const financeBridgeEsc = value => String(value ?? '').replace(/[&<>"']/g, s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
function financeFmt(value){return typeof formatINR==='function'?formatINR(Number(value)||0):'₹'+Number(value||0).toFixed(2)}
async function financeBridgeCall(fn, payload={}){
 if(!auth.currentUser) throw new Error('Sign in with your linked Google account to continue.');
 if(!firebase.functions) throw new Error('Finance backend is not configured. Firebase Functions SDK missing.');
 const result = await firebase.app().functions('asia-south1').httpsCallable(fn)(payload);
 return result.data || {};
}
function financeBridgeNotify(message,type='info'){
 if(typeof showAnimatedToast==='function') showAnimatedToast(message,type);
 else window.alert(message);
}
function financeNewKey(){
 if(!window.crypto?.getRandomValues) throw new Error('Secure browser randomness is unavailable.');
 const bytes=new Uint8Array(18);window.crypto.getRandomValues(bytes);
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
function financeOpenUpiWithdrawal(){
 if(!currentUser?.accNo) return financeBridgeNotify('Sign in to your PlaycodeX account first.','error');
 financeUpiDraftKey=financeNewKey();
 document.getElementById('financeUpiId').value='';
 document.getElementById('financeUpiAmount').value='';
 document.getElementById('financeUpiStatus').textContent=`Available wallet balance: ${financeFmt(currentUser.balance)}`;
 showModal('financeUpiModal');
}
async function financeSubmitUpiWithdrawal(){
 const button=document.getElementById('financeUpiSubmit');
 if(button.disabled)return;
 const upiId=String(document.getElementById('financeUpiId').value||'').trim();
 const input=String(document.getElementById('financeUpiAmount').value||'').trim();
 if(!/^\d+(?:\.\d{1,2})?$/.test(input))return financeBridgeNotify('Enter a valid rupee amount (up to two decimals).','error');
 const amount=Number(input);
 if(!Number.isFinite(amount)||amount<1||amount>100000)return financeBridgeNotify('Enter an amount between ₹1 and ₹1,00,000.','error');
 if(!/^[a-z0-9][a-z0-9._-]{1,}@[a-z0-9][a-z0-9.-]{1,}$/i.test(upiId))return financeBridgeNotify('Enter a valid UPI ID.','error');
 if(amount>Number(currentUser.balance||0))return financeBridgeNotify('Not enough balance for this payout.','error');
 button.disabled=true;button.textContent='Submitting securely…';
 try{
  const response=await financeBridgeCall('financeRequestUpiPayout',{
   accountNo:String(currentUser.accNo),amount,upiId,requestKey:financeUpiDraftKey
  });
  document.getElementById('financeUpiStatus').textContent=`Request ${response.requestId} · ${response.status} · Balance debited/reserved.`;
  financeBridgeNotify(`UPI payout ${response.status}. ${financeFmt(amount)} reserved from wallet. Processing target is 24 hours, not a payment guarantee.`,'success');
  financeUpiDraftKey=null;
  setTimeout(()=>{closeModal('financeUpiModal');if(typeof loadTransactionHistory==='function')loadTransactionHistory();},850);
 }catch(error){
  financeBridgeNotify('Payout request not completed: '+(error.message||error),'error');
 }finally{button.disabled=false;button.textContent='Request UPI payout';}
}
function financeOpenAdminUpi(){
 if(!currentAdmin||!auth.currentUser)return financeBridgeNotify('Admin authentication required.','error');
 showModal('financeUpiAdminModal'); financeRefreshAdminUpi();
}
async function financeRefreshAdminUpi(){
 const target=document.getElementById('financeAdminUpiList');target.innerHTML='<div class="finance-bridge-muted">Loading payout requests…</div>';
 try{
  const res=await financeBridgeCall('financeListUpiPayouts');const list=res.requests||[];
  if(!list.length){target.innerHTML='<p class="finance-bridge-muted">No payout requests yet.</p>';return;}
  target.innerHTML=list.map(r=>{
   const safeId=financeBridgeEsc(r.id);const st=financeBridgeEsc(r.status);
   return `<article class="finance-bridge-line">
    <div><strong>${financeFmt(r.amount)}</strong> <span class="finance-bridge-state">${st}</span></div>
    <div class="finance-bridge-muted">${financeBridgeEsc(r.accNo)} · ${financeBridgeEsc(r.upiId)}</div>
    <div class="finance-bridge-muted">${safeId} · ${financeBridgeEsc(r.createdAt||'')}</div>
    ${r.externalUtr?`<div class="finance-bridge-muted">External UTR: ${financeBridgeEsc(r.externalUtr)}</div>`:''}
    ${(r.status==='Pending'||r.status==='Processing')?`<div class="finance-bridge-actions"><button class="btn btn-primary btn-sm" onclick="financeMarkPayoutPaid('${safeId}')">Record external payment</button><button class="btn btn-secondary btn-sm" onclick="financeFailPayout('${safeId}')">Fail &amp; refund</button></div>`:''}
   </article>`;
  }).join('');
 }catch(e){target.textContent='Unable to load payout requests: '+(e.message||e);}
}
async function financeMarkPayoutPaid(requestId){
 const ref=window.prompt('Enter the verified bank/UPI transaction reference after paying through your actual bank or payout provider:');
 if(ref===null)return;
 if(!/^[A-Za-z0-9-]{8,40}$/.test(ref.trim()))return financeBridgeNotify('Enter a valid externally confirmed UTR/reference.','error');
 if(!window.confirm('Confirm payment was actually sent to the customer and verified externally? This action does not initiate a bank transfer.'))return;
 try{await financeBridgeCall('financeSetUpiPayoutState',{requestId,action:'paid',externalUtr:ref.trim()});
  financeBridgeNotify('Payment recorded with external UTR.','success');await financeRefreshAdminUpi();
 }catch(e){financeBridgeNotify(e.message||'Unable to update payout.','error');}
}
async function financeFailPayout(requestId){
 if(!window.confirm('Mark this payout failed and return the reserved amount to the customer wallet? Do this ONLY if no external UPI payment occurred.'))return;
 try{await financeBridgeCall('financeSetUpiPayoutState',{requestId,action:'failed'});
  financeBridgeNotify('Payout failed; wallet refund recorded.','success');await financeRefreshAdminUpi();
 }catch(e){financeBridgeNotify(e.message||'Unable to refund payout.','error');}
}
function financeBridgeFriendlyError(error){
 const code=String(error?.code||'').toLowerCase();
 const msg=String(error?.message||'');
 if(code.includes('permission-denied'))return 'This Firebase login is not registered as an authorized finance admin. Add the admin Firebase Auth UID to adminAuthUids in the Firebase Console.';
 if(code.includes('unauthenticated'))return 'Firebase authentication expired. Please sign in again.';
 if(code.includes('not-found'))return 'Finance Cloud Functions are not deployed in asia-south1, or the requested loan does not exist.';
 if(code.includes('internal'))return 'Finance backend returned an internal error. Check Firebase Functions logs and confirm Cloud Functions are deployed. The website cannot safely bypass the backend for wallet credits.';
 if(code.includes('unavailable')||code.includes('deadline-exceeded'))return 'Finance backend is temporarily unreachable. Check Firebase Functions deployment and network access.';
 return msg||'The finance operation could not be completed.';
}
function financeOpenAdminLoanCheck(){
 if(!currentAdmin||!auth.currentUser)return financeBridgeNotify('Admin authentication required.','error');
 document.getElementById('financeLoanSearchInput').value='';
 document.getElementById('financeLoanCheckResult').innerHTML='';
 showModal('financeLoanCheckModal');
 setTimeout(()=>document.getElementById('financeLoanSearchInput')?.focus(),110);
}
async function financeLocalReadOnlyLoanCheck(loanId){
 // Only a read-only diagnostic fallback. Never creates a credit or changes statuses.
 const root=firebase.database();
 const [loanSnap,txSnap]=await Promise.all([
  root.ref('loans/'+loanId).once('value'),root.ref('transactions/TXLOAN_'+loanId).once('value')
 ]);
 if(!loanSnap.exists())throw new Error('Loan number not found in the PlaycodeX database.');
 const l=loanSnap.val()||{};
 const acc=String(l.accNo||'');
 if(!/^\d{10}$/.test(acc))throw new Error('Loan record does not contain a valid customer account number.');
 const markerSnap=await root.ref('users/'+acc+'/financeWalletOps/loan_'+loanId).once('value');
 const marker=markerSnap.val();const tx=txSnap.val();
 const recorded=Boolean(marker&&tx);
 return {loanId,account:acc,status:l.status||'Unknown',amount:Number(l.amount||0),tenure:Number(l.tenure||0),emi:Number(l.emi||0),interestRate:Number(l.interestRate||0),processingFee:Number(l.processingFee||0),recorded,
 transactionId:tx?.transactionId||null,partial:!!marker!==!!tx,
 eligibleToCredit:!marker&&['Approved','Completed','Settled'].includes(l.status),
 creditStatus:recorded?'Wallet credit recorded':marker?'Wallet debit/credit marker exists; ledger reconciliation needed':tx?'Transaction history exists; wallet marker missing':'No wallet-credit record located in this ledger', source:'read-only'};
}
function financeRenderLoanStatus(r){
 const loanId=financeBridgeEsc(r.loanId),account=financeBridgeEsc(r.account),state=financeBridgeEsc(r.status);
 const status=r.recorded?'received':r.partial?'review':'missing';
 const headline=r.recorded?'Wallet credit recorded':r.partial?'Records need reconciliation':'Wallet credit not found';
 const details=r.recorded?'A matching wallet operation and transaction record were found.':r.partial?'Only part of the wallet-credit evidence exists. Do not credit again until records are reconciled.':'No matching wallet-credit record was found. Older manual or external transfers are not visible here; this is not proof they never occurred.';
 return `<section class="finance-credit-result" aria-label="Loan payment check result">
  <div class="finance-credit-status finance-credit-${status}"><span class="finance-credit-symbol" aria-hidden="true">${r.recorded?'✓':r.partial?'!':'i'}</span><div><strong>${headline}</strong><small>${financeBridgeEsc(details)}</small></div></div>
  <div class="finance-credit-top"><div><div class="finance-credit-eyebrow">LOAN REFERENCE</div><h3>${loanId}</h3><span class="finance-credit-sub">Account ${account}</span></div><span class="finance-credit-tag">${state}</span></div>
  <div class="finance-credit-grid"><div><span>Principal</span><b>${financeFmt(r.amount)}</b></div><div><span>Monthly EMI</span><b>${financeFmt(r.emi)}</b></div><div><span>Tenure</span><b>${Number(r.tenure)||0} months</b></div><div><span>Interest</span><b>${Number(r.interestRate)||0}%</b></div></div>
  <div class="finance-credit-foot"><span>Processing fee</span><b>${financeFmt(r.processingFee)}</b></div>
  ${r.transactionId?`<div class="finance-credit-reference"><span>Wallet transaction ID</span><b>${financeBridgeEsc(r.transactionId)}</b></div>`:''}
  ${r.eligibleToCredit?`<button class="btn btn-primary finance-credit-action" onclick="financeReconcileLoan('${loanId}')">Manually reconcile missing credit</button><p class="finance-credit-caution">This can change real customer wallet funds. Confirm against the old payment history first.</p>`:''}
  ${r.source==='read-only'?'<p class="finance-credit-readonly">Read-only database lookup. Secure backend is unavailable; wallet-credit actions still require deployed Cloud Functions.</p>':''}
 </section>`;
}
async function financeCheckMissingLoan(){
 const loanId=String(document.getElementById('financeLoanSearchInput').value||'').trim().toUpperCase();
 const pane=document.getElementById('financeLoanCheckResult');
 const button=document.getElementById('financeLoanCheckBtn');
 if(!/^LN[A-Za-z0-9_-]{4,40}$/.test(loanId))return financeBridgeNotify('Enter a valid loan number, for example LN12345678.','error');
 if(!currentAdmin||!auth.currentUser)return financeBridgeNotify('Admin authentication required.','error');
 pane.innerHTML='<div class="finance-credit-loading"><span class="finance-spinner" aria-hidden="true">◌</span> Checking loan and wallet ledger…</div>';
 if(button){button.disabled=true;button.textContent='Checking…';}
 try{
  let r;
  try{r=await financeBridgeCall('financeCheckLoanCredit',{loanId});}
  catch(error){
   const code=String(error?.code||'').toLowerCase();
   if(code.includes('permission-denied')||code.includes('unauthenticated')||code.includes('invalid-argument'))throw error;
   try{r=await financeLocalReadOnlyLoanCheck(loanId);}
   catch(readError){throw new Error(financeBridgeFriendlyError(error)+' Database read-only check also failed: '+(readError?.message||readError));}
  }
  pane.innerHTML=financeRenderLoanStatus(r);
 }catch(e){pane.innerHTML='<div class="finance-credit-error"><strong>Could not check the loan</strong><span>'+financeBridgeEsc(financeBridgeFriendlyError(e))+'</span></div>';}
 finally{if(button){button.disabled=false;button.textContent='Check payment status';}}
}
async function financeReconcileLoan(loanId){
 if(!window.confirm('Confirm this older approved loan was NOT credited by any previous/manual channel. A duplicate credit can lose funds. Credit this loan into the wallet once?'))return;
 try{
  const r=await financeBridgeCall('financeReconcileOldLoan',{loanId,confirmLegacyCredit:true});
  financeBridgeNotify('Wallet credit recorded. '+financeFmt(r.amount)+' · '+(r.transactionId||loanId),'success');
  await financeCheckMissingLoan();
 }catch(e){financeBridgeNotify('Credit failed: '+financeBridgeFriendlyError(e),'error');}
}
