const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {TimelineStore}=require('./timeline-resources.cjs'),{configure}=require('../electron/capture-codec.cjs'),{replayRecordId}=require('../electron/replay-parsers.cjs');
test('interrupted encrypted recording-window compaction resumes and preserves other video originals',async t=>{
 const f=fixture(t),window={sessionId:f.session.id,records:[{id:f.session.id,from:null,to:1500},{id:crypto.randomUUID(),from:1501,to:10000}]},compact=f.store.compactChunk.bind(f.store);let calls=0;
 f.store.compactChunk=(...args)=>{if(++calls===2)throw Error('fixture interrupted recording-window rewrite');return compact(...args);};
 const result=await f.store.repairReplay(f.session,{...f.source,window},[],[]);assert.equal(result.committed,true);assert.match(result.error,/interrupted/);const restored=f.create(),summary=await restored.analyze(f.session);assert.equal(summary.chats,1);assert.equal(summary.donations,0);assert.equal(summary.uniqueParticipants,1);assert.equal((await restored.queryAll([f.session])).events[0].text,'keep other');assert.equal(fs.existsSync(path.join(restored.folder(f.session.id),'deletion.enc')),false);
});
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'replay-repair-')),key=crypto.randomBytes(32),storage={isEncryptionAvailable:()=>true},session={id:crypto.randomUUID(),startedAt:1000,endedAt:10000},source={platform:'chzzk',videoId:'123'};
 const create=()=>configure(new TimelineStore(root,storage,{chunkEventLimit:2,autoFlushEvents:2}),key),store=create();
 const id=name=>replayRecordId('chzzk','donation',name),canonical=id('new'),aliases=[id('old-object'),id('old-string')],hidden=replayRecordId('chzzk','chat','hidden');
 const add=(id,type,participantKey,text,sourceVideoId='123')=>{store.appendBatch(session,[{type:'participant',key:participantKey,platform:'chzzk',displayName:participantKey,observedAt:2000},{type,id,platform:'chzzk',participantKey,displayName:participantKey,text,timestamp:2000,receivedAt:id===canonical?4000:3000,origin:'vod-replay',sourceVideoId,...(type==='donation'?{amountMicros:5000000000,currency:'KRW'}:{})}]);};
 for(const value of [...aliases,canonical])add(value,'donation','public','same');add(hidden,'chat','hidden-only','hidden');add(replayRecordId('chzzk','chat','other'),'chat','other','keep other','999');store.flush(session);
 t.after(()=>{const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'replay-repair-'));require('./timeline-resources.cjs').closeUnder(resolved);fs.rmSync(resolved,{recursive:true,force:true});});return{root,key,store,create,session,source,canonical,aliases,hidden};
}
async function verify(f,store=f.store){
 const summary=await store.analyze(f.session);assert.equal(summary.donations,1);assert.equal(summary.chats,1);assert.equal(summary.money.KRW,5000000000);assert.equal(summary.uniqueParticipants,2);
 const events=[];for await(const event of store.events(f.session))if(['chat','donation'].includes(event.type))events.push(event);assert.deepEqual(events.map(event=>event.text).sort(),['keep other','same']);assert.equal(events.find(event=>event.id===f.canonical).receivedAt,3000);
}
test('repair removes only confirmed aliases/hidden IDs and orphan profiles while preserving other sources',async t=>{
 const f=fixture(t),result=await f.store.repairReplay(f.session,f.source,[{id:f.canonical,aliases:f.aliases}],[f.hidden]);assert.equal(result.committed,true);assert.ok(result.changed>0);await verify(f);const second=await f.store.repairReplay(f.session,f.source,[{id:f.canonical,aliases:f.aliases}],[f.hidden]);assert.equal(second.changed,0);
});
test('a failed repair intent write leaves every original untouched',async t=>{
 const f=fixture(t),atomic=f.store.atomic.bind(f.store);f.store.atomic=(file,...args)=>{if(path.basename(file)==='deletion.enc')throw Error('fixture intent locked');return atomic(file,...args);};const result=await f.store.repairReplay(f.session,f.source,[{id:f.canonical,aliases:f.aliases}],[f.hidden]);assert.equal(result.committed,false);assert.match(result.error,/intent locked/);assert.equal((await f.store.analyze(f.session)).donations,3);assert.equal(fs.existsSync(path.join(f.store.folder(f.session.id),'deletion.enc')),false);
});
test('a real encrypted partial rewrite recovers idempotently in a fresh store',async t=>{
 const f=fixture(t),compact=f.store.compactChunk.bind(f.store);let calls=0;f.store.compactChunk=(...args)=>{if(++calls===2)throw Error('fixture interrupted rewrite');return compact(...args);};const result=await f.store.repairReplay(f.session,f.source,[{id:f.canonical,aliases:f.aliases}],[f.hidden]);assert.equal(result.committed,true);assert.match(result.error,/interrupted/);assert.equal(fs.existsSync(path.join(f.store.folder(f.session.id),'deletion.enc')),true);await verify(f,f.create());assert.equal(fs.existsSync(path.join(f.store.folder(f.session.id),'deletion.enc')),false);
});
test('the canonical copy must exist before an alias can be removed',async t=>{
 const f=fixture(t),missing=replayRecordId('chzzk','donation','not-saved');await assert.rejects(()=>f.store.repairReplay(f.session,f.source,[{id:missing,aliases:f.aliases}],[]),/새 원문 저장/);assert.equal((await f.store.analyze(f.session)).donations,3);
});
