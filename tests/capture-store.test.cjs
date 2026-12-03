const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const {CaptureStore}=require("../electron/capture-store.cjs"),{Engine}=require("../electron/engine.cjs");

test('a durably stored viewer sample is not duplicated when its acknowledgement is lost before worker restart', async t => {
  const { store, engine } = fixture(t), session = engine.current;
  engine.sampleViewers([{ platform: 'chzzk', live: true, viewers: 10 }]); await store.flush(session);
  const worker = store.worker, emit = worker.emit.bind(worker), withheld = Promise.withResolvers();
  worker.emit = (type, packet, ...args) => {
    if (type === 'message' && packet?.type === 'ack') { withheld.resolve(); return true; }
    return emit(type, packet, ...args);
  };
  engine.sampleViewers([{ platform: 'chzzk', live: true, viewers: 31 }]);
  await store.call('flush', session); await withheld.promise;
  assert.equal(store.pending.size, 1, 'the original owner still has its unacknowledged sample');
  await worker.terminate(); await store.flush(session);
  assert.deepEqual((await store.summary(session)).viewers.map(point => point.sources[0].count), [10, 31]);
  assert.equal(store.status(session).pending, 0);
});

test('JSONL export holds one archive view while a date deletion waits for the reader', async t => {
  const { store, engine, root } = fixture(t), { exportTimeline } = require('../electron/timeline-export.cjs');
  const session = engine.current, start = session.startedAt;
  for (const offset of [1000, 86401000]) engine.ingest({ platform: 'chzzk', userId: 'viewer', id: 'date-' + offset, text: 'preserve-' + offset, timestamp: start + offset }, start + offset);
  engine.stop(start + 86402000); await store.flush(session);
  const ready = Promise.withResolvers(), resume = Promise.withResolvers(), snapshot = store.exportSnapshot.bind(store);
  store.exportSnapshot = async session => { const result = await snapshot(session); ready.resolve(); await resume.promise; return result; };
  const file = path.join(root, 'coherent.jsonl'), exported = exportTimeline(store, session, file);
  await ready.promise;
  const deleting = store.deleteDates([session], [store.dayOf({ timestamp: start + 1000 })]);
  await Promise.race([deleting, new Promise(resolve => setTimeout(resolve, 30))]);
  resume.resolve(); await exported; await deleting;
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines.filter(row => row.type === 'chat').length, 2);
  assert.equal(lines.at(-1).chats, 2);
  assert.equal((await store.analyze(session)).chats, 1);
});

test('corrected automatic origins refresh viewer offsets and warm/cold analysis bins without rewriting originals',async t=>{
  const {root,engine,store}=fixture(t);engine.stop();
  const session=engine.start('origin',0,100000,{automatic:true});
  engine.ingest({platform:'chzzk',id:'one',userId:'one',text:'hello',timestamp:140000},140000);
  engine.sampleViewers([{platform:'chzzk',live:true,viewers:2}],160000);
  assert.equal((await store.rebuild(session)).analysis.bins[0].minute,0);
  assert.equal((await store.basicSummary(session)).viewers[0].at,60000);
  const files=fs.readdirSync(path.join(root,session.id)).filter(name=>/^\d{12}\.enc$/.test(name));
  const hashes=()=>files.map(name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,session.id,name))).digest('hex'));
  const before=hashes();
  engine.attachSources([{platform:'youtube',channelId:'b',key:'youtube:b:live',broadcastId:'live',live:true,startedAt:50000}]);
  assert.equal(session.startedAt,50000);
  assert.equal((await store.basicSummary(session)).viewers[0].at,110000);
  assert.equal((await store.query(session,{kind:'chat'})).events[0].at,90000);
  let rebuilt=await store.rebuild(session);
  assert.equal(rebuilt.analysis.chats,1);assert.equal(rebuilt.analysis.bins[0].minute,1);
  await store.cancelAnalysis();rebuilt=await store.rebuild(session);
  assert.equal(rebuilt.analysis.chats,1);assert.equal(rebuilt.analysis.bins[0].minute,1);
  assert.equal((await store.exportSnapshot(session)).summary.bins[0].minute,1);
  assert.deepEqual(hashes(),before,'time-origin correction changes derived indexes, not encrypted originals');
});

