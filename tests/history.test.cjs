const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { gzipSync } = require("node:zlib");
const { TimelineStore } = require("./timeline-resources.cjs");
const { dayKey, datesOf } = require("../electron/timeline-history.cjs");
function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"streamer-history-"));
  const key=crypto.randomBytes(32);
  const secure={
    isEncryptionAvailable:()=>true,
    encryptString(text){const iv=crypto.randomBytes(12),c=crypto.createCipheriv("aes-256-gcm",key,iv);const bytes=Buffer.concat([c.update(text,"utf8"),c.final()]);return Buffer.concat([iv,c.getAuthTag(),bytes]);},
    decryptString(bytes){const d=crypto.createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12));d.setAuthTag(bytes.subarray(12,28));return Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString("utf8");}
  };
  t.after(()=>{const target=fs.realpathSync(directory);assert.ok(target.startsWith(fs.realpathSync(os.tmpdir())+path.sep+"streamer-history-"));require('./timeline-resources.cjs').closeUnder(target);fs.rmSync(target,{recursive:true,force:true});});
  return { directory,secure,store:new TimelineStore(directory,secure) };
}
const at=(date,hour=12)=>new Date(date+"T"+String(hour).padStart(2,"0")+":00:00").getTime();
const session=(date)=>({id:crypto.randomUUID(),title:date,startedAt:at(date,0),markers:[{label:"keep"}]});
function chat(store,s,date,id="chat",timestamp=at(date)) {
  store.append(s,{type:"participant",key:"actor",platform:"youtube",platformUserId:"account",displayName:"시청자",roles:[],badges:[],observedAt:timestamp});
  store.append(s,{type:"chat",id,platform:"youtube",participantKey:"actor",displayName:"시청자",roles:[],text:"안녕하세요 "+id,timestamp});
}

test('keyword drilldowns intersect the original search and match the same chat-only normalized tokens as statistics',async t=>{
  const {store}=fixture(t),s=session('2026-11-20'),base={type:'chat',platform:'chzzk',displayName:'Viewer',participantKey:'actor',timestamp:s.startedAt+1000};
  for(const [id,text,extra={}]of [
    ['exact','keep alpha'],['upper','keep ALPHA'],['compatibility','keep ａｌｐｈａ'],['outside','drop alpha'],['substring','keep alphabet'],['name','keep zed',{displayName:'alpha'}],
    ['paid','keep alpha',{type:'donation',amountMicros:1000000,currency:'KRW'}],['platform','keep alpha',{platform:'twitch'}],['time','keep alpha',{timestamp:s.startedAt+120000}],
    ['limit','keep '+Array(50).fill('other').join(' ')+' alpha'],
  ])store.append(s,{...base,...extra,id,text});
  store.flush(s);const filters={platform:'chzzk',text:'keep',from:0,to:60000,keyword:'alpha',limit:100};
  assert.deepEqual((await store.queryAll([s],filters)).events.map(row=>row.id).sort(),['compatibility','exact','upper']);
  assert.deepEqual((await store.queryAll([s],{...filters,participantKey:'other'})).events,[]);
  const analysis=await store.analyze(s,{platform:'chzzk',text:'keep',from:0,to:60000});assert.equal(analysis.keywords.find(row=>row.text==='alpha').count,3);
});

test('unbounded and date-only history retain pre-recording replay with signed elapsed time',async t=>{
  const {store}=fixture(t),s=session('2026-11-02'),early=s.startedAt-60000;
  store.append(s,{type:'chat',id:'early',platform:'chzzk',text:'시작 전 원문',timestamp:early,origin:'vod-replay'});store.flush(s);
  store.append(s,{type:'chat',id:'after',platform:'chzzk',text:'시작 후 원문',timestamp:s.startedAt+1000});store.flush(s);
  assert.equal(store.catalog([s]).days.reduce((sum,day)=>sum+day.chats,0),2);
  assert.deepEqual((await store.queryAll([s])).events.map(row=>row.at),[1000,-60000]);
  assert.equal((await store.query(s)).events.length,2);
  const date=store.dayOf({timestamp:early});
  assert.deepEqual((await store.queryAll([s],{dates:[date]})).events.map(row=>row.id),['early']);
  assert.equal((await store.analyze(s,{dates:[date]})).chats,1);
  assert.deepEqual((await store.queryAll([s],{from:0})).events.map(row=>row.id),['after']);
  assert.equal((await store.query(s,{from:0})).events.length,1);
});

