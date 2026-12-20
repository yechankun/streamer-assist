const { test } = require('node:test'), assert = require('node:assert/strict'), { randomUUID } = require('node:crypto');
const { buildAiContext, CLI_CONTEXT_LIMIT } = require('../electron/ai-context.cjs');
const base = Date.parse('2026-11-01T00:00:00Z');
const dayOf = event => new Date(event.timestamp).toISOString().slice(0, 10);
const unpack = result => JSON.parse(result.prompt.user.split('## Selected timeline data\n')[1]);

const memoryStore = events => ({ dayOf, async *events() { yield* events; } });
test('explicit multi-broadcast scope excludes other archives before any event or marker is read', async () => {
  const sessions = ['one','other','two'].map(id => ({ id, startedAt:base,
    markers:[{id,at:1000,kind:'manual',label:'marker-'+id}] }));
  const reads = [];
  const store = { dayOf, async *events(session) {
    reads.push(session.id);
    yield { type:'chat',platform:session.id==='other'?'youtube':'chzzk',seq:1,timestamp:base+1000,text:'chat-'+session.id };
  } };
  const build = scope => buildAiContext({ store, sessions, scope, request:'Analyze', mode:'cli' });
  const result = await build({sessionIds:['two','one','two']});
  assert.deepEqual(reads,['one','two']);
  assert.deepEqual(result.preview.scope.sessionIds,['one','two']);
  assert.equal(result.preview.totalEvents,2);
  assert.equal(result.preview.totalMarkers,2);
  assert.equal(result.preview.includesYoutube,false);
  assert.doesNotMatch(result.prompt.user,/marker-other|chat-other/);
  assert.equal((await build({sessionIds:['one','two']})).preview.scopeKey,result.preview.scopeKey);
  reads.length=0;
  for (const sessionIds of [[],null,'one',['one','missing'],['one',''],[42]]) {
    await assert.rejects(build({sessionIds}),/방송/);
  }
  await assert.rejects(build({sessionId:'one',sessionIds:['two']}),/방송/);
  assert.deepEqual(reads,[]);
});
test('a sole question and donation survive thousands of viewer samples and byte-budget pruning', async () => {
  const session = { id: 'rare-question', startedAt: base, markers: [] };
  const events = [{ type:'chat', seq:1, platform:'chzzk', timestamp:base, text:'다음 방송은 언제인가요?' },
    { type:'donation', seq:2, platform:'chzzk', timestamp:base+1, text:'후원 응원', amountMicros:1000000, currency:'KRW' }];
  for(let i=0;i<4000;i++)events.push({type:'viewers',seq:i+3,timestamp:base+2+i,sources:[{platform:'chzzk',count:42,available:true}]});
  for(const mode of ['cli','api'])for(const budget of [undefined,3500]){
    const result=await buildAiContext({store:memoryStore(events),sessions:[session],scope:{},mode,budget,request:'질문을 정리하세요'});
    assert.equal(result.preview.totalEvents,4002);
    assert.ok(result.sample.some(row=>row.text==='다음 방송은 언제인가요?'),mode+' preserves the sole question');
    assert.ok(result.sample.some(row=>row.type==='donation'),mode+' preserves the sole donation');
    const donation=unpack(result).sampledEvents.filter(row=>row.type==='donation');assert.equal(donation.length,1);assert.equal(donation[0].amountMicros,1000000);assert.equal(donation[0].currency,'KRW');assert.equal(donation[0].text,'후원 응원');
    assert.ok(result.sample.some(row=>row.type==='viewers'),mode+' preserves viewer evidence');
    assert.ok(result.preview.bytes<=(budget??(mode==='cli'?CLI_CONTEXT_LIMIT:256*1024)));
  }
});

test('unavailable viewer samples cannot evict the only valid count, including a real zero', async () => {
  const session={id:'rare-viewers',startedAt:base,markers:[]};
  for(const count of [0,37]){
    const events=[{type:'viewers',seq:1,timestamp:base,sources:[{platform:'chzzk',count,available:true,live:true}]}];
    for(let i=0;i<4000;i++)events.push({type:'viewers',seq:i+2,timestamp:base+1+i,sources:[{platform:'chzzk',count:null,available:false}]});
    const result=await buildAiContext({store:memoryStore(events),sessions:[session],scope:{platform:'chzzk'},mode:'cli',budget:3500,request:'시청자 수를 분석하세요'});
    assert.ok(result.sample.some(row=>row.sources?.some(source=>source.available&&source.count===count)),'valid count '+count+' remains in the bounded prompt');
    assert.equal(result.stats.counts.viewers,4001);
    assert.ok(result.preview.truncated);
  }
});