test("analysis worker rereads a same-size encrypted tail instead of retaining its old totals", async t => {
  const { root, store, engine } = fixture(t);
  const { encode } = require("../electron/capture-codec.cjs");
  const session = engine.stop();
  const event = { seq: 1, type: "chat", id: "first", platform: "chzzk", text: "old", timestamp: session.startedAt };
  const first = { schemaVersion: 2, startedAt: session.startedAt, events: [{ ...event }] };
  const next = { ...first, events: [event, { ...event, seq: 2, id: "second", text: "new", timestamp: session.startedAt + 1 }] };
  first.events[0].text += "x".repeat(Buffer.byteLength(JSON.stringify(next)) - Buffer.byteLength(JSON.stringify(first)));
  const folder = path.join(root, session.id);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "000000000001.enc");
  fs.writeFileSync(file, encode(first, store.key));
  assert.equal((await store.analyze(session)).chats, 1);
  const size = fs.statSync(file).size;
  fs.writeFileSync(file, encode(next, store.key));
  assert.equal(fs.statSync(file).size, size);
  assert.equal((await store.analyze(session)).chats, 2);
  assert.equal((await store.exportSnapshot(session)).seq, 2);
});

test("future-dated events excluded from originals cannot move votes or poison a later valid choice", async t => {
  const { engine, store } = fixture(t);
  engine.stop();
  const session = engine.start("future events", 0, 1000);
  engine.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1000);
  engine.audience.startDonation({ question: "D", options: ["A", "B"], platforms: ["chzzk"], chatPrefix: "!투표", currency: "KRW", minimumMicros: 1000000, plural: false }, 1000);
  for (const kind of ["chat", "donation"]) {
    const message = { platform: "chzzk", kind, userId: kind, text: "!투표1", amountMicros: 1000000, currency: "KRW" };
    engine.ingest({ ...message, id: kind + "-first", timestamp: 1100 }, 1100);
    engine.ingest({ ...message, id: kind + "-future", text: "!투표2", timestamp: 132000 }, 1200);
    engine.ingest({ ...message, id: kind + "-last", timestamp: 1300 }, 1300);
  }
  await store.flush(session);
  assert.deepEqual(engine.poll.counts, [1, 0]);
  assert.deepEqual(engine.audience.donationPoll.counts, [1, 0]);
  const rows = await store.queryAll([session]);
  assert.equal(rows.events.length, 4);
  assert.ok(rows.events.every(row => !row.sourceMessageId.endsWith("-future")));
});

test("reading an interrupted deletion publishes the recovered durable totals to the main process", async t => {
  const { root, storage, store, engine } = fixture(t);
  const { TimelineStore } = require("./timeline-resources.cjs");
  const { configure } = require("../electron/capture-codec.cjs");
  engine.stop();
  const start = new Date(2026, 9, 1, 12).getTime();
  const session = engine.start("two days", 0, start);
  for (const [index, timestamp] of [start, start + 86400000].entries())
    engine.ingest({ platform: "chzzk", userId: "viewer", id: "day-" + index, text: "keep", timestamp }, timestamp);
  engine.stop(start + 86400001);
  await store.flush(session);
  await store.shutdown();
  const interrupted = configure(new TimelineStore(root, storage), store.key);
  interrupted.finishDeletion = () => { throw Error("crash before summary update"); };
  const date = interrupted.dayOf({ timestamp: start });
  await assert.rejects(interrupted.deleteDates([session], [date]), /crash/);
  const notifications = [];
  const restored = new CaptureStore(root, storage, { onCounts: counts => notifications.push(counts) });
  try {
    assert.equal((await restored.queryAll([session])).events.length, 1);
    assert.equal(notifications.at(-1).chats, 1);
    assert.equal(notifications.at(-1).id, session.id);
  } finally { await restored.shutdown(); }
});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),"capture-store-proof-")),key=crypto.randomBytes(32),storage={isEncryptionAvailable:()=>true,encryptString(text){const iv=crypto.randomBytes(12),c=crypto.createCipheriv("aes-256-gcm",key,iv),data=Buffer.concat([c.update(text),c.final()]);return Buffer.concat([iv,c.getAuthTag(),data]);},decryptString(data){const c=crypto.createDecipheriv("aes-256-gcm",key,data.subarray(0,12));c.setAuthTag(data.subarray(12,28));return Buffer.concat([c.update(data.subarray(28)),c.final()]).toString();}};const store=new CaptureStore(root,storage,{maxPendingBytes:128*1024*1024});t.after(async()=>{await store.shutdown();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+"capture-store-proof-"));require('./timeline-resources.cjs').closeUnder(resolved);fs.rmSync(resolved,{recursive:true,force:true});});const engine=new Engine({}, {journal:store});engine.start("worker");return{root,storage,store,engine};}

