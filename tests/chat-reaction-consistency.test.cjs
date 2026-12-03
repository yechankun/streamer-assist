const {test}=require('node:test'),assert=require('node:assert/strict');
const {ChatWindow}=require('../electron/chat-window.cjs'),{reactionFlags,tokens}=require('../electron/chat-analysis.cjs'),{MarkerEvidence}=require('../electron/ai-marker-evidence.cjs');
test('ordinary Korean words and English substrings are not highlight reactions, while standalone exclamations and laughter remain',()=>{
 for(const text of ['와이파이 연결을 바꿨어요','나무와 바다','lollipop','follow the route']){const window=new ChatWindow();window.push('viewer',text,1000,'chzzk','event');assert.equal(window.stats(1000).laughs,0,text);assert.equal(reactionFlags(text).laugh,false);assert.equal(reactionFlags(text).excitement,false);}
 for(const text of ['ㅋㅋ','ㅎㅎ','와','와!!!','와ㅋㅋ','정말 와!','와우','대박','LOL','lmao','rofl','ᄏᄏ']){const window=new ChatWindow();window.push('viewer',text,1000,'chzzk','event');assert.equal(window.stats(1000).laughs,1,text);}
});
test('normalized laughter-only variants do not displace meaningful keywords or alter their originals',()=>{
 const raw='ㅋㅋㅋ ㅎㅎㅎㅎ ᄏᄏᄏ ᄒᄒᄒ ㅋㅋㅎㅎ 게임전략 다음방송';assert.deepEqual(tokens(raw),['게임전략','다음방송']);
});
test('replay marker evidence excludes historical YouTube catch-up while retaining supported-platform VOD and current YouTube messages',()=>{
 const session={startedAt:0},marker={kind:'replay-auto',at:20000},evidence=new MarkerEvidence(session,[marker]);
 for(const event of [{id:'catch-up',platform:'youtube',historical:true,text:'ㅋㅋ',timestamp:19999},{id:'vod',platform:'chzzk',historical:true,origin:'vod-replay',text:'와이파이 연결',timestamp:19999},{id:'live',platform:'youtube',historical:false,text:'와!',timestamp:19999}])evidence.accept({...event,type:'chat',participantKey:event.id});
 assert.deepEqual(evidence.get(marker),{messages:2,unique:2,laughs:1,ratio:0.7,samples:['와이파이 연결','와!']});assert.deepEqual(evidence.references(marker).sampleIds,['vod','live']);
});
