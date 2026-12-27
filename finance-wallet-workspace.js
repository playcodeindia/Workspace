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
function financeOpenAdminLoanCheck(){
 if(!currentAdmin||!auth.currentUser)return financeBridgeNotify('Admin authentication required.','error');
 document.getElementById('financeLoanSearchInput').value='';
 document.getElementById('financeLoanCheckResult').innerHTML='';
 showModal('financeLoanCheckModal');
}
async function financeCheckMissingLoan(){
 const loanId=String(document.getElementById('financeLoanSearchInput').value||'').trim();
 const pane=document.getElementById('financeLoanCheckResult');
 if(!/^LN[A-Za-z0-9_-]{4,40}$/.test(loanId))return financeBridgeNotify('Enter a valid loan number such as LN12345678.','error');
 pane.innerHTML='<p class="finance-bridge-muted">Checking verified loan credit ledger…</p>';
 try{
  const r=await financeBridgeCall('financeCheckLoanCredit',{loanId});
  pane.innerHTML=`<article class="finance-bridge-line"><h3>Loan ${financeBridgeEsc(r.loanId)}</h3>
   <p class="finance-bridge-muted">Account ${financeBridgeEsc(r.account)} · ${financeBridgeEsc(r.status)}</p>
   <div><strong>${financeFmt(r.amount)}</strong> · ${Number(r.tenure)} months · EMI ${financeFmt(r.emi)}</div>
   <p class="finance-bridge-muted">Rate ${Number(r.interestRate)}% · Processing fee ${financeFmt(r.processingFee)}</p>
   <p><strong>${financeBridgeEsc(r.creditStatus)}</strong></p>
   ${r.recorded?`<p class="finance-bridge-muted">Transaction ID: ${financeBridgeEsc(r.transactionId)}</p>`:''}
   ${r.eligibleToCredit?`<button class="btn btn-primary" onclick="financeReconcileLoan('${financeBridgeEsc(r.loanId)}')">Review &amp; credit missing wallet funds</button>`:''}
   ${!r.recorded?'<p class="finance-bridge-muted">No verified wallet credit is recorded in this new ledger. This alone cannot prove no earlier manual transfer occurred.</p>':''}
   </article>`;
 }catch(e){pane.textContent='Unable to check loan: '+(e.message||e);}
}
async function financeReconcileLoan(loanId){
 if(!window.confirm('Confirm this older approved loan was NOT credited by any previous/manual channel. A duplicate credit can lose funds. Credit this loan into the wallet once?'))return;
 try{
  const r=await financeBridgeCall('financeReconcileOldLoan',{loanId,confirmLegacyCredit:true});
  financeBridgeNotify('Wallet credit recorded. '+financeFmt(r.amount)+' · '+(r.transactionId||loanId),'success');
  await financeCheckMissingLoan();
 }catch(e){financeBridgeNotify('Credit failed: '+(e.message||e),'error');}
}
async function financeShowOldLoans(cursor='',append=false){
 const el=document.getElementById('financeLegacyLoanList');
 if(!append)el.innerHTML='<p class="finance-bridge-muted">Checking previously approved loans…</p>';
 try{
  const r=await financeBridgeCall('financeListLegacyLoans',{cursor});
  const rows=r.loans||[];
  const pieces=rows.map(v=>`<div class="finance-bridge-line"><b>${financeBridgeEsc(v.loanId)}</b> — ${financeFmt(v.amount)} · ${financeBridgeEsc(v.accNo)} · ${financeBridgeEsc(v.status)}<button class="btn btn-secondary btn-sm" onclick="financeReconcileLoan('${financeBridgeEsc(v.loanId)}')">Review and credit</button></div>`).join('');
  const old=append ? el.querySelector('#financeLegacyMore')?.outerHTML : null;
  if(append){const more=el.querySelector('#financeLegacyMore');if(more)more.remove();el.insertAdjacentHTML('beforeend',pieces)}
  else el.innerHTML=pieces||'<p class="finance-bridge-muted">No eligible loans on this page.</p>';
  if(r.nextCursor){const cursorText=JSON.stringify(r.nextCursor);
   el.insertAdjacentHTML('beforeend',`<button id="financeLegacyMore" class="btn btn-outlined btn-sm" onclick='financeShowOldLoans(${cursorText},true)'>Load more older loans</button>`);
  }
 }catch(e){el.insertAdjacentHTML('beforeend',`<p class="finance-bridge-muted">Unable to load older loans: ${financeBridgeEsc(e.message||e)}</p>`);}
}
