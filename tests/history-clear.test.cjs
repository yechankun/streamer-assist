const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {HistoryClear}=require('../electron/history-clear.cjs'),{RecordStore}=require('../electron/record-store.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-history-clear-')),key=crypto.randomBytes(32),id=crypto.randomUUID();
  const storage={isEncryptionAvailable:()=>true,encryptString(value){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv),bytes=Buffer.concat([c.update(value),c.final()]);return Buffer.concat([iv,c.getAuthTag(),bytes]);},decryptString(bytes){const c=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));c.setAuthTag(bytes.subarray(12,28));return Buffer.concat([c.update(bytes.subarray(28)),c.final()]).toString();}};
  t.after(()=>{const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'streamer-history-clear-'));assert.ok(!fs.lstatSync(root).isSymbolicLink());fs.rmSync(resolved,{recursive:true,force:true});});
  const files=['timeline-data/'+id+'/000000000001.enc','timeline-data/receipts/unmatched/0000000000000000-'+id+'.enc.tmp','timeline-data/receipts/corrupt/0000000000000000-'+id+'.enc','timeline-data/receipts/corrupt-unmatched/0000000000000000-'+id+'.enc.tmp','ai/jobs/'+id+'/prompt.txt','ai/results.enc','replay-jobs.enc','replay-work/'+id+'/source.enc','records.enc.tmp','records-legacy-sessions.json.enc','sessions.json.corrupt-123','date-cleanup.enc','date-cleanup.enc.tmp'];
  const keep=['accounts.enc','preferences.json','timeline-data/capture-key.enc','ai/credentials.enc','ai/settings.json','ai/profiles/private.enc','replay-tools/tool.exe','unrelated.txt'];
  for(const relative of [...files,...keep]){const target=path.join(root,...relative.split('/'));fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,storage.encryptString(relative));}
  const records=new RecordStore(root,storage);records.save({sessions:[{id}],current:null});
  // Legacy migration intentionally removes plaintext; recreate an owned recovery file.
  fs.writeFileSync(path.join(root,'sessions.json.corrupt-123'),'old plaintext recovery');
  const cleaner=new HistoryClear(root,storage,records),commit=({id,temporary})=>records.save({sessions:[],current:null,historyGeneration:id},{temporary});
  return{root,storage,records,cleaner,commit,id,files:files.filter(name=>fs.existsSync(path.join(root,...name.split('/')))),keep};
}
test('full deletion commits only owned history paths and keeps connection, settings and encryption keys',async t=>{
  const f=fixture(t),before=new Map(f.keep.map(name=>[name,fs.readFileSync(path.join(f.root,...name.split('/')))]));
  assert.deepEqual(await f.cleaner.execute(f.commit),{committed:true,pending:false});
  assert.deepEqual(f.records.load().sessions,[]);
  for(const name of f.files)assert.equal(fs.existsSync(path.join(f.root,...name.split('/'))),false,name);
  for(const [name,bytes]of before)assert.deepEqual(fs.readFileSync(path.join(f.root,...name.split('/'))),bytes,name);
  assert.ok(!fs.existsSync(f.cleaner.file));assert.ok(!fs.readdirSync(f.root).some(name=>/^history-clear-/.test(name)));
});
test('failed primary replacement restores every staged byte and the prior primary checkpoint',async t=>{
  const f=fixture(t),before=fs.readFileSync(f.records.file),old=new Map(f.files.map(name=>[name,fs.readFileSync(path.join(f.root,...name.split('/')))])),rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{if(to===f.records.file)throw Error('primary locked');return rename(from,to);});
  await assert.rejects(f.cleaner.execute(f.commit),/primary locked/);
  assert.deepEqual(fs.readFileSync(f.records.file),before);
  for(const [name,bytes]of old)assert.deepEqual(fs.readFileSync(path.join(f.root,...name.split('/'))),bytes,name);
  assert.ok(!fs.existsSync(f.cleaner.file));assert.equal(f.cleaner.blocked,false);
});
test('a partially staged failure restores prior originals, results and receipts',async t=>{
  const f=fixture(t),rename=fs.renameSync,source=path.join(f.root,'ai','results.enc'),before=fs.readFileSync(f.records.file);
  t.mock.method(fs,'renameSync',(from,to)=>{if(from===source)throw Error('result locked');return rename(from,to);});
  await assert.rejects(f.cleaner.execute(f.commit),/result locked/);assert.deepEqual(fs.readFileSync(f.records.file),before);
  for(const name of f.files)assert.ok(fs.existsSync(path.join(f.root,...name.split('/'))),name);
});
test('startup rolls back an interrupted precommit staging transaction before reopening writers',async t=>{
  const f=fixture(t),plan={id:crypto.randomUUID(),paths:f.cleaner.collect()};f.cleaner.write(plan);await f.cleaner.stage(plan);
  assert.ok(!fs.existsSync(path.join(f.root,'ai','results.enc')));
  const restarted=new HistoryClear(f.root,f.storage,new RecordStore(f.root,f.storage));
  assert.deepEqual(await restarted.recover(),{committed:false,pending:false});
  assert.equal(f.records.load().sessions[0].id,f.id);for(const name of f.files)assert.ok(fs.existsSync(path.join(f.root,...name.split('/'))),name);
});
test('a committed deletion with locked trash stays pending and retry preserves fresh history and AI results',async t=>{
  const f=fixture(t),rm=fsp.rm;let locked=true;t.mock.method(fsp,'rm',async(...args)=>{if(locked)throw Error('trash locked');return rm(...args);});
  assert.deepEqual(await f.cleaner.execute(f.commit),{committed:true,pending:true});const generation=f.records.load().historyGeneration;
  const fresh='timeline-data/'+crypto.randomUUID()+'/new.enc',target=path.join(f.root,...fresh.split('/'));fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,'fresh original');
  fs.writeFileSync(path.join(f.root,'ai','results.enc'),'fresh analysis');f.records.save({sessions:[{id:'fresh'}],current:null});assert.equal(f.records.load().historyGeneration,generation);
  await assert.rejects(f.cleaner.execute(f.commit),/이전 기록/);assert.ok(fs.existsSync(target));
  locked=false;const restarted=new HistoryClear(f.root,f.storage,new RecordStore(f.root,f.storage));assert.deepEqual(await restarted.recover(),{committed:true,pending:false});
  assert.equal(fs.readFileSync(target,'utf8'),'fresh original');assert.equal(fs.readFileSync(path.join(f.root,'ai','results.enc'),'utf8'),'fresh analysis');assert.equal(f.records.load().sessions[0].id,'fresh');
});
test('rollback conflicts preserve both copies and the durable intent for recovery',async t=>{
  const f=fixture(t),plan={id:crypto.randomUUID(),paths:['ai/results.enc']};f.cleaner.write(plan);await f.cleaner.stage(plan);const original=path.join(f.root,'ai','results.enc');fs.writeFileSync(original,'conflicting new file');
  await assert.rejects(f.cleaner.recover(),/복구 경로/);assert.equal(f.cleaner.blocked,true);assert.ok(fs.existsSync(f.cleaner.file));assert.equal(fs.readFileSync(original,'utf8'),'conflicting new file');assert.ok(fs.existsSync(path.join(f.cleaner.stageRoot(plan),'0')));
});
test('invalid recovery intent cannot stage or remove the primary checkpoint or unrelated paths',async t=>{
  const f=fixture(t);for(const relative of ['records.enc','accounts.enc','../outside','timeline-data/capture-key.enc','ai/credentials.enc',null]){
    f.cleaner.write({id:crypto.randomUUID(),paths:[relative]});await assert.rejects(f.cleaner.recover());assert.equal(f.cleaner.blocked,true);assert.equal(f.records.load().sessions[0].id,f.id);
  }
});
test('a directory in place of an owned history file fails before any original is staged',async t=>{
  const f=fixture(t),blocked=path.join(f.root,'replay-jobs.enc.tmp');fs.mkdirSync(blocked);await assert.rejects(f.cleaner.execute(f.commit),/정리 파일/);
  assert.ok(!fs.existsSync(f.cleaner.file));assert.equal(f.records.load().sessions[0].id,f.id);
});
test('history generation survives ordinary saves and does not advance on failed replacement',async t=>{
  const f=fixture(t);await f.cleaner.execute(f.commit);const generation=f.records.historyGeneration,rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{if(to===f.records.file)throw Error('locked');return rename(from,to);});
  assert.throws(()=>f.records.save({historyGeneration:crypto.randomUUID()}),/locked/);assert.equal(f.records.historyGeneration,generation);
  assert.throws(()=>f.records.save({}, {temporary:path.join(f.root,'accounts.enc')}),/저장 경로/);
});
test('active sign-in work stays in place while retained analysis work is removed',async t=>{
  const f=fixture(t),id=require('node:crypto').randomUUID(),file=path.join(f.root,'ai','jobs',id,'login-state.enc');fs.mkdirSync(path.dirname(file));fs.writeFileSync(file,'active login state');f.cleaner.preserveJobIds=()=>[id];
  await f.cleaner.execute(f.commit);assert.equal(fs.readFileSync(file,'utf8'),'active login state');assert.equal(fs.existsSync(path.join(f.root,'ai','jobs',f.id)),false);
});
test('full clear keeps unrelated files in the receipt folders while deleting owned receipts',async t=>{
  const f=fixture(t),files=['timeline-data/receipts/notes.txt','timeline-data/receipts/unmatched/keep.txt'];
  for(const relative of files)fs.writeFileSync(path.join(f.root,...relative.split('/')),'unrelated file');
  await f.cleaner.execute(f.commit);
  for(const relative of files)assert.equal(fs.readFileSync(path.join(f.root,...relative.split('/')),'utf8'),'unrelated file');
});
