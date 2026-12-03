const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const {CaptureStore}=require("../electron/capture-store.cjs"),{Engine}=require("../electron/engine.cjs"),{ReplayManager}=require("../electron/replay-manager.cjs");
function fixture(t,providers){const root=fs.mkdtempSync(path.join(os.tmpdir(),"replay-manager-test-")),key=crypto.randomBytes(32),storage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:d=>d.toString()};const store=new CaptureStore(path.join(root,"data"),storage),engine=new Engine({}, {journal:store});engine.start("VOD",0,1000,{chatCaptureMode:"replay"});const session=engine.stop(100000);session.sources=[{platform:"chzzk",channelId:"a".repeat(32),broadcastId:"recorded-live",startedAt:session.startedAt}];const tools={snapshot:()=>[],close:async()=>{}},manager=new ReplayManager({root,store,engine,tools,providers});t.after(async()=>{await manager.close();await store.shutdown();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+"replay-manager-test-"));fs.rmSync(resolved,{recursive:true,force:true});});return{root,store,engine,session,manager,tools};}

test('a replay recording without any searchable channel never reserves an empty automatic lookup',async t=>{
 let searches=0;const {session,manager}=fixture(t,{async discover(){searches++;return[];}});session.endedAt=Date.now();session.sources=[];manager.afterStop(session);
 console.log('No discovery source baseline: '+JSON.stringify({schedule:session.replaySchedule,job:manager.jobs.get(session.id)}));
 assert.equal(manager.nextAt,null);assert.equal(manager.jobs.has(session.id),false);assert.equal(searches,0);
 await assert.rejects(()=>manager.start(session.id),/검색할 방송 출처/);assert.equal(searches,0);
});

test('a legacy empty reservation without searchable channels stops on reload and still allows a manual URL',async t=>{
 let searches=0;const providers={async discover(){searches++;return[];},async *collect(){yield{messages:[{platform:'chzzk',id:'manual',text:'manual original',timestamp:2000}],cursor:1};}};
 const {session,manager,store,engine,root,tools}=fixture(t,providers);session.sources=[];manager.jobs.set(session.id,{sessionId:session.id,sources:[],status:'waiting',nextAt:Date.now()+30000,attempts:3,saved:0,received:0,analyze:false});manager.save();await manager.close();
 const restored=new ReplayManager({root,store,engine,tools,providers});try{assert.equal(restored.jobs.get(session.id).status,'failed');assert.equal(restored.nextAt,null);assert.equal(restored.jobs.get(session.id).nextAt,undefined);assert.equal(searches,0);assert.equal((await restored.start(session.id,{sources:['https://chzzk.naver.com/video/123']})).saved,1);}finally{await restored.close();}
});

test('missing discovery metadata does not suppress configured analysis of saved originals or preserve an empty legacy schedule',async t=>{
 const {session,manager,store}=fixture(t,{discover:()=>assert.fail('no channel to query')});session.sources=[];session.replayAutoAnalyze=true;
 session.replaySchedule={collect:true,analyze:true,nextAt:Date.now()+30000};
 store.appendBatch(session,[{type:'chat',id:'saved-before-source',platform:'chzzk',participantKey:'viewer',text:'saved original',timestamp:2000,historical:true,origin:'vod-replay'}]);await store.flush(session);
 manager.afterStop(session);assert.equal(manager.jobs.get(session.id).status,'analysis-queued');manager.tick();await manager.active.done;assert.equal(manager.jobs.get(session.id).status,'completed');assert.ok(session.analysisComputedAt);assert.equal((await store.summary(session)).chats,1);
 const abandoned={...session,id:'empty-old-schedule',replaySchedule:{collect:true,analyze:false,nextAt:Date.now()+30000}};assert.equal(manager.prepareAfterStop(abandoned),undefined);assert.equal(abandoned.replaySchedule,undefined);
});

test('explicit import revalidates a legacy Twitch completion once without duplicating retained originals',async t=>{
 let expanded=false,calls=0;const providers={async *collect(){calls++;yield{messages:(expanded?['first','last']:['first']).map((id,i)=>({platform:'twitch',id,userId:'viewer',text:id,timestamp:2000+i})),cursor:expanded?2:1};}};
 const {root,manager,store,session,engine,tools}=fixture(t,providers);await manager.start(session.id,{sources:['https://www.twitch.tv/videos/123']});const legacy=manager.jobs.get(session.id);assert.equal(legacy.status,'completed');delete legacy.sources[0].twitchScanVersion;manager.save();await manager.close();
 const restored=new ReplayManager({root,store,engine,tools,providers});try{assert.equal(calls,1,'startup does not enqueue an unsolicited redownload');expanded=true;await restored.start(session.id);assert.equal(calls,2);assert.equal((await store.summary(session)).chats,2);assert.equal(restored.jobs.get(session.id).sources[0].twitchScanVersion,require('../electron/replay-providers.cjs').TWITCH_SCAN_VERSION);await restored.start(session.id);assert.equal(calls,2,'a revalidated completed video remains completed');assert.equal((await store.summary(session)).chats,2);}finally{await restored.close();}
});

test('cancellation during the final committed page retains its original without starting analysis',async t=>{
 const {manager,session,store}=fixture(t,{async *collect(){yield{messages:[{platform:'chzzk',id:'last',userId:'viewer',text:'last original',timestamp:2000}],cursor:1,terminal:true};}});
 const flush=store.flush.bind(store),entered=Promise.withResolvers(),release=Promise.withResolvers();let held=false,rebuilds=0;
 store.flush=async(...args)=>{const result=await flush(...args);if(!held&&manager.jobs.get(session.id)?.status==='running'){held=true;entered.resolve();await release.promise;}return result;};
 store.rebuild=async()=>{rebuilds++;return{markers:[]};};const task=manager.start(session.id,{sources:['https://chzzk.naver.com/video/1'],analyze:true});await entered.promise;manager.cancel(session.id);release.resolve();const job=await task;
 assert.equal(job.status,'paused');assert.equal(job.sources[0].cursor,1);assert.equal(job.saved,1);assert.equal(rebuilds,0);assert.equal((await store.summary(session)).chats,1);
});