test('legacy checkpoints rebuild clamped minute bins from originals without rewriting those originals',t=>{
  const {store,directory,secure}=fixture(t),s=session('2026-11-02');
  for(const offset of [-60000,1000])store.append(s,{type:'chat',id:'at-'+offset,platform:'chzzk',text:'record',timestamp:s.startedAt+offset});
  store.flush(s);const state=store.state(s.id),analysis=state.analysis.persisted();
  delete analysis.version;analysis.bins=[[0,{minute:0,chats:2,laugh:0,question:0,excitement:0,link:0,platforms:{chzzk:2}}]];
  const folder=path.join(directory,s.id),files=fs.readdirSync(folder).filter(file=>/^\d{12}\.enc$/.test(file));
  const hashes=()=>files.map(file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(folder,file))).digest('hex')),before=hashes();
  store.atomic(path.join(folder,'summary.enc'),{seq:state.seq,chunk:state.chunk,analysisStartedAt:s.startedAt,analysis});
  const reopened=new TimelineStore(directory,secure);
  assert.deepEqual(reopened.summary(s).bins.map(bin=>[bin.minute,bin.chats]),[[-1,1],[0,1]]);
  assert.deepEqual(hashes(),before);
});
test("calendar dates respect Korean midnight and DST offsets; malformed selections are rejected",()=>{
  assert.equal(dayKey(Date.parse("2026-10-01T15:00:00Z"),"Asia/Seoul"),"2026-10-02");
  assert.equal(dayKey(Date.parse("2026-03-08T04:59:00Z"),"America/New_York"),"2026-03-07");
  assert.equal(dayKey(Date.parse("2026-03-08T05:00:00Z"),"America/New_York"),"2026-03-08");
  assert.equal(dayKey(Date.parse("2026-11-01T06:30:00Z"),"America/New_York"),"2026-11-01");
  assert.deepEqual(datesOf(["2026-10-02","2026-10-01","2026-10-02"]),["2026-10-01","2026-10-02"]);
  assert.throws(()=>datesOf(["2026-02-30"]));
  assert.throws(()=>datesOf(["../../outside"]));
});

test("search matches normalized names and messages independently", async t => {
  const { store } = fixture(t), s = session("2026-10-01");
  store.append(s, { type: "chat", id: "composed", platform: "chzzk", text: "끝", displayName: "가나다", timestamp: at("2026-10-01") });
  store.append(s, { type: "chat", id: "decomposed", platform: "chzzk", text: "한글".normalize("NFD"), displayName: "viewer", timestamp: at("2026-10-01") });
  store.flush(s);
  for (const text of ["가나", "가나".normalize("NFD")])
    assert.equal((await store.queryAll([s], { text })).events[0].id, "composed");
  assert.equal((await store.queryAll([s], { text: "한글" })).events[0].id, "decomposed");
  assert.equal((await store.queryAll([s], { text: "끝 가나" })).events.length, 0);
  assert.equal((await store.analyze(s, { text: "끝 가나" })).chats, 0);
});

