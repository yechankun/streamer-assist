const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {TimelineStore,closeUnder}=require('./timeline-resources.cjs'),{configure}=require('../electron/capture-codec.cjs');
const secure={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()};
function fixture(t,{legacy=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'history-isolation-')),store=new TimelineStore(root,secure),cleanup=[];
 if(!legacy)configure(store,crypto.randomBytes(32));
 const session=title=>({id:crypto.randomUUID(),title,startedAt:1000000,endedAt:2000000}),bad=session('Unreadable Twitch'),good=session('Healthy CHZZK');
 const chat=(s,id,offset=0)=>store.append(s,{type:'chat',id,platform:s===bad?'twitch':'chzzk',text:id,timestamp:s.startedAt+offset});
 const file=s=>path.join(root,s.id,fs.readdirSync(path.join(root,s.id)).find(name=>/^\d{12}\.enc$/.test(name)));
 t.after(async()=>{for(const close of cleanup)await close();const target=fs.realpathSync(root);assert.ok(target.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'history-isolation-'));closeUnder(root);fs.rmSync(root,{recursive:true,force:true});});
 return {root,store,bad,good,chat,file,cleanup};
}
test('a corrupt encrypted chunk leaves healthy platform/date pages readable and explicitly incomplete',async t=>{
 const {store,bad,good,chat,file}=fixture(t);chat(bad,'unreadable',900000);for(let i=0;i<205;i++)chat(good,'healthy-'+i,1000+i);store.flush(bad);store.flush(good);
 const date=store.dayOf({timestamp:good.startedAt});store.catalog([bad,good]);const original=fs.readFileSync(file(bad)),healthy=fs.readFileSync(file(good));const corrupt=Buffer.from(original);corrupt[corrupt.length-1]^=1;fs.writeFileSync(file(bad),corrupt);
 const all=[],missing=new Map();let before;
 do{const result=await store.queryAll([bad,good],{platform:'chzzk',dates:[date],limit:100,before});all.push(...result.events);for(const item of result.unavailableSessions||[])missing.set(item.id,item);before=result.hasMore?result.nextCursor:null;}while(before);
 assert.equal(all.length,205);assert.equal(new Set(all.map(row=>row.id)).size,205);assert.ok(all.every(row=>row.platform==='chzzk'));assert.deepEqual([...missing.values()],[{id:bad.id,title:bad.title}]);assert.ok(fs.readFileSync(file(good)).equals(healthy));
 fs.writeFileSync(file(bad),original);const repaired=await store.queryAll([bad,good],{platform:'twitch'});assert.deepEqual(repaired.events.map(row=>row.id),['unreadable']);assert.ok(!repaired.unavailableSessions);
});
test('partial calendar is read-only and does not authorize deletion with an unreadable archive',async t=>{
 const {store,bad,good,chat,file}=fixture(t);chat(bad,'unreadable');chat(good,'healthy');store.flush(bad);store.flush(good);store.catalog([bad,good]);const healthy=fs.readFileSync(file(good));fs.writeFileSync(file(bad),'corrupt fixture');fs.unlinkSync(path.join(store.folder(bad.id),'index.enc'));store.indexes.clear();
 assert.throws(()=>store.catalog([bad,good]));const partial=store.catalog([bad,good],null,[],{allowPartial:true});assert.equal(partial.days[0].chats,1);assert.deepEqual(partial.unavailableSessions,[{id:bad.id,title:bad.title}]);
 await assert.rejects(()=>store.deleteDates([bad,good],[partial.days[0].date],{token:partial.token}));assert.ok(fs.readFileSync(file(good)).equals(healthy));assert.ok(!fs.existsSync(path.join(store.directory,'date-deletion.enc')));
 const result=await store.queryAll([bad,good],{platform:'chzzk'});assert.deepEqual(result.events.map(row=>row.id),['healthy']);assert.equal(result.unavailableSessions.length,1);
});
test('unreadable incremental records reject without advancing a watermark and recover from retained bytes',async t=>{
 const {store,bad,chat,file}=fixture(t);chat(bad,'retained');store.flush(bad);store.catalog([bad]);const original=fs.readFileSync(file(bad)),corrupt=Buffer.from(original);corrupt[corrupt.length-1]^=1;fs.writeFileSync(file(bad),corrupt);
 await assert.rejects(()=>store.queryAll([bad],{updates:{sessionId:bad.id,after:0}}));const head=await store.queryAll([bad],{trackSessionId:bad.id});assert.ok(!head.watermark);assert.equal(head.events.length,0);assert.equal(head.unavailableSessions.length,1);
 fs.writeFileSync(file(bad),original);const update=await store.queryAll([bad],{updates:{sessionId:bad.id,after:0}});assert.equal(update.watermark.seq,1);assert.deepEqual(update.events.map(row=>row.id),['retained']);
});
test('legacy migration failure is isolated before the real history worker while strict catalog remains strict',async t=>{
 const {root,store,bad,good,chat,file,cleanup}=fixture(t,{legacy:true});chat(bad,'unreadable');chat(good,'legacy healthy');store.flush(bad);store.flush(good);fs.writeFileSync(file(bad),'corrupt legacy fixture');
 const {CaptureStore}=require('../electron/capture-store.cjs'),capture=new CaptureStore(root,secure);cleanup.push(()=>capture.shutdown());
 const result=await capture.queryAll([bad,good],{platform:'chzzk'});assert.deepEqual(result.events.map(row=>row.id),['legacy healthy']);assert.deepEqual(result.unavailableSessions,[{id:bad.id,title:bad.title}]);
 await assert.rejects(()=>capture.catalog([bad,good]));const partial=await capture.catalog([bad,good],null,[],{allowPartial:true});assert.equal(partial.days[0].chats,1);assert.deepEqual(partial.unavailableSessions,[{id:bad.id,title:bad.title}]);
 await assert.rejects(()=>capture.queryAll([bad,good],{updates:{sessionId:bad.id,after:0}}));
});
test('cancellation during an unreadable chunk is propagated instead of reported as partial success',async t=>{
 const {store,bad,chat}=fixture(t);chat(bad,'unreadable');store.flush(bad);const controller=new AbortController();store.index=()=>{controller.abort();throw Error('unreadable after cancel');};
 await assert.rejects(()=>store.queryAll([bad],{},{signal:controller.signal}),{name:'AbortError'});
});
