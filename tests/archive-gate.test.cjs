const {test}=require('node:test'),assert=require('node:assert/strict');
const {ArchiveGate}=require('../electron/archive-gate.cjs');
test('parallel exports finish before deletion and a queued deletion precedes newer readers',async()=>{
  const gate=new ArchiveGate(),first=Promise.withResolvers(),second=Promise.withResolvers(),order=[];
  const a=gate.read(async()=>{order.push('a');await first.promise;order.push('a-end');});
  const b=gate.read(async()=>{order.push('b');await second.promise;order.push('b-end');});
  const deleting=gate.write(()=>{order.push('delete');});
  const c=gate.read(()=>{order.push('c');});
  await Promise.resolve();assert.deepEqual(order,['a','b']);first.resolve();await a;assert.ok(!order.includes('delete'));
  second.resolve();await Promise.all([b,deleting,c]);assert.deepEqual(order,['a','b','a-end','b-end','delete','c']);
});
test('failed reads and mutations release the archive for the next operation',async()=>{
  const gate=new ArchiveGate();
  await assert.rejects(gate.read(()=>{throw Error('read failed');}),/read failed/);
  await assert.rejects(gate.write(()=>Promise.reject(Error('write failed'))),/write failed/);
  assert.equal(await gate.read(()=>42),42);assert.equal(await gate.write(()=>43),43);
});
