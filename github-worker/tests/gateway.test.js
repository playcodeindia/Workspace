import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCandidate,amountToCents,normalizeUpi,approvedGmailAuthentication,matchReceiptToOrders,receiptReservation} from '../reconcile.js';

const subject='You received ₹1.0 in your FamX account';
const text=`Hey Customer,\nYou have successfully received\n\n₹1.0\n\nfrom example@axl\n\nTransaction ID : FMP187281285082\nDate : 10:08 PM IST, 26 December 2026\nUpdated Balance : ₹1.0\nUTR : 123321744280`;
const receipt=parseCandidate(subject,text);
const created=Date.parse('2026-12-26T16:36:00.000Z');
const base={id:'PCX'+'A'.repeat(18),accNo:'123456',firebaseUid:'uid-test',amount:1,payerUpi:'example@axl',createdAtMs:created,status:'PENDING'};

// Make match amount conform to current application minimum ₹10.
const subject10=subject.replace('₹1.0','₹10.00');
const text10=text.replace('₹1.0','₹10.00').replace('Updated Balance : ₹1.0','Updated Balance : ₹151.24');
const receipt10=parseCandidate(subject10,text10);
const good={...base,amount:10};

test('parses FamApp receipt with line breaks in HTML-to-text',()=>{
 assert.deepEqual(receipt,{amountCents:100,famappTransactionId:'FMP187281285082',utr:'123321744280',payerUpi:'example@axl',transactionAt:'2026-12-26T16:38:00.000Z'});
});
test('ignores updated wallet balance and checks subject vs body amount',()=>{
 assert.equal(receipt10.amountCents,1000);
 assert.equal(parseCandidate(subject10,text),null);
 assert.equal(parseCandidate('You paid ₹10 in your FamX account',text10),null);
});
test('exact decimal money parser avoids binary floating errors',()=>{
 assert.equal(amountToCents('99.99'),9999);
 assert.equal(amountToCents('1,200.50'),120050);
 assert.equal(amountToCents('10.123'),null);
 assert.equal(amountToCents(''),null);
});
test('rejects incomplete receipt and malformed payer ID',()=>{
 assert.equal(parseCandidate(subject,text.replace('UTR : 123321744280','UTR : -')),null);
 assert.equal(parseCandidate(subject,text.replace('Transaction ID : FMP187281285082','Transaction ID : -')),null);
 assert.equal(normalizeUpi('not-upi'),null);
});
test('requires Google DMARC pass aligned to expected sender',()=>{
 const goodHeader=`From: FamApp <no-reply@famapp.in>\r\nAuthentication-Results: mx.google.com; dkim=pass header.i=@famapp.in; dmarc=pass header.from=famapp.in\r\nSubject: receipt\r\n\r\nhi`;
 assert.equal(approvedGmailAuthentication(goodHeader,'no-reply@famapp.in'),true);
 assert.equal(approvedGmailAuthentication(goodHeader.replace('dmarc=pass','dmarc=fail'),'no-reply@famapp.in'),false);
 assert.equal(approvedGmailAuthentication(goodHeader,'no-reply@not-famapp.in'),false);
});
test('unique receipt matches exact amount payer and time',()=>{
 assert.equal(matchReceiptToOrders({[good.id]:good},receipt10,Date.parse('2026-12-26T17:00:00Z')).id,good.id);
 assert.equal(matchReceiptToOrders({[good.id]:{...good,payerUpi:'other@axl'}},receipt10,Date.parse('2026-12-26T17:00:00Z')).id,undefined);
 assert.equal(matchReceiptToOrders({[good.id]:{...good,amount:11}},receipt10,Date.parse('2026-12-26T17:00:00Z')).id,undefined);
});
test('identical overlapping payments cannot be auto-assigned',()=>{
 const second={...good,id:'PCX'+'B'.repeat(18)};
 const result=matchReceiptToOrders({[good.id]:good,[second.id]:second},receipt10,Date.parse('2026-12-26T17:00:00Z'));
 assert.equal(result.id,undefined);
 assert.match(result.reason,/Ambiguous/);
});
test('receipts outside the checkout window cannot credit',()=>{
 const old={...good,createdAtMs:created-86400000};
 assert.equal(matchReceiptToOrders({[old.id]:old},receipt10,Date.parse('2026-12-26T17:00:00Z')).id,undefined);
});
test('atomic reservation blocks reused UTR or reused transaction ID',()=>{
 const k={utr:'utr_A',transaction:'tx_A'};
 const a=receiptReservation({},k,receipt10,good.id,'2026-12-26T17:00:00Z');
 assert.ok(a.utr_A&&a.tx_A);
 assert.ok(receiptReservation(a,k,receipt10,good.id,'2026-12-26T17:01:00Z'));
 assert.equal(receiptReservation(a,k,receipt10,'PCX'+'B'.repeat(18),'2026-12-26T17:01:00Z'),null);
 assert.equal(receiptReservation(a,{utr:'utr_A',transaction:'tx_B'}, {...receipt10,famappTransactionId:'FMPNEW1234'},good.id,'2026-12-26T17:01:00Z'),null);
});

test('previous beta receipt ledger entries cannot be re-used for another order',()=>{
 const k={utr:'utr_A',transaction:'tx_A',legacy:'old_hash'};
 const old={old_hash:{orderId:'PCX'+'A'.repeat(18),famappTransactionId:receipt10.famappTransactionId}};
 assert.equal(receiptReservation(old,k,receipt10,'PCX'+'B'.repeat(18),'2026-12-26T17:01:00Z'),null);
});