test('a reserved collection preserves its selected speed in encrypted jobs and across restart',async t=>{
 const at=Date.now()-120000;let ready=false,actualRate;const providers={async discover(){return ready?[{platform:'chzzk',videoId:'1',url:'https://chzzk.naver.com/video/1',startedAt:at}]:[];},async *collect(){actualRate=this.requestsPerSecond;yield{messages:[{platform:'chzzk',id:'rate',text:'retained speed',timestamp:at+2000}],cursor:1};}};
 const {root,manager,session,store,engine,tools}=fixture(t,providers);session.startedAt=at;session.endedAt=at+100000;const waiting=await manager.start(session.id,{requestsPerSecond:1});assert.equal(waiting.status,'waiting');
 const due=waiting.nextAt;assert.ok(due>Date.now());await manager.close();
 const restored=new ReplayManager({root,store,engine,tools,providers});try{assert.equal(restored.jobs.get(session.id).requestsPerSecond,1);ready=true;restored.tick(due+1);await restored.active.done;assert.equal(actualRate,1);assert.equal(restored.jobs.get(session.id).requestsPerSecond,1);assert.equal(restored.jobs.get(session.id).status,'completed');}finally{await restored.close();}
});

test('work is admitted only after inventory validation and the encrypted initial job save',async t=>{
 const collect=Promise.withResolvers(),accepted=Promise.withResolvers(),inventory=Promise.withResolvers();let invoked=false;
 const {manager,session,store}=fixture(t,{async *collect(){await collect.promise;}});const original=store.replayInventory.bind(store);store.replayInventory=async(...args)=>{await inventory.promise;return original(...args);};
 const task=manager.start(session.id,{sources:['https://chzzk.naver.com/video/1']},{onAccepted:()=>{invoked=true;const saved=require('../electron/capture-codec.cjs').decode(fs.readFileSync(manager.file),store.key).find(job=>job.sessionId===session.id);assert.equal(saved.status,'discovering');accepted.resolve();}});
 assert.equal(manager.snapshot().activeSessionId,session.id);await Promise.resolve();assert.equal(invoked,false);await assert.rejects(()=>manager.start(session.id),/다른 다시보기/);inventory.resolve();await accepted.promise;assert.equal(invoked,true);collect.resolve();await task;assert.equal(manager.snapshot().activeSessionId,null);
});

test('manual analysis preserves a waiting collection and its original deadline through actual subsequent import',async t=>{
 let discovered=0;const source={platform:'chzzk',videoId:'123',url:'https://chzzk.naver.com/video/123',startedAt:1000};
 const {manager,session,store}=fixture(t,{async discover(){discovered++;return[source];},async *collect(){yield{messages:[{platform:'chzzk',id:'one',userId:'one',name:'One',text:'after manual analysis',timestamp:2000,offsetMs:1000}],cursor:1,terminal:true};}});
 session.replayAutoAnalyze=true;manager.afterStop(session);const before=structuredClone(manager.jobs.get(session.id));
 await manager.analyze(session.id);const job=manager.jobs.get(session.id);
 assert.equal(job.status,'waiting');assert.equal(job.nextAt,before.nextAt);assert.equal(job.analyze,true);assert.equal(session.replay.status,'waiting');assert.ok(Number.isFinite(session.analysisComputedAt));
 manager.tick(before.nextAt+1);await manager.active.done;assert.equal(discovered,1);assert.equal(job.sources.length,0,'the replaced job reference is not mutated by collection');
 assert.equal(manager.jobs.get(session.id).status,'completed');assert.equal((await store.summary(session)).chats,1);
});

test('failed or cancelled manual analysis keeps a waiting reservation, and explicit pause stays paused',async t=>{
 const {manager,session,store}=fixture(t,{});manager.afterStop(session);const due=manager.jobs.get(session.id).nextAt;
 store.rebuild=async()=>{throw Error('fixture manual analysis failure');};
 await assert.rejects(manager.analyze(session.id),/fixture manual analysis failure/);
 assert.equal(manager.jobs.get(session.id).status,'waiting');assert.equal(manager.jobs.get(session.id).nextAt,due);
 const held=Promise.withResolvers(),entered=Promise.withResolvers();store.rebuild=()=>{entered.resolve();return held.promise;};store.cancelAnalysis=()=>held.reject(Error('fixture manual analysis cancelled'));
 const cancelled=assert.rejects(manager.analyze(session.id),/fixture manual analysis cancelled/);await entered.promise;manager.cancel(session.id);await cancelled;
 assert.equal(manager.jobs.get(session.id).status,'waiting');assert.equal(manager.jobs.get(session.id).nextAt,due);
 manager.cancel(session.id);assert.equal(manager.jobs.get(session.id).status,'paused');
 store.rebuild=async()=>({markers:[]});await manager.analyze(session.id);assert.equal(manager.jobs.get(session.id).status,'paused');assert.equal(manager.nextAt,null);
});

