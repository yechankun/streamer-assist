const {test}=require('node:test'),assert=require('node:assert/strict');
const {Engine}=require('../electron/engine.cjs');
const {pollAnnouncement}=require('../electron/platforms.cjs');
const edit=(poll,changes={})=>({id:poll.id,revision:poll.settingsRevision||0,question:poll.question,options:poll.options,optionIndices:poll.options.map((_,index)=>index),platforms:poll.platforms,chatPrefix:poll.chatPrefix,...changes});

test('YouTube-only native input ignores an unused prefix and retains only the canonical empty command',()=>{
  for(const prefix of [' !bad','line\nbreak','\u200bhidden','long'.repeat(20),{unused:'input'}]){
    const e=new Engine(),p=e.createPoll('Q',['A','B'],'native',['youtube'],prefix,null,1000);
    assert.equal(p.chatPrefix,'');assert.equal(p.active,true);assert.equal(p.mode,'native');
    const guide=pollAnnouncement(p);assert.match(guide,/선택 변경 불가/);assert.doesNotMatch(guide,/!bad|line|unused/);
  }
});

test('chat and mixed native votes still validate the prefix used by their chat participants',()=>{
  for(const [mode,platforms] of [['chat',['youtube']],['chat',['chzzk']],['native',['youtube','chzzk']]]){
    const e=new Engine();assert.throws(()=>e.createPoll('Q',['A','B'],mode,platforms,' !bad'),/접두어/);
    const p=e.createPoll('Q',['A','B'],mode,platforms,'!good');assert.equal(p.chatPrefix,'!good');
  }
});

test('live native settings require a prefix only when a chat target is retained or added',()=>{
  const e=new Engine(),p=e.createPoll('Q',['A','B'],'native',['youtube'],' !unused',null,1000);p.youtubeId='fixture';p.youtubeCounts=[2,1];
  e.updatePoll(edit(p,{chatPrefix:' !unused',timerSeconds:30}),2000);assert.equal(e.poll.chatPrefix,'');assert.equal(e.poll.endsAt,32000);assert.deepEqual(e.poll.youtubeCounts,[2,1]);
  assert.throws(()=>e.updatePoll(edit(e.poll,{platforms:['youtube','chzzk'],chatPrefix:' !invalid'}),2100),/접두어/);
  e.updatePoll(edit(e.poll,{platforms:['youtube','chzzk'],chatPrefix:'!'}),2200);assert.equal(e.poll.chatPrefix,'!');
  e.updatePoll(edit(e.poll,{platforms:['youtube'],chatPrefix:' !unused'}),2300);assert.equal(e.poll.chatPrefix,'');assert.deepEqual(e.poll.youtubeCounts,[2,1]);
  assert.throws(()=>e.updatePoll(edit(e.poll,{question:'Changed'}),2400),/기본 투표의 질문/);
});

test('mixed copied instructions scope changeable votes to chat and omit unavailable native targets',()=>{
  const e=new Engine(),p=e.createPoll('Q',['A','B'],'native',['youtube','chzzk'],'!');
  const both=pollAnnouncement(p);assert.match(both,/치지직 채팅.*다시 입력하면 선택 변경/);assert.match(both,/YouTube.*선택 변경 불가/);
  const chatOnly=pollAnnouncement({...p,platforms:['chzzk']});assert.doesNotMatch(chatOnly,/YouTube/);assert.match(chatOnly,/다시 입력하면 선택 변경/);
});
