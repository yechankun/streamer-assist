const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {DateCleanup}=require('../electron/date-cleanup.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-date-cleanup-')),key=crypto.randomBytes(32);
  const storage={isEncryptionAvailable:()=>true,encryptString(text){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([c.update(text),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]);},decryptString(bytes){const c=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));c.setAuthTag(bytes.subarray(12,28));return Buffer.concat([c.update(bytes.subarray(28)),c.final()]).toString();}};
  t.after(()=>{const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'streamer-date-cleanup-'));assert.ok(!fs.lstatSync(root).isSymbolicLink());fs.rmSync(resolved,{recursive:true,force:true});});
  const plan={timeZone:'UTC',targets:[{id:crypto.randomUUID(),startedAt:Date.parse('2026-10-01T00:00:00Z'),dates:['2026-10-01']}]};
  return{root,storage,plan,cleaner:new DateCleanup(root,storage)};
}
test('date cleanup saves encrypted selection before AI, raw and metadata phases, and retries from its durable phase',async t=>{
  const f=fixture(t),calls=[];f.cleaner.begin(f.plan);assert.ok(!fs.readFileSync(f.cleaner.file).includes(Buffer.from('2026-10-01')));
  const steps={purge:async()=>calls.push('ai'),remove:async()=>{calls.push('raw');throw Error('raw locked');},finalize:async()=>calls.push('metadata')};
  await assert.rejects(f.cleaner.run(steps),/raw locked/);assert.equal(f.cleaner.pending.phase,'raw');assert.ok(f.cleaner.retryAt>Date.now());assert.deepEqual(calls,['ai','raw']);
  const restarted=new DateCleanup(f.root,f.storage);restarted.load();assert.equal(restarted.pending.timeZone,'UTC');
  await restarted.run({...steps,remove:async()=>calls.push('raw retry')});assert.deepEqual(calls,['ai','raw','raw retry','metadata']);assert.ok(!fs.existsSync(f.cleaner.file));
});
test('failed AI cleanup never enters raw deletion and keeps a retryable confirmed selection',async t=>{
  const f=fixture(t);f.cleaner.begin(f.plan);let raw=0;await assert.rejects(f.cleaner.run({purge:async()=>{throw Error('AI locked');},remove:async()=>raw++,finalize:async()=>{}}),/AI locked/);
  assert.equal(raw,0);assert.equal(f.cleaner.pending.phase,'ai');assert.ok(fs.existsSync(f.cleaner.file));
});
test('failed metadata checkpoint is retried without repeating raw deletion',async t=>{
  const f=fixture(t),calls=[];f.cleaner.begin(f.plan);let locked=true;
  const steps={purge:async()=>calls.push('ai'),remove:async()=>calls.push('raw'),finalize:async()=>{calls.push('metadata');if(locked)throw Error('checkpoint locked');}};
  await assert.rejects(f.cleaner.run(steps),/checkpoint locked/);locked=false;await f.cleaner.run(steps);assert.deepEqual(calls,['ai','raw','metadata','metadata']);
});
test('failed intent replacement cannot start deletion or advance the saved phase',async t=>{
  const f=fixture(t),rename=fs.renameSync;let locked=true;t.mock.method(fs,'renameSync',(from,to)=>{if(locked&&to===f.cleaner.file)throw Error('intent locked');return rename(from,to);});
  assert.throws(()=>f.cleaner.begin(f.plan),/intent locked/);assert.equal(f.cleaner.pending,null);locked=false;f.cleaner.begin(f.plan);locked=true;let raw=0;
  await assert.rejects(f.cleaner.run({purge:async()=>{},remove:async()=>raw++,finalize:async()=>{}}),/intent locked/);assert.equal(raw,0);assert.equal(f.cleaner.pending.phase,'ai');
});
test('concurrent retries share one operation and cannot overwrite another confirmed selection',async t=>{
  const f=fixture(t);f.cleaner.begin(f.plan);assert.throws(()=>f.cleaner.begin(f.plan),/이전 날짜/);
  let release;const gate=new Promise(resolve=>{release=resolve;}),steps={purge:()=>gate,remove:async()=>{},finalize:async()=>{}},first=f.cleaner.run(steps);assert.equal(f.cleaner.run(steps),first);release();await first;
});