test('encrypted in-progress manual analysis restores its collection reservation on restart',async t=>{
 const {manager,session,store,root,engine,tools}=fixture(t,{});session.replayAutoAnalyze=true;manager.afterStop(session);const due=manager.jobs.get(session.id).nextAt;
 const held=Promise.withResolvers(),entered=Promise.withResolvers();store.rebuild=()=>{entered.resolve();return held.promise;};
 const operation=manager.analyze(session.id);await entered.promise;
 const onDisk=require('../electron/capture-codec.cjs').decode(fs.readFileSync(manager.file),store.key)[0];assert.equal(onDisk.status,'analyzing');assert.equal(onDisk.resumeCollectionAfterAnalysis.status,'waiting');assert.equal(onDisk.resumeCollectionAfterAnalysis.nextAt,due);
 const restoredEngine=new Engine(structuredClone(engine.checkpoint())),restored=new ReplayManager({root,store,engine:restoredEngine,tools,providers:{}});
 try{assert.equal(restored.jobs.get(session.id).status,'waiting');assert.equal(restored.jobs.get(session.id).nextAt,due);assert.equal(restored.nextAt,due);assert.equal(restoredEngine.sessions[0].replay.status,'waiting');assert.equal(restored.jobs.get(session.id).resumeCollectionAfterAnalysis,undefined);}
 finally{held.resolve({markers:[]});await operation;await restored.close();}
});

for(const cleanup of ['quit','unrelated retention'])for(const state of ['waiting','paused'])test(cleanup+' during manual analysis preserves the '+state+' collection policy',async t=>{
 const {manager,session,store}=fixture(t,{});session.replayAutoAnalyze=true;manager.afterStop(session);const due=manager.jobs.get(session.id).nextAt;
 if(state==='paused')manager.cancel(session.id);
 const held=Promise.withResolvers(),entered=Promise.withResolvers();store.rebuild=()=>{entered.resolve();return held.promise;};store.cancelAnalysis=()=>held.reject(Error('fixture interrupted analysis'));
 const result=assert.rejects(manager.analyze(session.id),/fixture interrupted analysis/);await entered.promise;
 if(cleanup==='quit')await manager.close();else await manager.removeYoutube(new Set());await result;
 assert.equal(manager.jobs.get(session.id).status,state);assert.equal(manager.jobs.get(session.id).nextAt,due);
 const saved=require('../electron/capture-codec.cjs').decode(fs.readFileSync(manager.file),store.key).find(row=>row.sessionId===session.id);assert.equal(saved.status,state);assert.equal(saved.nextAt,due);
});

test('anonymous CHZZK replay imports never create a participant or expose a private name in either JSONL mode',async t=>{
  const {ReplayProviders}=require('../electron/replay-providers.cjs');
  const provider=new ReplayProviders({fetcher:async url=>({ok:true,json:async()=>({code:200,content:url.includes('/service/v3/')?{}:{videoChats:[{messageId:'anon-original',userIdHash:'PRIVATE-account',profile:JSON.stringify({nickname:'PRIVATE-nickname',subscriptionMonths:12}),extras:JSON.stringify({isAnonymous:true,payAmount:2000}),playerMessageTime:1000,content:'Public thank you'}],nextPlayerMessageTime:null}})})});
  const {root,store,session,manager}=fixture(t,provider);await manager.start(session.id,{sources:['https://chzzk.naver.com/video/123'],analyze:true});
  const rows=(await store.queryAll([session])).events;assert.equal(rows.length,1);assert.equal(rows[0].type,'donation');assert.equal(rows[0].participantKey,null);assert.equal(rows[0].displayName,'익명 후원');assert.equal(rows[0].subscriber,false);
  const summary=await store.summary(session);assert.equal(summary.uniqueParticipants,0);assert.equal(summary.donations,1);assert.equal(summary.money.KRW,2000000000);
  for(const identities of [false,true]){const file=path.join(root,'anonymous-'+identities+'.jsonl');await require('../electron/timeline-export.cjs').exportTimeline(store,session,file,identities);const text=fs.readFileSync(file,'utf8');assert.doesNotMatch(text,/PRIVATE-/);const original=text.trim().split('\n').map(line=>JSON.parse(line)).find(row=>row.type==='donation');assert.equal(original.text,'Public thank you');assert.equal(original.amountMicros,2000000000);assert.equal(original.participantKey,null);}
});

test('pre-recording replay highlights retain their own clock without suppressing the first recorded burst',async t=>{
  const {engine,manager,store}=fixture(t,{}),session=engine.start('pre-roll',0,100000,{chatCaptureMode:'replay'});engine.stop(200000);
  const events=[];
  for(const [prefix,start]of [['before',97000],['after',101000]])for(let i=0;i<15;i++)events.push({type:'chat',id:prefix+i,participantKey:'person'+i%5,platform:'chzzk',text:'ㅋㅋㅋ',timestamp:start+i*10,historical:true,origin:'vod-replay'});
  store.appendBatch(session,events);await store.flush(session);await manager.analyze(session.id);
  let markers=session.markers.filter(marker=>marker.kind==='replay-auto');
  assert.deepEqual(markers.map(marker=>marker.at),[-2860,1140]);
  assert.deepEqual(markers.map(marker=>marker.timecode),['-00:00:02','00:00:01']);
  assert.deepEqual(markers.map(marker=>marker.evidence.messages),[15,15]);
  assert.deepEqual((await store.summary(session)).bins.map(bin=>bin.minute),[-1,0]);
  const context=await require('../electron/ai-context.cjs').buildAiContext({store,sessions:[session],scope:{},request:'요약'});
  assert.deepEqual(context.stats.markers.map(marker=>marker.evidence.messages),[15,15],'AI evidence uses the same start boundary as replay detection');
  await store.cancelAnalysis();
  const file=path.join(store.directory,session.id,'analysis-participants.sqlite'),{DatabaseSync}=require('node:sqlite'),{encode,decode}=require('../electron/capture-codec.cjs');
  const db=new DatabaseSync(file),saved=decode(Buffer.from(db.prepare("SELECT data FROM meta WHERE key='stats'").get().data),store.key);
  delete saved.analysis.version;saved.analysis.bins=[[0,{minute:0,chats:30,laugh:30,question:0,excitement:0,link:0,platforms:{chzzk:30}}]];
  db.prepare("UPDATE meta SET data=? WHERE key='stats'").run(encode(saved,store.key));db.exec('PRAGMA user_version=2');db.close();
  await manager.analyze(session.id);
  markers=session.markers.filter(marker=>marker.kind==='replay-auto');assert.deepEqual(markers.map(marker=>marker.at),[-2860,1140]);
  assert.deepEqual((await store.summary(session)).bins.map(bin=>bin.minute),[-1,0],'old derived bins are rebuilt on reopening');
  const updated=new DatabaseSync(file);assert.equal(updated.prepare('PRAGMA user_version').get().user_version,4);updated.close();
});

