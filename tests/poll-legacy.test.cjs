const {test}=require('node:test'),assert=require('node:assert/strict'),{Engine}=require('../electron/engine.cjs'),{restoreLegacyTally,finalizePoll}=require('../electron/poll-state.cjs');
const original=()=>structuredClone(require('./fixtures/poll-v0.4.10-final-mixed.json').state);
test('actual shipped completed counts migrate in last poll, archived results and the owning recording',()=>{
 const state=original(),id=state.poll.id;state.pollResults=[structuredClone(state.poll)];const engine=new Engine(state);
 for(const row of [engine.poll,engine.pollResults.find(row=>row.id===id),engine.sessions[0].polls[0]]){assert.equal(row.youtubeTallyFinal,true);assert.equal(row.youtubeTallySource,'legacy-stored');assert.deepEqual(row.youtubeCounts,[3,8]);}
 const restored=new Engine(structuredClone(engine.persisted()));assert.deepEqual(restored.poll,engine.poll);assert.equal(restored.listPollResults().total,1);
});
test('incomplete old states and explicit modern uncertainty cannot become stored final results',()=>{
 for(const change of [{active:true},{closedAt:undefined},{closedAt:0},{youtubeId:''},{youtubeCounts:null},{youtubeCounts:[1]},{youtubeCounts:[-1,8]},{youtubeCounts:[3,Infinity]},{youtubeTallyFinal:false},{youtubeTallyFinal:undefined},{youtubeTallyUnavailable:true},{pendingYoutubeFinal:{counts:null}},{recordingId:null},{recordingId:'modern'}]){
  const poll={...original().poll,...change};assert.equal(restoreLegacyTally(poll),false,JSON.stringify(change));assert.notEqual(poll.youtubeTallySource,'legacy-stored');
 }
});
test('a native API confirmation replaces legacy provenance with verified final counts',()=>{
 const poll=original().poll;assert.equal(restoreLegacyTally(poll),true);poll.pendingYoutubeFinal={counts:[4,9]};finalizePoll(poll,poll.closedAt);assert.equal(poll.youtubeTallySource,undefined);assert.equal(poll.youtubeTallyFinal,true);assert.deepEqual(poll.youtubeCounts,[4,9]);
});