for(const method of ['basicSummary','summary'])test('legacy viewer checkpoint in '+method+' rebuilds in the actual worker without duplicating actors or losing source IDs',async t=>{
  const {root,storage,store,engine}=fixture(t),session=engine.current;
  const message={platform:'chzzk',userId:'fixture-viewer',name:'Fixture',id:'fixture-chat-1',text:'original chat',timestamp:session.startedAt+1};
  engine.ingest(message);engine.ingest({...message,id:'fixture-chat-2'});
  engine.ingest({...message,id:'fixture-gift',kind:'donation',amountMicros:1000000,currency:'KRW'});
  for(let i=0;i<10001;i++)engine.sampleViewers([{platform:'chzzk',live:true,viewers:i===0?777:7}],session.startedAt+i);
  await store.flush(session);await store.summary(session);const savedEngine=engine.persisted();await store.shutdown();
  const {encode,decode}=require('../electron/capture-codec.cjs'),{DatabaseSync}=require('node:sqlite');
  const truncate=value=>{value.analysis.version=2;value.analysis.viewers=value.analysis.viewers.slice(-10000);value.analysis.limited=true;return value;};
  const folder=path.join(root,session.id),file=path.join(folder,'summary.enc');
  fs.writeFileSync(file,encode(truncate(decode(fs.readFileSync(file),store.key)),store.key));
  for(const name of ['participants.sqlite','analysis-participants.sqlite']){
    const db=new DatabaseSync(path.join(folder,name));try{const row=db.prepare("SELECT data FROM meta WHERE key='stats'").get();assert.ok(row);db.prepare("UPDATE meta SET data=? WHERE key='stats'").run(encode(truncate(decode(Buffer.from(row.data),store.key)),store.key));}finally{db.close();}
  }
  const reopened=new CaptureStore(root,storage);try{
    const stats=await reopened[method](session);assert.equal(stats.viewers.length,10001);assert.equal(stats.viewers[0].sources[0].count,777);
    assert.equal(stats.chats,2);assert.equal(stats.donations,1);assert.equal(stats.uniqueParticipants,1);assert.equal(stats.participants[0].chats,2);
    assert.equal(stats.money.KRW,1000000);assert.equal(stats.limited,false);
    const resumed=new Engine(savedEngine,{journal:reopened});resumed.ingest(message);await reopened.flush(resumed.current);
    const after=await reopened[method](resumed.current);assert.equal(after.chats,2);assert.equal(after.viewers.length,10001);
  }finally{await reopened.shutdown();}
});
test("lazy capture worker keeps encrypted records, exact large participants and disk-backed source-ID dedup after cache eviction",async t=>{
  const {root,store,engine}=fixture(t);assert.equal(store.worker,undefined);
  for(let first=0;first<62000;first+=10000){for(let i=first;i<Math.min(62000,first+10000);i++)engine.ingest({platform:"chzzk",id:"message"+i,userId:"person"+i,name:"PRIVATE_NAME_"+i,text:"private_chat_"+i,timestamp:Date.now()});await store.flush(engine.current);}
  assert.equal(store.state(engine.current.id).analysis.participants.size,62000);const before=store.state(engine.current.id).analysis.chats;
  engine.ingest({platform:"chzzk",id:"repeat-person",userId:"person50000",name:"PRIVATE_NAME_50000",text:"repeat",timestamp:Date.now()});engine.ingest({platform:"chzzk",id:"message0",userId:"person0",name:"PRIVATE_NAME_0",text:"duplicate old",timestamp:Date.now()});await store.flush(engine.current);
  assert.equal(store.state(engine.current.id).analysis.participants.size,62000);assert.equal(store.state(engine.current.id).analysis.chats,before+1);assert.equal(store.status(engine.current).pending,0);
  for(const file of fs.readdirSync(path.join(root,engine.current.id)).filter(n=>/\.enc$|sqlite/.test(n))){const data=fs.readFileSync(path.join(root,engine.current.id,file));assert.equal(data.includes(Buffer.from("PRIVATE_NAME_")),false);assert.equal(data.includes(Buffer.from("private_chat_")),false);}
});
test("live JSONL export uses the analysis watermark even when chat arrives before event streaming", async t => {
  const { root, store, engine } = fixture(t);
  const { exportTimeline } = require("../electron/timeline-export.cjs");
  const send = id => engine.ingest({ id, userId: id, text: id, platform: "chzzk" });
  send("first");
  const snapshot = store.exportSnapshot.bind(store);
  store.exportSnapshot = async session => {
    const result = await snapshot(session);
    send("second");
    engine.mark("later marker");
    return result;
  };
  const file = path.join(root, "snapshot.jsonl");
  await exportTimeline(store, engine.current, file);
  const rows = fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual(rows.filter(row => row.type === "chat").map(row => row.text), ["first"]);
  assert.equal(rows.at(-1).chats, 1);
  assert.equal(rows.at(-1).uniqueParticipants, 1);
  assert.deepEqual(rows.find(row => row.type === "markers").markers, []);
  assert.equal((await store.summary(engine.current)).chats, 2);
});
test("AI date and platform scopes, optional public IDs, and marker excerpts follow the retained archive", async t => {
  const { root, store, engine } = fixture(t);
  const { buildAiContext } = require("../electron/ai-context.cjs");
  const { exportTimeline } = require("../electron/timeline-export.cjs");
  const { resolveSessionMarkers } = require("../electron/marker-samples.cjs");
  const first = new Date(2026, 10, 15, 12).getTime(), day = 86400000;
  engine.stop();
  const session = engine.start("three days", 0, first);
  const send = (platform, id, text, at) => engine.ingest({ platform, userId: id, name: id, id: text, text, timestamp: at }, at);
  for (let i = 0; i < 16; i++) send("twitch","viewer"+i%5,"twitch-example-"+i,first+i*100);
  send("chzzk","returning","first",first+5000);
  await store.flush(session);
  send("chzzk","returning","second",first+day);
  await store.flush(session);
  send("chzzk","returning","third",first+day*2);
  engine.mark("manual", "manual", null, first+day*2);
  engine.stop(first+day*2+1000);
  await store.flush(session);
  const request = (scope, includeIdentity = false) => buildAiContext({
    store, sessions:[session], scope, request:"test", includeIdentity,
  });
  const secondDate = store.dayOf({timestamp:first+day});
  const from = await request({dateFrom:secondDate}, true);
  assert.deepEqual(from.sample.map(r=>r.text),["second","third"]);
  assert.deepEqual(from.sample.map(r=>r.platformUserId),["returning","returning"]);
  assert.equal((await request({dateTo:secondDate})).preview.totalEvents,18);
  const single = await request({dateFrom:secondDate,dateTo:secondDate});
  assert.deepEqual(single.sample.map(r=>r.text),["second"]);
  assert.equal(Object.hasOwn(single.sample[0],"platformUserId"),false);
  const chzzk = await request({platform:"chzzk"});
  assert.equal(chzzk.preview.totalEvents,3);
  assert.equal(chzzk.prompt.user.includes("twitch-example-"),false);
  assert.deepEqual(chzzk.stats.markers.map(m=>m.kind),["manual"]);
  const twitch = await request({platform:"twitch"});
  assert.equal(twitch.stats.markers[0].evidence.samples.length,3);
  assert.equal(JSON.stringify(session.markers).includes("twitch-example-"),false);
  const markers = await resolveSessionMarkers(store,session);
  assert.deepEqual(markers[0].evidence.samples,[10,11,12,13,14].map(n=>"twitch-example-"+n));
  const legacy = new Engine({sessions:[{...session,markers:structuredClone(markers)}]}).sessions[0];
  assert.equal(JSON.stringify(legacy.markers).includes("twitch-example-"),false);
  assert.deepEqual((await resolveSessionMarkers(store,legacy))[0].evidence.samples,markers[0].evidence.samples);
  const dates = [store.dayOf({timestamp:first})], preview = await store.catalog([session],null,dates);
  await store.deleteDates([session],dates,{token:preview.token});
  for (const archived of [session,legacy]) {
    const safe = await resolveSessionMarkers(store,archived);
    assert.deepEqual(safe[0].evidence.samples,[]);
    assert.equal(safe[1].label,"manual");
    assert.equal(engine.summary({...archived,markers:safe}).includes("twitch-example-"),false);
    const file=path.join(root,"after-delete.jsonl");
    await exportTimeline(store,archived,file);
    assert.equal(fs.readFileSync(file,"utf8").includes("twitch-example-"),false);
  }
  assert.equal((await request({})).prompt.user.includes("twitch-example-"),false);
});

