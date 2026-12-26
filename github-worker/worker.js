/** PlaycodeX GitHub Actions worker. No running HTTP server required. */
import admin from 'firebase-admin';
import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {createHash} from 'node:crypto';
import {parseCandidate,approvedGmailAuthentication,matchReceiptToOrders,normalizeUpi,receiptReservation} from './reconcile.js';

const required=['GMAIL_USER','GMAIL_APP_PASSWORD','FAMAPP_SENDER','FIREBASE_SERVICE_ACCOUNT_JSON'];
for(const k of required)if(!process.env[k]?.trim())throw Error('Missing GitHub Actions secret: '+k);
const sender=process.env.FAMAPP_SENDER.trim().toLowerCase();
if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender))throw Error('FAMAPP_SENDER is invalid');
const service=JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
if(service.project_id!=='playcodesetup'||!service.private_key||!service.client_email)throw Error('Invalid Firebase service account JSON');
const databaseURL=process.env.FIREBASE_DATABASE_URL?.trim()||`https://${service.project_id}-default-rtdb.firebaseio.com`;
admin.initializeApp({credential:admin.credential.cert(service),databaseURL});
const db=admin.database();
const ordersRef=db.ref('famappGithubGateway/orders');
const usedRef=db.ref('famappGithubGateway/usedReceipts');
const hash=s=>createHash('sha256').update(s).digest('hex');
const markTime=()=>new Date().toISOString();

async function reserveBoth(receipt,orderId){
  // Atomic reservation of BOTH the UTR and FamApp transaction ID.
  const utrKey='utr_'+hash(receipt.utr),txKey='txn_'+hash(receipt.famappTransactionId);
  const r=await usedRef.transaction(v=>receiptReservation(v,{utr:utrKey,transaction:txKey,legacy:hash(receipt.utr)},receipt,orderId,markTime())||undefined,undefined,false);
  return r.committed;
}
async function creditReceipt(id,order,receipt){
  // Re-check status just before making a wallet transaction.
  const fresh=(await ordersRef.child(id).get()).val();
  if(!fresh||fresh.status!=='PENDING'||fresh.firebaseUid!==order.firebaseUid||String(fresh.accNo)!==String(order.accNo)||normalizeUpi(fresh.payerUpi)!==receipt.payerUpi||Math.round(fresh.amount*100)!==receipt.amountCents)return false;
  if(!await reserveBoth(receipt,id))return false;
  const creditAt=markTime();
  const account=db.ref('users/'+String(order.accNo));
  let alreadyCredited=false;
  const updated=await account.transaction(u=>{
    if(!u||u.googleUid!==order.firebaseUid||String(u.accNo)!==String(order.accNo))return;
    if(u.gatewayTopUps?.[id]){alreadyCredited=true;return;}
    const balanceCents=Math.round(Number(u.balance)*100);
    if(!Number.isSafeInteger(balanceCents)||balanceCents<0||!Number.isSafeInteger(balanceCents+receipt.amountCents))return;
    u.balance=(balanceCents+receipt.amountCents)/100;
    u.gatewayTopUps=u.gatewayTopUps||{};
    u.gatewayTopUps[id]={amount:receipt.amountCents/100,creditedAt:creditAt,utr:receipt.utr,famappTransactionId:receipt.famappTransactionId,balanceAfter:u.balance,method:'famapp-email-matched'};
    return u;
  },undefined,false);
  const record=updated.snapshot.val()?.gatewayTopUps?.[id];
  if(!record){console.warn('Credit held: wallet identity/balance invalid',id);return false;}
  // In recovery runs a second receipt must not overwrite the original payment proof.
  if((record.utr||record.ref)!==receipt.utr||record.famappTransactionId!==receipt.famappTransactionId){console.warn('Order already had a different receipt',id);return false;}
  // Reconcile on retry even if wallet transaction was committed by a previous run.
  await db.ref('transactions/TXUPI_'+id).set({transactionId:'TXUPI_'+id,accNo:String(order.accNo),type:'deposit',amount:record.amount,description:'UPI email-matched deposit (unofficial)',referenceId:record.utr||record.ref,famappTransactionId:record.famappTransactionId,date:record.creditedAt,balanceAfter:record.balanceAfter,source:'famapp-email-github-actions'});
  // Mark PAID last; retries repair a partial history write after a committed wallet credit.
  await ordersRef.child(id).update({status:'PAID',utr:record.utr||record.ref,famappTransactionId:record.famappTransactionId,creditedAt:record.creditedAt});
  console.info(alreadyCredited?'Recovered prior wallet credit:':'Wallet credited:',id);
  return true;
}

const client=new ImapFlow({host:'imap.gmail.com',port:993,secure:true,auth:{user:process.env.GMAIL_USER.trim(),pass:process.env.GMAIL_APP_PASSWORD.replaceAll(' ','')},logger:false,connectionTimeout:20000,greetingTimeout:20000,socketTimeout:45000});
await client.connect();
let inspected=0,matched=0,credited=0;
try {
  const lock=await client.getMailboxLock('INBOX');
  try {
    // Search the recent window, also checking delayed emails and retrying incomplete credits.
    const uids=(await client.search({since:new Date(Date.now()-3*86400000)},{uid:true})).slice(-250);
    if(uids.length) for await(const email of client.fetch(uids,{envelope:true,source:true,internalDate:true},{uid:true})){
      inspected++;
      if(!email.source)continue;
      const from=(email.envelope?.from||[]).map(x=>String(x.address||'').toLowerCase());
      if(from.length!==1||from[0]!==sender||!approvedGmailAuthentication(email.source,sender))continue;
      const parsed=await simpleParser(email.source,{skipHtmlToText:false});
      const receipt=parseCandidate(parsed.subject,parsed.text);
      if(!receipt)continue;
      const tx=Date.parse(receipt.transactionAt),received=email.internalDate instanceof Date?email.internalDate.getTime():NaN;
      if(!Number.isFinite(received)||received<tx-120000||received>tx+12*3600000)continue;
      const orders=(await ordersRef.get()).val()||{};
      const choice=matchReceiptToOrders(orders,receipt);
      if(!choice.id){if(choice.reason?.startsWith('Ambiguous'))console.warn('Ambiguous receipt held for support review');continue;}
      matched++;
      if(await creditReceipt(choice.id,choice.order,receipt))credited++;
    }
  }finally {lock.release()}
}finally {await client.logout().catch(()=>{});}
console.info(`Check complete. Emails scanned: ${inspected}; matched: ${matched}; credited/reconciled: ${credited}`);
