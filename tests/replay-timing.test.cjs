const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {CaptureStore}=require('../electron/capture-store.cjs'),{Engine}=require('../electron/engine.cjs'),{ReplayManager}=require('../electron/replay-manager.cjs'),{chzzkReplay}=require('../electron/replay-parsers.cjs');
function fixture(t,providers){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'replay-timing-')),key=crypto.randomBytes(32),storage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()};
  const store=new CaptureStore(path.join(root,'records'),storage),engine=new Engine({}, {journal:store});
  const session=engine.start('timing',0,1000,{chatCaptureMode:'replay'});engine.stop(200000);
  const manager=new ReplayManager({root,store,engine,providers,tools:{snapshot:()=>[]}});
  t.after(async()=>{await manager.close();await store.shutdown();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'replay-timing-'));require('./timeline-resources.cjs').closeUnder(resolved);fs.rmSync(resolved,{recursive:true,force:true});});
  return{root,key,storage,store,engine,session,manager};
}
const video='https://chzzk.naver.com/video/123';
const message=(source,id,offset,extra={})=>chzzkReplay({messageId:id,userIdHash:'viewer',profile:'{"nickname":"fallback"}',content:id,playerMessageTime:offset,...extra},source);

test('correcting a completed video moves derived chat times and indexes while preserving actual platform times',async t=>{
  const {store,session,manager}=fixture(t,{async *collect(source){yield{cursor:1,messages:[message(source,'first',1000),message(source,'second',2000),message(source,'absolute',3000,{userIdHash:'actual',messageTime:4000})]};}});
  await manager.start(session.id,{sources:[video],analyze:true});
  await store.summary(session); // Warm both analysis and writer caches before correction.
  await manager.start(session.id,{sources:[{url:video,startedAt:61000}],analyze:false});
  let rows=(await store.queryAll([session])).events;
  assert.deepEqual(rows.filter(row=>row.sourceMessageId!=='absolute').map(row=>row.at).sort((a,b)=>a-b),[61000,62000]);
  assert.equal(rows.find(row=>row.sourceMessageId==='absolute').timestamp,4000);
  let analysis=await store.summary(session);
  assert.equal(analysis.chats,3);assert.equal(analysis.uniqueParticipants,2);
  assert.deepEqual(analysis.bins.map(bin=>[bin.minute,bin.chats]),[[0,1],[1,2]]);
  assert.equal(analysis.participants.find(actor=>actor.displayName==='fallback'&&actor.chats===2).firstSeenAt,62000);
  assert.equal(session.startedAt,1000);assert.equal(manager.jobs.get(session.id).saved,3);
  await manager.start(session.id,{sources:[{url:video,startedAt:121000}],analyze:false});
  await manager.start(session.id,{sources:[{url:video,startedAt:61000}],analyze:false});
  rows=(await store.queryAll([session])).events;
  assert.equal(rows.find(row=>row.sourceMessageId==='first').timestamp,62000);
  assert.equal(rows.find(row=>row.sourceMessageId==='absolute').timestamp,4000);
});

test('changing a paused video origin rebases the retained page before collecting the next page',async t=>{
  let fail=true;const cursors=[];
  const {store,session,manager}=fixture(t,{async *collect(source,{cursor}){
    cursors.push(cursor);if(!cursor)yield{cursor:1,messages:[message(source,'first',1000)]};
    if(fail)throw Error('fixture HTTP 429');yield{cursor:2,messages:[message(source,'second',2000)]};
  }});
  await manager.start(session.id,{sources:[video]});fail=false;
  await manager.start(session.id,{sources:[{url:video,startedAt:121000}],analyze:true});
  assert.deepEqual(cursors,[0,1]);
  assert.deepEqual((await store.queryAll([session])).events.map(row=>row.at).sort((a,b)=>a-b),[121000,122000]);
  assert.equal(session.replay.sources[0].startedAt,121000);
  assert.equal((await store.summary(session)).chats,2);
});