test("removing yesterday's chats also removes their excerpts from today's mixed-platform midnight marker", async t => {
  const { store, engine } = fixture(t);
  const { resolveSessionMarkers } = require("../electron/marker-samples.cjs");
  const { buildAiContext } = require("../electron/ai-context.cjs");
  engine.stop();
  const midnight = new Date(2026,10,16).getTime(), start = midnight-1300;
  const session = engine.start("midnight",0,start);
  for (let i=0;i<15;i++) {
    const at = start+i*100, platform = i<13 ? "twitch" : "chzzk";
    engine.ingest({platform,id:"m"+i,userId:"person"+i%5,text:"message-"+i,timestamp:at},at);
  }
  engine.stop(midnight+500);
  await store.flush(session);
  const before = await resolveSessionMarkers(store,session);
  assert.deepEqual(before[0].evidence.samples,["message-10","message-11","message-12","message-13","message-14"]);
  const legacy = new Engine({sessions:[{...session,markers:structuredClone(before)}]}).sessions[0];
  const scope = {platform:"chzzk"};
  const scoped = await buildAiContext({store,sessions:[session],scope,request:"test"});
  assert.deepEqual(scoped.stats.markers,[]);
  assert.deepEqual(scoped.sample.map(e=>e.text),["message-13","message-14"]);
  const dates=[store.dayOf({timestamp:start})], preview=await store.catalog([session],null,dates);
  await store.deleteDates([session],dates,{token:preview.token});
  for (const version of [session,legacy])
    assert.deepEqual((await resolveSessionMarkers(store,version))[0].evidence.samples,["message-13","message-14"]);
});