test('a formerly empty live-mode recording resumes replay pages and accepts another video', async t => {
  let fail = true; const cursors = [];
  const { session, manager, store } = fixture(t, { async *collect(source, { cursor }) {
    cursors.push([source.videoId, cursor]);
    for (let i = cursor; i < 2; i++) {
      if (fail && i === 1) throw Error('temporary page failure');
      yield { cursor: i + 1, messages: [{ platform: 'chzzk', id: source.videoId + '-' + i, userId: 'viewer', text: 'replay', timestamp: 2000 + i, offsetMs: 1000 + i }] };
    }
  } });
  session.chatCaptureMode = 'live';
  assert.equal((await manager.start(session.id, { sources: ['https://chzzk.naver.com/video/123'] })).status, 'failed');
  fail = false;
  assert.equal((await manager.start(session.id)).status, 'completed');
  assert.equal((await manager.start(session.id, { sources: ['https://chzzk.naver.com/video/456'] })).status, 'completed');
  assert.deepEqual(cursors, [['123', 0], ['123', 1], ['456', 0]]);
  assert.equal((await store.analyze(session)).chats, 4);
  assert.deepEqual(session.replay.sources.map(source => source.videoId), ['123', '456']);
});

test('startup reconciles replay counts with originals committed before the job checkpoint',async t=>{
  const providers={async *collect(){yield{cursor:1,messages:[0,1].map(i=>({platform:'chzzk',id:'durable-'+i,userId:'v',text:'durable',timestamp:2000+i}))};}};
  const {root,store,engine,session,manager,tools}=fixture(t,providers);await manager.start(session.id,{sources:['https://chzzk.naver.com/video/123']});
  const old=manager.jobs.get(session.id);old.saved=0;old.sources[0].saved=0;old.sources[0].completed=false;old.sources[0].cursor=0;old.status='running';manager.save();
  await store.shutdown();const cold=new CaptureStore(store.directory,store.storage),restored=new ReplayManager({root,store:cold,engine,tools,providers});
  try{await restored.recoverTimings();assert.equal(restored.snapshot().jobs[0].saved,2);assert.equal(restored.jobs.get(session.id).sources[0].saved,2);}
  finally{await restored.close();await cold.shutdown();}
});

test('resuming with a cold projection counts only newly committed replay records',async t=>{
  let fail=true;const providers={async *collect(_source,{cursor}){
    if(!cursor)yield{cursor:1,messages:[0,1].map(i=>({platform:'chzzk',id:'resume-'+i,userId:'v',text:'replay',timestamp:2000+i}))};
    if(fail)throw Error('page failure');yield{cursor:2,messages:[1,2].map(i=>({platform:'chzzk',id:'resume-'+i,userId:'v',text:'replay',timestamp:2000+i}))};
  }};
  const {root,store,engine,session,manager,tools}=fixture(t,providers);await manager.start(session.id,{sources:['https://chzzk.naver.com/video/123']});
  await store.shutdown();fail=false;const cold=new CaptureStore(store.directory,store.storage),restored=new ReplayManager({root,store:cold,engine,tools,providers});
  try{const job=await restored.start(session.id);assert.equal(job.saved,3);assert.equal(job.sources[0].saved,3);assert.equal((await cold.replayInventory(session)).saved,3);}
  finally{await restored.close();await cold.shutdown();}
});

test('temporarily selecting another video does not discard the first video cursor',async t=>{
  const calls=[];let fail=true;const providers={async *collect(source,{cursor}){
    calls.push([source.videoId,cursor]);
    if(!cursor)yield{cursor:1,messages:[{platform:'chzzk',id:source.videoId+'-first',userId:'v',text:'first',timestamp:2000}]};
    if(source.videoId==='123'&&fail)throw Error('first video paused');
    if(source.videoId==='123')yield{cursor:2,messages:[{platform:'chzzk',id:'123-next',userId:'v',text:'next',timestamp:3000}]};
  }};
  const {session,manager}=fixture(t,providers);await manager.start(session.id,{sources:['https://chzzk.naver.com/video/123']});
  await manager.start(session.id,{sources:['https://chzzk.naver.com/video/456']});fail=false;
  await manager.start(session.id,{sources:['https://chzzk.naver.com/video/123']});
  assert.deepEqual(calls,[['123',0],['456',0],['123',1]]);
});

