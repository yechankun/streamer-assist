const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {CaptureStore}=require('../electron/capture-store.cjs'),{Engine}=require('../electron/engine.cjs'),{exportTimeline}=require('../electron/timeline-export.cjs');
const { editorTimeline, editorTimelineDialog } = require('../electron/editor-timeline.cjs');

test('editing timeline uses only numeric marker fields, with no identifiers in the save dialog or file', () => {
  const session = {
    id: 'PRIVATE-id', title: 'PRIVATE-title', startedAt: new Date(2026, 9, 8, 4, 5, 6).getTime(),
    markers: [
      { id: 'PRIVATE-marker-id', at: 90061999, timecode: 'PRIVATE-timecode', kind: 'auto', label: 'PRIVATE-label',
        evidence: { messages: 23, unique: 8, ratio: 2.7, samples: ['PRIVATE-chat'], sampleIds: ['PRIVATE-message'] } },
      { at: 5000, kind: 'manual', label: 'PRIVATE-note' },
      { at: -2000, kind: 'replay-auto', evidence: { messages: 'PRIVATE-string', unique: 0, ratio: 'PRIVATE-ratio' } },
    ],
  };
  const original = structuredClone(session);
  const dialog = editorTimelineDialog(session);
  const contents = editorTimeline(session.markers);
  assert.equal(dialog.defaultPath, 'edit-timeline-2026-10-08-040506.md');
  assert.doesNotMatch(contents + JSON.stringify(dialog), /PRIVATE/);
  assert.deepEqual(contents.trim().split('\n').slice(-3), [
    '| -00:00:02 | -00:00:17 | — | 0 | — |',
    '| 00:00:05 | 00:00:00 | — | — | — |',
    '| 25:01:01 | 25:00:46 | 23 | 8 | 2.7배 |',
  ]);
  assert.deepEqual(session, original);
});

test('editing timeline declines missing or malformed marker offsets without echoing stored text', () => {
  assert.throws(() => editorTimeline([]), /저장할 마커/);
  assert.throws(() => editorTimeline([{at:'PRIVATE-time',timecode:'PRIVATE-time'}]),
    error => error.message.includes('마커 시점') && !error.message.includes('PRIVATE'));
});

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'scoped-export-')),storage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()};
  const store=new CaptureStore(path.join(root,'records'),storage),engine=new Engine({}, {journal:store}),session=engine.start('scoped export',0,Date.parse('2026-11-28T00:00:00Z'));
  const send=(id,at,extra={})=>engine.ingest({id,platform:'chzzk',userId:'private-user-id',name:'PrivateName',text:'target '+id,timestamp:session.startedAt+at,...extra},session.startedAt+at);
  const read=async(filters={},identity=false)=>{const file=path.join(root,'result.jsonl');await exportTimeline(store,session,file,identity,filters);return fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);};
  t.after(async()=>{await store.shutdown();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'scoped-export-'));fs.rmSync(resolved,{recursive:true,force:true});});
  return{root,store,engine,session,send,read};
}

for(const scoped of [false,true])test('JSONL captures chat and markers together when they arrive before the snapshot '+(scoped?'with filters':'without filters'),async t=>{
  const {store,session,engine,send,read}=fixture(t);send('before',65000);engine.mark('before marker','manual',null,session.startedAt+65000);
  const original=store.exportSnapshot.bind(store);store.exportSnapshot=async session=>{send('same-time',65000);engine.mark('same-time marker','manual',null,session.startedAt+65000);return original(session);};
  const rows=await read(scoped?{text:'target'}:{},true);assert.deepEqual(rows.filter(row=>row.type==='chat').map(row=>row.text),['target before','target same-time']);assert.equal(rows.at(-1).chats,2);assert.deepEqual(rows.find(row=>row.type==='markers').markers.map(marker=>marker.label),['before marker','same-time marker']);
});