test('an interrupted multi-file correction recovers each event exactly once and rebuilds participant bounds',async t=>{
  const {root,storage}=fixture(t,{}),{TimelineStore}=require('./timeline-resources.cjs'),{configure}=require('../electron/capture-codec.cjs');
  const key=crypto.randomBytes(32),directory=path.join(root,'interrupted'),raw=configure(new TimelineStore(directory,storage),key);
  const session={id:crypto.randomUUID(),startedAt:1000,endedAt:200000000};
  for(const offset of [1000,86401000]){
    raw.appendBatch(session,[{type:'participant',key:'viewer',platform:'chzzk',displayName:'Viewer',observedAt:1000+offset},
      {type:'chat',platform:'chzzk',participantKey:'viewer',id:'row-'+offset,text:'hello',timestamp:1000+offset,origin:'vod-replay',sourceVideoId:'123',replayOffsetMs:offset,replayTimeBasis:'video-offset'}]);raw.flush(session);
  }
  let calls=0;const compact=raw.compactChunk.bind(raw);
  raw.compactChunk=(...args)=>{if(++calls===2)throw Error('fixture interrupted rewrite');return compact(...args);};
  const result=await raw.retimeReplay(session,[{platform:'chzzk',videoId:'123',from:1000,to:61000}]);
  assert.equal(result.committed,true);assert.match(result.error,/interrupted/);
  const recovered=configure(new TimelineStore(directory,storage),key);
  assert.deepEqual((await recovered.queryAll([session])).events.map(row=>row.timestamp).sort((a,b)=>a-b),[62000,86462000]);
  const summary=recovered.summary(session);assert.equal(summary.chats,2);assert.equal(summary.uniqueParticipants,1);
  assert.equal(summary.participants[0].firstSeenAt,62000);assert.equal(summary.participants[0].lastSeenAt,86462000);
  assert.deepEqual(recovered.replayTiming(session),[{platform:'chzzk',videoId:'123',startedAt:61000}]);
  assert.equal(fs.existsSync(path.join(directory,session.id,'deletion.enc')),false);
  assert.deepEqual((await recovered.queryAll([session])).events.map(row=>row.timestamp).sort((a,b)=>a-b),[62000,86462000]);
});

test('startup completes a saved origin edit before publishing its applied origin and clears stale derived markers',async t=>{
  const providers={async *collect(source){yield{cursor:1,messages:[message(source,'first',1000)]};}};
  const {root,store,engine,session,manager}=fixture(t,providers);
  await manager.start(session.id,{sources:[video]});
  const job=manager.jobs.get(session.id);job.sources[0].startedAt=61000;job.sources[0].recordedStartedAt=1000;job.status='running';manager.save();
  session.markers=[{id:'manual',kind:'manual',at:0,label:'keep'},{id:'stale',kind:'replay-auto',at:1000,label:'stale'}];
  const resumed=new ReplayManager({root,store,engine,providers,tools:{snapshot:()=>[]}});t.after(()=>resumed.close());
  await resumed.recoverTimings();
  assert.equal((await store.queryAll([session])).events[0].timestamp,62000);
  assert.equal(resumed.jobs.get(session.id).sources[0].recordedStartedAt,61000);
  assert.equal(session.replay.sources[0].startedAt,61000);assert.deepEqual(session.markers.map(marker=>marker.id),['manual']);
  assert.equal(session.analysisDeferred,true);
});

test('queued pause and reloaded failed jobs export their actual replay status',async t=>{
  const {root,store,engine,session,manager}=fixture(t,{async *collect(){throw Error('fixture failure');}});
  session.sources=[{platform:'chzzk',channelId:'a'.repeat(32),broadcastId:'recorded-live',startedAt:session.startedAt}];
  manager.afterStop(session);manager.cancel(session.id);
  const {exportTimeline}=require('../electron/timeline-export.cjs'),file=path.join(root,'status.jsonl');
  await exportTimeline(store,session,file);assert.equal(JSON.parse(fs.readFileSync(file,'utf8').split('\n')[0]).session.replay.status,'paused');
  session.replay.status='waiting';
  const pausedReload=new ReplayManager({root,store,engine,providers:{},tools:{snapshot:()=>[]}});t.after(()=>pausedReload.close());
  await exportTimeline(store,session,file);assert.equal(JSON.parse(fs.readFileSync(file,'utf8').split('\n')[0]).session.replay.status,'paused');
  await manager.start(session.id,{sources:[video]});assert.equal(manager.jobs.get(session.id).status,'failed');
  session.replay.status='waiting';
  const resumed=new ReplayManager({root,store,engine,providers:{},tools:{snapshot:()=>[]}});t.after(()=>resumed.close());
  await exportTimeline(store,session,file);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8').split('\n')[0]).session.replay.status,'failed');
  assert.equal(JSON.parse(JSON.stringify(session)).replay.status,'failed');
});