test('reanalysis refreshes retained live highlight evidence after a cross-midnight deletion',async t=>{
  const {store,engine,manager}=fixture(t,{}),boundary=new Date(2026,10,2).getTime(),session=engine.start('partial peak',0,boundary-10000);engine.stop(boundary+20000);
  const rows=[];
  for(const [prefix,offset]of [['deleted',-1000],['kept',1000]])for(let i=0;i<15;i++)rows.push({type:'chat',id:prefix+'-'+i,participantKey:prefix+i%5,platform:'chzzk',text:prefix+' reaction',timestamp:boundary+offset+i*10,receivedAt:boundary+offset+i*10});
  store.appendBatch(session,rows);await store.flush(session);
  session.markers=[{id:'live',kind:'auto',at:15000,label:'채팅 반응 급증',evidence:{sourceAt:11140,messages:30,unique:10,ratio:10,sampleIds:['deleted-14','kept-14']}}];
  const result=await store.deleteDates([session],[store.dayOf({timestamp:boundary-1000})]);await manager.reconcileRecords(result.updated.map(row=>row.id));await manager.analyze(session.id);
  const marker=session.markers.find(marker=>marker.kind==='auto');assert.ok(marker);assert.equal(marker.evidence.messages,15);assert.equal(marker.evidence.unique,5);
  assert.ok(marker.evidence.sampleIds.every(id=>id.startsWith('kept-')));assert.equal(marker.evidence.samples,undefined);
});

test('orphan replay jobs cannot resurrect a recording removed from durable metadata',async t=>{
  const providers={async *collect(){yield{cursor:1,messages:[{platform:'chzzk',id:'orphan',userId:'v',text:'record',timestamp:2000}]};}};
  const {root,store,engine,session,manager,tools}=fixture(t,providers);await manager.start(session.id,{sources:['https://chzzk.naver.com/video/123']});engine.sessions=[];
  const restored=new ReplayManager({root,store,engine,tools,providers});t.after(()=>restored.close());
  assert.equal(restored.snapshot().jobs.length,0);assert.deepEqual(require('../electron/capture-codec.cjs').decode(fs.readFileSync(manager.file),store.key),[]);
});

test('analysis does not count live originals as imported replay messages', async t => {
  const { engine, manager, store } = fixture(t, {});
  const session = engine.start('live', 0, 200000, { chatCaptureMode: 'live' });
  engine.ingest({ platform: 'chzzk', userId: 'viewer', id: 'live', text: 'hello', timestamp: 201000 }, 201000);
  engine.stop(202000); await store.flush(session);
  await manager.analyze(session.id);
  assert.equal(manager.jobs.get(session.id).saved, 0);
  assert.equal((await store.replayInventory(session)).liveChats, 1);
  await assert.rejects(manager.start(session.id, { sources: ['https://chzzk.naver.com/video/123'] }), /실시간 원본/);
});

test('replay counters exclude YouTube live originals from a mixed replay-mode recording', async t => {
  const { engine, manager, store } = fixture(t, { async *collect(source) {
    yield { cursor: 1, messages: [{ platform: 'chzzk', id: 'imported', userId: 'replay', text: 'import', timestamp: source.startedAt + 3000, offsetMs: 3000 }] };
  } });
  const session = engine.start('mixed', 0, 200000, { chatCaptureMode: 'replay' });
  for (let i = 0; i < 2; i++) engine.ingest({ platform: 'youtube', userId: 'live', id: 'live-' + i, text: 'live', timestamp: 201000 + i }, 201000 + i);
  engine.stop(204000); await store.flush(session);
  const job = await manager.start(session.id, { sources: ['https://chzzk.naver.com/video/123'] });
  assert.equal(job.saved, 1); assert.equal(job.sources[0].saved, 1);
  assert.equal((await store.analyze(session)).chats, 3);
  assert.deepEqual(await store.replayInventory(session), { liveChats: 2, liveDonations: 0, saved: 1, savedChats: 1, savedDonations: 0, sources: [{ platform: 'chzzk', videoId: '123', saved: 1 }] });
});

test('source inventory takes ownership before awaiting and cancellation releases that ownership', async t => {
  const { session, manager, store } = fixture(t, {}), gate = Promise.withResolvers();
  store.replayInventory = () => gate.promise;
  const task = manager.start(session.id, { sources: ['https://chzzk.naver.com/video/123'] });
  assert.equal(manager.active.id, session.id);
  await assert.rejects(manager.start(session.id, { sources: ['https://chzzk.naver.com/video/456'] }), /다른 다시보기/);
  const done = manager.active.done;manager.cancel(session.id);
  gate.resolve({ liveChats: 0, liveDonations: 0, saved: 0, sources: [] });
  await assert.rejects(task, /중지/);await done;
  assert.equal(manager.active, null);
  assert.equal(manager.jobs.has(session.id), false);
});

test('resumed overlapping pages preserve deleted calendar dates until an explicit restoration',async t=>{
  const boundary=new Date(2026,10,2).getTime();let fail=true;const cursors=[];
  const providers={async *collect(source,{cursor}){
    cursors.push([source.videoId,cursor]);
    if(!cursor)yield{cursor:1,messages:[{platform:'chzzk',id:'removed',userId:'v',text:'deleted date',timestamp:boundary-1000}]};
    if(fail)throw Error('pause after durable page');
    yield{cursor:2,messages:[{platform:'chzzk',id:'removed',userId:'v',text:'deleted date',timestamp:boundary-1000},{platform:'chzzk',id:'retained',userId:'v',text:'retained date',timestamp:boundary+1000}]};
  }};
  const {root,store,engine,session,manager,tools}=fixture(t,providers);session.startedAt=boundary-10000;session.endedAt=boundary+10000;
  await manager.start(session.id,{sources:['https://chzzk.naver.com/video/123']});
  await store.deleteDates([session],[store.dayOf({timestamp:boundary-1000})]);await manager.reconcileRecords([session.id]);
  assert.equal(manager.jobs.get(session.id).sources[0].cursor,1,'deleting originals does not undo collection progress');
  await store.shutdown();fail=false;const cold=new CaptureStore(store.directory,store.storage),restored=new ReplayManager({root,store:cold,engine,tools,providers});
  try{
    await restored.recoverTimings();const resumed=await restored.start(session.id);
    assert.equal(resumed.saved,1);assert.equal(resumed.hasExcludedDates,true);
    assert.deepEqual((await cold.query(session)).events.map(row=>row.text),['retained date']);
    assert.deepEqual(cursors,[['123',0],['123',1]]);
    const explicit=await restored.start(session.id,{restoreDeleted:true});assert.equal(explicit.saved,2);assert.equal(explicit.hasExcludedDates,false);
    await cold.deleteDates([session],[cold.dayOf({timestamp:boundary-1000})]);await restored.reconcileRecords([session.id]);
    await restored.start(session.id,{sources:['https://chzzk.naver.com/video/456']});
    assert.equal((await cold.query(session)).events.length,1,'a later deletion invalidates prior restoration permission for every video');
  }finally{await restored.close();await cold.shutdown();}
});