test('concurrent JSONL exports retain separate sequence boundaries despite identical timestamps and a newer cached analysis',async t=>{
  const {root,store,session,engine,send}=fixture(t);send('before',65000);engine.mark('before marker','manual',null,session.startedAt+65000);engine.sampleViewers([{platform:'chzzk',live:true,viewers:10}],session.startedAt+65000);
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),analysis=store.analysisCall.bind(store);let first=true;
  store.analysisCall=async(action,...args)=>{if(action==='exportSnapshot'&&first){first=false;entered.resolve();await release.promise;}return analysis(action,...args);};
  const oldFile=path.join(root,'old.jsonl'),newFile=path.join(root,'new.jsonl'),old=exportTimeline(store,session,oldFile,true);t.after(()=>release.resolve());await entered.promise;
  send('after',65000);send('paid',65000,{kind:'donation',amountMicros:1000000000,currency:'KRW'});engine.mark('after marker','manual',null,session.startedAt+65000);engine.sampleViewers([{platform:'chzzk',live:true,viewers:20}],session.startedAt+65000);session.title='Newer metadata';
  await store.flush(session);assert.equal((await store.summary(session)).chats,2);await exportTimeline(store,session,newFile,true,{text:'target'});release.resolve();await old;
  const read=file=>fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse),older=read(oldFile),newer=read(newFile);
  assert.equal(older[0].session.title,'scoped export');assert.deepEqual(older.filter(row=>row.type==='chat').map(row=>row.text),['target before']);assert.equal(older.filter(row=>row.type==='donation').length,0);assert.equal(older.filter(row=>row.type==='viewers').length,1);assert.deepEqual(older.find(row=>row.type==='markers').markers.map(marker=>marker.label),['before marker']);assert.equal(older.at(-1).chats,1);assert.equal(older.at(-1).donations,0);assert.equal(older.at(-1).viewers.length,1);
  assert.equal(newer[0].session.title,'Newer metadata');assert.equal(newer.at(-1).chats,2);assert.equal(newer.at(-1).donations,1);assert.deepEqual(newer.find(row=>row.type==='markers').markers.map(marker=>marker.label),['before marker','after marker']);const latest=await store.summary(session);assert.equal(latest.chats,2);assert.equal(latest.donations,1);assert.equal(latest.viewers.length,2);
});

test('full and date-only JSONL include earlier replay files; explicit zero excludes them',async t=>{
  const {store,session,send,read}=fixture(t),early=session.startedAt-86400000;
  store.appendBatch(session,[{type:'participant',key:'early',platform:'chzzk',displayName:'Earlier',observedAt:early},
    {type:'chat',id:'early',participantKey:'early',platform:'chzzk',text:'시작 전 다시보기',timestamp:early,origin:'vod-replay'}]);await store.flush(session);
  send('after',1000);
  let rows=await read();assert.equal(rows.filter(row=>row.type==='chat').length,2);assert.equal(rows.at(-1).chats,2);
  assert.equal(rows.find(row=>row.id==='early').at,-86400000);
  rows=await read({dates:[store.dayOf({timestamp:early})],platform:'chzzk'});
  assert.deepEqual(rows.filter(row=>row.type==='chat').map(row=>row.id),['early']);assert.equal(rows.at(-1).chats,1);
  assert.equal(rows.at(-1).bins[0].minute,-1440);
  rows=await read({from:0});assert.equal(rows.filter(row=>row.type==='chat').length,1);assert.equal(rows.at(-1).chats,1);
});

test('JSONL elapsed time follows its declared timestamp-minus-origin formula before zero',()=>{
  const {maskEvent}=require('../electron/timeline-export.cjs'),start=100000;
  assert.equal(maskEvent({type:'chat',timestamp:start-1500},start,false).at,-1500);
});

test('clock-reordered viewer originals keep sequence order while full and scoped summaries use chronological time',async t=>{
  const {engine,session,read}=fixture(t);
  for(const [at,count]of[[0,20],[300000,40],[900000,120],[720000,60]])engine.sampleViewers([{platform:'chzzk',live:true,viewers:count}],session.startedAt+at);
  for(const scope of [{},{platform:'chzzk',from:0,to:1000000}]){
    const rows=await read(scope);assert.deepEqual(rows.filter(row=>row.type==='viewers').map(row=>row.at),[0,300000,900000,720000]);assert.deepEqual(rows.at(-1).viewers.map(row=>row.at),[0,300000,720000,900000]);
  }
});