async function archiveFixture(t){
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-ai-scope-'));
  const store=new(require('../electron/timeline-store.cjs').TimelineStore)(directory,{isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:data=>data.toString()});
  store.timeZone='UTC';
  t.after(()=>{store.close();const absolute=fs.realpathSync(directory);assert.ok(absolute.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'streamer-ai-scope-'));fs.rmSync(absolute,{recursive:true,force:true});});
  return store;
}

test('a replay before recording starts remains in an unbounded AI scope with signed relative time', async t=>{
  const store=await archiveFixture(t),session={id:randomUUID(),startedAt:base,markers:[]};
  store.append(session,{type:'chat',platform:'twitch',text:'기록 시작 전 다시보기',timestamp:base-60000,origin:'vod-replay',sourceVideoId:'v',replayOffsetMs:120000});store.flush(session);
  const result=await buildAiContext({store,sessions:[session],scope:{},request:'요약'});
  assert.equal(result.preview.totalEvents,1);assert.equal(result.sample[0].relativeMs,-60000);
  assert.equal(result.stats.minuteCounts[0].minute,-1);
  assert.equal((await buildAiContext({store,sessions:[session],scope:{from:0},request:'요약'})).preview.totalEvents,0,'an explicit zero still excludes earlier replay');
});

test('a date-scoped chat inherits its earlier badge without sending earlier chat or real identities', async t=>{
  const store=await archiveFixture(t),session={id:randomUUID(),startedAt:base,markers:[]};
  store.appendBatch(session,[{type:'participant',key:'actor',platform:'twitch',platformUserId:'private-id',displayName:'Real name',badges:['subscriber/12'],roles:['subscriber'],observedAt:base},
    {type:'chat',seq:2,participantKey:'actor',platform:'twitch',text:'범위 밖 비밀 문장',timestamp:base+1000}]);store.flush(session);
  store.append(session,{type:'chat',participantKey:'actor',platform:'twitch',text:'범위 안 질문',timestamp:base+86400000});store.flush(session);
  store.appendBatch(session,[{type:'participant',key:'actor',platform:'twitch',badges:['subscriber/24'],observedAt:base+172800000},
    {type:'chat',participantKey:'actor',platform:'twitch',text:'미래 날짜 문장',timestamp:base+172800000}]);store.flush(session);
  const result=await buildAiContext({store,sessions:[session],scope:{dateFrom:'2026-11-02',dateTo:'2026-11-02',platform:'twitch'},request:'요약'});
  assert.equal(result.preview.totalEvents,1);assert.deepEqual(result.sample[0].badges,['subscriber/12']);
  assert.ok(!result.prompt.user.includes('범위 밖 비밀 문장'));assert.ok(!result.prompt.user.includes('private-id'));assert.ok(!result.prompt.user.includes('Real name'));
  assert.ok(!result.prompt.user.includes('미래 날짜 문장'));assert.ok(!result.prompt.user.includes('subscriber/24'),'later profile changes do not replace the selected chat badge');
});

test('a highlight crossing midnight reports only reactions inside the selected day', async()=>{
  const start=Date.parse('2026-11-01T23:59:55Z');
  const session={id:'midnight-highlight',startedAt:start,markers:[{id:'spike',at:10000,kind:'auto',label:'반응 급증',evidence:{messages:50,unique:20,laughs:30,ratio:16.7,sampleIds:['outside','selected']}}]};
  const events=[{id:'outside',type:'chat',platform:'chzzk',participantKey:'outside',text:'범위 밖 ㅋㅋㅋ',timestamp:start+1000,receivedAt:start+1000},
    {id:'selected',type:'chat',platform:'chzzk',participantKey:'inside',text:'범위 안 질문',timestamp:start+6000,receivedAt:start+6000}];
  const result=await buildAiContext({store:memoryStore(events),sessions:[session],scope:{dateFrom:'2026-11-02',dateTo:'2026-11-02'},request:'하이라이트 요약'});
  const evidence=result.stats.markers[0].evidence;
  assert.equal(evidence.messages,1);assert.equal(evidence.unique,1);assert.equal(evidence.laughs,0);assert.equal(evidence.ratio,0.3);
  assert.deepEqual(evidence.samples,['범위 안 질문']);assert.ok(!result.prompt.user.includes('범위 밖 ㅋㅋㅋ'));
});

