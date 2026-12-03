const {test}=require('node:test'),assert=require('node:assert/strict');
const {Engine}=require('../electron/engine.cjs');
const {stripYoutubeRecords,expireYoutubeRecords}=require('../electron/youtube-data.cjs');
const source=(platform,title)=>({platform,channelId:platform,key:platform+':live',broadcastId:'live',live:true,title,startedAt:1000});

test('YouTube cleanup removes the original automatic title after the broadcast has been renamed',()=>{
  const engine=new Engine();engine.start('YouTube original title',0,2000,{automatic:true});
  engine.attachSources([source('youtube','YouTube original title')]);
  engine.attachSources([source('youtube','YouTube renamed title')]);
  const cleaned=stripYoutubeRecords(engine.persisted());
  assert.equal(cleaned.current.title,'방송 기록');
  assert.ok(!JSON.stringify(cleaned).includes('YouTube original title'));
  assert.ok(!JSON.stringify(cleaned).includes('YouTube renamed title'));
});
test('known CHZZK automatic titles and user-authored manual titles survive YouTube cleanup',()=>{
  for(const automatic of [true,false]){
    const engine=new Engine();engine.start('Retained title',0,2000,{automatic,titlePlatform:'chzzk'});
    engine.attachSources([source('chzzk','CHZZK renamed title'),source('youtube','Retained title')]);
    const cleaned=stripYoutubeRecords(engine.persisted());assert.equal(cleaned.current.title,'Retained title');
  }
});
test('removing mixed draw history preserves the independent exclusion of a remaining-platform winner',()=>{
  const engine=new Engine(),audience=engine.audience;
  audience.startRaffle({title:'R',platforms:['chzzk','youtube'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:true,timerSeconds:null},1000);
  for(const [platform,userId]of [['chzzk','a'],['chzzk','b'],['youtube','y']])engine.ingest({platform,userId,name:userId,id:userId,text:'entry',timestamp:1100},1100);
  assert.equal(audience.drawRaffle(true,1200,()=>0).winner.key,'chzzk:a');
  const cleaned=stripYoutubeRecords(engine.persisted());assert.equal(cleaned.audience.raffle.draws.length,0);
  engine.applyCleanedState(cleaned);
  assert.equal(engine.audience.isEligible(engine.audience.candidates.get('chzzk:a')),false);
  assert.deepEqual(engine.audience.eligible().map(person=>person.key),['chzzk:b']);
  const restarted=new Engine(engine.persisted());assert.deepEqual(restarted.audience.eligible().map(person=>person.key),['chzzk:b']);
  assert.equal(restarted.audience.snapshot().raffle.excludedWinners,undefined,'private exclusion keys are not repeated in broadcasts');
  assert.equal(restarted.audience.drawRaffle(true,1300,()=>0).winner.key,'chzzk:b');
});
test('retention and repeated cleanup remove only YouTube winner exclusions while preserving other-platform exclusions',()=>{
  const engine=new Engine(),audience=engine.audience;
  audience.startRaffle({title:'R',platforms:['chzzk','youtube'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:true,timerSeconds:null},1000);
  for(const [platform,userId]of [['youtube','y'],['chzzk','a'],['chzzk','b']])engine.ingest({platform,userId,name:userId,id:userId,text:'entry',timestamp:1100},1100);
  audience.drawRaffle(true,1200,()=>0);audience.drawRaffle(true,1300,()=>0);
  const saved=engine.persisted();
  assert.deepEqual(expireYoutubeRecords(saved,[],500).audience.raffle.excludedWinners,['youtube:y','chzzk:a']);
  const cleaned=expireYoutubeRecords(saved,[],2000);
  assert.deepEqual(cleaned.audience.raffle.excludedWinners,['chzzk:a']);
  const again=stripYoutubeRecords(cleaned);assert.deepEqual(again.audience.raffle.excludedWinners,['chzzk:a']);
  assert.ok(!JSON.stringify(again.audience).includes('youtube:'));
  const restarted=new Engine(again);assert.deepEqual(restarted.audience.eligible().map(person=>person.key),['chzzk:b']);
});