test('marker exports can read an earlier intact quote across a corrupt newer day without concealing an unreadable reference',async t=>{
  const {store,engine}=fixture(t),session=engine.current,start=session.startedAt;
  for(const [id,offset]of [['intact',1000],['damaged',86401000]]){store.appendBatch(session,[{type:'chat',id,participantKey:'v',platform:'chzzk',text:id+' quote',timestamp:start+offset}]);await store.flush(session);}
  engine.stop(start+86402000);
  const folder=path.join(store.directory,session.id),file=path.join(folder,fs.readdirSync(folder).filter(name=>/^\d{12}\.enc$/.test(name)).sort().at(-1));
  const bytes=fs.readFileSync(file);bytes[bytes.length-1]^=1;fs.writeFileSync(file,bytes);
  const {resolveSessionMarkers}=require('../electron/marker-samples.cjs');
  session.markers=[{kind:'auto',at:2000,evidence:{sampleIds:['intact']}}];
  assert.deepEqual((await resolveSessionMarkers(store,session))[0].evidence.samples,['intact quote']);
  session.markers=[{kind:'auto',at:86402000,evidence:{sampleIds:['damaged']}}];
  await assert.rejects(resolveSessionMarkers(store,session),/마커의 인용 원문/);
  assert.deepEqual(fs.readFileSync(file),bytes);
});

