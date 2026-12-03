const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../electron/engine.cjs'),{TimelineStore}=require('./timeline-resources.cjs'),{previewSource}=require('../electron/chat-preview-source.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-preview-delete-'));
  t.after(()=>{const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'streamer-preview-delete-'));assert.ok(!fs.lstatSync(root).isSymbolicLink());require('./timeline-resources.cjs').closeUnder(resolved);fs.rmSync(resolved,{recursive:true,force:true});});
  const storage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()},store=new TimelineStore(root,storage);store.timeZone='UTC';
  const engine=new Engine({}, {journal:store}),base=Date.parse('2026-11-01T00:00:00Z'),target={platform:'chzzk',userId:'viewer',name:'Viewer'};
  engine.audience.startRaffle({title:'preview sources',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},base-1000);
  const ingest=(id,at=1000,userId='viewer')=>engine.ingest({...target,userId,id,text:'chat '+id,timestamp:base+at},base+at);
  return{engine,store,base,target,ingest};
}
test('date purge clears every copy of one recording but preserves another recording and unrecorded chat on the same day',t=>{
  const {engine,store,base,target,ingest}=fixture(t),first=engine.start('first',0,base);
  ingest('opening');engine.openViewerChat(1,target,base+1100);ingest('live',1200);
  const draw=engine.audience.drawRaffle(true,base+1300,()=>0);ingest('winner-live',1400);const removed=engine.audience.lastChats.get('chzzk:viewer');engine.stop(base+1500);
  const second=engine.start('second',0,base+2000);ingest('other-recording',2100,'other');engine.openViewerChat(2,{...target,userId:'other'},base+2200);engine.stop(base+2300);
  ingest('unrecorded',2400,'unrecorded');engine.openViewerChat(3,{...target,userId:'unrecorded'},base+2500);
  const deletions=[{id:first.id,timeZone:'UTC',dates:[store.dayOf({timestamp:base})]}];
  assert.equal(engine.purgeChatPreviews(deletions),true);
  assert.equal(engine.viewerChats.snapshot(1).lastMessage,null);assert.deepEqual(engine.viewerChats.snapshot(1).messages,[]);assert.equal(engine.viewerChats.snapshot(1).messageCount,2);
  assert.equal(engine.audience.winnerChat.lastMessage,null);assert.deepEqual(engine.audience.winnerChat.messages,[]);assert.equal(engine.audience.raffle.latestDraw.id,draw.id);
  assert.equal(engine.audience.candidates.size,1,'clearing originals does not remove entrants or the draw result');
  assert.equal(engine.viewerChats.snapshot(2).lastMessage.text,'chat other-recording');assert.equal(engine.viewerChats.snapshot(3).lastMessage.text,'chat unrecorded');
  assert.equal(engine.openViewerChat(4,target,base+2600).lastMessage,null);assert.equal(previewSource(removed).deleted,true);
  ingest('winner-live',1400);assert.equal(engine.openViewerChat(4,target,base+2700).lastMessage,null,'a delayed duplicate cannot resurrect a purged source');
  ingest('new-unrecorded',2800);engine.purgeChatPreviews(deletions);
  assert.equal(engine.openViewerChat(4,target,base+2900).lastMessage.text,'chat new-unrecorded');
  assert.equal(engine.viewerChats.snapshot(1).messages.at(-1).text,'chat new-unrecorded');assert.equal(engine.audience.winnerChat.messages.at(-1).text,'chat new-unrecorded');
  assert.ok(!JSON.stringify(engine.viewerChats.snapshot(2)).includes(second.id),'runtime provenance is not sent in window snapshots');
});
test('purging one date keeps the surviving day in an open winner and viewer chat, using the deletion timezone',t=>{
  const {engine,base,target,ingest}=fixture(t),session=engine.start('cross midnight',0,base);
  ingest('day-one',79200000);engine.openViewerChat(1,target,base+79200100);engine.audience.drawRaffle(true,base+79200200,()=>0);
  ingest('day-two',165600000);engine.stop(base+165600100);
  engine.purgeChatPreviews([{id:session.id,timeZone:'Asia/Seoul',dates:['2026-11-02']}]);
  assert.equal(engine.viewerChats.snapshot(1).lastMessage,null);assert.equal(engine.viewerChats.snapshot(1).messages[0].text,'chat day-two');
  assert.equal(engine.audience.winnerChat.lastMessage,null);assert.equal(engine.audience.winnerChat.messages[0].text,'chat day-two');
  assert.equal(engine.openViewerChat(2,target,base+165600200).lastMessage.text,'chat day-two');
});
test('messages without platform IDs retain deletion provenance through their visible rows',t=>{
  const {engine,base,target}=fixture(t),session=engine.start('without IDs',0,base);
  engine.ingest({...target,text:'without message ID',timestamp:base+1000},base+1000);engine.openViewerChat(1,target,base+1100);engine.stop(base+1200);
  engine.purgeChatPreviews([{id:session.id,timeZone:'UTC',dates:['2026-11-01']}]);assert.equal(engine.viewerChats.snapshot(1).lastMessage,null);assert.equal(engine.audience.lastChats.size,0);
});
test('an open chat retains provenance after its source leaves the bounded arrival cache',t=>{
  const {engine,base,target,ingest}=fixture(t),session=engine.start('bounded sources',0,base);ingest('old-opening');engine.openViewerChat(1,target,base+1100);engine.stop(base+1200);
  for(let i=0;i<25100;i++)ingest('other-'+i,1300,'other-'+i);
  assert.equal(engine.previewSources.size,25000);assert.equal(engine.viewerChats.recent.size,500);
  engine.purgeChatPreviews([{id:session.id,timeZone:'UTC',dates:['2026-11-01']}]);
  assert.equal(engine.viewerChats.snapshot(1).lastMessage,null);assert.equal(engine.audience.lastChats.has('chzzk:viewer'),false);
});

