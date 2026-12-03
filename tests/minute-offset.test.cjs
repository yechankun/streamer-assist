const {test}=require('node:test'),assert=require('node:assert/strict');
test('fractional minute bounds keep the exact millisecond at both inclusive edges',async()=>{
 const {minuteOffset}=await import('../src/minute-offset.mjs');
 const events=[245999,246000,246001,269999,270000,270001,497999,498000,498001];
 for(const[from,to,expected]of [['4','4.1',[245999,246000]],['4.1','4.1',[246000]],['4.49','4.5',[269999,270000]],['8.3','8.4',[498000,498001]]]){
  const low=minuteOffset(from),high=minuteOffset(to);assert.deepEqual(events.filter(at=>at>=low&&at<=high),expected);
 }
});
test('millisecond values round trip through the minutes input across short and long broadcasts',async()=>{
 const {minuteOffset}=await import('../src/minute-offset.mjs');
 for(const at of [0,1,2,999,1000,59999,60000,246000,498000,86400000,604800000])assert.equal(minuteOffset(String(at/60000)),at);
 assert.equal(minuteOffset('0.00001'),1);assert.equal(minuteOffset('0.000001'),0);
});
test('blank bounds remain unbounded while zero is explicit and invalid bounds stay invalid',async()=>{
 const {minuteOffset}=await import('../src/minute-offset.mjs');
 for(const value of ['',null,undefined,'  '])assert.equal(minuteOffset(value),undefined);
 assert.equal(minuteOffset('0'),0);assert.ok(minuteOffset('-0.000001')<0);assert.ok(Number.isNaN(minuteOffset('invalid')));assert.equal(minuteOffset(Infinity),Infinity);
});
