const {test}=require('node:test'),assert=require('node:assert/strict'),{Engine}=require('../electron/engine.cjs');
function fixture(){const e=new Engine(),poll=e.createPoll('Native',['A','B'],'native',['youtube','chzzk'],'!',1,1000);poll.youtubeId='native';return{e,poll};}
const message=(status,counts=[0,3])=>({id:'native',snippet:{pollDetails:{status,metadata:{options:counts.map(n=>({tally:String(n)}))}}}});
test('both native and chat totals continue through a requested close until actual confirmation',()=>{
 const {e,poll}=fixture();poll.closeRequestedAt=2000;e.ingest({id:'while-open',platform:'chzzk',userId:'one',text:'!1',timestamp:2200},2200);e.updateYoutubePoll(message('active'),2200);assert.deepEqual(poll.counts,[1,0]);assert.deepEqual(poll.youtubeCounts,[0,3]);assert.equal(poll.active,true);
 e.updateYoutubePoll(message('closed'),7000);assert.equal(poll.active,false);assert.equal(poll.closedAt,7000);e.ingest({id:'after-close',platform:'chzzk',userId:'two',text:'!1',timestamp:7100},7100);e.updateYoutubePoll(message('active',[0,99]),7100);assert.deepEqual(poll.counts,[1,0]);assert.deepEqual(poll.youtubeCounts,[0,3]);assert.equal(e.listPollResults().items[0].closedAt,7000);
});
test('unconfirmed old deadline cutoffs migrate while confirmed failed checkpoints retain their cutoff',()=>{
 for(const confirmed of [false,true]){const {e,poll}=fixture();poll.closingAt=2000;poll.closingSequence=5;if(confirmed)poll.pendingYoutubeFinal={counts:[0,3]};const restored=new Engine(structuredClone(e.persisted()));if(confirmed){assert.equal(restored.poll.closingAt,2000);assert.equal(restored.poll.closeRequestedAt,undefined);}else{assert.equal(restored.poll.closingAt,undefined);assert.equal(restored.poll.closingSequence,undefined);assert.equal(restored.poll.closeRequestedAt,2000);}restored.ingest({id:'later',platform:'chzzk',userId:'one',text:'!1',timestamp:3000},3000,{receiptSequence:6});assert.deepEqual(restored.poll.counts,confirmed?[0,0]:[1,0]);}
});
test('a confirmed close that cannot checkpoint freezes both tallies and retries without backdating',()=>{
 const {e,poll}=fixture();let blocked=true;e.journal={commitPollEnd(){if(blocked)throw Error('checkpoint locked');},pollClosingSequence(){return 4;}};assert.throws(()=>e.updateYoutubePoll(message('closed'),7000),/checkpoint locked/);assert.equal(poll.active,true);assert.equal(poll.closingAt,7000);e.updateYoutubePoll(message('active',[9,99]),7100);e.ingest({id:'late',platform:'chzzk',userId:'one',text:'!1',timestamp:7100},7100,{receiptSequence:5,record:false});assert.deepEqual(poll.counts,[0,0]);assert.equal(poll.youtubeCounts,null);blocked=false;e.endPoll(8000);assert.equal(poll.closedAt,7000);assert.deepEqual(poll.youtubeCounts,[0,3]);
});
test('live native settings cannot change after a close was requested',()=>{
 const {e,poll}=fixture();poll.closeRequestedAt=1500;assert.throws(()=>e.updatePoll({id:poll.id,revision:0},1600),/종료를 확인 중/);assert.equal(poll.endsAt,2000);
});
