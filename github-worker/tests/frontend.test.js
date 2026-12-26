import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';

function browserContext(){
 const elements=new Map(),orders={},cache=new Map();
 const element=id=>{
  if(!elements.has(id))elements.set(id,{value:'',hidden:false,style:{},dataset:{},classList:{add(){},remove(){}},offsetWidth:1,textContent:'',href:'',src:'',disabled:false});
  return elements.get(id);
 };
 const snap=value=>({val:()=>value});
 const refFor=(path)=>({
  child(id){return refFor(path+'/'+id)},
  async set(value){
   const id=path.split('/').at(-1);
   orders[id]={...value,createdAtMs:Date.now()};
  },
  async update(value){Object.assign(orders[path.split('/').at(-1)],value)},
  async once(){const id=path.split('/').at(-1);return snap(orders[id]??null)},
  on(name,listener){const id=path.split('/').at(-1);listener(snap(orders[id]||null))},
  off(){},
  orderByChild(){return {equalTo(){return {async once(){return snap({})}}}}}
 });
 const ctx={
  window:{PCX_UPI_ID:'merchant@upi',PCX_MERCHANT_NAME:'PlaycodeX'},
  document:{getElementById:element,querySelectorAll:()=>[]},
  database:{ref:refFor},
  firebase:{database:{ServerValue:{TIMESTAMP:{'.sv':'timestamp'}}}},
  auth:{currentUser:{uid:'firebase-user'}},
  currentUser:{accNo:'1234',googleUid:'firebase-user',balance:100},
  paymentAmount:99.99,
  sessionStorage:{getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v)},
  crypto:webcrypto,
  URLSearchParams,Date,Number,Math,String,Array,navigator:{userAgent:'Windows'},
  setInterval:()=>1,clearInterval:()=>{},closeModal(){},showModal(){},showAnimatedToast(){},updateBalanceDisplay(){},
 };
 vm.runInNewContext(fs.readFileSync(new URL('../../gateway-checkout.js',import.meta.url),'utf8'),ctx);
 return {ctx,orders,element};
}

test('GitHub Pages UI creates precise amount order but never credits on paid button',async()=>{
 const {ctx,orders,element}=browserContext();
 await ctx.window.PlaycodeGateway.showQR();
 element('pcxPayerUpi').value='payer@okhdfcbank';
 await ctx.window.PlaycodeGateway.create();
 const ids=Object.keys(orders);
 assert.equal(ids.length,1);
 const order=orders[ids[0]];
 assert.equal(order.amount,99.99);
 assert.equal(order.payerUpi,'payer@okhdfcbank');
 assert.equal(order.status,'PENDING');
 assert.match(element('pcxPaymentLink').href,/am=99\.99/);
 assert.match(element('pcxPaymentLink').href,/merchant%40upi/);
 assert.equal(element('pcxQrDetails').hidden,false);
 ctx.window.PlaycodeGateway.paid();
 assert.equal(orders[ids[0]].status,'PENDING');
 assert.equal(ctx.currentUser.balance,100);
});

test('customer-entered UTR is support-only; invalid UTR cannot mark order paid',async()=>{
 const {ctx,orders,element}=browserContext();
 await ctx.window.PlaycodeGateway.showQR();
 element('pcxPayerUpi').value='payer@upi';
 await ctx.window.PlaycodeGateway.create();
 element('userUtrId').value='123456789012';
 await ctx.window.PlaycodeGateway.claim();
 const order=Object.values(orders)[0];
 assert.equal(order.supportUtr,'123456789012');
 assert.equal(order.status,'PENDING');
 assert.equal(ctx.currentUser.balance,100);
});
