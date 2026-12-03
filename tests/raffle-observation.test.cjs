const {test}=require('node:test'),assert=require('node:assert/strict');
const {Engine}=require('../electron/engine.cjs');
test('ordinary participant chats reuse visible state while retaining the latest private opening and name-order watermark',()=>{
 const engine=new Engine(),audience=engine.audience;audience.startRaffle({title:'Fixture',platforms:['chzzk'],entryMode:'keyword',keyword:'!join',subscribersOnly:false,excludeWinners:false},1000);
 for(let i=0;i<120;i++)engine.ingest({platform:'chzzk',userId:'viewer-'+i,name:'Viewer '+i,id:'join-'+i,text:'!join',timestamp:1001},1001);
 const snapshot=audience.snapshot(),revision=engine.revision,rosterRevision=audience.rosterRevision;
 for(let i=0;i<60;i++)for(const userId of ['viewer-0','viewer-119'])engine.ingest({platform:'chzzk',userId,name:'Viewer '+userId.slice(7),id:userId+'-'+i,text:'ordinary '+i,timestamp:1100+i},1100+i);
 assert.equal(audience.snapshot(),snapshot);assert.equal(audience.rosterRevision,rosterRevision);assert.ok(engine.revision>revision,'changed private chats still need a durable checkpoint');
 const saved=engine.checkpoint(),restored=new Engine(JSON.parse(JSON.stringify(saved)));
 for(const userId of ['viewer-0','viewer-119']){
  assert.equal(restored.audience.lastChats.get('chzzk:'+userId).text,'ordinary 59');assert.equal(restored.audience.candidates.get('chzzk:'+userId).profileObservedAt,1159);
  restored.ingest({platform:'chzzk',userId,name:'Older delayed name',id:userId+'-old',text:'old',timestamp:1140},1200);
  assert.equal(restored.audience.candidates.get('chzzk:'+userId).name,'Viewer '+userId.slice(7));
 }
 assert.equal(Object.hasOwn(audience.getRaffleParticipants({id:audience.raffle.id,offset:119,limit:1}).participants[0],'profileObservedAt'),false);
 engine.ingest({platform:'chzzk',userId:'viewer-119',name:'Updated visible name',id:'real-name-change',text:'new',timestamp:1200},1200);
 assert.notEqual(audience.snapshot(),snapshot);assert.equal(audience.snapshot().raffle.candidates.at(-1).name,'Updated visible name');
});