test('a provider-origin correction rebases the retained page before committing its next page',async t=>{
  let fail=true;const {store,session,manager}=fixture(t,{async *collect(source,{cursor}){
    if(!cursor)yield{cursor:1,messages:[message(source,'first',1000)]};
    if(fail)throw Error('fixture HTTP 429');source.startedAt=61000;yield{cursor:2,messages:[message(source,'second',2000)]};
  }});
  await manager.start(session.id,{sources:[video]});fail=false;await manager.start(session.id);
  assert.deepEqual((await store.queryAll([session])).events.map(row=>row.at).sort((a,b)=>a-b),[61000,62000]);
  assert.equal(manager.jobs.get(session.id).sources[0].recordedStartedAt,61000);
});

test('editing only video metadata preserves valid highlights when all messages have actual platform times',async t=>{
  const {store,session,manager}=fixture(t,{async *collect(source){
    yield{cursor:1,messages:Array.from({length:15},(_,i)=>message(source,'actual-'+i,1000+i*50,{userIdHash:'person'+i%5,messageTime:4000+i*50}))};
  }});
  await manager.start(session.id,{sources:[video],analyze:true});
  assert.ok(session.markers.some(marker=>marker.kind==='replay-auto'));
  const markers=structuredClone(session.markers),computed=session.analysisComputedAt;
  await manager.start(session.id,{sources:[{url:video,startedAt:61000}],analyze:false});
  assert.deepEqual(session.markers,markers);assert.equal(session.analysisComputedAt,computed);
  assert.equal((await store.summary(session)).chats,15);
  assert.equal((await store.queryAll([session])).events.find(row=>row.sourceMessageId==='actual-0').timestamp,4000);
});

test('new statistics and AI context requests wait for an in-progress archive correction',async t=>{
  const {store,session,manager}=fixture(t,{async *collect(source){yield{cursor:1,messages:[message(source,'first',1000)]};}});
  await manager.start(session.id,{sources:[video]});
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),call=store.call.bind(store);
  store.call=async(action,...args)=>{
    if(action==='retimeReplay'){entered.resolve();await release.promise;}
    return call(action,...args);
  };
  const correcting=store.retimeReplay(session,[{platform:'chzzk',videoId:'123',from:1000,to:61000}]);
  await entered.promise;
  let settled=false;const reading=store.summary(session).then(value=>{settled=true;return value;});
  const {buildAiContext}=require('../electron/ai-context.cjs');
  let aiSettled=false;const context=buildAiContext({store,sessions:[session],scope:{},request:'Summarize'}).then(value=>{aiSettled=true;return value;});
  // Give the actual analysis worker time to answer if it incorrectly starts.
  await new Promise(resolve=>setTimeout(resolve,150));
  const overlapped=settled,aiOverlapped=aiSettled;release.resolve();await correcting;
  const result=await reading;
  assert.equal(overlapped,false,'statistics must not read an archive while it is being rewritten');
  assert.equal(aiOverlapped,false,'AI context must not read an archive while it is being rewritten');
  assert.deepEqual(result.bins.map(row=>[row.minute,row.chats]),[[1,1]]);
  assert.deepEqual((await context).stats.minuteCounts.map(row=>row.minute),[1]);
});