test('YouTube revocation removes inactive video history while retaining non-YouTube cursors',async t=>{
  const {session,manager,store}=fixture(t,{});
  manager.jobs.set(session.id,{sessionId:session.id,sources:[{platform:'chzzk',videoId:'123',cursor:4,saved:3}],sourceHistory:[{platform:'youtube',videoId:'legacy-youtube',cursor:9}],status:'paused',saved:3});manager.save();
  await manager.removeYoutube();
  const persisted=require('../electron/capture-codec.cjs').decode(fs.readFileSync(manager.file),store.key);
  assert.equal(persisted[0].sources[0].cursor,4);assert.ok(!JSON.stringify(persisted).includes('legacy-youtube'));
});

test('date deletion reconciles retained replay counts and invalidates other archive readers', async t => {
  const { session, manager, store } = fixture(t, { async *collect() {
    yield { cursor: 1, messages: [0, 86400000].map((offset, i) => ({ platform: 'chzzk', id: 'r' + i, userId: 'viewer', text: 'replay', timestamp: session.startedAt + 1000 + offset, offsetMs: 1000 + offset })) };
  } });
  await manager.start(session.id, { sources: ['https://chzzk.naver.com/video/123'] });
  const dates = [store.dayOf({ timestamp: session.startedAt })];
  const preview = await store.catalog([session], null, dates), revision = store.contentRevision;
  const deleted = await store.deleteDates([session], dates, { token: preview.token });
  await manager.reconcileRecords(deleted.updated.map(row => row.id));
  assert.ok(store.contentRevision > revision);
  assert.equal(manager.jobs.get(session.id).saved, 1);
  assert.equal(manager.jobs.get(session.id).sources[0].saved, 1);
  assert.equal(manager.jobs.get(session.id).status, 'partial');
  const remaining = (await store.catalog([session], null, [])).days.map(day => day.date);
  await store.deleteDates([session], remaining); await manager.reconcileRecords([session.id]);
  assert.equal(manager.jobs.get(session.id).saved, 0);
  assert.equal(manager.jobs.get(session.id).status, 'purged');
  assert.equal((await store.analyze(session)).chats, 0);
  manager.tick(Date.now() + 86400000); assert.equal(manager.active, null, 'deletion never schedules reacquisition');
  const explicit = await manager.start(session.id,{restoreDeleted:true});
  assert.equal(explicit.saved, 2); assert.equal(explicit.sources[0].completed, true);
  assert.equal((await store.analyze(session)).chats, 2, 'an explicit new collection can reacquire removed originals');
});
test("multiple VOD pages merge by stable source ID without affecting archived live votes, markers or viewers",async t=>{
  const providers={requestsPerSecond:2,discover:async()=>[],async *collect(source){const message={platform:source.platform,id:"stable",userId:"viewer",name:"시청자",text:"후반 채팅",timestamp:5000,offsetMs:4000};yield{messages:[message],cursor:1,source,verification:"fixture"};yield{messages:[message,{...message,id:"second",timestamp:6000}],cursor:2,source,verification:"fixture"};}};
  const {store,session,manager}=fixture(t,providers);session.markers=[{id:"manual",kind:"manual",at:0,label:"keep"}];session.polls=[{id:"poll",counts:[3,5]}];
  const result=await manager.start(session.id,{sources:["https://chzzk.naver.com/video/123"],analyze:false});assert.equal(result.status,"completed");assert.equal(result.saved,2);assert.equal(result.received,3);assert.equal(session.replay.coverage,"available-replay-only");assert.equal(session.markers[0].id,"manual");assert.deepEqual(session.polls[0].counts,[3,5]);
  const records=await store.queryAll([session],{limit:100});assert.equal(records.events.length,2);assert.equal(records.events[0].origin,"vod-replay");assert.equal(records.events[0].sourceVideoId,"123");
  await manager.start(session.id);assert.equal(store.state(session.id).analysis.chats,2,"retry completed videos does not import twice");
});
test("missing replay waits for availability and can be paused instead of marking zero-chat success",async t=>{
  const {session,manager}=fixture(t,{discover:async()=>[],requestsPerSecond:2});session.endedAt=Date.now();manager.afterStop(session);const job=await manager.start(session.id);assert.equal(job.status,"waiting");assert.ok(job.nextAt>Date.now());manager.cancel(session.id);assert.equal(job.status,"paused");
});