test("filtered deferred recording counts only matching chat, money and participants without running full analysis", async t => {
  const { store, engine } = fixture(t), session = engine.current;
  session.chatCaptureMode = "deferred";
  for (let i=0;i<4;i++) engine.ingest({platform:i<3?"chzzk":"twitch",id:"c"+i,userId:"u"+i,name:"u"+i,text:"hello"});
  engine.ingest({platform:"twitch",kind:"donation",currency:"USD",amountMicros:1e6,id:"tip",userId:"u3",name:"u3",text:"tip"});
  for (const [platform, count, tips] of [["chzzk",3,0],["twitch",1,1]]) {
    const stats = await store.basicSummary(session,{platform});
    assert.deepEqual([stats.chats,stats.uniqueParticipants,stats.participants.length,stats.donations],[count,count,count,tips]);
    assert.equal(stats.money.USD||0,tips*1e6);
    assert.deepEqual(stats.keywords,[]);
  }
  assert.equal((await store.basicSummary(session)).chats,4);
});
test("disk failure retains owned packets; recovery stores one message and restores a clean queue",async t=>{
  const {root,store,engine}=fixture(t);await store.warm(engine.current);const blocked=path.join(root,engine.current.id,"000000000001.enc.tmp");fs.mkdirSync(blocked);
  const message={platform:"chzzk",id:"recover",userId:"person",name:"Recovery",text:"save exactly once",timestamp:Date.now()};engine.ingest(message);assert.equal(await store.flush(engine.current),false);assert.ok(store.status(engine.current).pending>0);
  fs.rmdirSync(blocked);assert.equal(await store.flush(engine.current),true);engine.ingest(message);await store.flush(engine.current);assert.equal(store.state(engine.current.id).analysis.chats,1);assert.equal(store.status(engine.current).pending,0);
  const result=await store.queryAll([engine.current],{text:"save exactly once",limit:100});assert.equal(result.events.length,1);
});
test("unexpected writer exit replays unacknowledged owner packets and remains queryable",async t=>{
  const {store,engine}=fixture(t);await store.warm(engine.current);
  for(let i=0;i<1000;i++)engine.ingest({platform:"chzzk",id:"restart"+i,userId:"u"+(i%10),text:"recover packet",timestamp:Date.now()});
  store.sendPending();await store.worker.terminate();await new Promise(resolve=>setTimeout(resolve,250));await store.flush(engine.current);
  assert.equal(store.state(engine.current.id).analysis.chats,1000);assert.equal(store.status(engine.current).pending,0);
});
test("writer exit before its ready handshake preserves unsent owned packets",async t=>{
  const {store,engine}=fixture(t);engine.ingest({platform:"chzzk",id:"before-ready",userId:"u",text:"preserve handshake",timestamp:Date.now()});store.sendPending();await store.worker.terminate();await new Promise(resolve=>setTimeout(resolve,250));await store.flush(engine.current);assert.equal(store.state(engine.current.id).analysis.chats,1);assert.equal(store.pending.size,0);
});

test("pending counters cover mixed sessions, rejected admission, acknowledgements and clear", async t => {
  const { store, engine } = fixture(t), first = engine.current, second = { id: crypto.randomUUID(), startedAt: Date.now() };
  const event = id => ({ type: "chat", platform: "chzzk", id, text: "pending counter", timestamp: Date.now() });
  store.appendBatch(first, [event("first-a"), event("first-b")]); store.append(second, event("second"));
  const packetId = store.pending.keys().next().value;
  assert.equal(store.status().pending, 3); assert.equal(store.status(first).pending, 2); assert.equal(store.status(second).pending, 1);
  const limit = store.maxPendingBytes; store.maxPendingBytes = store.pendingBytes;
  assert.throws(() => store.append(first, event("rejected")), /대기량/);
  assert.equal(store.status().pending, 3); store.maxPendingBytes = limit;
  await store.flush(first); await store.flush(second);
  assert.equal(store.status().pending, 0); assert.equal(store.pendingCounts.size, 0);
  store.worker.emit("message", { type: "ack", id: packetId });
  assert.equal(store.status().pending, 0, "duplicate acknowledgement cannot subtract pending work twice");
  await store.clear(); assert.equal(store.status(first).pending, 0); assert.equal(store.pendingEvents, 0);
});
test("deleting an earlier day preserves searchable chats, unique sequence numbers and legacy analysis", async t => {
  const { store, engine } = fixture(t);
  const first = engine.current.startedAt + 1000, second = first + 86400000;
  for (const timestamp of [first, second])
    engine.ingest({ platform: "chzzk", userId: "v", name: "SkyReader", id: String(timestamp), text: "hello", timestamp }, timestamp);
  const session = engine.stop(second + 1000);
  await store.flush(session);
  await store.deleteDates([session], [store.dayOf({timestamp:first})], {});
  assert.equal(store.state(session.id).analysis.chats, 1);
  const events = [];
  for await (const event of store.events(session)) events.push(event);
  assert.deepEqual(events.map(e => e.type), ["participant", "chat"]);
  assert.ok(events[0].seq < events[1].seq);
  const filters = { text: "skyREADER" };
  assert.equal((await store.queryAll([session], filters)).events.length, 1);
  assert.equal((await store.analyze(session, filters)).chats, 1);
  assert.equal((await store.summary(session)).chats, 1);
  await store.cancelAnalysis();
  const folder = store.reader.folder(session.id), file = path.join(folder, fs.readdirSync(folder).find(n => /^\d{12}\.enc$/.test(n)));
  const batch = store.reader.decode(file);
  batch.events[0].seq = batch.events[1].seq;
  store.reader.atomic(file, batch);
  const db = new (require("node:sqlite").DatabaseSync)(path.join(folder, "analysis-participants.sqlite"));
  db.exec("PRAGMA user_version=0"); db.close();
  assert.equal((await store.rebuild(session)).analysis.chats, 1);
});

