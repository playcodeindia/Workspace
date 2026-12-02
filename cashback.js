/* PlaycodeX rewards, shared policy previews and admin tools. */
const cbEl=id=>document.getElementById(id);
const cbMoney=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(n)||0);
const cbSafe=escapeHtml;
let cbHistoryRef=null, cbHistoryHandler=null, cbAdminAccount=null, cbAdminSequence=0, cbAdminBusy=false, cbConfirmResolve=null;
function cbBreakdown(p){return `<div class="cb-breakdown"><span>Code order value</span><b>${cbMoney(p.orderAmount)}</b><span>Base discount · 16%</span><b class="cb-green">+${cbMoney(p.discount)}</b><span>IGST deduction · 5%</span><b>−${cbMoney(p.igst)}</b><span>Surge charge · ${p.surgeRate}%</span><b>−${cbMoney(p.surge)}</b><span class="cb-total">Net cashback</span><b class="cb-total cb-green">${cbMoney(p.amount)}</b></div>`;}
function updateCashbackPreview(amount){const target=cbEl('orderCashbackPreview');if(!target)return;try{target.innerHTML=cbBreakdown(PlaycodeCashback.calculate(amount));}catch{target.innerHTML='<p class="cb-note">Enter a valid order amount to see your reward.</p>';}}
function stopCashbackHistory(){if(cbHistoryRef&&cbHistoryHandler)cbHistoryRef.off('value',cbHistoryHandler);cbHistoryRef=cbHistoryHandler=null;}
function showCashbackHistory(){if(!currentUser)return;for(const id of ['manageAccount','myOrdersSection','transactionHistorySection'])cbEl(id).style.display='none';cbEl('cashbackHistorySection').style.display='block';cbEl('userDropdown').classList.remove('show');sidebar.classList.remove('active');syncAppNavigation('cashbackHistorySection');stopCashbackHistory();const acc=String(currentUser.accNo);cbEl('cashbackList').textContent='Loading rewards…';cbEl('cashbackTotal').textContent='—';cbHistoryRef=database.ref('transactions').orderByChild('accNo').equalTo(currentUser.accNo);cbHistoryHandler=s=>{if(String(currentUser?.accNo)!==acc)return;const rows=[];s.forEach(c=>{const t=c.val();if(t?.type==='cashback'||(t?.type==='order'&&Number(t.cashbackUsed)>0)||(t?.type==='refund'&&Number(t.cashbackRestored)>0))rows.push(t);});rows.sort((a,b)=>new Date(b.date)-new Date(a.date));cbEl('cashbackTotal').textContent=cbMoney(rows.reduce((sum,t)=>sum+(t.type==='cashback'?Number(t.amount||0):0),0));cbEl('cashbackCount').textContent=rows.filter(t=>t.type==='cashback').length+' rewards credited · Available '+cbMoney(currentUser.cashbackBalance||0);cbEl('cashbackList').innerHTML=rows.length?rows.map(t=>t.type!=='cashback'?`<article class="cb-card"><div class="cb-card-head"><div><strong>${t.type==='order'?'Cashback used':'Cashback restored'}</strong><p>${cbSafe(new Date(t.date).toLocaleString('en-IN'))}</p></div><b>${t.type==='order'?'−':'+'}${cbMoney(t.type==='order'?t.cashbackUsed:t.cashbackRestored)}</b></div><div class="cb-reference">Transaction ID <b>${cbSafe(t.transactionId)}</b><br>Order ID <b>${cbSafe(t.referenceId)}</b></div></article>`:`<article class="cb-card"><div class="cb-card-head"><div class="cb-icon"><span class="material-icons-round">redeem</span></div><div><strong>Cashback credited</strong><p>${cbSafe(new Date(t.date).toLocaleString('en-IN'))} · ${t.source==='manual'?'Admin issued':'Automatic'}</p></div><strong class="cb-green">+${cbMoney(t.amount)}</strong></div><div class="cb-reference">Transaction ID <b>${cbSafe(t.transactionId)}</b><br>Order ID <b>${cbSafe(t.referenceId)}</b></div>${t.cashback?cbBreakdown(t.cashback):''}<p class="cb-note">${t.cashbackBalanceAfter!=null?'Cashback wallet after credit: '+cbMoney(t.cashbackBalanceAfter):'Previously credited to main wallet: '+cbMoney(t.amount)}</p></article>`).join(''):'<div class="empty-state"><span class="material-icons-round">redeem</span><h3>No cashback yet</h3><p>Rewards appear here when eligible orders are completed.</p><button class="btn btn-primary" onclick="orderCode()">Order a code</button></div>';};cbHistoryRef.on('value',cbHistoryHandler,e=>{cbEl('cashbackList').textContent='Could not load cashback history. '+e.message;});}
function closeCashbackPage(){stopCashbackHistory();const el=cbEl('cashbackHistorySection');if(el)el.style.display='none';}
function siteConfirm(message,title='Please confirm'){if(cbConfirmResolve)cbConfirmResolve(false);cbEl('siteConfirmTitle').textContent=title;cbEl('siteConfirmText').textContent=message;showModal('siteConfirmModal');return new Promise(resolve=>{cbConfirmResolve=resolve;});}
function settleSiteConfirm(yes){const resolve=cbConfirmResolve;cbConfirmResolve=null;closeModal('siteConfirmModal');if(resolve)resolve(yes);}
function resetCashbackAdminActivity(){
 cbEl('cbAdminActivity').hidden=true;
 cbEl('cbAdminOrders').replaceChildren();cbEl('cbAdminTransactions').replaceChildren();
 cbEl('cbAdminTransactionsCount').textContent='Latest 6 · Tap to expand';
 cbEl('cbAdminOrderCount').textContent='Latest 6 · Expand to review or issue cashback';
}
function openCashbackAdmin(){if(!currentAdmin)return;cbAdminAccount=null;++cbAdminSequence;cbEl('cbAdminSearch').value='';cbEl('cbAdminUsers').textContent='Enter an account number or name.';resetCashbackAdminActivity();showModal('cashbackAdminModal');}
function searchCashbackAdmin(){if(!currentAdmin)return;const term=cbEl('cbAdminSearch').value.trim().toLowerCase();++cbAdminSequence;cbAdminAccount=null;resetCashbackAdminActivity();const results=cbEl('cbAdminUsers');results.replaceChildren();if(!term){results.textContent='Enter an account number or name.';return;}const users=Object.values(adminUsersCache).filter(u=>String(u.accNo).toLowerCase().includes(term)||String(u.fullName||'').toLowerCase().includes(term)).slice(0,20);if(!users.length){results.textContent='No matching account. Refresh admin data if needed.';return;}for(const u of users){const b=document.createElement('button');b.className='cb-select';b.type='button';b.textContent=`${u.fullName||'Account'} · ${u.accNo}`;b.onclick=()=>selectCashbackAdmin(u);results.append(b);}}
async function selectCashbackAdmin(u){
 if(!currentAdmin||!auth.currentUser)return;
 const seq=++cbAdminSequence, uid=auth.currentUser.uid, acc=String(u.accNo);
 cbAdminAccount=acc;cbEl('cbAdminUsers').textContent=`Selected: ${u.fullName} · ${acc}`;
 resetCashbackAdminActivity();cbEl('cbAdminActivity').hidden=false;
 const isCurrent=()=>seq===cbAdminSequence&&cbAdminAccount===acc&&currentAdmin&&auth.currentUser?.uid===uid&&cbEl('cashbackAdminModal').classList.contains('show');
 cbEl('cbAdminTransactions').textContent='Loading transactions…';
 const history=loadFulfillTransactions(acc,isCurrent,'cbAdminTransactions');
 const target=cbEl('cbAdminOrders');target.textContent='Loading orders…';
 try{
  const rows=await readRecentAccountRecords('orders',acc);
  if(!isCurrent())return;
  target.replaceChildren();cbEl('cbAdminOrderCount').textContent=`Showing ${Math.min(6,rows.length)} of ${rows.length} orders · Tap to expand`;
  if(!rows.length){target.textContent='No code orders found.';return;}
  for(const o of rows.slice(0,6)){
   const card=document.createElement('details');card.className='fulfill-tx cb-admin-order';
   const eligible=o.status==='Completed'&&!o.cashbackTransactionId;
   let p;try{p=PlaycodeCashback.calculate(o.amount);}catch{}
   const date=fulfillTransactionTime(o.date)===-Infinity?'Date unavailable':new Date(o.date).toLocaleDateString('en-IN');
   card.innerHTML=`<summary><span class="fulfill-tx-icon"><span class="material-icons-round" aria-hidden="true">confirmation_number</span></span><span class="fulfill-tx-main"><strong>${cbSafe(o.orderId||o.key)}</strong><small>${cbSafe(o.status||'Unknown')} · ${cbSafe(date)} · ${o.cashbackTransactionId?'Credited':eligible?'Eligible':'Not eligible'}</small></span><strong class="fulfill-tx-amount">${cbMoney(o.amount)}</strong><span class="material-icons-round fulfill-tx-chevron" aria-hidden="true">expand_more</span></summary><div class="fulfill-tx-details">${p?cbBreakdown(p):'<p class="cb-note">Invalid order amount.</p>'}<p class="cb-note">${o.cashbackTransactionId?'Already credited · '+cbSafe(o.cashbackTransactionId):eligible?'Eligible for manual issue':'Only completed orders are eligible.'}</p></div>`;
   const btn=document.createElement('button');btn.type='button';btn.className='btn btn-primary btn-block';btn.textContent='Issue cashback';btn.disabled=!eligible||!p;btn.onclick=()=>{if(isCurrent())issueManualCashback(o.key,p.amount,u);};card.querySelector('.fulfill-tx-details').append(btn);target.append(card);
  }
 }catch(e){if(isCurrent()){
  target.replaceChildren();const msg=document.createElement('p');msg.className='fulfill-activity-note';msg.textContent='Unable to load code orders. Check database permissions or connection.';
  const retry=document.createElement('button');retry.type='button';retry.className='btn btn-outlined btn-sm';retry.textContent='Retry';retry.onclick=()=>{if(isCurrent())selectCashbackAdmin(u);};target.append(msg,retry);
 }}finally{await history;}
}
async function callCashbackAdmin(action,orderId,redeemCode){
 const uid=auth.currentUser?.uid,adminAcc=String(currentUser?.accNo||'');
 if(!currentAdmin||!uid||!adminAcc)throw new Error('Sign in as an administrator.');
 try{
  return await PlaycodeRTDB.run(database.ref(),{action,orderId,redeemCode,adminAcc,uid,date:new Date().toISOString()},()=>currentAdmin&&auth.currentUser?.uid===uid&&String(currentUser?.accNo||'')===adminAcc);
 }catch(e){
  const code=String(e.code||'').toLowerCase(),message=String(e.message||'');
  if((code+' '+message).toLowerCase().includes('permission'))throw new Error('Admin database permission denied. Check your existing Firebase rules.');
  if(code.includes('disconnected')||code.includes('network'))throw new Error('Connection interrupted. Check order status before retrying.');
  throw e;
 }
}
async function issueManualCashback(id,amount,u){if(cbAdminBusy||!currentAdmin)return;cbAdminBusy=true;try{if(!await siteConfirm(`Credit ${cbMoney(amount)} to ${u.fullName} for this completed order?`,'Issue cashback'))return;const data=await callCashbackAdmin('manual',id);showAnimatedToast(`${cbMoney(data.amount)} cashback credited · ${data.transactionId}`,'success');loadAllUsers();loadAllOrders();if(cbAdminAccount===String(u.accNo))await selectCashbackAdmin(u);}catch(e){showAnimatedToast(e.message,'error');}finally{cbAdminBusy=false;}}
async function finishCashbackOrder(action){if(cbAdminBusy||!currentAdmin)return;const id=selectedOrderId,code=cbEl('redeemCode').value.trim();if(action==='complete'&&!code)return showAnimatedToast('Enter a redeem code','error');cbAdminBusy=true;try{if(action==='refund'&&!await siteConfirm('Refund this pending order to the wallet?','Refund order'))return;const data=await callCashbackAdmin(action,id,action==='complete'?code:null);loadAllOrders();loadAllUsers();closeModal('orderDetailsModal');showAnimatedToast(action==='complete'?`Order completed · ${cbMoney(data.amount)} cashback credited`:'Order refunded','success');}catch(e){showAnimatedToast(e.message,'error');}finally{cbAdminBusy=false;}}