test('filtered JSONL contains only matching time/platform/text rows and recomputes its summary',async t=>{
  const {session,send,read}=fixture(t);
  send('before',1000);send('included',65000);send('wrong-text',66000,{text:'excluded'});send('wrong-platform',67000,{platform:'twitch'});send('after',121000);
  session.markers=[{id:'before',kind:'manual',at:1000,label:'outside'},{id:'selected',kind:'manual',at:65000,label:'within'}];
  const rows=await read({from:60000,to:120000,platform:'chzzk',text:'TARGET'});
  assert.deepEqual(rows.filter(row=>row.type==='chat').map(row=>row.text),['target included']);
  assert.deepEqual(rows.find(row=>row.type==='markers').markers.map(row=>row.id),['selected']);
  assert.equal(rows.at(-1).chats,1);assert.equal(rows.at(-1).uniqueParticipants,1);assert.deepEqual(rows.at(-1).platforms,{chzzk:1});
  assert.equal(rows[0].scope.from,60000);assert.equal(rows[0].scope.to,120000);assert.equal(rows[0].scope.platform,'chzzk');
  assert.ok(!JSON.stringify(rows).includes('private-user-id'));assert.ok(!JSON.stringify(rows).includes('PrivateName'));
});

test('participant and kind scopes keep only the selected actor and retain public IDs only when requested',async t=>{
  const {session,store,send,read}=fixture(t);
  send('chosen',65000);send('other',66000,{userId:'other'});send('donation',67000,{kind:'donation',amountMicros:1000000000,currency:'KRW'});
  const actor=(await store.query(session)).events.find(row=>row.text==='target chosen').participantKey;
  const rows=await read({participantKey:actor,kind:'chat'},true);
  assert.deepEqual(rows.filter(row=>row.type==='chat').map(row=>row.text),['target chosen']);assert.equal(rows.at(-1).donations,0);
  assert.equal(rows.find(row=>row.type==='participant').platformUserId,'private-user-id');
});

test('a nickname filter selects the intended rows without copying the search term into pseudonymous metadata', async t => {
  const { send, read } = fixture(t);
  send('outside', 1000);
  send('chosen', 65000);
  send('other', 66000, { name: 'Other', userId: 'other' });
  const filter = { from: 60000, text: 'PrivateName' };
  for (const includeIdentity of [false, true, false]) {
    const rows = await read(filter, includeIdentity);
    assert.deepEqual(rows.filter(row => row.type === 'chat').map(row => row.text), ['target chosen']);
    assert.equal(rows.at(-1).chats, 1);
    assert.equal(JSON.stringify(rows).includes('PrivateName'), includeIdentity);
    for (const { scope } of [rows[0], rows.at(-1)]) {
      assert.equal(scope.from, 60000);
      assert.equal(scope.text, includeIdentity ? filter.text : '');
      if (!includeIdentity) assert.equal(scope.textFiltered, true);
    }
    // The selected viewer's profile precedes the time window.
    assert.equal(rows.find(row => row.type === 'participant').platformUserId,
      includeIdentity ? 'private-user-id' : undefined);
  }
  const empty = await read({text: 'UnmatchedName', participantKey: 'UnmatchedAccount'});
  assert.equal(empty.at(-1).chats, 0);
  assert.doesNotMatch(JSON.stringify(empty), /UnmatchedName|UnmatchedAccount/);
});

test('native poll message and chat room IDs stay out of pseudonymous JSONL without losing tallies', async t => {
  const { session, engine, read } = fixture(t);
  const poll = engine.createPoll('Choose one', ['A', 'B'], 'native', ['youtube'], '', null, session.startedAt);
  poll.youtubeId = 'native-poll-message';
  poll.youtubeChatId = 'native-chat-room';
  poll.youtubeCounts = [2, 5];
  engine.endPoll(session.startedAt + 1000);
  for (const includeIdentity of [false, true, false]) {
    const rows = await read({}, includeIdentity);
    assert.deepEqual(rows[0].session.polls[0].youtubeCounts, [2, 5]);
    for (const id of [poll.youtubeId, poll.youtubeChatId]) assert.equal(JSON.stringify(rows).includes(id), includeIdentity);
  }
  assert.equal(session.polls[0].youtubeId, 'native-poll-message');
  assert.equal(session.polls[0].youtubeChatId, 'native-chat-room');
});