test("commentless YouTube Super Chats survive decoding and contribute their full amount to the archive", async t => {
  const { store, engine } = fixture(t);
  const { youtubeMessage } = require("../electron/platforms.cjs");
  const timestamp = engine.current.startedAt + 1000;
  for (const [i, comment] of [undefined, "", "thanks"].entries()) {
    const superChatDetails = { amountMicros: "1000000000", currency: "KRW" };
    if (comment !== undefined) superChatDetails.userComment = comment;
    const event = youtubeMessage({
      id: "super-" + i, authorDetails: { channelId: "supporter" },
      snippet: { type: "superChatEvent", publishedAt: new Date(timestamp).toISOString(), superChatDetails },
    });
    assert.equal(event.text, comment ?? "");
    engine.ingest(event, timestamp);
  }
  const totals = await store.summary(engine.stop(timestamp + 1000));
  assert.equal(totals.donations, 3);
  assert.equal(totals.money.KRW, 3000000000);
  assert.equal(totals.chats, 0);
});

test("late chats and profile updates preserve message-time participant bounds and latest identity", async t => {
  const { store, engine, root, storage } = fixture(t);
  const start = engine.current.startedAt;
  const messages = [[2000,"New",true],[1000,"Old",false],[500,"Old",false],[3000,"New",true]];
  for (const [offset,name,subscriber] of messages) {
    engine.ingest({ platform: "chzzk", userId: "viewer", id: String(offset), name, subscriber,
      roles: subscriber ? ["moderator"] : [], text: "hello", timestamp: start + offset }, start + 5000);
    if (offset === 500) {
      const { participants: [p] } = await store.summary(engine.current);
      assert.deepEqual([p.firstSeenAt, p.lastSeenAt, p.displayName, p.subscriber], [start + 500, start + 2000, "New", true]);
    }
  }
  const session = engine.stop(start + 6000);
  for (const stats of [await store.basicSummary(session), await store.summary(session), await store.analyze(session, { text: "hello" })]) {
    const [p] = stats.participants;
    assert.deepEqual([p.firstSeenAt, p.lastSeenAt], [start + 500, start + 3000]);
    assert.deepEqual([p.displayName, p.subscriber, p.roles, p.nameChanges, p.chats], ["New", true, ["moderator"], 1, 4]);
  }
  await store.shutdown();
  for (const file of ["participants.sqlite", "analysis-participants.sqlite"]) {
    const db = new (require("node:sqlite").DatabaseSync)(path.join(root, session.id, file));
    db.exec("DELETE FROM actors; PRAGMA user_version=1");
    db.close();
  }
  const reopened = new CaptureStore(root, storage);
  try {
    for (const stats of [await reopened.basicSummary(session), await reopened.summary(session)]) {
      const [p] = stats.participants;
      assert.deepEqual([p.displayName, p.chats, p.firstSeenAt, p.lastSeenAt], ["New", 4, start + 500, start + 3000]);
    }
  } finally { await reopened.shutdown(); }
});