test('an untouched stale draft cannot replace the provider origin when resuming in the same tab',async t=>{
  const {store,session,manager}=fixture(t,{async *collect(source){source.startedAt=61000;yield{cursor:1,messages:[message(source,'first',1000)]};}});
  await manager.start(session.id,{sources:[{url:video,startedAt:1000,startTimeEdited:false}]});
  await manager.start(session.id,{sources:[{url:video,startedAt:1000,startTimeEdited:false}]});
  assert.equal(manager.jobs.get(session.id).sources[0].startedAt,61000);
  assert.equal((await store.queryAll([session])).events[0].timestamp,62000);
});

test('conflicting times for duplicate video URLs cannot silently discard the second edit',async t=>{
  const {manager,session}=fixture(t,{async *collect(){}});
  await assert.rejects(manager.start(session.id,{sources:[{url:video,startedAt:1000},{url:video+'?feature=share',startedAt:61000}]}),/같은 영상의 시작 시각/);
  assert.equal(manager.active,null);
});

test('missing CHZZK metadata on resume keeps the previously applied origin',async t=>{
  const {ReplayProviders}=require('../electron/replay-providers.cjs');let missing=false;
  const providers=new ReplayProviders({requestsPerSecond:1000,fetcher:async url=>{
    if(url.includes('/service/v3/'))return{ok:true,json:async()=>({code:200,content:missing?{}:{liveOpenDate:new Date(61000).toISOString()}})};
    const cursor=Number(new URL(url).searchParams.get('playerMessageTime'));
    if(cursor&&!missing)return{ok:false,status:404};
    return{ok:true,json:async()=>({code:200,content:{videoChats:[{messageId:'page-'+cursor,userIdHash:'viewer',content:'kept',playerMessageTime:cursor?2000:1000}],nextPlayerMessageTime:cursor?null:1}})};
  }});
  const {store,session,manager}=fixture(t,providers);
  await manager.start(session.id,{sources:[video]});assert.equal(manager.jobs.get(session.id).status,'failed');
  missing=true;await manager.start(session.id);
  assert.deepEqual((await store.queryAll([session])).events.map(row=>row.timestamp).sort((a,b)=>a-b),[62000,63000]);
  assert.equal(session.replay.sources[0].startedAt,61000);
});

test('direct Twitch imports use file video metadata in timestamps and exports while manual origins remain authoritative',async t=>{
  const {ReplayProviders}=require('../electron/replay-providers.cjs'),{exportTimeline}=require('../electron/timeline-export.cjs');
  const providers=new ReplayProviders({tools:{ensure:async()=> 'fixture'},runner:async(_binary,args)=>{
    fs.writeFileSync(args[args.indexOf('-o')+1],JSON.stringify({video:{created_at:new Date(61000).toISOString()},comments:[
      {_id:'fallback',content_offset_seconds:1,message:{body:'fallback'}},
      {_id:'absolute',created_at:new Date(30000).toISOString(),content_offset_seconds:2,message:{body:'absolute'}},
    ]}));
  }});
  const {root,store,session,manager}=fixture(t,providers),url='https://www.twitch.tv/videos/123';
  await manager.start(session.id,{sources:[url]});
  assert.equal(manager.jobs.get(session.id).status,'completed');assert.equal(session.replay.sources[0].startedAt,61000);
  let rows=(await store.queryAll([session])).events;
  assert.equal(rows.find(row=>row.sourceMessageId==='fallback').timestamp,62000);assert.equal(rows.find(row=>row.sourceMessageId==='absolute').timestamp,30000);
  const output=path.join(root,'twitch.jsonl');await exportTimeline(store,session,output);
  assert.equal(JSON.parse(fs.readFileSync(output,'utf8').split('\n')[0]).session.replay.sources[0].startedAt,61000);
  await manager.start(session.id,{sources:[{url,startedAt:121000,startTimeEdited:true}]});
  rows=(await store.queryAll([session])).events;
  assert.equal(rows.find(row=>row.sourceMessageId==='fallback').timestamp,122000);assert.equal(rows.find(row=>row.sourceMessageId==='absolute').timestamp,30000);
});

test('metadata-only collection finalizes a changed origin even when it emits no chat pages',async t=>{
  const {session,manager}=fixture(t,{async *collect(source){source.startedAt=61000;}});
  await manager.start(session.id,{sources:[video]});
  assert.equal(session.replay.sources[0].startedAt,61000);
});
