const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {writeExport,settleExports}=require('../electron/export-files.cjs');
const {ArchiveGate}=require('../electron/archive-gate.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'atomic-export-'));t.after(()=>{const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'atomic-export-'));fs.rmSync(resolved,{recursive:true,force:true});});return{root,file:path.join(root,'result.json')};}
const write=(file,text)=>fsp.writeFile(file,text,{flag:'wx',mode:0o600});

test('a partial export write preserves the destination and removes its plaintext temporary file',async t=>{
  const {root,file}=fixture(t);fs.writeFileSync(file,'complete old file');
  await assert.rejects(writeExport(file,async temporary=>{await write(temporary,'partial');throw Error('interrupted write');}),/interrupted write/);
  assert.equal(fs.readFileSync(file,'utf8'),'complete old file');assert.deepEqual(fs.readdirSync(root),['result.json']);
});

test('same-path commits preserve the later successful request even when the earlier preparation finishes last',async t=>{
  const {root,file}=fixture(t),ready=Promise.withResolvers(),release=Promise.withResolvers();
  const old=writeExport(file,async temporary=>{await write(temporary,'old JSON');ready.resolve();await release.promise;});await ready.promise;
  assert.equal(await writeExport(file,temporary=>write(temporary,'new JSONL')),true);release.resolve();assert.equal(await old,false);
  assert.equal(fs.readFileSync(file,'utf8'),'new JSONL');assert.deepEqual(fs.readdirSync(root),['result.json']);
});

test('a later failed request cannot discard an earlier successful export',async t=>{
  const {file}=fixture(t),ready=Promise.withResolvers(),release=Promise.withResolvers();
  const old=writeExport(file,async temporary=>{await write(temporary,'complete');ready.resolve();await release.promise;});await ready.promise;
  await assert.rejects(writeExport(file,async temporary=>{await write(temporary,'incomplete');throw Error('failed later request');}),/failed later request/);
  release.resolve();assert.equal(await old,true);assert.equal(fs.readFileSync(file,'utf8'),'complete');
});

test('a failed destination replacement retains existing data and cleans temporary output',async t=>{
  const {root,file}=fixture(t);fs.mkdirSync(file);fs.writeFileSync(path.join(file,'keep'),'retained');
  await assert.rejects(writeExport(file,temporary=>write(temporary,'replacement')));
  assert.equal(fs.readFileSync(path.join(file,'keep'),'utf8'),'retained');assert.deepEqual(fs.readdirSync(root),['result.json']);
});

test('shutdown settlement waits through writing and cleanup while other destinations remain independent',async t=>{
  const {root,file}=fixture(t),ready=Promise.withResolvers(),release=Promise.withResolvers();let drained=false;
  const held=writeExport(file,async temporary=>{await write(temporary,'complete');ready.resolve();await release.promise;});await ready.promise;
  const settling=settleExports().then(()=>{drained=true;});await Promise.resolve();assert.equal(drained,false);
  const other=path.join(root,'other.json');assert.equal(await writeExport(other,temporary=>write(temporary,'other')),true);
  release.resolve();await Promise.all([held,settling]);assert.equal(drained,true);
  assert.deepEqual(fs.readdirSync(root).sort(),['other.json','result.json']);
});

test('archive mutations wait until an export finishes its file replacement',async t=>{
  const {file}=fixture(t),gate=new ArchiveGate(),ready=Promise.withResolvers(),release=Promise.withResolvers();let mutated=false;
  const saving=writeExport(file,async temporary=>{await write(temporary,'snapshot');ready.resolve();await release.promise;},operation=>gate.read(operation));await ready.promise;
  const mutation=gate.write(()=>{assert.equal(fs.readFileSync(file,'utf8'),'snapshot');mutated=true;});await Promise.resolve();assert.equal(mutated,false);
  release.resolve();await Promise.all([saving,mutation]);assert.equal(mutated,true);
});
