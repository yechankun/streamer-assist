const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {CaptureStore}=require('../electron/capture-store.cjs'),{Engine}=require('../electron/engine.cjs'),{ReplayManager}=require('../electron/replay-manager.cjs'),{ReplayProviders}=require('../electron/replay-providers.cjs');
const legacy=require('./fixtures/replay-message-legacy.json');
function fixture(t,rows,{legacyMessages,videoId='123'}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'replay-messages-')),storage={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value),decryptString:value=>value.toString()},store=new CaptureStore(path.join(root,'data'),storage),engine=new Engine({}, {journal:store});
 const session=engine.start('Message integrity',0,legacy.source.startedAt,{chatCaptureMode:'replay'});engine.stop(session.startedAt+10000);let good=false;
 const providers=new ReplayProviders({requestsPerSecond:1000,fetcher:async url=>({ok:true,json:async()=>({code:200,content:url.includes('/service/v3/')?{videoChatEnabled:true,liveOpenDate:new Date(session.startedAt).toISOString()}:{videoChats:typeof rows==='function'?rows(good):rows,nextPlayerMessageTime:null}})})});
 const manager=new ReplayManager({root,store,engine,tools:{snapshot:()=>[],close:async()=>{}},providers:legacyMessages?{async *collect(){yield{messages:legacyMessages,cursor:0};}}:providers});
 t.after(async()=>{await manager.close();await store.shutdown();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'replay-messages-'));fs.rmSync(resolved,{recursive:true,force:true});});
 return{root,store,session,engine,manager,providers,source:{url:'https://chzzk.naver.com/video/'+videoId},correct:()=>{good=true;}};
}
test('object/string donation extras yield one archived donation and one amount',async t=>{
 const f=fixture(t,legacy.duplicate.raw);await f.manager.start(f.session.id,{sources:[f.source],requestsPerSecond:10});const summary=await f.store.analyze(f.session);console.log('Donation identity baseline: '+JSON.stringify({donations:summary.donations,money:summary.money}));assert.equal(summary.donations,1);assert.equal(summary.money.KRW,5000000000);
});
test('hidden chat and donation never enter originals, participants or money',async t=>{
 const f=fixture(t,legacy.hidden.raw);await f.manager.start(f.session.id,{sources:[f.source],requestsPerSecond:10});const summary=await f.store.analyze(f.session),rows=await f.store.query(f.session,{limit:100});console.log('Hidden baseline: '+JSON.stringify({chats:summary.chats,donations:summary.donations,money:summary.money,rows:rows.events.map(row=>row.text)}));assert.equal(summary.chats,1);assert.equal(summary.donations,1);assert.equal(summary.money.KRW,1000000000);assert.equal(rows.events.length,2);
});
test('malformed visible timing fails without completion and a corrected retry reacquires the page',async t=>{
 const valid={messageId:'repaired',userIdHash:'viewer',content:'repair me',playerMessageTime:1000,messageTime:legacy.source.startedAt+1000};const f=fixture(t,good=>good?[valid]:[{...valid,playerMessageTime:undefined,messageTime:undefined}]);
 const first=await f.manager.start(f.session.id,{sources:[f.source],requestsPerSecond:10});console.log('Malformed completion baseline: '+JSON.stringify({status:first.status,saved:first.saved}));assert.equal(first.status,'failed');assert.notEqual(first.sources[0].completed,true);f.correct();const second=await f.manager.start(f.session.id);assert.equal(second.status,'completed');assert.equal((await f.store.analyze(f.session)).chats,1);
});
test('legacy duplicate identities are repaired on explicit revalidation without adding a third copy',async t=>{
 const f=fixture(t,legacy.duplicate.raw,{legacyMessages:legacy.duplicate.parsed});await f.manager.start(f.session.id,{sources:[f.source],requestsPerSecond:10});assert.equal((await f.store.analyze(f.session)).donations,2);delete f.manager.jobs.get(f.session.id).sources[0].chzzkValidationVersion;f.manager.save();f.manager.providers=f.providers;const repaired=await f.manager.start(f.session.id);assert.equal(repaired.status,'completed',repaired.error);const summary=await f.store.analyze(f.session);assert.equal(summary.donations,1);assert.equal(f.manager.jobs.get(f.session.id).saved,1);
});

test('revalidation removes previously stored hidden records and their isolated participant profile',async t=>{
 const raw=legacy.hidden.raw.map(row=>row.messageStatusType==='HIDDEN'?{...row,userIdHash:'hidden-only',profile:JSON.stringify({nickname:'Hidden only'})}:row);
 const parsed=raw.map(row=>({...legacy.hidden.parsed.find(event=>event.id===row.messageId),...(row.messageStatusType==='HIDDEN'?{userId:'hidden-only',name:'Hidden only'}:{})}));
 const f=fixture(t,raw,{legacyMessages:parsed});await f.manager.start(f.session.id,{sources:[f.source],requestsPerSecond:10});delete f.manager.jobs.get(f.session.id).sources[0].chzzkValidationVersion;f.manager.save();f.manager.providers=f.providers;await f.manager.start(f.session.id);const summary=await f.store.analyze(f.session);assert.equal(summary.uniqueParticipants,1);assert.equal(summary.donations,1);assert.equal(summary.chats,1);assert.equal(f.manager.jobs.get(f.session.id).savedChats,1);assert.equal(f.manager.jobs.get(f.session.id).savedDonations,1);
});

test('removing a hidden record also removes its profile observation for a publicly active viewer',async t=>{
 const raw=legacy.hidden.raw.map(row=>row.messageStatusType==='HIDDEN'?{...row,profile:JSON.stringify({nickname:'Hidden name'})}:row),parsed=raw.map(row=>({...legacy.hidden.parsed.find(event=>event.id===row.messageId),...(row.messageStatusType==='HIDDEN'?{name:'Hidden name'}:{})}));
 const f=fixture(t,raw,{legacyMessages:parsed});await f.manager.start(f.session.id,{sources:[f.source],requestsPerSecond:10});delete f.manager.jobs.get(f.session.id).sources[0].chzzkValidationVersion;f.manager.save();f.manager.providers=f.providers;await f.manager.start(f.session.id);const summary=await f.store.analyze(f.session);assert.equal(summary.uniqueParticipants,1);assert.ok(!JSON.stringify(summary).includes('Hidden name'));
});

test('a new page with no legacy IDs to repair does not stop analysis or wait for an export snapshot',async t=>{
 const f=fixture(t,legacy.duplicate.raw);await f.manager.start(f.session.id,{sources:[f.source],requestsPerSecond:10});await f.store.analyze(f.session);const worker=f.store.analysisWorker,entered=Promise.withResolvers(),release=Promise.withResolvers();const read=f.store.withSnapshot(async()=>{entered.resolve();await release.promise;});await entered.promise;
 try{const {replayRecordId}=require('../electron/replay-parsers.cjs');const reply=await Promise.race([f.store.repairReplay(f.session,{platform:'chzzk',videoId:'123'},[{id:replayRecordId('chzzk','chat','new'),aliases:[replayRecordId('chzzk','chat','never-stored')]}],[]),new Promise((_,reject)=>setTimeout(()=>reject(Error('unnecessary write barrier')),500))]);assert.equal(reply.changed,0);assert.equal(f.store.analysisWorker,worker);}finally{release.resolve();await read;}
});
