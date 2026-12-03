const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {TimelineStore}=require('./timeline-resources.cjs'),{Engine}=require('../electron/engine.cjs'),{participantKey}=require('../electron/chat-analysis.cjs'),{previewSource}=require('../electron/chat-preview-source.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-last-live-'));
  t.after(()=>{const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'streamer-last-live-'));assert.ok(!fs.lstatSync(root).isSymbolicLink());require('./timeline-resources.cjs').closeUnder(resolved);fs.rmSync(resolved,{recursive:true,force:true});});
  const storage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()},store=new TimelineStore(root,storage,{chunkEventLimit:1,autoFlushEvents:1});store.timeZone='UTC';
  return{store,session:{id:randomUUID(),title:'original',startedAt:1000,endedAt:10000}};
}
test('separate original recovery retains archive provenance on first capture and duplicate restart',t=>{
 const {store}=fixture(t),original=new Engine({}, {journal:store});original.start('ended owner',0,1000);original.audience.startRaffle({title:'still open',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},1000);original.stop(2000);let saved=original.checkpoint();
 for(let attempt=0;attempt<2;attempt++){
  const engine=new Engine(saved,{journal:store}),session=engine.sessions[0],message={platform:'chzzk',id:'recorded-receipt',userId:'viewer',text:'archive original',timestamp:1500};engine.current=session;engine.capture(message,1500);engine.current=null;engine.ingest(message,1500,{record:false});assert.equal(previewSource(engine.audience.lastChats.get('chzzk:viewer')).recordingId,session.id);assert.equal(engine.checkpoint().liveChatOpenings.rows.length,0);saved=engine.checkpoint();
 }
});
test('a fresh recording updates source ownership when it captures its own original',t=>{
 const {store}=fixture(t),engine=new Engine({}, {journal:store});engine.start('first owner',0,1000);const first=engine.current.id,message={platform:'chzzk',id:'known-original',userId:'viewer',text:'original',timestamp:1500};engine.capture(message,1500);engine.stop(1600);engine.start('overlapping source',1,1700);const next=engine.current.id;assert.equal(engine.previewSources.get('chat:chzzk:known-original').recordingId,first);engine.capture(message,1750);assert.equal(engine.previewSources.get('chat:chzzk:known-original').recordingId,next);engine.capture(message,1775);assert.equal(engine.previewSources.get('chat:chzzk:known-original').recordingId,next);
});
test('recorded winner opening survives a forward or backward wall-clock correction',async t=>{
 const {RoundClocks}=require('../electron/round-clocks.cjs');
 for(const offset of [3600000,-3600000]){
  const {store}=fixture(t);let wall=1000000,mono=0;const clocks=new RoundClocks(null,{wall:()=>wall,mono:()=>mono}),engine=new Engine({}, {journal:store,roundClocks:clocks});engine.start('clock originals',0,wall);engine.audience.startRaffle({title:'clock raffle',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},wall);
  mono+=100;wall+=100;engine.ingest({platform:'chzzk',userId:'viewer',text:'before',timestamp:1000100},wall);wall+=offset;mono+=100;wall+=100;engine.ingest({platform:'chzzk',userId:'viewer',text:'after',timestamp:1000200},wall);store.flush(engine.current);
  const scope={platform:'chzzk',participantKey:participantKey(engine.identitySalt,'chzzk','viewer'),raffleId:engine.audience.raffle.id,from:1000000,until:1000300};const found=await store.lastLiveChat([engine.current],scope);assert.equal(found?.text,'after');assert.equal(found.timestamp,1000200);assert.equal(found.receivedAt,wall);
 }
});
test('recorded openings isolate exact accounts/platforms, exclude imports and use bounded sender ordering',async t=>{
  const {store,session}=fixture(t),key=participantKey('salt','chzzk','viewer'),base={type:'chat',platform:'chzzk',participantKey:key};
  for(const event of [
    {...base,timestamp:1100,receivedAt:1100,text:'first'},
    {...base,timestamp:2000,receivedAt:1150,text:'sender ahead'},
    {...base,timestamp:1200,receivedAt:1250,text:'latest live',sourceMessageId:'live-id'},
    {...base,timestamp:1300,receivedAt:1300,text:'other user',participantKey:participantKey('salt','chzzk','other')},
    {...base,timestamp:1400,receivedAt:1400,text:'other platform',platform:'twitch'},
    {...base,timestamp:1500,receivedAt:1500,text:'imported',origin:'vod-replay'},
    {...base,timestamp:1600,receivedAt:1600,text:'historical',historical:true},
    {...base,timestamp:1700,receivedAt:1700,text:'donation',type:'donation',amountMicros:1000,currency:'KRW'},
  ])store.append(session,event);
  store.flush(session);
  const scope={platform:'chzzk',participantKey:key,from:1000,until:1800};
  assert.equal((await store.lastLiveChat([session],scope)).text,'latest live');
  assert.equal((await store.lastLiveChat([session],{...scope,until:1175})).text,'sender ahead');
  assert.equal(await store.lastLiveChat([session],{...scope,from:1251}),null);
});
test('deleted raw originals cannot be restored as an opening, while a retained later day can',async t=>{
  const {store,session}=fixture(t),start=Date.parse('2026-11-01T00:00:00Z'),key=participantKey('salt','chzzk','viewer');session.startedAt=start;session.endedAt=start+172800000;
  for(const offset of [1000,86401000])store.append(session,{type:'chat',platform:'chzzk',participantKey:key,timestamp:start+offset,receivedAt:start+offset,text:String(offset)});
  store.flush(session);const scope={platform:'chzzk',participantKey:key,from:start,until:session.endedAt};
  await store.deleteDates([session],['2026-11-02']);assert.equal((await store.lastLiveChat([session],scope)).text,'1000');
  await store.deleteDates([session],['2026-11-01']);assert.equal(await store.lastLiveChat([session],scope),null);
});
test('restored openings stay transient, retain deletion provenance and cannot overwrite a newer live cache',()=>{
  const original=new Engine(),target={platform:'chzzk',userId:'viewer',name:'Viewer'};
  original.audience.startRaffle({title:'restore',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},1000);
  original.ingest({...target,id:'entry',text:'original runtime',timestamp:1100},1100);
  const engine=new Engine(original.persisted()),participant=engine.viewerParticipant(target),recordingId=randomUUID(),event={sessionId:recordingId,platform:'chzzk',participantKey:participantKey(engine.identitySalt,'chzzk','viewer'),sourceMessageId:'entry',text:'restored original',timestamp:1100,receivedAt:1100};
  const room=engine.openViewerChat(1,target,400000);engine.viewerChats.openingState(1,room.id,true);
  engine.ingest({...target,id:'new',text:'new live',timestamp:400001},400001);
  const message=engine.restoredChat(participant,event);engine.viewerChats.openingState(1,room.id,false,message);
  assert.equal(engine.viewerChats.snapshot(1).lastMessage.text,'restored original');assert.equal(engine.viewerChats.snapshot(1).messages[0].text,'new live');
  assert.equal(engine.audience.lastChats.get(participant.key).text,'new live');assert.equal(previewSource(message).recordingId,recordingId);assert.ok(!JSON.stringify(engine.persisted()).includes('restored original'));
  const other=engine.openViewerChat(1,{...target,userId:'other'},400002);
  assert.equal(engine.viewerChats.openingState(1,room.id,false,message),false);assert.equal(engine.viewerChats.snapshot(1).id,other.id);
});

