const {test}=require("node:test"),assert=require("node:assert/strict"),{ChatWindow}=require("../electron/chat-window.cjs");

test('legacy source-time repair keeps live identities, arrival clocks and unrelated highlights',()=>{
 const {mergeHighlightMarkers}=require('../electron/chat-window.cjs'),start=1000000;
 const manual={id:'manual',kind:'manual',at:80000},live={id:'live',kind:'auto',at:120000,timecode:'00:02:00',evidence:{sourceAt:90000}},duplicate={id:'duplicate',kind:'replay-auto',at:90000},other={id:'other',kind:'replay-auto',at:200000};
 const merged=mergeHighlightMarkers([manual,live,duplicate,other],undefined,start);assert.deepEqual(merged.map(row=>row.id),['manual','live','other']);assert.equal(merged[1].at,90000);assert.equal(merged[1].timecode,'00:01:30');assert.equal(merged[1].detectedAt,start+120000);assert.equal(live.at,120000);assert.deepEqual(mergeHighlightMarkers(merged,undefined,start),merged);
});

test('restored live highlights retain the 45-second boundary without inheriting manual or replay marker times',()=>{
  const {Engine}=require('../electron/engine.cjs'),first=new Engine();first.start('current',0,1000);
  const burst=(engine,prefix,at)=>{for(let i=0;i<15;i++)engine.ingest({id:prefix+i,platform:'chzzk',userId:'user'+i%5,text:'ㅋㅋ',timestamp:at},at);};
  burst(first,'first-',2000);assert.equal(first.current.markers.length,1);first.mark('manual','manual',null,90000);first.current.markers.push({id:'replay',kind:'replay-auto',at:100000});
  const saved=structuredClone(first.persisted()),resumed=new Engine(structuredClone(saved));burst(resumed,'within-',3000);assert.equal(resumed.current.markers.filter(marker=>marker.kind==='auto').length,1);
  const boundary=new Engine(structuredClone(saved));burst(boundary,'boundary-',47000);assert.equal(boundary.current.markers.filter(marker=>marker.kind==='auto').length,1);boundary.ingest({id:'after-boundary',platform:'chzzk',userId:'user0',text:'ㅋㅋ',timestamp:47001},47001);assert.equal(boundary.current.markers.filter(marker=>marker.kind==='auto').length,2);
  resumed.stop(200000);resumed.start('new recording',0,200001);burst(resumed,'new-',200002);assert.equal(resumed.current.markers.filter(marker=>marker.kind==='auto').length,1);
  const manualOnly=new Engine({current:{...saved.current,markers:saved.current.markers.filter(marker=>marker.kind!=='auto')}});burst(manualOnly,'manual-only-',3000);assert.equal(manualOnly.current.markers.filter(marker=>marker.kind==='auto').length,1);
});
test("reaction windows retain exact counts beyond 10,000 messages and expire at actual time boundaries",()=>{
  const window=new ChatWindow();for(let i=0;i<25000;i++)window.push("user"+(i%7),i%2?"hello":"ㅋㅋ",1000);
  assert.equal(window.stats(10999).messages,25000);assert.equal(window.stats(10999).unique,7);assert.equal(window.stats(10999).laughs,12500);
  assert.equal(window.stats(11000).messages,0);assert.equal(window.stats(11000).unique,0);assert.equal(window.length,25000);
  window.stats(71000);assert.equal(window.length,0);assert.equal(window.times.length,1024);
});
test("one viewer's renewed expiry stays exact without a heap entry for each message",()=>{
  const window=new ChatWindow();window.push("one","a",1000);for(let i=0;i<10000;i++)window.push("one","b",10000);
  assert.equal(window.heap.length,1);assert.equal(window.stats(11000).unique,1);assert.equal(window.stats(20000).unique,0);assert.equal(window.stats(20000).messages,0);
});

test("counts and optional evidence follow the same expiry boundaries", () => {
  const window = new ChatWindow(); window.push("one", "ㅋㅋ", 1000); window.push("two", "second", 2000);
  assert.equal(window.count(10999), 2); assert.equal(window.count(11000), 1);
  assert.deepEqual(window.stats(11000, false), { messages: 1, unique: 1, ratio: 1 / 3, laughs: 0 });
  assert.deepEqual(window.sampleTexts(11000), ["second"]);
});

test('the highlight platform describes the reaction window, even if another platform appears in its baseline',()=>{
  const window=new ChatWindow();window.push('old','old',1000,'twitch','old-id');
  for(let i=0;i<15;i++)window.push('person'+i%5,'ㅋㅋ',20000+i,'chzzk','chzzk-'+i);
  const references=window.sampleReferences(20014);
  assert.equal(references.platform,'chzzk');assert.ok(references.sampleIds.every(id=>id.startsWith('chzzk-')));
  assert.equal(window.sampleReferences(30014).platform,undefined,'an expired reaction has no platform');
});

test('deleting a source day removes delayed automatic highlights while preserving manual notes',()=>{
  const {withoutDeletedHighlights}=require('../electron/chat-window.cjs'),start=Date.parse('2026-11-01T23:59:50Z');
  const session={startedAt:start,markers:[{id:'deleted',kind:'auto',at:20000,evidence:{sourceAt:9000}},
    {id:'keep',kind:'auto',at:30000,evidence:{sourceAt:25000}},{id:'old-replay',kind:'replay-auto',at:9000},
    {id:'manual',kind:'manual',at:9000}]};
  const dayOf=event=>new Date(event.timestamp).toISOString().slice(0,10);
  assert.deepEqual(withoutDeletedHighlights(session,['2026-11-01'],dayOf).map(marker=>marker.id),['keep','manual']);
});

test("burst buffers shrink while chat continues, retaining live counts and reaction evidence", () => {
  const window = new ChatWindow();
  for (let i = 0; i < 40000; i++) window.push("burst-" + i, "old", 1000);
  assert.ok(window.times.length >= 40000);
  for (let i = 0; i < 40; i++) window.push("current", i % 2 ? "hello" : "ㅋㅋ", 70000);
  const stats = window.stats(71000);
  assert.equal(window.times.length, 1024); assert.equal(window.length, 40);
  assert.equal(stats.messages, 40); assert.equal(stats.unique, 1); assert.equal(stats.laughs, 20);
  assert.equal(window.count(80000), 0);
  for (let i = 0; i < 3000; i++) window.push("new-" + i, "hello", 80001);
  assert.equal(window.stats(80001).messages, 3000); assert.equal(window.stats(80001).unique, 3000);
});
