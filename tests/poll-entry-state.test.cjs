const {test}=require('node:test'),assert=require('node:assert/strict');
const {pollEntryState}=require('../electron/poll-entry-state.mjs');
const {pollAnnouncement}=require('../electron/platforms.cjs');
const poll={active:true,mode:'chat',platforms:['chzzk','twitch'],dataPlatforms:['youtube'],question:'Q',options:['A','B'],chatPrefix:'!'};

test('entry availability follows current connected targets and leaves retained tally origins alone',()=>{
  const state=pollEntryState(poll,{chzzk:'재연결 중',twitch:'연결됨',youtube:'연결됨'},false);
  assert.deepEqual(state,{platforms:['twitch'],chat:true,native:false,notice:null});assert.deepEqual(poll.platforms,['chzzk','twitch']);
  const text=pollAnnouncement({...poll,platforms:state.platforms});assert.match(text,/트위치/);assert.doesNotMatch(text,/치지직|YouTube/);
  const waiting=pollEntryState(poll,{chzzk:'재연결 중',twitch:'권한 해제'},false);assert.equal(waiting.notice,'투표 대기');assert.equal(waiting.chat,false);assert.deepEqual(waiting.platforms,[]);
  assert.equal(pollEntryState(poll,{chzzk:'연결됨'},false).notice,null);
});

test('native and mixed poll entry distinguish an available widget from available chat',()=>{
  const native={...poll,mode:'native',platforms:['chzzk','youtube']};
  assert.deepEqual(pollEntryState(native,{chzzk:'재연결 중',youtube:'연결됨'},false),{platforms:['youtube'],chat:false,native:true,notice:null});
  const chat=pollEntryState(native,{chzzk:'연결됨',youtube:'재연결 중'},false);assert.deepEqual(chat,{platforms:['chzzk'],chat:true,native:false,notice:null});
  assert.doesNotMatch(pollAnnouncement({...native,platforms:chat.platforms}),/YouTube/);
});

test('ended, missing, empty-target and stopped demo rounds cannot advertise entry',()=>{
  assert.match(pollEntryState({...poll,active:false},{chzzk:'연결됨'},false).notice,/종료/);
  assert.ok(pollEntryState(null,{},false).notice);assert.equal(pollEntryState({...poll,platforms:[]},{chzzk:'연결됨'},false).notice,'선택한 플랫폼 없음');
  const demo={...poll,mode:'demo',platforms:['demo']};assert.equal(pollEntryState(demo,{},false).notice,'투표 대기');assert.deepEqual(pollEntryState(demo,{},true),{platforms:['demo'],chat:true,native:false,notice:null});
});
