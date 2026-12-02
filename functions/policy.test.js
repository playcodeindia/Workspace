const {test}=require('node:test');const assert=require('node:assert/strict');const {calculate}=require('./cashback-policy');
test('tiers and boundaries',()=>{for(const [a,s,c] of [[100,0,11],[300,0,33],[301,3,24.08],[499,3,39.92],[500,5,30],[1000,5,60]]){const r=calculate(a);assert.equal(r.surgeRate,s);assert.equal(r.amount,c);}});
test('invalid and fractional values',()=>{assert.throws(()=>calculate(0));assert.throws(()=>calculate(NaN));assert.equal(calculate(300.01).surgeRate,3);assert.equal(calculate(499.99).surgeRate,3);});