test('a date-scoped badge is retained for a new speaker after the bounded profile cache fills',async()=>{
  const session={id:'many-profiles',startedAt:base,markers:[]},events=[];
  for(let i=0;i<10005;i++)events.push({type:'participant',key:'actor-'+i,platform:'twitch',badges:['badge-'+i],observedAt:base+i});
  events.push({type:'chat',platform:'twitch',participantKey:'actor-10004',text:'범위 안 질문',timestamp:base+86400000});
  const result=await buildAiContext({store:memoryStore(events),sessions:[session],scope:{dateFrom:'2026-11-02',dateTo:'2026-11-02'},request:'요약'});
  assert.deepEqual(result.sample[0].badges,['badge-10004']);
});

test('scoped highlight counts honor live arrival windows and recompute their baseline', async()=>{
  const session={id:'bounded-highlight',startedAt:base,markers:[{id:'live',kind:'auto',at:80000,evidence:{messages:99,unique:99,laughs:99,ratio:33}},
    {id:'replay',kind:'replay-auto',at:80000,evidence:{messages:99,unique:99,laughs:99,ratio:33}}]};
  const events=[];
  for(let i=0;i<36;i++)events.push({id:'baseline-'+i,type:'chat',platform:'twitch',participantKey:'base-'+i,text:'baseline',timestamp:base+20000+i,receivedAt:base+20000+i});
  events.push({id:'one',type:'chat',platform:'twitch',participantKey:'one',text:'ㅋㅋㅋ',timestamp:base+72000,receivedAt:base+72000},
    {id:'two',type:'chat',platform:'twitch',participantKey:'one',text:'question',timestamp:base+73000,receivedAt:base+73000},
    {id:'late',type:'chat',platform:'twitch',participantKey:'two',text:'later arrival',timestamp:base+74000,receivedAt:base+81000},
    {id:'replay-only',type:'chat',platform:'twitch',participantKey:'three',text:'replay',timestamp:base+75000,historical:true,origin:'vod-replay'});
  const scoped=await buildAiContext({store:memoryStore(events),sessions:[session],scope:{from:65000,to:80000},request:'요약'});
  const [live,replay]=scoped.stats.markers.map(marker=>marker.evidence);
  assert.deepEqual([live.messages,live.unique,live.laughs,live.ratio],[2,1,1,0.7]);
  assert.deepEqual([replay.messages,replay.unique,replay.laughs,replay.ratio],[4,3,1,1.3]);
  const all=await buildAiContext({store:memoryStore(events),sessions:[session],scope:{},request:'요약'});
  assert.deepEqual(all.stats.markers.map(marker=>marker.evidence.ratio),[0.3,0.7],'the selected baseline is included when it is within scope');
});

test('marker-only previews disclose how many manual markers were sampled out', async () => {
  const session = { id: 'marker-only', startedAt: base, markers: Array.from({ length: 15 }, (_, index) =>
    ({ id: 'marker-' + index, kind: 'manual', at: index * 1000, label: '메모 ' + index })) };
  const result = await buildAiContext({ store: { dayOf, async *events() {} }, sessions: [session], scope: {}, mode: 'cli', request: 'Analyze' });
  assert.equal(result.preview.totalEvents, 0);
  assert.equal(result.preview.totalMarkers, 15);
  assert.equal(result.preview.sampledMarkers, 8);
  assert.equal(result.preview.truncated, true);
  assert.equal(unpack(result).totals.markerCount, 15);
  assert.equal(unpack(result).totals.markers.length, 8);
});

test('CLI single-message clipping is disclosed even when no event was sampled out', async () => {
  const session = { id: 'long-chat', startedAt: base, markers: [] };
  const result = await buildAiContext({ store: { dayOf, async *events() {
    yield { type: 'chat', platform: 'chzzk', timestamp: base, seq: 1, text: '한글'.repeat(400) };
  } }, sessions: [session], scope: {}, mode: 'cli', request: 'Analyze' });
  assert.equal(result.preview.sampledEvents, 1); assert.equal(result.preview.totalEvents, 1);
  assert.equal(result.sample[0].textTruncated, true); assert.equal(result.preview.truncated, true);
});

test('CLI context excludes 499 broadcasts with no data on the selected day', async () => {
  const sessions = Array.from({ length: 500 }, (_, i) => ({ id: randomUUID(), startedAt: base + i * 86400000, markers: [] }));
  const selected = sessions.at(-1), date = dayOf({ timestamp: selected.startedAt });
  const store = { dayOf, async *events(session) {
    yield { type: 'chat', seq: 1, platform: 'chzzk', text: 'hello', timestamp: session.startedAt };
    yield { type: 'chat', seq: 2, platform: 'chzzk', text: 'later', timestamp: session.startedAt + 1000 };
  } };
  const result = await buildAiContext({ store, sessions, scope: { dateFrom: date, dateTo: date }, mode: 'cli', request: 'Summarize' });
  assert.equal(result.preview.totalEvents, 2);
  assert.deepEqual(result.preview.scope.sessionIds, [selected.id]);
  assert.deepEqual(unpack(result).scope.sessionIds, [selected.id]);
  assert.ok(result.preview.bytes <= CLI_CONTEXT_LIMIT);
});