test("saved YouTube chat is analyzed automatically before broadcast detection has attached its source", async t => {
  const { engine, manager, store } = fixture(t, { discover: () => assert.fail("Stored YouTube chat needs no VOD discovery") });
  const start = Date.now(), session = engine.start("manual YouTube", 0, start, { chatCaptureMode: "replay", replayAutoAnalyze: true });
  for (let index = 0; index < 15; index++) {
    engine.ingest({ platform: "youtube", id: "yt-" + index, userId: "viewer-" + index % 5, text: "ㅋㅋ", timestamp: start + index }, start + index);
  }
  await store.flush(session);
  engine.stop(start + 1000);
  assert.deepEqual(session.sources, []);
  assert.equal(session.youtubeLiveCaptured, true);
  manager.afterStop(session);
  assert.equal(manager.jobs.get(session.id).status, "analysis-queued");
  manager.tick();
  await manager.active.done;
  assert.equal(manager.jobs.get(session.id).status, "completed");
  assert.ok(session.analysisComputedAt);
  assert.equal(session.markers[0].evidence.messages, 15);
});

test("automatic analysis interrupted by normal exit resumes from its encrypted job after restart", async t => {
  const { engine, manager, store, root, tools } = fixture(t, {});
  const session = engine.start("automatic analysis", 0, 1000, { chatCaptureMode: "deferred", replayAutoAnalyze: true });
  engine.stop(2000);
  const work = Promise.withResolvers(), entered = Promise.withResolvers();
  store.rebuild = () => {entered.resolve();return work.promise;};
  store.cancelAnalysis = async () => work.reject(Error("worker stopped for exit"));
  manager.afterStop(session);
  manager.tick();
  assert.equal(manager.active.kind, "analysis");
  await entered.promise;
  await manager.close();
  const restored = new ReplayManager({ root, store, engine, tools, providers: {} });
  t.after(() => restored.close());
  assert.equal(restored.jobs.get(session.id).status, "analysis-queued");
  store.rebuild = async () => ({ markers: [] });
  restored.tick();
  await restored.active.done;
  assert.equal(restored.jobs.get(session.id).status, "completed");
});

