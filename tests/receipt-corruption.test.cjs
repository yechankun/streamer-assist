const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {IngressQueue}=require('../electron/ingress-queue.cjs'),{encode}=require('../electron/capture-codec.cjs');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'assist-receipt-corrupt-')),messages=[],engine={current:{id:crypto.randomUUID(),chatCaptureMode:'live'},sessions:[],ingest:message=>messages.push(message.id),capture:message=>messages.push(message.id),captureRetries:new Map(),retryCapture(){}},store={directory:root,key:crypto.randomBytes(32),pendingBytes:0,maxPendingBytes:1000000,flush:async()=>true},queue=new IngressQueue({engine,store,maxMemoryBytes:-1});let clock=Date.now()*1000;
 t.after(async()=>{await queue.close();const resolved=fs.realpathSync(root);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(resolved).startsWith('assist-receipt-corrupt-'));assert.equal(fs.lstatSync(root).isSymbolicLink(),false);fs.rmSync(resolved,{recursive:true,force:true});});
 const name=()=>String(++clock).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc',file=(name,area='')=>path.join(root,'receipts',area,name),row=(id,sessionId=engine.current.id)=>({sessionId,now:1000,receiptSequence:++clock,message:{id,platform:'chzzk',text:'PRIVATE '+id}}),damage=file=>{const bytes=fs.readFileSync(file),broken=Buffer.from(bytes);broken[broken.length-1]^=1;fs.writeFileSync(file,broken);return{bytes,broken};};
 return{root,engine,store,queue,messages,name,file,row,damage};
}
async function until(check){const end=Date.now()+2000;while(!check()){if(Date.now()>end)throw Error('receipt test condition timed out');await new Promise(resolve=>setTimeout(resolve,5));}}