test('90 broadcasts preserve their own zero and 30 minute bins within the CLI limit', async () => {
  const sessions = Array.from({ length: 90 }, (_, i) => ({ id: randomUUID(), startedAt: base + i * 86400000, markers: [] }));
  const store = { dayOf, async *events(session) {
    for (const minute of [0, 30]) yield { type: 'chat', seq: minute + 1, platform: 'chzzk', text: 'hello', timestamp: session.startedAt + minute * 60000 };
  } };
  const result = await buildAiContext({ store, sessions, scope: {}, mode: 'cli', request: 'Compare the broadcasts' });
  assert.equal(result.stats.minuteCounts.length, 180);
  for (const session of sessions) assert.deepEqual(result.stats.minuteCounts.filter(row => row.sessionId === session.id).map(row => row.minute), [0, 30]);
  assert.equal(result.stats.minuteCounts.reduce((sum, row) => sum + row.chats, 0), 180);
  const envelope = unpack(result);
  assert.ok(result.preview.bytes <= CLI_CONTEXT_LIMIT);
  assert.equal(envelope.totals.minuteCounts.length, 180);
  assert.deepEqual(envelope.totals.minuteCountColumns, ['sessionIndex', 'minute', 'bucketMinutes', 'chats', 'donations', 'viewers']);
  assert.deepEqual(envelope.totals.minuteCounts[0], [0, 0, 1, 1, 0, 0]);
  assert.deepEqual(envelope.totals.minuteCounts[1], [0, 30, 1, 1, 0, 0]);
});

test('irrelevant YouTube metadata cannot require consent for a CHZZK-only analysis', async () => {
  const chzzk = { id: randomUUID(), startedAt: base, recordingMode: 'automatic', sources: [{ platform: 'youtube' }, { platform: 'chzzk' }], markers: [] };
  const other = { ...chzzk, id: randomUUID(), startedAt: base - 86400000 };
  const store = { dayOf, async *events(session) {
    yield { type: 'chat', seq: 1, platform: 'chzzk', text: 'hello', timestamp: session.startedAt };
    yield { type: 'viewers', seq: 2, timestamp: session.startedAt + 1000, sources: [{ platform: 'chzzk', count: 2, available: true }, { platform: 'youtube', count: 3, available: true }] };
  } };
  const date = dayOf({ timestamp: base });
  const request = scope => buildAiContext({ store, sessions: [chzzk, other], scope: { dateFrom: date, dateTo: date, ...scope }, request: 'Analyze' });
  const result = await request({ platform: 'chzzk' });
  assert.equal(result.preview.includesYoutube, false);
  assert.deepEqual(result.preview.scope.sessionIds, [chzzk.id]);
  assert.ok(!JSON.stringify(result.sample).includes('youtube'));
  assert.equal((await request({})).preview.includesYoutube, true);
  assert.equal((await request({ platform: 'youtube' })).preview.includesYoutube, true);
});

test('coarsening a long broadcast preserves its totals and leaves a short broadcast at one-minute resolution', async () => {
  const sessions = [{ id: 'long', startedAt: base, markers: [] }, { id: 'short', startedAt: base, markers: [] }];
  const store = { dayOf, async *events(session) {
    for (const minute of session.id === 'long' ? Array.from({ length: 900 }, (_, i) => i) : [0, 30])
      yield { type: 'chat', seq: minute + 1, platform: 'chzzk', text: 'hello', timestamp: base + minute * 60000 };
  } };
  const result = await buildAiContext({ store, sessions, scope: {}, mode: 'cli', request: 'Analyze' });
  const long = result.stats.minuteCounts.filter(row => row.sessionId === 'long');
  assert.ok(long.length <= 80);
  assert.equal(long.reduce((sum, row) => sum + row.chats, 0), 900);
  assert.deepEqual(result.stats.minuteCounts.filter(row => row.sessionId === 'short').map(row => [row.minute, row.bucketMinutes]), [[0, 1], [30, 1]]);
  assert.equal(result.stats.minuteBucketMinutes, null, 'nonuniform bins declare their own widths');
  assert.ok(result.preview.bytes <= CLI_CONTEXT_LIMIT);
});