test("same-size encrypted replacement invalidates a persisted index and its sequence watermark", async t => {
  const { store, directory, secure } = fixture(t), s = session("2026-10-01");
  const { configure } = require("../electron/capture-codec.cjs"), key = crypto.randomBytes(32);
  configure(store, key);
  const event = { seq: 1, type: "chat", id: "old", platform: "chzzk", text: "old", timestamp: at("2026-10-01") };
  const first = { schemaVersion: 2, startedAt: s.startedAt, events: [{ ...event }] };
  const next = { ...first, events: [event, { ...event, seq: 2, type: "donation", id: "new", text: "new", amountMicros: 5000000000, currency: "KRW", timestamp: event.timestamp + 1 }] };
  first.events[0].text += "x".repeat(Buffer.byteLength(JSON.stringify(next)) - Buffer.byteLength(JSON.stringify(first)));
  fs.mkdirSync(store.folder(s.id));
  const file = path.join(store.folder(s.id), "000000000001.enc");
  store.atomic(file, first);
  assert.equal(store.catalog([s]).days[0].chats, 1);
  const before = fs.statSync(file);
  store.atomic(file, next);
  assert.equal(fs.statSync(file).size, before.size);
  fs.utimesSync(file, before.atime, before.mtime);
  const restored = configure(new TimelineStore(directory, secure), key);
  assert.equal(restored.catalog([s]).days[0].chats, 1);
  assert.equal(restored.catalog([s]).days[0].donations, 1);
  assert.equal((await restored.queryAll([s])).events.length, 2);
  assert.equal((await restored.queryAll([s], { kind: "donation" })).events[0].amountMicros, 5000000000);
  assert.equal(restored.index(s).entries[0].maxSeq, 2);
});