test('damaged receipts at multiple batch boundaries preserve their bytes while healthy and new input drain',async t=>{
 const f=fixture(t),names=[],broken=new Map();for(let i=0;i<23;i++){const name=f.name();names.push(name);await f.queue.rpc('write',name,[f.row('message-'+i)]);if(i===0||i===21)broken.set(name,f.damage(f.file(name)).broken);}
 await f.queue.restore();await f.queue.drain();assert.deepEqual(f.messages,Array.from({length:23},(_,i)=>i).filter(i=>i!==0&&i!==21).map(i=>'message-'+i));assert.equal(f.queue.pending,0);assert.equal(f.queue.corrupt,2);
 for(const [name,bytes]of broken)assert.deepEqual(fs.readFileSync(f.file(name,'corrupt')),bytes);assert.deepEqual(await f.queue.rpc('list'),[]);
 f.queue.push({platform:'chzzk',id:'fresh',text:'normal'},2000);await f.queue.drain();assert.equal(f.messages.at(-1),'fresh');assert.equal(f.queue.corrupt,2);assert.equal(f.queue.error,'');
});
test('damaged unmatched receipts do not block active input and repaired bytes recover the correct original session',async t=>{
 const f=fixture(t),unknown=crypto.randomUUID(),name=f.name();await f.queue.rpc('quarantine',name,[f.row('unmatched',unknown)]);const original=f.damage(f.file(name,'unmatched')).bytes,valid=f.name();await f.queue.rpc('write',valid,[f.row('active')]);await f.queue.restore();await f.queue.drain();assert.deepEqual(f.messages,['active']);assert.equal(f.queue.unmatched,0);assert.equal(f.queue.corrupt,1);
 f.engine.sessions.push({id:unknown,chatCaptureMode:'live'});fs.writeFileSync(f.file(name,'corrupt-unmatched'),original);await f.queue.restore();await f.queue.drain();assert.deepEqual(f.messages,['active','unmatched']);assert.equal(f.queue.corrupt,0);assert.equal(f.engine.current.id===unknown,false);
});
test('decodable but invalid receipt schemas are isolated without dropping a valid sibling',async t=>{
 const f=fixture(t);await f.queue.rpc('list');for(const value of [{message:{}},[{now:1000}]])fs.writeFileSync(f.file(f.name()),encode(value,f.store.key));await f.queue.rpc('write',f.name(),[f.row('valid')]);await f.queue.restore();await f.queue.drain();assert.deepEqual(f.messages,['valid']);assert.equal(f.queue.corrupt,2);
});
test('a path error stays retryable and is never classified as corrupt ciphertext',async t=>{
 const f=fixture(t);await f.queue.rpc('list');const name=f.name(),target=f.file(name);fs.mkdirSync(target);await f.queue.rpc('write',f.name(),[f.row('valid')]);
 try{await f.queue.restore();await until(()=>f.queue.error);assert.match(f.queue.error,/파일/);assert.equal(f.queue.corrupt,0);assert.equal(fs.lstatSync(target).isDirectory(),true);assert.deepEqual(f.messages,[]);}
 finally{assert.equal(path.dirname(target),path.join(f.root,'receipts'));fs.rmdirSync(target);fs.writeFileSync(target,encode([f.row('path-repaired')],f.store.key));f.queue.schedule();await f.queue.drain();}assert.deepEqual(f.messages,['path-repaired','valid']);
});
test('an isolation destination failure preserves the original until the path is repaired',async t=>{
 const f=fixture(t),name=f.name();await f.queue.rpc('write',name,[f.row('damaged')]);const {broken}=f.damage(f.file(name)),obstruction=path.join(f.root,'receipts','corrupt');fs.writeFileSync(obstruction,'fixture obstruction');
 try{await assert.rejects(f.queue.restore(),/경로/);assert.deepEqual(fs.readFileSync(f.file(name)),broken);}
 finally{fs.unlinkSync(obstruction);}await f.queue.restore();await f.queue.drain();assert.equal(f.queue.corrupt,1);assert.deepEqual(fs.readFileSync(f.file(name,'corrupt')),broken);
});
test('two damaged copies with one filename are both preserved and independently repaired',async t=>{
 const f=fixture(t),name=f.name(),good=[];await f.queue.rpc('write',name,[f.row('first')]);good.push(f.damage(f.file(name)).bytes);await f.queue.restore();await f.queue.drain();await f.queue.rpc('write',name,[f.row('second')]);good.push(f.damage(f.file(name)).bytes);await f.queue.restore();await f.queue.drain();assert.equal(f.queue.corrupt,2);const names=fs.readdirSync(path.join(f.root,'receipts','corrupt'));assert.equal(names.length,2);assert.ok(names.includes(name));fs.writeFileSync(f.file(name,'corrupt'),good[0]);fs.writeFileSync(f.file(names.find(row=>row!==name),'corrupt'),good[1]);await f.queue.restore();await f.queue.drain();assert.deepEqual([...f.messages].sort(),['first','second']);assert.equal(f.queue.corrupt,0);
});
test('targeted privacy deletion cannot silently retain unreadable bytes; full clear removes both corrupt areas and interrupted files',async t=>{
 const f=fixture(t),active=f.name(),unmatched=f.name();await f.queue.rpc('write',active,[f.row('active')]);await f.queue.rpc('quarantine',unmatched,[f.row('unmatched',crypto.randomUUID())]);f.damage(f.file(active));f.damage(f.file(unmatched,'unmatched'));await f.queue.restore();await f.queue.drain();assert.equal(f.queue.corrupt,2);await assert.rejects(f.queue.removeUnmatchedPlatform('youtube'),/삭제 범위/);await assert.rejects(f.queue.assertRecoverable(),/삭제 범위/);
 for(const [name,area]of [[active,'corrupt'],[unmatched,'corrupt-unmatched']])fs.copyFileSync(f.file(name,area),f.file(name+'.tmp',area));await f.queue.clearReceipts();assert.equal(f.queue.corrupt,0);for(const area of ['corrupt','corrupt-unmatched'])assert.deepEqual(fs.readdirSync(path.join(f.root,'receipts',area)),[]);await f.queue.assertRecoverable();
});
test('a junction in a recovery area is rejected without reading or deleting its target',async t=>{
 const f=fixture(t);await f.queue.rpc('list');const other=path.join(f.root,'other'),link=path.join(f.root,'receipts','corrupt'),name=f.name();fs.mkdirSync(other);fs.writeFileSync(path.join(other,name),'keep target');fs.symlinkSync(other,link,'junction');await assert.rejects(f.queue.restore(),/경로/);await assert.rejects(f.queue.clearReceipts(),/경로/);assert.equal(fs.readFileSync(path.join(other,name),'utf8'),'keep target');
});