test('a history-only opaque participant restores its exact original without creating raffle membership or persisting chat',()=>{
  const engine=new Engine(),key=participantKey(engine.identitySalt,'chzzk','history-only'),target={platform:'chzzk',participantKey:key,name:'History'};
  const room=engine.openViewerChat(1,target,400000),recordingId=randomUUID(),event={sessionId:recordingId,platform:'chzzk',participantKey:key,sourceMessageId:'old',text:'history-only original',timestamp:1000,receivedAt:1000};
  assert.equal(engine.restoredChat(target,{...event,participantKey:participantKey(engine.identitySalt,'chzzk','other')}),null);assert.equal(engine.restoredChat(target,{...event,platform:'youtube'}),null);
  const message=engine.restoredChat(target,event);engine.viewerChats.openingState(1,room.id,false,message);
  assert.equal(engine.viewerChats.snapshot(1).lastMessage.text,event.text);assert.equal(previewSource(message).recordingId,recordingId);assert.equal(engine.audience.candidates.size,0);assert.equal(engine.audience.lastChats.size,0);assert.ok(!JSON.stringify(engine.persisted()).includes(event.text));
  engine.purgeChatPreviews([{id:recordingId,timeZone:'UTC',dates:['1970-01-01']}]);assert.equal(engine.viewerChats.snapshot(1).lastMessage,null);assert.equal(previewSource(message).deleted,true);assert.equal(engine.restoredChat(target,event),null);
});
