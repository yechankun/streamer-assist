const {test}=require('node:test'),assert=require('node:assert/strict');
const {AudienceTools}=require('../electron/audience.cjs'),{raffleElapsed}=require('../electron/raffle-time.mjs'),{onlyDemo}=require('../electron/participation-platforms.cjs');
const config={title:'Active recruitment time',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null};
function create(timerSeconds=null){const audience=new AudienceTools();audience.startRaffle({...config,timerSeconds},1000);return audience;}
test('raffle elapsed accumulates active intervals and freezes through multiple closed gaps',()=>{
 const a=create();assert.equal(raffleElapsed(a.raffle,2000),1000);a.stopRaffle(3000);assert.equal(a.raffle.elapsedMs,2000);assert.equal(raffleElapsed(a.raffle,9000),2000);a.resumeRaffle(a.raffle.id,10000);assert.equal(raffleElapsed(a.raffle,12000),4000);a.stopRaffle(13000);assert.equal(raffleElapsed(a.raffle,19000),5000);a.resumeRaffle(a.raffle.id,20000);a.configureRaffle({id:a.raffle.id,changes:{title:'Renamed'}},20500);assert.equal(raffleElapsed(a.raffle,21000),6000);assert.equal(a.raffle.openedAt,1000);assert.equal(a.raffle.resumedAt,20000);
});
test('a successful draw freezes only active recruitment; a failed draw leaves time running',()=>{
 const a=create();a.ingest({platform:'chzzk',userId:'viewer',text:'entry'},1500);a.stopRaffle(2000);a.resumeRaffle(a.raffle.id,10000);assert.throws(()=>a.drawRaffle(false,11000,()=>-1));assert.equal(a.raffle.active,true);assert.equal(raffleElapsed(a.raffle,11000),2000);a.drawRaffle(false,12000,()=>0);assert.equal(a.raffle.active,false);assert.equal(a.raffle.elapsedMs,3000);assert.equal(raffleElapsed(a.raffle,30000),3000);
});
test('automatic deadline and inline timer resume add exactly the admitted active duration',()=>{
 const a=create(2);a.expire(5000);assert.equal(a.raffle.closedAt,3000);assert.equal(a.raffle.elapsedMs,2000);a.resumeRaffle(a.raffle.id,10000);assert.equal(a.raffle.endsAt,12000);a.expire(18000);assert.equal(a.raffle.elapsedMs,4000);a.configureRaffle({id:a.raffle.id,changes:{timerSeconds:3},expectedEndsAt:12000,resume:true},20000);assert.equal(a.raffle.endsAt,23000);a.expire(25000);assert.equal(a.raffle.closedAt,23000);assert.equal(a.raffle.elapsedMs,7000);
});
test('changing an active countdown does not reset elapsed recruitment time',()=>{
 const a=create(2);a.configureRaffle({id:a.raffle.id,changes:{timerSeconds:5}},2500);assert.equal(a.raffle.endsAt,7500);assert.equal(raffleElapsed(a.raffle,6000),5000);a.expire(8000);assert.equal(a.raffle.elapsedMs,6500);
});
test('closed and resumed totals persist, and a legacy closed round gains a stable accumulator',()=>{
 const a=create();a.stopRaffle(3000);const restored=new AudienceTools(JSON.parse(JSON.stringify(a.persisted())));assert.equal(raffleElapsed(restored.raffle,9000),2000);restored.resumeRaffle(restored.raffle.id,10000);assert.equal(raffleElapsed(restored.raffle,11000),3000);const legacy=JSON.parse(JSON.stringify(a.persisted()));delete legacy.raffle.elapsedMs;const old=new AudienceTools(legacy);assert.equal(raffleElapsed(old.raffle,9000),2000);old.resumeRaffle(old.raffle.id,10000);assert.equal(old.raffle.elapsedMs,2000);assert.equal(raffleElapsed(old.raffle,12000),4000);
});
test('closing fences and timer deadlines bound elapsed time before asynchronous closure completes',()=>{
 const a=create(2);a.raffle.closingAt=2500;assert.equal(raffleElapsed(a.raffle,4000),1500);a.stopRaffle(4000);assert.equal(a.raffle.closedAt,2500);assert.equal(a.raffle.elapsedMs,1500);assert.equal(raffleElapsed(a.raffle,9000),1500);assert.equal(raffleElapsed(null,9000),0);
});
test('only explicit demo targets qualify for preserving resumed demo tools on test-chat enable',()=>{
 assert.equal(onlyDemo(['demo']),true);for(const targets of [undefined,null,[],['chzzk'],['demo','youtube'],['twitch']])assert.equal(onlyDemo(targets),false);
});
