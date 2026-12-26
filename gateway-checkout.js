/* PlaycodeX UPI checkout — GitHub Pages browser adapter, no credentials in frontend.
   IMPORTANT: email matching happens in GitHub Actions; no browser button marks PAID. */
(()=>{'use strict';
  const $=id=>document.getElementById(id);
  const root=database.ref('famappGithubGateway/orders');
  let order=null,ref=null,listener=null,shown=null,timer=null,openAppsAfterSetup=false;
  const format=n=>'₹'+Number(n).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
  const validUpi=s=>/^[a-z0-9._-]{2,100}@[a-z0-9._-]{2,100}$/.test(String(s||'').trim().toLowerCase());
  const amountCents=n=>Math.round(Number(n)*100);
  const el=(id,txt)=>{if($(id))$(id).textContent=txt};
  function notice(message,kind='pending'){
    const area=$('pcxGatewayStatus');if(area){area.textContent=message;area.dataset.kind=kind;}
  }
  function step(n){
    document.querySelectorAll('#upiPaymentModal .pcx-stage').forEach((node,i)=>{
      node.dataset.state=i<n-1?'done':i===n-1?'active':'idle';
    });
  }
  function paymentLink(){
    if(!order)throw Error('Payment order not ready');
    return 'upi://pay?'+new URLSearchParams({pa:window.PCX_UPI_ID,pn:window.PCX_MERCHANT_NAME||'PlaycodeX',am:Number(order.amount).toFixed(2),cu:'INR',tn:'PlaycodeX wallet '+order.id.slice(-8)}).toString();
  }
  function updateTimer(){
    if(!order)return;
    const expires=Number(order.createdAtMs||Date.parse(order.createdAt))+20*60000;
    const sec=Math.max(0,Math.floor((expires-Date.now())/1000));
    el('upiTimerDisplay',sec?`${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`:'Expired');
    if(sec===0&&order.status==='PENDING')notice('Payment window ended. If already paid, keep your UTR for support; late email checks may still finish.','error');
  }
  function startTimer(){clearInterval(timer);updateTimer();timer=setInterval(updateTimer,1000)}
  function showSetup(){
    if($('pcxGatewaySetup'))$('pcxGatewaySetup').hidden=false;
    if($('pcxQrDetails'))$('pcxQrDetails').hidden=true;
    if($('pcxQrLoading'))$('pcxQrLoading').hidden=true;
    if($('upiQrImage'))$('upiQrImage').hidden=true;
    if($('pcxQrContainer'))$('pcxQrContainer').hidden=true;
    el('pcxSetupAmount',format(paymentAmount));step(1);
    const input=$('pcxPayerUpi');if(input){input.value=sessionStorage.getItem('pcx-payer-upi')||'';}
    notice('Enter the UPI ID you will pay from, then generate your payment QR.');
  }
  function showPayment(){
    if(!order)return;
    if($('pcxGatewaySetup'))$('pcxGatewaySetup').hidden=true;
    if($('pcxQrDetails'))$('pcxQrDetails').hidden=false;
    if($('pcxQrContainer'))$('pcxQrContainer').hidden=false;
    el('upiAmountText',format(order.amount));el('upiFinalAmountDisplay',format(order.amount));el('pcxCheckoutAmount',format(order.amount));
    el('pcxMerchantName',window.PCX_MERCHANT_NAME||'PlaycodeX');el('pcxReceiverUPI',window.PCX_UPI_ID);
    el('pcxOrderRef',order.id);
    const link=paymentLink();$('pcxPaymentLink').href=link;
    const img=$('upiQrImage');if(img){
      img.hidden=false;img.onerror=()=>{img.hidden=true;notice('QR could not load. Use Open UPI App or copy the UPI ID.','error')};
      img.src='https://api.qrserver.com/v1/create-qr-code/?size=300x300&ecc=M&margin=1&data='+encodeURIComponent(link);
    }
    step(1);startTimer();
    notice('Waiting for payment. After paying, choose “I have paid” for the verification screen.');
  }
  function success(){
    if(!order||shown===order.id)return;
    shown=order.id;clearInterval(timer);step(3);
    el('pcxSuccessAmount',format(order.amount));el('pcxSuccessFamId',order.famappTransactionId||'—');el('pcxSuccessUtr',order.utr||'—');
    if($('pcxSuccessSplash')){$('pcxSuccessSplash').hidden=false;$('pcxSuccessSplash').classList.remove('pcx-success-replay');void $('pcxSuccessSplash').offsetWidth;$('pcxSuccessSplash').classList.add('pcx-success-replay');}
    notice('Payment receipt matched; wallet credit recorded.','success');
    try{showAnimatedToast('Wallet credited successfully','success')}catch{}
    database.ref('users/'+order.accNo+'/balance').once('value').then(s=>{
      if(typeof currentUser!=='undefined'&&currentUser?.accNo===order.accNo){currentUser.balance=Number(s.val())||0;updateBalanceDisplay();}
    }).catch(()=>{});
  }
  function watch(id){
    if(ref&&listener)ref.off('value',listener);
    ref=root.child(id);
    listener=s=>{
      const d=s.val();if(!d)return;
      if(d.firebaseUid!==auth.currentUser?.uid || String(d.accNo)!==String(currentUser?.accNo))return;
      order={...d,id};
      if(d.status==='PAID')success();
      else if(d.status==='REVIEW')notice('Payment requires manual review. Please do not pay again.','error');
      else if(d.status==='EXPIRED')notice('Order expired. Keep your receipt and contact support.','error');
      else if($('pcxAwaitingMail')?.hidden===false){step(2);notice('Checking incoming FamApp email for UTR, transaction ID and matching amount. Usually 5–15 minutes, but delays are possible.');}
    };
    ref.on('value',listener,e=>notice('Payment status unavailable: '+e.message,'error'));
  }
  async function create(){
    const btn=$('pcxCreatePayment');
    try{
      if(btn)btn.disabled=true;
      if(!currentUser?.accNo||!auth.currentUser)throw Error('Sign in to PlaycodeX with your linked Google account first.');
      if(currentUser.googleUid!==auth.currentUser.uid)throw Error('Your Google account is not linked to this wallet.');
      if(!validUpi(window.PCX_UPI_ID))throw Error('Merchant: set your receiving UPI ID in gateway-config.js.');
      const amount=Number(paymentAmount),units=amountCents(amount);
      if(!Number.isFinite(amount)||!Number.isSafeInteger(units)||units<1000||units>200000||Math.abs(units/100-amount)>0.0000001)throw Error('Enter an amount between ₹10 and ₹2,000 (up to two decimal places).');
      const payer=String($('pcxPayerUpi')?.value||'').trim().toLowerCase();
      if(!validUpi(payer))throw Error('Enter the UPI ID you will actually pay from.');
      // Refuse an overlapping same-payer/same-amount checkout to limit accidental attribution.
      const snap=await root.orderByChild('payerUpi').equalTo(payer).once('value');
      const overlapping=Object.values(snap.val()||{}).some(o=>{
        const created=Number(o.createdAtMs||Date.parse(o.createdAt));
        return amountCents(o.amount)===units&&Number.isFinite(created)&&Date.now()<created+22*60000&&['PENDING','PAID','REVIEW'].includes(o.status);
      });
      if(overlapping)throw Error('A payment with this UPI ID and amount is already being checked. Open your earlier checkout or contact support; do not pay again.');
      const id='PCX'+Array.from(crypto.getRandomValues(new Uint8Array(9)),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
      const createdAt=new Date().toISOString();
      order={id,accNo:String(currentUser.accNo),firebaseUid:auth.currentUser.uid,amount:units/100,payerUpi:payer,createdAt,createdAtMs:firebase.database.ServerValue.TIMESTAMP,status:'PENDING'};
      await root.child(id).set(order);
      // Read back the server timestamp, not the unresolved placeholder.
      const saved=(await root.child(id).once('value')).val();
      order={...saved,id};
      sessionStorage.setItem('pcx-pending-order',id);sessionStorage.setItem('pcx-payer-upi',payer);
      watch(id);showPayment();
      if(openAppsAfterSetup){openAppsAfterSetup=false;notice('Payment order ready. Choose Open any UPI App to pay.');}
    }catch(e){notice(e.message,'error');try{showAnimatedToast(e.message,'error')}catch{}}
    finally{if(btn)btn.disabled=false;}
  }
  function sheet(){
    closeModal('paymentMethodModal');
    $('upiQrSection').style.display='block';$('upiFormSection').style.display='none';$('upiFooterSection').style.display='none';
    if($('pcxAwaitingMail'))$('pcxAwaitingMail').hidden=true;
    showModal('upiPaymentModal');
  }
  async function resume(){
    const id=sessionStorage.getItem('pcx-pending-order');
    if(!id||!currentUser?.accNo||!auth.currentUser)return false;
    const saved=(await root.child(id).once('value')).val();
    if(!saved||String(saved.accNo)!==String(currentUser.accNo)||saved.firebaseUid!==auth.currentUser.uid)return false;
    if(amountCents(saved.amount)!==amountCents(paymentAmount))return false;
    order={...saved,id};watch(id);showPayment();
    if(saved.status==='PAID')success();
    return true;
  }
  async function showQR(){
    if(ref&&listener){ref.off('value',listener);ref=null;listener=null;}
    clearInterval(timer);order=null;
    sheet();showSetup();
    try{if(!await resume())showSetup();}
    catch(e){showSetup();notice('Could not restore checkout: '+e.message,'error');}
  }
  async function showApps(){openAppsAfterSetup=true;await showQR();if(order&&$('pcxQrDetails')?.hidden===false)openAppsAfterSetup=false;}
  function selectApp(app){
    if(!order){notice('Generate the payment QR first.','error');return;}
    closeModal('upiAppSelectionModal');showModal('upiPaymentModal');
    const p=paymentLink().replace(/^upi:\/\/pay\?/,'');
    const link=app==='gpay'?'tez://upi/pay?'+p:app==='phonepe'?'phonepe://pay?'+p:paymentLink();
    $('pcxPaymentLink').href=link;
    if(/Android|iPhone|iPad/i.test(navigator.userAgent))window.location.href=link;
  }
  function paid(){
    if(!order)return;
    if($('pcxAwaitingMail'))$('pcxAwaitingMail').hidden=false;
    step(2);
    notice('Checking Gmail for the actual FamApp receipt. No success tick until the wallet is credited.');
  }
  function showClaim(){if(!order)return;$('upiFormSection').style.display='block';$('upiFooterSection').style.display='flex';}
  async function claim(){
    if(!order)return;
    const utr=String($('userUtrId')?.value||'').trim();
    if(!/^\d{12}$/.test(utr)){notice('Enter a valid 12-digit UTR for support.','error');return;}
    const payer=String($('userUpiId')?.value||'').trim().toLowerCase();
    if(payer&&payer!==order.payerUpi){notice('The UPI ID must match the one used when creating this order.','error');return;}
    try{
      await root.child(order.id).update({supportUtr:utr,supportSubmittedAt:firebase.database.ServerValue.TIMESTAMP});
      notice('UTR saved for support. This does not confirm payment; email checking continues.');
      $('upiFormSection').style.display='none';$('upiFooterSection').style.display='none';
    }catch(e){notice('Unable to save UTR: '+e.message,'error');}
  }
  async function copyUpi(){
    try{await navigator.clipboard.writeText(window.PCX_UPI_ID);showAnimatedToast('UPI ID copied','success');}
    catch{notice('Copy unavailable. Select the UPI ID above to copy it manually.','error');}
  }
  function closeSuccess(){if($('pcxSuccessSplash'))$('pcxSuccessSplash').hidden=true;}
  window.PlaycodeGateway={showQR,showApps,selectApp,showClaim,claim,copyUpi,resume,closeSuccess,create,paid};
})();
