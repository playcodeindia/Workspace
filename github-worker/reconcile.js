/**
 * Conservative parser for received-money FamApp email receipts.
 * NOT a bank settlement API. Never accept user-submitted UTR as evidence.
 */
export const cents = v => Math.round(Number(v) * 100);
export function amountToCents(value) {
  const raw = String(value ?? '').replaceAll(',', '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction=''] = raw.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}
export function normalizeUpi(value) {
  const id=String(value ?? '').trim().toLowerCase();
  return /^[a-z0-9._-]{2,100}@[a-z0-9._-]{2,100}$/.test(id) ? id : null;
}
export function parseIstTimestamp(value) {
  const m = String(value||'').match(/\bDate\s*:\s*(\d{1,2}):(\d{2})\s*(AM|PM)\s*IST\s*,?\s*(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\b/i);
  if(!m)return null;
  const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
  const month=months.indexOf(m[5].toLowerCase());
  const hour12=Number(m[1]),minute=Number(m[2]),day=Number(m[4]),year=Number(m[6]);
  if(month<0||hour12<1||hour12>12||minute>59||day<1||day>31)return null;
  const hour=hour12%12+(m[3].toUpperCase()==='PM'?12:0);
  const time=Date.UTC(year,month,day,hour,minute)-330*60000;
  const check=new Date(time+330*60000);
  return check.getUTCFullYear()===year&&check.getUTCMonth()===month&&check.getUTCDate()===day&&check.getUTCHours()===hour&&check.getUTCMinutes()===minute?new Date(time).toISOString():null;
}
export function parseCandidate(subject, body) {
  const subj=String(subject||'').replace(/\u00a0/g,' ').trim();
  const text=String(body||'').replace(/\u00a0/g,' ').replace(/[\u200b-\u200d\ufeff]/g,'').slice(0,50000);
  // In real HTML receipts the amount and the preceding sentence are on separate lines.
  const sm=subj.match(/^You received\s*₹\s*([\d,]+(?:\.\d{1,2})?)\s+in your FamX account\.?$/i);
  const bm=text.match(/You have successfully received\s*₹\s*([\d,]+(?:\.\d{1,2})?)(?![\d.])/i);
  if(!sm||!bm||/\b(refunded|reversed|payment failed|debited)\b/i.test(subj))return null;
  const amountCents=amountToCents(sm[1]);
  if(!amountCents||amountCents!==amountToCents(bm[1]))return null;
  const famappTransactionId=text.match(/\bTransaction\s*ID\s*:\s*([A-Za-z0-9]{8,40})\b/i)?.[1]?.toUpperCase() || null;
  const utr=text.match(/\bUTR\s*:\s*(\d{12})\b/i)?.[1] || null;
  const transactionAt=parseIstTimestamp(text);
  const payerUpi=normalizeUpi(text.match(/\bfrom\s+([A-Za-z0-9._-]{2,100}@[A-Za-z0-9._-]{2,100})\b/i)?.[1]);
  if(!famappTransactionId||!utr||!transactionAt||!payerUpi)return null;
  return {amountCents,famappTransactionId,utr,transactionAt,payerUpi};
}
/** Google IMAP-delivered Authentication-Results; require a DMARC pass aligned to From. */
export function approvedGmailAuthentication(rawSource, expectedSender) {
  const raw=Buffer.isBuffer(rawSource)?rawSource.toString('utf8'):String(rawSource||'');
  const sep=raw.search(/\r?\n\r?\n/);if(sep<0)return false;
  const fields=raw.slice(0,sep).replace(/\r?\n[\t ]+/g,' ').split(/\r?\n/);
  const domain=String(expectedSender||'').trim().toLowerCase().split('@')[1];
  if(!domain)return false;
  return fields.some(line=>{
    if(!/^Authentication-Results:\s*mx\.google\.com\s*;/i.test(line))return false;
    const from=line.match(/\bheader\.from\s*=\s*([\w.-]+)/i)?.[1]?.toLowerCase();
    return from===domain&&/\bdmarc\s*=\s*pass\b/i.test(line);
  });
}
export function orderWindow(o) {
  const created=Number(o?.createdAtMs);
  const valid=Number.isSafeInteger(created)&&created>0&&Number.isFinite(Number(o?.amount))&&o.amount>=10&&o.amount<=2000&&normalizeUpi(o.payerUpi)&&o.firebaseUid&&o.accNo;
  return valid ? {start:created-60_000,end:created+20*60_000}:null;
}
export function matchReceiptToOrders(orders,receipt,now=Date.now()) {
  if(!receipt||!Number.isSafeInteger(receipt.amountCents)||!/^[0-9]{12}$/.test(receipt.utr||''))return {reason:'Invalid receipt'};
  const tx=Date.parse(receipt.transactionAt);
  if(!Number.isFinite(tx)||tx>now+2*60_000||tx<now-48*3600_000)return {reason:'Receipt timestamp outside window'};
  // Compare all overlapping orders, even PAID ones, to avoid ambiguous identity attribution.
  const overlapping=Object.entries(orders||{}).filter(([id,o])=>{
    const window=orderWindow(o);
    return /^PCX[A-F0-9]{18}$/.test(id)&&window&&amountToCents(o.amount)===receipt.amountCents&&normalizeUpi(o.payerUpi)===receipt.payerUpi&&tx>=window.start&&tx<=window.end;
  });
  const pending=overlapping.filter(([,o])=>o.status==='PENDING');
  if(pending.length===1&&overlapping.length===1)return {id:pending[0][0],order:pending[0][1]};
  return {reason:overlapping.length>1?'Ambiguous same-payer same-amount order':'No unique pending order'};
}

/** Pure compare-and-swap guard. Call inside RTDB transaction on usedReceipts. */
export function receiptReservation(existing,keys,receipt,orderId,when) {
  const obj=existing||{};
  const u=obj[keys.utr],t=obj[keys.transaction],legacy=keys.legacy?obj[keys.legacy]:null;
  if(legacy&&(legacy.orderId!==orderId||legacy.famappTransactionId!==receipt.famappTransactionId))return null;
  if((u&&u.orderId!==orderId)||(t&&t.orderId!==orderId))return null;
  if((u&&u.txId!==receipt.famappTransactionId)||(t&&t.utr!==receipt.utr))return null;
  const entry={orderId,utr:receipt.utr,txId:receipt.famappTransactionId,reservedAt:when};
  return {...obj,[keys.utr]:u||entry,[keys.transaction]:t||entry};
}