test('platform cleanup replaces saved projections without replacing retained live conversations or their callback owner',t=>{
  const {engine,base,target,ingest}=fixture(t);ingest('kept-opening');const room=engine.openViewerChat(1,target,base+1100),draw=engine.audience.drawRaffle(true,base+1200,()=>0),winnerOpening=engine.audience.winnerChat.lastMessage;
  const youtube={platform:'youtube',userId:'viewer',name:'Same name'};engine.ingest({...youtube,text:'deleted without ID',timestamp:base+1300},base+1300);const ytRoom=engine.openViewerChat(2,youtube,base+1400),deletedSource=previewSource(ytRoom.lastMessage),viewer=engine.viewerChats;
  engine.purgePlatformPreviews('youtube');const result=engine.applyCleanedState(require('../electron/youtube-data.cjs').stripYoutubeRecords(engine.persisted()));
  assert.equal(result,engine);assert.equal(engine.viewerChats,viewer);assert.equal(viewer.snapshot(1).id,room.id);assert.equal(viewer.snapshot(2),null);assert.equal(deletedSource.deleted,true);
  assert.equal(engine.audience.winnerChat.drawId,draw.id);assert.equal(engine.audience.winnerChat.lastMessage,winnerOpening);
  const cached=engine.audience.snapshot(),revision=engine.revision;ingest('kept-live',1500);assert.ok(engine.revision>revision);assert.notEqual(engine.audience.snapshot(),cached);
  assert.equal(viewer.snapshot(1).messages[0].text,'chat kept-live');assert.equal(engine.audience.winnerChat.messages[0].text,'chat kept-live');assert.ok(!JSON.stringify(engine.persisted()).includes('chat kept-opening'));
});

test('retention purges expired YouTube sources while retaining other platforms and fresh recorded/unrecorded YouTube previews',async t=>{
  const {engine,store,base,target,ingest}=fixture(t),youtube={platform:'youtube',userId:'old',name:'Old'};
  const old=engine.start('old record',0,base);ingest('kept-chzzk');engine.openViewerChat(1,target,base+1100);engine.ingest({...youtube,id:'old-youtube',text:'expired recorded',timestamp:base+1200},base+1200);const oldRoom=engine.openViewerChat(2,youtube,base+1300);engine.stop(base+1400);
  engine.ingest({...youtube,userId:'old-unrecorded',text:'expired unrecorded',timestamp:base+1500},base+1500);engine.openViewerChat(5,{...youtube,userId:'old-unrecorded'},base+1600);
  const nextDay=base+86400000,current=engine.start('fresh record',0,nextDay),fresh={...youtube,userId:'fresh'};
  engine.ingest({...fresh,id:'fresh-youtube',text:'fresh recorded',timestamp:nextDay+1000},nextDay+1000);engine.openViewerChat(3,fresh,nextDay+1100);engine.stop(nextDay+1200);
  engine.ingest({...fresh,userId:'fresh-unrecorded',text:'fresh unrecorded',timestamp:nextDay+1300},nextDay+1300);engine.openViewerChat(4,{...fresh,userId:'fresh-unrecorded'},nextDay+1400);
  const before=base+43200000;engine.purgePlatformPreviews('youtube',{sessionIds:[old.id],before});const updated=await store.deletePlatform([old],'youtube',{includeOrphans:false});engine.applyCleanedState(require('../electron/youtube-data.cjs').expireYoutubeRecords(engine.persisted(),updated.updated,before));
  assert.equal(engine.viewerChats.snapshot(2),null);assert.equal(engine.viewerChats.snapshot(5),null);assert.equal(previewSource(oldRoom.lastMessage).deleted,true);
  assert.equal(engine.viewerChats.snapshot(1).lastMessage.text,'chat kept-chzzk');assert.equal(engine.viewerChats.snapshot(3).lastMessage.text,'fresh recorded');assert.equal(engine.viewerChats.snapshot(4).lastMessage.text,'fresh unrecorded');
  assert.equal((await store.queryAll([old],{platform:'youtube'})).events.length,0);assert.equal((await store.queryAll([current],{platform:'youtube'})).events.length,1);
  engine.purgeChatPreviews([{id:old.id,timeZone:'UTC',dates:['2026-11-01']}]);assert.equal(engine.viewerChats.snapshot(1).lastMessage,null);assert.equal(engine.audience.lastChats.has('chzzk:viewer'),false);assert.equal(engine.viewerChats.snapshot(3).lastMessage.text,'fresh recorded');
});

test('after cleaned-state application donation checkpoints and result callbacks still target the actual engine and recording',t=>{
  const {engine,store,base}=fixture(t),checkpoints=[];engine.applyCleanedState(require('../electron/youtube-data.cjs').stripYoutubeRecords(engine.persisted()));
  const session=engine.start('new after cleanup',0,base);store.commitPollEnd=(snapshot,owner)=>{assert.equal(owner,engine);checkpoints.push(snapshot);};
  const poll=engine.audience.startDonation({question:'Q',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:false},base+1000);assert.equal(poll.recordingId,session.id);
  engine.audience.stopDonation(base+2000);assert.equal(checkpoints.length,1);assert.equal(checkpoints[0].audience.donationPoll.active,false);assert.ok(engine.pollResults.some(row=>row.id===poll.id));assert.ok(engine.current.polls.some(row=>row.id===poll.id));
});