test("previous waiting jobs with stored YouTube chat migrate to automatic analysis on restart", async t => {
  const { manager, session, store, engine, root, tools } = fixture(t, {});
  session.sources = [];
  session.youtubeLiveCaptured = true;
  manager.jobs.set(session.id, { sessionId: session.id, status: "waiting", nextAt: Date.now() + 240000, sources: [], analyze: true });
  manager.save();
  const restored = new ReplayManager({ root, store, engine, tools, providers: {} });
  t.after(() => restored.close());
  assert.equal(restored.jobs.get(session.id).status, "analysis-queued");
  assert.ok(restored.nextAt <= Date.now());
});
test("API failure keeps the last durable page cursor and source data for retry",async t=>{
  const positions = [];
  let fail = true;
  const provider = { async *collect(source, { cursor }) {
    positions.push(cursor);
    const message = { platform: "chzzk", userId: "u", name: "name", text: "saved", timestamp: 4000 };
    if (cursor < 1) yield { messages: [{ ...message, id: "first" }], cursor: 1 };
    if (fail) throw Error("HTTP 429");
    yield { messages: [{ ...message, id: "last" }], cursor: 2 };
  }};
  const {session,manager,store,root,engine,tools} = fixture(t,provider);
  const url = "https://chzzk.naver.com/video/123";
  const failed = await manager.start(session.id, { sources: [url] });
  assert.equal(failed.status, "failed");
  assert.equal(failed.sources[0].cursor, 1);
  assert.equal(store.state(session.id).analysis.chats, 1);
  fail = false;
  const restored = new ReplayManager({ root, engine, store, tools, providers: provider });
  t.after(() => restored.close());
  const sources = [{ url: url + "?share=1", startedAt: 1000, cursor: 0 }, url];
  const job = await restored.start(session.id, { sources });
  assert.equal(job.status, "completed");
  assert.deepEqual([job.received, job.saved, job.sources[0].saved], [2, 2, 2]);
  await restored.start(session.id, { sources });
  assert.deepEqual(positions, [0, 1], "retry resumes and a completed source is skipped");
});
test("post-broadcast analysis keeps one live highlight and preserves manual and unrelated replay highlights", async t => {
  const { engine, manager } = fixture(t, {});
  const start = 200000, session = engine.start("live", 0, start);
  const manual = engine.mark("manual", "manual", null, start + 1500);
  for (let i = 0; i < 16; i++) {
    const timestamp = start + 1000 + i * 50;
    engine.ingest({ platform: "chzzk", id: "chat" + i, userId: "user" + i%5, text: "hi", timestamp }, timestamp + 12000);
  }
  engine.stop(start + 30000);
  const live = session.markers.find(marker => marker.kind === "auto");
  assert.ok(live);
  await manager.analyze(session.id);
  await manager.analyze(session.id);
  assert.deepEqual(session.markers.map(marker => marker.id), [manual.id, live.id]);
  const duplicate = { ...live, kind: "replay-auto", at: live.evidence.sourceAt };
  const other = { ...duplicate, id: "other", at: 90000 };
  const restored = new Engine({ sessions: [{ ...session, markers: [manual, live, duplicate, other] }] });
  assert.deepEqual(restored.sessions[0].markers.map(marker => marker.id), [manual.id, live.id, other.id]);
});
test("highlight analysis combines separately imported platform videos in occurrence order",async t=>{
  const providers={discover:async()=>[],async *collect(source){
    const messages=Array.from({length:10},(_,i)=>({platform:source.platform,id:source.videoId+"-"+i,userId:"u"+i,name:"viewer",text:"ㅋㅋ",timestamp:5000+i*10,offsetMs:4000+i*10}));
    yield{messages,cursor:1,source,verification:"fixture"};
    if(source.platform==="chzzk")yield{messages:[{...messages[0],id:"late",timestamp:90000,offsetMs:89000}],cursor:2,source,verification:"fixture"};
  }};
  const {session,manager}=fixture(t,providers);const job=await manager.start(session.id,{sources:["https://chzzk.naver.com/video/456","https://www.twitch.tv/videos/123"],analyze:true});assert.equal(job.status,"completed");assert.equal(job.saved,21);const marker=session.markers.find(m=>m.kind==="replay-auto");assert.ok(marker);assert.ok(marker.at<5000,"combined early reaction is detected despite the later first-video tail");
});
test("YouTube cleanup preserves a pending CHZZK discovery job before it has a video URL", async t => {
  const { session, manager } = fixture(t, {});
  session.sources = [{ platform: "chzzk", channelId: "fixture" }];
  manager.afterStop(session);
  const before = structuredClone(manager.jobs.get(session.id));
  await manager.removeYoutube();
  assert.deepEqual(manager.jobs.get(session.id), before);
});
test("auto-analysis queues behind active work, survives restart and reports failure without blocking the queue", async t => {
  const { engine, session, manager, root, store, tools } = fixture(t, {});
  const gate = Promise.withResolvers();
  const processed = [];
  store.rebuild = async record => {
    processed.push(record.id);
    if (record.id === session.id) await gate.promise;
    if (record.title === "fail") throw Error("fixture analysis failure");
    return { markers: [] };
  };
  const first = manager.analyze(session.id);
  const enqueue = title => {
    engine.start(title, 0, 200000, { chatCaptureMode: "deferred", replayAutoAnalyze: true });
    const record = engine.stop(210000);
    manager.afterStop(record);
    return record.id;
  };
  const second = enqueue("fail"), third = enqueue("success");
  manager.tick();
  assert.equal(manager.nextAt, null, "a busy worker does not schedule a zero-delay timer");
  assert.equal(manager.jobs.get(second).status, "analysis-queued");
  gate.resolve(); await first;
  await manager.close();
  const restored = new ReplayManager({ root, store, engine, tools, providers: {} });
  t.after(() => restored.close());
  assert.ok(restored.nextAt <= Date.now());
  restored.tick(); await restored.active.done;
  assert.equal(restored.jobs.get(second).status, "failed");
  restored.tick(); await restored.active.done;
  assert.equal(restored.jobs.get(third).status, "completed");
  assert.deepEqual(processed, [session.id, second, third]);
  assert.equal(restored.nextAt, null);
});
test("interrupted non-YouTube analysis resumes after cleanup and fresh YouTube analysis survives unrelated retention", async t => {
  const { session, manager, store, engine } = fixture(t, {});
  session.sources = [{ platform: "twitch", channelId: "fixture" }];
  const work = Promise.withResolvers(), entered = Promise.withResolvers();
  store.rebuild = () => {entered.resolve();return work.promise;};
  store.cancelAnalysis = () => work.reject(Error("test cleanup"));
  const interrupted = assert.rejects(manager.analyze(session.id), /test cleanup/);
  await entered.promise;
  engine.start("new", 0, 200000, { chatCaptureMode: "deferred", replayAutoAnalyze: true });
  const fresh = engine.stop(210000);
  fresh.sources = [{ platform: "youtube", channelId: "new-channel" }];
  manager.afterStop(fresh);
  await manager.removeYoutube(new Set([session.id]));
  await interrupted;
  assert.equal(manager.jobs.get(fresh.id).status, "analysis-queued");
  assert.equal(manager.jobs.get(session.id).status, "analysis-queued");
  store.rebuild = async () => ({ markers: [] });
  manager.tick(); await manager.active.done;
  assert.equal(manager.jobs.get(session.id).status, "completed");
  await manager.removeYoutube();
  assert.equal(manager.jobs.has(fresh.id), false, "a full revocation removes YouTube-only work");
});
test('a failed after-stop job save leaves a durable scheduling intent in recording metadata',async t=>{
  const {manager,session,store,root,tools}=fixture(t,{});const save=manager.save.bind(manager);manager.save=()=>{throw Error('job file locked');};
  assert.throws(()=>manager.afterStop(session),/job file locked/);assert.ok(session.replaySchedule,'the record checkpoint can recover the missing job');
  manager.save=save;const restoredEngine=new Engine(structuredClone(manager.engine.persisted()),{journal:store}),restored=new ReplayManager({root,store,engine:restoredEngine,tools,providers:{}});
  t.after(()=>restored.close());assert.equal(restored.jobs.get(session.id).status,'waiting');assert.equal(restoredEngine.sessions[0].replaySchedule,undefined);
});

test('pending schedule recovery cannot overwrite an unreadable existing job file',async t=>{
  const {manager,session,engine,store,root,tools}=fixture(t,{});manager.prepareAfterStop(session);const bytes=Buffer.from('unreadable preserved job file');fs.writeFileSync(manager.file,bytes);
  const restored=new ReplayManager({root,store,engine,tools,providers:{}});t.after(()=>restored.close());assert.ok(restored.snapshot().error);
  restored.tick(Date.now()+60000);assert.deepEqual(fs.readFileSync(manager.file),bytes);assert.ok(session.replaySchedule);
});

test("failed first job save releases replay ownership so the same session can retry", async t => {
  const { manager, session } = fixture(t, {discover: async () => []});
  const save = manager.save.bind(manager);
  manager.save = () => { throw Error("disk full"); };
  await assert.rejects(manager.start(session.id), /disk full/);
  assert.equal(manager.active, null);
  manager.save = save;
  session.endedAt = Date.now();
  assert.equal((await manager.start(session.id)).status, "waiting");
  const job = manager.jobs.get(session.id);
  job.nextAt = 0;
  session.sources = [{ platform: "youtube" }];
  manager.save = () => { throw Error("disk still full"); };
  manager.tick();
  await new Promise(setImmediate);
  assert.equal(job.status, "failed");
  assert.match(job.error, /disk still full/);
  assert.equal(manager.active, null);
});