test('time/platform-only exports reduce viewer samples to the selected platform while text scopes exclude unrelated samples',async t=>{
  const {engine,session,send,read}=fixture(t);send('chat',65000);
  engine.sampleViewers([{platform:'chzzk',live:true,viewers:10},{platform:'youtube',live:true,viewers:20}],session.startedAt+66000);
  let rows=await read({from:60000,to:120000,platform:'chzzk'});
  assert.deepEqual(rows.find(row=>row.type==='viewers').sources.map(row=>row.platform),['chzzk']);
  assert.deepEqual(rows.at(-1).viewers[0].sources.map(row=>row.platform),['chzzk']);
  rows=await read({text:'target'});assert.equal(rows.filter(row=>row.type==='viewers').length,0);
});

test('filtered exports preserve the snapshot watermark when new matching input arrives during export',async t=>{
  const {store,session,send,read}=fixture(t);send('first',65000);
  const snapshot=store.exportSnapshot.bind(store);store.exportSnapshot=async session=>{const value=await snapshot(session);send('late',66000);await store.flush(session);return value;};
  const rows=await read({text:'target'});assert.deepEqual(rows.filter(row=>row.type==='chat').map(row=>row.text),['target first']);assert.equal(rows.at(-1).chats,1);
});

test('invalid export scopes cannot create an output file',async t=>{
  const {store,session,root}=fixture(t),file=path.join(root,'invalid.jsonl');
  assert.throws(()=>exportTimeline(store,session,file,false,{from:60000,to:1000}),/범위/);assert.equal(fs.existsSync(file),false);
});

test('large filtered exports preserve every matching public identity across streaming batches',async t=>{
  const {send,read}=fixture(t);
  for(let i=0;i<450;i++)send('row-'+i,65000+i,{userId:'identity-'+i,name:'name-'+i});
  const rows=await read({from:60000,to:120000,platform:'chzzk'},true),actors=rows.filter(row=>row.type==='participant');
  assert.equal(rows.filter(row=>row.type==='chat').length,450);assert.equal(rows.at(-1).chats,450);assert.equal(rows.at(-1).uniqueParticipants,450);
  assert.equal(new Set(actors.map(actor=>actor.platformUserId)).size,450);assert.equal(actors.at(-1).platformUserId,'identity-449');
});

test('date/name scopes use the same normalized matching as the visible statistics',async t=>{
  const {session,store,send,read}=fixture(t);send('named',65000,{name:'가나다',text:'different'});send('tomorrow',86465000,{name:'가나다',text:'different'});
  const date=store.dayOf({timestamp:session.startedAt+65000}),rows=await read({dates:[date],text:'가나다'.normalize('NFD')});
  assert.equal(rows.filter(row=>row.type==='chat').length,1);assert.equal(rows.at(-1).chats,1);assert.deepEqual(rows[0].scope.dates,[date]);
});

test('a multi-page scoped export preserves all matched actors, donations and Unicode name searches',async t=>{
  const {send,read}=fixture(t);
  for(let i=0;i<251;i++)send('bulk-'+i,65000+i,{userId:'person-'+i,name:'가나다',text:'matching'});
  send('paid',66000,{kind:'donation',amountMicros:1000000000,currency:'KRW',name:'가나다'});
  const rows=await read({from:60000,to:120000,text:'가나다'.normalize('NFD')},true),summary=rows.at(-1);
  assert.equal(rows.filter(row=>row.type==='chat').length,251);assert.equal(summary.chats,251);assert.equal(summary.uniqueParticipants,252);
  assert.equal(summary.donations,1);assert.equal(summary.money.KRW,1000000000);
  assert.equal(rows.filter(row=>row.type==='participant'&&row.platformUserId).length,252);
});