test("a midnight DST jump preserves the next day's records during AI scoping and date deletion", t => {
  const { spawnSync } = require("node:child_process");
  const { directory } = fixture(t);
  const source = `
    const assert = require('node:assert/strict');
    const { historyMethods, dayKey } = require('./electron/timeline-history.cjs');
    const store = { ...historyMethods, timeZone: 'Africa/Cairo' };
    for (const timestamp of [Date.parse('2026-04-24T20:50:00Z'), Date.parse('2026-04-24T21:15:00Z')])
      assert.equal(store.dayOf({ timestamp }), dayKey(timestamp, 'Africa/Cairo'));
    (async () => {
      const { TimelineStore } = require('./electron/timeline-store.cjs');
      const { buildAiContext } = require('./electron/ai-context.cjs');
      const archive = new TimelineStore(process.argv[1], { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text), decryptString: data => data.toString() });
      const session = { id: require('node:crypto').randomUUID(), startedAt: Date.parse('2026-04-23T00:00:00Z'), markers: [] };
      for (const [id, timestamp] of [['day24', Date.parse('2026-04-24T20:50:00Z')], ['day25', Date.parse('2026-04-24T21:15:00Z')]])
        archive.append(session, { id, type: 'chat', platform: 'chzzk', text: id, timestamp });
      archive.flush(session);
      for (const [date, text] of [['2026-04-24', 'day24'], ['2026-04-25', 'day25']]) {
        const result = await buildAiContext({ store: archive, sessions: [session], scope: { platform: 'chzzk', dateFrom: date, dateTo: date }, request: 'test', mode: 'api' });
        assert.equal(result.preview.totalEvents, 1);
        assert.deepEqual(result.sample.map(row => row.text), [text]);
      }
      await archive.deleteDates([session], ['2026-04-24']);
      assert.deepEqual((await archive.queryAll([session])).events.map(row => row.id), ['day25']);
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ["-e", source, directory], { cwd: path.join(__dirname, ".."), env: { ...process.env, TZ: "Africa/Cairo" }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("interrupted deletion keeps the original timezone when resumed in another timezone", async t => {
  const { store, directory, secure } = fixture(t), s = session("2026-10-01");
  store.timeZone = "Asia/Seoul";
  chat(store, s, "2026-10-01", "remove", Date.parse("2026-10-01T14:55:00Z"));
  chat(store, s, "2026-10-02", "keep", Date.parse("2026-10-01T15:05:00Z"));
  store.flush(s);
  store.compactChunk = () => { throw Error("interrupted"); };
  await assert.rejects(store.deleteDates([s], ["2026-10-01"]), /interrupted/);
  const restored = new TimelineStore(directory, secure);
  restored.timeZone = "UTC";
  assert.deepEqual((await restored.queryAll([s])).events.map(event => event.id), ["keep"]);
});

test("date deletion removes selected originals from interrupted encrypted write files", async t => {
  const { store } = fixture(t), s = session("2026-10-01");
  chat(store, s, "2026-10-01", "delete");
  chat(store, s, "2026-10-02", "keep");
  store.flush(s);
  const deletedChunk = store.index(s).entries.find(entry => entry.days[0].date === "2026-10-01");
  const file = path.join(store.folder(s.id), deletedChunk.file);
  fs.copyFileSync(file, file + ".tmp");
  await store.deleteDates([s], ["2026-10-01"]);
  assert.equal(fs.existsSync(file + ".tmp"), false);
  assert.deepEqual((await store.queryAll([s])).events.map(event => event.id), ["keep"]);
});
test("cross-midnight broadcasts use separate encrypted day files with exact selected physical bytes",t=>{
  const {store}=fixture(t),s=session("2026-10-01");
  chat(store,s,"2026-10-01","one");chat(store,s,"2026-10-02","two");store.flush(s);
  const entries=store.index(s).entries;
  assert.equal(entries.length,2);
  assert.ok(entries.every(e=>e.days.length===1));
  const catalog=store.catalog([s],null,["2026-10-01"]);
  assert.equal(catalog.days.length,2);
  assert.equal(catalog.selectedBytes,fs.statSync(path.join(store.folder(s.id),entries[0].file)).size);
  assert.equal(catalog.totalBytes,entries.reduce((n,e)=>n+e.bytes,0));
  assert.equal(catalog.sharedBytes,0);
});
test("all broadcasts are sorted by original timestamp; pagination and date/type/sender filters preserve full coverage",async t=>{
  const {store}=fixture(t),a=session("2026-10-01"),b=session("2026-10-02");
  chat(store,a,"2026-10-01","old");
  chat(store,b,"2026-10-02","new");
  // Late provider history is written last but must appear at its original timestamp.
  store.append(b,{type:"chat",id:"late",platform:"youtube",participantKey:"actor",displayName:"시청자",text:"late",timestamp:at("2026-10-02",1)});
  store.append(b,{type:"donation",id:"paid",platform:"chzzk",participantKey:null,text:"응원",amountMicros:1000000,currency:"KRW",timestamp:at("2026-10-02",13)});
  store.flush(a);store.flush(b);
  const first=await store.queryAll([a,b],{limit:2});
  assert.deepEqual(first.events.map(e=>e.id),["paid","new"]);assert.equal(first.hasMore,true);
  assert.deepEqual((await store.queryAll([a,b],{limit:2,page:1})).events.map(e=>e.id),["late","old"]);
  const filtered=await store.queryAll([a,b],{dates:["2026-10-01"],participantKey:"actor",kind:"chat",text:"시청자"});
  assert.equal(filtered.events[0].sessionId,a.id);assert.equal(filtered.events.length,1);
  assert.equal((await store.queryAll([],{})).events.length,0);
});
test("scroll cursors cover timestamp ties across broadcasts without duplicates after new live rows arrive",async t=>{
  const {store}=fixture(t), a=session("2026-10-01"), b=session("2026-10-01");
  const sessions=[a,b].sort((x,y)=>y.id.localeCompare(x.id)), timestamp=at("2026-10-01");
  for(const s of sessions) for(let i=0;i<7;i++) store.append(s,{type:"chat",id:s.id+"-"+i,platform:"youtube",text:"same time",timestamp});
  store.flush(a);store.flush(b);
  const baseline=(await store.queryAll(sessions,{limit:100})).events;
  const first=await store.queryAll(sessions,{limit:3});
  store.append(sessions[0],{type:"chat",id:"new-tie",platform:"youtube",text:"new",timestamp});
  store.append(sessions[0],{type:"chat",id:"newer",platform:"youtube",text:"new",timestamp:timestamp+1000});
  store.flush(sessions[0]);
  let cursor=first.nextCursor, remaining=first.hasMore, rows=[...first.events];
  while(remaining){const next=await store.queryAll(sessions,{before:cursor,limit:3});rows.push(...next.events);cursor=next.nextCursor;remaining=next.hasMore;}
  assert.deepEqual(rows.map(e=>e.id),baseline.map(e=>e.id));
  assert.equal(new Set(rows.map(e=>e.sessionId+":"+e.seq)).size,14);
  assert.ok((await store.queryAll(sessions,{limit:3})).events.some(e=>e.id==="newer"));
});
test("scroll cursors preserve date, sender, platform and text filters and skip unrelated newer chunks",async t=>{
  const {store}=fixture(t), s=session("2026-10-01");
  for(let day=1;day<=8;day++)chat(store,s,"2026-10-"+String(day).padStart(2,"0"),"date-"+day);
  store.flush(s);store.catalog([s]);
  const filters={dates:["2026-10-02","2026-10-04","2026-10-06"],kind:"chat",platform:"youtube",participantKey:"actor",text:"시청자",limit:1};
  const first=await store.queryAll([s],filters);
  assert.equal(first.events[0].id,"date-6");
  const second=await store.queryAll([s],{...filters,before:first.nextCursor});
  assert.equal(second.events[0].id,"date-4");
  const last=await store.queryAll([s],{...filters,before:second.nextCursor});
  assert.equal(last.events[0].id,"date-2");assert.equal(last.hasMore,false);
  const decode=store.decode.bind(store);let reads=0;store.decode=file=>{reads++;return decode(file);};
  const older=await store.queryAll([s],{before:second.nextCursor,limit:1});
  assert.equal(older.events[0].id,"date-3");assert.ok(reads<=3,"newer encrypted chunks are not reread while scrolling backward");
});
test("invalid scroll positions and mixed offset/cursor requests are rejected",async t=>{
  const {store}=fixture(t), s=session("2026-10-01"), valid={timestamp:at("2026-10-01"),sessionId:s.id,seq:1};
  for(const before of [false,"",[],{}, {...valid,sessionId:"../outside"}, {...valid,seq:0}, {...valid,seq:1.5}, {...valid,timestamp:NaN}])
    await assert.rejects(store.queryAll([s],{before}),/위치/);
  await assert.rejects(store.queryAll([s],{before:valid,page:1}),/위치/);
});
test("indexed date queries decrypt only matching chunks and warm catalogs avoid transcript/summary reads",async t=>{
  const {store}=fixture(t),s=session("2026-10-01");
  for(let i=1;i<=12;i++)chat(store,s,"2026-10-"+String(i).padStart(2,"0"),"date-"+i);
  store.flush(s);store.catalog([s]);
  let reads=0;const decode=store.decode.bind(store);store.decode=file=>{reads++;return decode(file);};
  const result=await store.queryAll([s],{dates:["2026-10-01"]});
  assert.equal(result.events.length,1);assert.equal(reads,1);
  reads=0;store.catalog([s]);assert.equal(reads,0);
  const a=store.summary(s);store.state(s.id).analysis.snapshot=()=>{throw Error("uncached ranking");};
  assert.strictEqual(store.summary(s),a);
});
test("selected nonadjacent dates are removed while surviving chat identities, money, viewer records and markers remain correct after restart",async t=>{
  const {store,directory,secure}=fixture(t),s=session("2026-10-01");
  chat(store,s,"2026-10-01","delete-a");
  store.append(s,{type:"chat",id:"keep",platform:"youtube",participantKey:"actor",displayName:"새 이름",roles:["moderator"],text:"remain",timestamp:at("2026-10-02")});
  store.append(s,{type:"donation",id:"money",platform:"youtube",participantKey:"actor",text:"remain donation",amountMicros:5000000,currency:"USD",timestamp:at("2026-10-02",13)});
  store.append(s,{type:"viewers",timestamp:at("2026-10-02",14),sources:[{platform:"youtube",count:123,available:true}]});
  chat(store,s,"2026-10-03","delete-b");store.flush(s);
  const preview=store.catalog([s],null,["2026-10-01","2026-10-03"]);
  const deleted=await store.deleteDates([s],preview.selectedDates,{token:preview.token});
  assert.deepEqual(deleted.updated.map(row => [row.id, row.dates.sort()]), [[s.id, preview.selectedDates]]);
  assert.ok(deleted.freedBytes > 0 && deleted.freedBytes <= preview.selectedBytes);
  assert.equal(deleted.freedBytes,preview.totalBytes-deleted.catalog.totalBytes);
  const restored=new TimelineStore(directory,secure), rows=await restored.queryAll([s]);
  assert.deepEqual(rows.events.map(e=>e.id),["money","keep"]);
  const summary=restored.summary(s);
  assert.equal(summary.chats,1);assert.equal(summary.donations,1);assert.equal(summary.money.USD,5000000);assert.equal(summary.uniqueParticipants,1);assert.equal(summary.viewers.length,1);
  assert.equal(restored.state(s.id).analysis.participants.get("actor").platformUserId,"account");
  assert.deepEqual(s.markers,[{label:"keep"}]);
  assert.equal(fs.existsSync(path.join(store.folder(s.id),"deletion.enc")),false);
});
test("legacy base64 files spanning multiple dates show shared physical bytes and compact only the chosen date",async t=>{
  const {store,secure}=fixture(t),s=session("2026-10-01");
  const folder=store.folder(s.id);fs.mkdirSync(folder);
  const batch={schemaVersion:1,startedAt:s.startedAt,events:[
    {seq:1,type:"chat",id:"remove",platform:"youtube",text:"old",timestamp:at("2026-10-01")},
    {seq:2,type:"chat",id:"keep",platform:"youtube",text:"new",timestamp:at("2026-10-02")}
  ]};
  const legacy=secure.encryptString(gzipSync(Buffer.from(JSON.stringify(batch))).toString("base64")).toString("base64");
  fs.writeFileSync(path.join(folder,"000000000001.enc"),legacy);
  const preview=store.catalog([s],null,["2026-10-01"]);
  assert.equal(preview.sharedBytes,Buffer.byteLength(legacy));
  assert.equal(preview.selectedBytes,preview.totalBytes);
  await store.deleteDates([s],["2026-10-01"],{token:preview.token});
  assert.deepEqual((await store.queryAll([s])).events.map(e=>e.id),["keep"]);
  assert.equal(fs.readFileSync(path.join(folder,"000000000001.enc")).subarray(0,4).toString(),"SAT2");
});
test("deleting active broadcasts or stale previews is rejected without changing files",async t=>{
  const {store}=fixture(t),s=session("2026-10-01");chat(store,s,"2026-10-01");store.flush(s);
  const preview=store.catalog([s],s.id,["2026-10-01"]);
  await assert.rejects(store.deleteDates([s],["2026-10-01"],{currentId:s.id,token:preview.token}),/기록 중/);
  const old=store.catalog([s],null,["2026-10-01"]);
  chat(store,s,"2026-10-01","added");store.flush(s);
  await assert.rejects(store.deleteDates([s],["2026-10-01"],{token:old.token}),/변경/);
  assert.equal((await store.queryAll([s])).events.length,2);
});
test('deleting a profile observation cannot transfer its badges to a retained day',async t=>{
  const {store}=fixture(t),s=session('2026-10-01');
  store.append(s,{type:'participant',key:'actor',platform:'twitch',platformUserId:'account',displayName:'Viewer',badges:['vip/1'],roles:['vip'],subscriber:true,observedAt:at('2026-10-01')});
  store.append(s,{type:'chat',id:'removed',participantKey:'actor',platform:'twitch',text:'removed',timestamp:at('2026-10-01')});
  store.append(s,{type:'chat',id:'retained',participantKey:'actor',platform:'twitch',displayName:'Viewer',text:'retained',roles:[],subscriber:false,timestamp:at('2026-10-02')});store.flush(s);
  await store.deleteDates([s],['2026-10-01']);
  const actors=store.state(s.id).analysis.participants;assert.equal(actors.size,1);assert.deepEqual(actors.get('actor').badges,[]);assert.equal(actors.get('actor').platformUserId,'account');
});

test('an interrupted deletion resumes every selected recording, including one without a per-recording intent yet',async t=>{
  const {store,directory,secure}=fixture(t),sessions=[session('2026-10-01'),session('2026-10-01')];
  for(const s of sessions){chat(store,s,'2026-10-01','remove-'+s.id);chat(store,s,'2026-10-02','keep-'+s.id);store.flush(s);}
  const finish=store.finishDeletion.bind(store);let failed=false;
  store.finishDeletion=(...args)=>{const result=finish(...args);if(!failed){failed=true;throw Error('interrupted between recordings');}return result;};
  await assert.rejects(store.deleteDates(sessions,['2026-10-01']),/interrupted between recordings/);
  const restored=new TimelineStore(directory,secure);restored.recoverDateDeletions?.();
  const rows=await restored.queryAll(sessions);assert.equal(rows.events.length,2);assert.ok(rows.events.every(row=>row.text!=='remove'));
  assert.equal(fs.existsSync(path.join(directory,'date-deletion.enc')),false);
});

test('batch deletion recovery keeps its original timezone and cannot modify originals before saving the batch intent',async t=>{
  const {store,directory,secure}=fixture(t),sessions=[session('2026-10-01'),session('2026-10-01')];store.timeZone='UTC';
  for(const s of sessions){
    for(const [id,timestamp]of [['remove',Date.parse('2026-10-01T23:30:00Z')],['keep',Date.parse('2026-10-02T00:30:00Z')]])store.append(s,{type:'chat',id:s.id+id,platform:'chzzk',text:id,timestamp});store.flush(s);
  }
  const atomic=store.atomic.bind(store);store.atomic=(file,value)=>{if(file.endsWith('date-deletion.enc'))throw Error('batch intent unavailable');return atomic(file,value);};
  await assert.rejects(store.deleteDates(sessions,['2026-10-01']),/batch intent unavailable/);assert.equal((await store.queryAll(sessions)).events.length,4);
  store.atomic=atomic;const finish=store.finishDeletion.bind(store);let failed=false;store.finishDeletion=(...args)=>{const result=finish(...args);if(!failed){failed=true;throw Error('interrupted');}return result;};
  await assert.rejects(store.deleteDates(sessions,['2026-10-01']),/interrupted/);
  const restored=new TimelineStore(directory,secure);restored.timeZone='Asia/Seoul';const result=restored.recoverDateDeletions();
  assert.equal(result.updated.length,2);assert.deepEqual((await restored.queryAll(sessions)).events.map(row=>row.text),['keep','keep']);
  for(const s of sessions)assert.ok(restored.replayExclusions(s).entries.some(entry=>entry.timeZone==='UTC'&&entry.date==='2026-10-01'));
});

test("interrupted compaction is completed on reopening and never resurrects deleted original rows",async t=>{
  const {store,directory,secure}=fixture(t),s=session("2026-10-01");
  chat(store,s,"2026-10-01","delete");chat(store,s,"2026-10-02","keep");store.flush(s);
  store.finishDeletion=()=>{throw Error("simulated process crash");};
  await assert.rejects(store.deleteDates([s],["2026-10-01"]),/simulated/);
  assert.equal(fs.existsSync(path.join(store.folder(s.id),"deletion.enc")),true);
  const restored=new TimelineStore(directory,secure);
  assert.deepEqual((await restored.queryAll([s])).events.map(e=>e.id),["keep"]);
  assert.equal(restored.summary(s).chats,1);
  assert.equal(fs.existsSync(path.join(store.folder(s.id),"deletion.enc")),false);
});
test("a failed replay deletion barrier is recovered durably using the deletion calendar zone",async t=>{
  const {store,directory,secure}=fixture(t),s=session('2026-10-01');
  store.timeZone='America/Los_Angeles';const timestamp=Date.parse('2026-10-02T06:30:00Z');
  chat(store,s,'2026-10-01','to-delete',timestamp);store.flush(s);
  const atomic=store.atomic.bind(store);let fail=true;
  store.atomic=(file,value)=>{if(fail&&file.endsWith('replay-exclusions.enc'))throw Error('fixture barrier failure');return atomic(file,value);};
  await assert.rejects(store.deleteDates([s],['2026-10-01']),/fixture barrier failure/);
  const intent=path.join(directory,s.id,'deletion.enc');assert.ok(fs.existsSync(intent));
  const revision=store.decode(intent).exclusionRevision;assert.equal(typeof revision,'string');fail=false;
  const recovered=new TimelineStore(directory,secure);recovered.timeZone='Asia/Seoul';
  assert.deepEqual(recovered.replayExclusions(s),{revision,entries:[{date:'2026-10-01',timeZone:'America/Los_Angeles'}]});
  assert.equal(fs.existsSync(intent),false);assert.equal((await recovered.query(s)).events.length,0);
  assert.deepEqual(new TimelineStore(directory,secure).replayExclusions(s).entries,[{date:'2026-10-01',timeZone:'America/Los_Angeles'}]);
});

test("unchanged recording checkpoints are not rewritten during idle ticks",t=>{
  const {store}=fixture(t),s=session("2026-10-01");chat(store,s,"2026-10-01");store.flush(s);
  let writes=0;const atomic=store.atomic.bind(store);store.atomic=(...args)=>{writes++;return atomic(...args);};
  store.state(s.id).lastCheckpoint=0;
  store.flush(s);store.flush(s);
  assert.equal(writes,0);
});
test("day/week/month grouping uses Monday weeks across year boundaries and retains date identities",()=>{
  const ts=require("typescript"),vm=require("node:vm");
  const js=ts.transpileModule(fs.readFileSync(path.join(__dirname,"../src/history-utils.ts"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};vm.runInNewContext(js,{exports,Map,Date});
  const days=["2026-01-01","2025-12-31","2025-12-29","2025-12-28"].map(date=>({date,chats:1,bytes:1,sessions:[],donations:0,protected:false}));
  const weekly=exports.groupDays(days,"week");
  assert.equal(weekly.length,2);assert.equal(weekly[0].key,"2025-12-29");
  assert.equal(weekly[0].dates.length,3);
  assert.equal(exports.groupDays(days,"month").length,2);
  assert.equal(exports.groupDays(days,"day").length,4);
  const shared = days.slice(0, 2).map(day => ({ ...day, bytes: 900, files: [{ id: "same-chunk", bytes: 900 }] }));
  assert.equal(exports.groupDays(shared, "week")[0].bytes, 900);
  assert.equal(exports.groupDays(shared, "day")[0].bytes, 900);
});

test("low-volume one-second flushes share a bounded day tail and recover sequences written after its checkpoint",async t=>{
  const {store,directory,secure}=fixture(t),s=session("2026-10-01");
  chat(store,s,"2026-10-01","first");store.flush(s);
  for(let i=1;i<=64;i++){
    store.append(s,{type:"chat",id:"slow-"+i,platform:"youtube",participantKey:"actor",displayName:"시청자",text:"slow "+i,timestamp:at("2026-10-01")+i*1000});
    store.flush(s,false);
  }
  assert.equal(store.index(s).entries.length,1);
  store.close(); // A recovered process starts after the crashed writer releases its SQLite handles.
  const restored=new TimelineStore(directory,secure);
  assert.equal(restored.summary(s).chats,65);
  assert.equal((await restored.queryAll([s],{limit:100})).events.length,65);
  assert.ok(restored.index(s).entries.every(e=>e.days.length===1&&e.days[0].events<=256));
});
test("live tail extension while awaiting a query cannot duplicate its pending snapshot or leak later rows",async t=>{
  const {store}=fixture(t),s=session("2026-10-01");chat(store,s,"2026-10-01","old");store.flush(s);
  store.append(s,{type:"chat",id:"pending",platform:"youtube",text:"pending",timestamp:at("2026-10-01")+1000});
  const promise=store.queryAll([s],{limit:100});
  store.append(s,{type:"chat",id:"later",platform:"youtube",text:"later",timestamp:at("2026-10-01")+2000});
  store.flush(s,false);
  assert.deepEqual((await promise).events.map(e=>e.id),["pending","old"]);
  assert.equal((await store.queryAll([s],{limit:100})).events.length,3);
  const iterator=store.events(s,true);
  const first=await iterator.next();
  store.append(s,{type:"chat",id:"after-start",platform:"youtube",text:"after",timestamp:at("2026-10-01")+3000});
  store.flush(s,false);
  const rows=[first.value];for await(const event of iterator)rows.push(event);
  assert.equal(rows.filter(e=>e.type==="chat").length,3);
});
