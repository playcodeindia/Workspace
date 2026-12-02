/* PlaycodeX cashback policy; integer paise, each component rounded once. */
(function(root,factory){const policy=factory();if(typeof module==='object'&&module.exports)module.exports=policy;else root.PlaycodeCashback=policy;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  function calculate(amount){const p=Math.round(Number(amount)*100);if(!Number.isSafeInteger(p)||p<1000||p>100000000)throw new Error('Invalid code amount');const surgeRate=p>=50000?5:p>30000?3:0;const part=r=>Math.round(p*r/100);const discount=part(16),igst=part(5),surge=part(surgeRate);return {policyVersion:1,orderAmount:p/100,discountRate:16,igstRate:5,surgeRate,discount:discount/100,igst:igst/100,surge:surge/100,amount:(discount-igst-surge)/100};}
  return {calculate};
});
