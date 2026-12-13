const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Engine}=require('../electron/engine.cjs');
const {resolveRouletteImport}=require('../electron/roulette-origin.cjs');
const {stripYoutubeRecords,expireYoutubeRecords}=require('../electron/youtube-data.cjs');
const donation={question:'벌칙',options:['사과','배'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1e9,plural:false,timerSeconds:null};
const paid=(id,choice,amount,timestamp)=>({platform:'chzzk',id,userId:id,kind:'donation',text:'!'+choice,currency:'KRW',amountMicros:amount,timestamp});
const closed=(id,counts)=>({id,snippet:{pollDetails:{status:'closed',metadata:{options:counts.map(count=>({tally:String(count)}))}}}});

for(const kind of ['poll','donation'])test(kind+' can be hidden before the first event through restart and explicit reveal',()=>{
  const e=new Engine();
  e.start('방송',0,1000);
  const round=kind==='poll'?e.createPoll('질문',['A','B'],'chat',['chzzk'],'!',null,1100,true)
    :e.audience.startDonation({...donation,resultsHidden:true},1100);
  const snapshot=e.snapshot();
  assert.equal((kind==='poll'?snapshot.poll:snapshot.audience.donationPoll).resultsHidden,true);
  e.ingest(kind==='poll'?{platform:'chzzk',id:'one',userId:'one',text:'!2',timestamp:1200}:paid('one',2,1e9,1200),1200);
  assert.deepEqual(round.counts,[0,1]);
  const restored=new Engine(structuredClone(e.persisted()));
  if(kind==='poll')restored.endPoll(1300);else restored.audience.stopDonation(1300);
  const final=new Engine(structuredClone(restored.persisted()));
  const source={kind,id:round.id};
  assert.equal(final.listPollResults(source).items[0].resultsHidden,true);
  assert.equal(final.current.polls[0].resultsHidden,true);
  assert.throws(()=>resolveRouletteImport(final,{result:source}),/결과를 공개/);
  final.setPollResultsHidden({...source,hidden:false});
  assert.deepEqual(resolveRouletteImport(final,{result:source}).items.map(item=>item.weight),[0,1]);
  assert.equal(final.listPollResults(source).items[0].resultsHidden,false);
  assert.equal(final.current.polls[0].resultsHidden,false);
});

test('invalid visibility values do not open a public round',()=>{
  const e=new Engine();
  assert.throws(()=>e.createPoll('질문',['A','B'],'native',['youtube'],'!',null,1000,'true'),/표시/);
  assert.throws(()=>e.audience.startDonation({...donation,resultsHidden:1},1000),/표시/);
  assert.ok(!e.poll && !e.audience.donationPoll);
});

test('standalone native results survive a replacement poll and receive their final tally after restart',()=>{
  const e=new Engine();
  const first=e.createPoll('이전 투표',['A','B'],'native',['youtube'],'!',null,1000);
  first.youtubeId='first-native';e.endPoll(1500);
  const second=e.createPoll('새 투표',['C','D'],'chat',['chzzk'],'!',null,2000);
  assert.ok(JSON.stringify(e.persisted()).includes(first.id),'completed standalone result remains in encrypted-record input');
  const restored=new Engine(JSON.parse(JSON.stringify(e.persisted())));
  restored.updateYoutubePoll(closed('first-native',[3,1]),2500);
  const result=restored.listPollResults({kind:'poll',id:first.id}).items[0];
  assert.deepEqual(result.youtubeCounts,[3,1]);assert.equal(result.youtubeTallyFinal,true);
  assert.equal(result.closedAt,1500);assert.equal(restored.poll.id,second.id);assert.equal(restored.poll.active,true);
  restored.updateYoutubePoll(closed('first-native',[99,99]),3000);
  assert.deepEqual(restored.listPollResults({id:first.id}).items[0].youtubeCounts,[3,1]);
});

test('completed donation votes retain their final rules and original recording after a new round',()=>{
  const e=new Engine();const firstSession=e.start('첫 방송',0,1000);
  const first=e.audience.startDonation(donation,1100);
  e.ingest(paid('first',1,1e9,1200),1200);
  e.audience.updateDonation({...donation,id:first.id,revision:0,optionIndices:[0,1],minimumMicros:2e9},1300);
  e.ingest(paid('too-small',2,1e9,1400),1400);e.ingest(paid('second',2,2e9,1500),1500);
  e.stop(1600); // The tool can outlive recording; its owner is fixed at start.
  e.audience.stopDonation(1700);
  e.start('둘째 방송',0,2000);e.audience.startDonation(donation,2100);
  const restored=new Engine(JSON.parse(JSON.stringify(e.persisted())));
  const old=restored.sessions.find(session=>session.id===firstSession.id);
  assert.deepEqual(old.polls[0].counts,[1,1]);assert.equal(old.polls[0].donation.minimumMicros,2e9);
  const results=restored.listPollResults({kind:'donation',sessionId:firstSession.id});
  assert.equal(results.total,1);assert.equal(results.items[0].id,first.id);
  assert.equal(restored.current.polls,undefined);assert.ok(restored.audience.donationPoll.active);
  results.items[0].counts[0]=999;
  assert.deepEqual(restored.listPollResults({id:first.id}).items[0].counts,[1,1],'query results cannot mutate stored counts');
});

test('archived result queries paginate and validate their bounds',()=>{
  const e=new Engine();
  for(let i=0;i<4;i++){e.createPoll('Q'+i,['A','B'],'chat',['chzzk'],'!',null,1000+i*10);e.endPoll(1005+i*10);}
  const page=e.listPollResults({kind:'poll',offset:1,limit:2});
  assert.equal(page.total,4);assert.deepEqual(page.items.map(row=>row.question),['Q2','Q1']);
  for(const input of [{kind:'unknown'},{offset:-1},{limit:0},{limit:101},{id:4},{sessionId:[]}])assert.throws(()=>e.listPollResults(input));
});

test('YouTube removal and retention also clean completed standalone and donation results',()=>{
  const e=new Engine();
  const first=e.createPoll('YT',['A','B'],'native',['youtube'],'!',null,1000);first.youtubeId='old';e.endPoll(1500);
  e.audience.startDonation({...donation,platforms:['youtube']},2000);e.audience.stopDonation(2500);
  e.createPoll('keep',['A','B'],'chat',['chzzk'],'!',null,3000);e.endPoll(3500);
  const saved=e.persisted(),clean=stripYoutubeRecords(saved);
  assert.deepEqual(new Engine(clean).listPollResults().items.map(row=>row.question),['keep']);
  const retained=new Engine(expireYoutubeRecords(saved,[],1600)).listPollResults().items;
  assert.equal(retained.length,2);assert.ok(retained.some(row=>row.mode==='donation'));
  assert.ok(!JSON.stringify(clean).includes('old'));
});
