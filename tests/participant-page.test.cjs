const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {CaptureStore}=require('../electron/capture-store.cjs'),{Engine}=require('../electron/engine.cjs'),{participantKey}=require('../electron/chat-analysis.cjs');
function fixture(t,mode='live'){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'participant-page-proof-')),storage={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value),decryptString:value=>value.toString()};
 const store=new CaptureStore(root,storage),engine=new Engine({}, {journal:store});engine.start('participants',120,Date.now(),{chatCaptureMode:mode});
 t.after(async()=>{await store.shutdown();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'participant-page-proof-'));fs.rmSync(resolved,{recursive:true,force:true});});
 const send=(i,n=0,extra={})=>engine.ingest({platform:['chzzk','youtube','twitch'][i%3],kind:'chat',id:i+'-'+n,userId:'viewer-'+i,name:'Private fixture '+String(i).padStart(2,'0'),text:(i%2?'keep':'other')+' message',timestamp:engine.current.startedAt+1000+i*1000+n,subscriber:i%4===0,roles:i%5===0?['moderator']:[],...extra},Date.now());
 return{root,store,engine,session:engine.current,send};
}
async function pages(store,session,filters={},options){const items=[];let total;for(let offset=0;;){const result=await store.participants(session,{...filters,offset,limit:7},options);assert.ok(result.items.length<=7);total??=result.total;assert.equal(result.total,total);items.push(...result.items);if(!result.hasMore)break;assert.ok(result.items.length);offset+=result.items.length;}return{items,total};}

test('complete bounded participant pages include every profile beyond the summary top 30 with stable tie order',async t=>{
 const {root,store,engine,session,send}=fixture(t);for(let i=0;i<70;i++)for(let n=0;n<i%5+1;n++)send(i,n);
 const summary=await store.analyze(session);assert.equal(summary.uniqueParticipants,70);assert.equal(summary.participants.length,30);
 const normal=await pages(store,session),basic=await pages(store,session,{}, {basic:true});assert.equal(normal.total,70);assert.deepEqual(normal,basic);
 const expected=Array.from({length:70},(_,i)=>({key:participantKey(engine.identitySalt,['chzzk','youtube','twitch'][i%3],'viewer-'+i),chats:i%5+1})).sort((a,b)=>b.chats-a.chats||(a.key<b.key?-1:1));
 assert.deepEqual(normal.items.map(row=>({key:row.key,chats:row.chats})),expected);assert.equal(new Set(normal.items.map(row=>row.key)).size,70);assert.ok(normal.items.every(row=>!Object.hasOwn(row,'userId')));
 await store.cancelAnalysis();assert.deepEqual((await store.participants(session,{limit:7})).items,normal.items.slice(0,7));
 assert.ok(!fs.readFileSync(path.join(store.reader.folder(session.id),'analysis-participants.sqlite')).includes(Buffer.from('Private fixture')));
 assert.ok(fs.existsSync(root));
});

test('participant pages match time, platform, text and donation statistics without returning out-of-scope people',async t=>{
 const {store,session,send}=fixture(t);for(let i=0;i<18;i++){send(i);send(i,1,{kind:'donation',currency:'KRW',amountMicros:1000000,text:i%2?'keep donation':'other donation'});}
 for(const filters of [{platform:'youtube'},{kind:'donation'},{text:'keep',platform:'chzzk',from:5000,to:17000},{participantKey:participantKey('not-this-installation','chzzk','viewer-0')},{from:99999,to:100000}]){
  const summary=await store.analyze(session,filters),normal=await pages(store,session,filters),basic=await pages(store,session,filters,{basic:true});
  assert.equal(normal.total,summary.uniqueParticipants);assert.deepEqual(normal.items.map(row=>row.key).sort(),summary.participants.map(row=>row.key).sort());
  assert.deepEqual(basic.items.map(row=>[row.key,row.chats,row.donations,row.displayName]),normal.items.map(row=>[row.key,row.chats,row.donations,row.displayName]));
 }
});

test('deferred active participant reads preserve light capture and see later committed entrants',async t=>{
 const {store,engine,session,send}=fixture(t,'deferred');for(let i=0;i<35;i++)send(i);
 assert.equal((await pages(store,session,{}, {basic:true})).total,35);assert.equal(store.analysisWorker,undefined);
 const filtered=await pages(store,session,{text:'keep'},{basic:true});assert.equal(filtered.total,17);
 assert.equal(fs.existsSync(path.join(store.reader.folder(session.id),'analysis-participants.sqlite')),false,'no detailed analysis index is created by deferred queries');
 send(40);assert.equal((await pages(store,session,{}, {basic:true})).total,36);assert.equal(engine.current.id,session.id);
 assert.equal((await store.basicSummary(session)).keywords.length,0);
});

test('invalid participant ranges reject before starting workers and an exhausted page stays empty',async t=>{
 const {store,session,send}=fixture(t);for(const filters of [{offset:-1},{offset:1.2},{offset:Number.MAX_SAFE_INTEGER+1},{limit:0},{limit:121},{limit:'7'}])await assert.rejects(store.participants(session,filters),/명단 범위/);
 assert.equal(store.worker,undefined);assert.equal(store.analysisWorker,undefined);send(1);
 assert.deepEqual(await store.participants(session,{offset:100,limit:7}),{offset:100,total:1,items:[],hasMore:false});
});

test('participant pages discard deleted-date profiles and cached rankings',async t=>{
 const {store,engine}=fixture(t);engine.stop();const base=Date.parse('2026-10-08T00:00:00Z'),session=engine.start('dated participants',0,base);
 for(const [i,timestamp]of [[0,base+1000],[1,base+86400000+1000]])engine.ingest({platform:'chzzk',kind:'chat',id:'dated-'+i,userId:'dated-'+i,name:'Dated '+i,text:'original '+i,timestamp},timestamp);
 engine.stop(base+86400000+2000);assert.equal((await pages(store,session)).total,2);
 await store.deleteDates([session],[store.dayOf({timestamp:base+1000})],{});
 const normal=await pages(store,session),basic=await pages(store,session,{}, {basic:true});
 assert.equal(normal.total,1);assert.deepEqual(normal.items.map(row=>row.displayName),['Dated 1']);assert.deepEqual(basic,normal);
});
