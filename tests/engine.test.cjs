const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Engine, timecode } = require("../electron/engine.cjs");

test('recording titles and marker notes have visible defaults for whitespace-only input',()=>{
  for(const blank of ['',undefined,'   ','\t\r\n','\u00a0\u3000']){
    const engine=new Engine(),session=engine.start(blank,0,1000),marker=engine.mark(blank,'manual',null,1100);
    assert.equal(session.title,'새 방송');assert.equal(marker.label,'하이라이트');assert.match(engine.summary(session),/새 방송/);assert.match(engine.summary(session),/하이라이트/);
  }
});

test('recording label normalization retains meaningful interior spacing in metadata and export',()=>{
  const engine=new Engine(),session=engine.start('  리허설  방송  ',0,1000),marker=engine.mark('  인트로  시작  ','manual',null,1100);
  assert.equal(session.title,'리허설  방송');assert.equal(marker.label,'인트로  시작');assert.ok(engine.summary(session).includes('리허설  방송'));assert.ok(engine.summary(session).includes('인트로  시작'));
});

test('a prepared recording stop leaves live state untouched and matches the committed metadata',()=>{
  const e=new Engine();const current=e.start('durable stop',0,1000);e.mark('marker','manual',null,1200);e.createPoll('continues',['A','B'],'chat',['chzzk'],'!',null,1300);
  const prepared=e.prepareStop(2000);assert.equal(e.current.id,current.id);assert.equal(e.current.endedAt,undefined);assert.equal(e.sessions.length,0);
  e.stop(2000);assert.deepEqual(e.persisted(),prepared);assert.equal(e.poll.active,true);
});

test('uncommitted installation metadata blocks new originals without creating a recording',()=>{
  const journal={ensureMetadata(){throw Error('metadata unavailable');}},e=new Engine({}, {journal});
  assert.throws(()=>e.start('not committed'),/metadata unavailable/);assert.equal(e.current,null);assert.equal(e.sessions.length,0);
});

test('a failed poll close checkpoint leaves the poll active and retries the same final tally',()=>{
  const e=new Engine(),poll=e.createPoll('Q',['A','B'],'native',['youtube'],'!');poll.youtubeId='poll';let locked=true;
  e.journal={commitPollEnd(){if(locked)throw Error('checkpoint locked');}};
  const final={id:'poll',snippet:{pollDetails:{metadata:{status:'closed',options:[{tally:'4'},{tally:'1'}]}}}};
  assert.throws(()=>e.updateYoutubePoll(final),/checkpoint locked/);assert.equal(e.poll.active,true);assert.equal(e.poll.youtubeTallyFinal===true,false);assert.equal(e.pollResults.length,0);
  locked=false;e.updateYoutubePoll(final);assert.equal(e.poll.active,false);assert.deepEqual(e.poll.youtubeCounts,[4,1]);assert.equal(e.pollResults.length,1);
});

test('late archived final tallies survive a failed checkpoint without affecting the new poll',()=>{
  const e=new Engine(),old=e.createPoll('old',['A','B'],'native',['youtube'],'!');old.youtubeId='old-native';e.endPoll(1000);
  const current=e.createPoll('new',['C','D'],'chat',['chzzk'],'!',null,2000);let locked=true;
  e.journal={commitPollEnd(){if(locked)throw Error('archive locked');}};
  const final={id:'old-native',snippet:{pollDetails:{status:'closed',metadata:{options:[{tally:'7'},{tally:'3'}]}}}};
  assert.throws(()=>e.updateYoutubePoll(final,3000),/archive locked/);assert.equal(e.poll.id,current.id);assert.equal(e.poll.active,true);assert.equal(e.pollResults[0].youtubeTallyFinal===true,false);
  locked=false;e.retryPendingPollFinals(4000);assert.deepEqual(e.pollResults[0].youtubeCounts,[7,3]);assert.equal(e.pollResults[0].youtubeTallyFinal,true);assert.equal(e.poll.id,current.id);
});

test('the poll checkpoint precedes the visible end and exactly matches the committed archive and owner',()=>{
  const e=new Engine();e.start('owner',0,1000);const poll=e.createPoll('Q',['A','B'],'native',['youtube'],'!',null,1100);poll.youtubeId='native';let checkpoint;
  e.journal={commitPollEnd(value){assert.equal(e.poll.active,true);assert.equal(e.pollResults.length,0);checkpoint=structuredClone(value);}};
  e.updateYoutubePoll({id:'native',snippet:{pollDetails:{status:'closed',metadata:{options:[{tally:'4'},{tally:'1'}]}}}},2000);
  assert.deepEqual(e.persisted(),checkpoint);assert.equal(e.current.polls[0].recordingId,e.current.id);
});

test('donation end checkpoints preserve the active round on failure and match the successful archive',()=>{
  const e=new Engine();const poll=e.audience.startDonation({question:'Q',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:false},1000);let locked=true,checkpoint;
  e.journal={commitPollEnd(value){if(locked)throw Error('donation locked');checkpoint=structuredClone(value);}};
  assert.throws(()=>e.audience.stopDonation(2000),/donation locked/);assert.equal(e.audience.donationPoll.active,true);assert.equal(e.pollResults.length,0);
  locked=false;e.audience.stopDonation(2000);assert.equal(e.audience.donationPoll.active,false);assert.deepEqual(e.persisted(),checkpoint);
});

test('result hiding belongs to a poll and survives snapshots, archives and restoration',()=>{
  const e=new Engine();const poll=e.createPoll('hidden',['A','B'],'chat',['chzzk'],'!',null,1000);
  e.ingest({id:'one',platform:'chzzk',userId:'u',text:'!1',timestamp:1100},1100);
  e.setPollResultsHidden({kind:'poll',id:poll.id,hidden:true});e.endPoll(1200);
  const restored=new Engine(JSON.parse(JSON.stringify(e.persisted())));
  assert.equal(restored.snapshot().poll.resultsHidden,true);assert.equal(restored.listPollResults().items[0].resultsHidden,true);
  assert.deepEqual(restored.poll.counts,[1,0]);
  const next=restored.createPoll('new',['C','D'],'chat',['chzzk'],'!',null,1300);
  assert.equal(next.resultsHidden===true,false);
  restored.setPollResultsHidden({kind:'poll',id:poll.id,hidden:false});
  assert.equal(restored.poll.id,next.id);assert.equal(restored.listPollResults().items.find(row=>row.id===poll.id).resultsHidden,false);
  assert.throws(()=>restored.setPollResultsHidden({kind:'poll',id:'missing',hidden:true}),/투표/);
});

test('stopping demo ends only demo rounds, preserves their results and leaves real rounds active',()=>{
  const raffle={title:'test',platforms:['demo'],entryMode:'any',keyword:'!',subscribersOnly:false,excludeWinners:false,timerSeconds:null};
  const donation={question:'paid',options:['A','B'],platforms:['demo'],chatPrefix:'!',currency:'KRW',minimumMicros:1e9,plural:false,timerSeconds:null};
  const e=new Engine();e.createPoll('test',['A','B'],'demo',['demo'],'!',null,1000);e.audience.startRaffle(raffle,1000);e.audience.startDonation(donation,1000);
  e.ingest({id:'demo-chat',platform:'demo',userId:'u',name:'test',text:'!1',timestamp:1100},1100);
  e.ingest({id:'demo-paid',platform:'demo',userId:'u',text:'!2',kind:'donation',amountMicros:1e9,currency:'KRW',timestamp:1101},1101);
  assert.equal(e.endDemo(1200),true);assert.equal(e.poll.active,false);assert.equal(e.audience.raffle.active,false);assert.equal(e.audience.donationPoll.active,false);
  assert.deepEqual(e.poll.counts,[1,0]);assert.deepEqual(e.audience.donationPoll.counts,[0,1]);assert.equal(e.listPollResults().total,2);assert.equal(e.endDemo(1300),false);
  const real=new Engine();real.createPoll('real',['A','B'],'chat',['chzzk'],'!',null,1000);real.audience.startRaffle({...raffle,platforms:['chzzk']},1000);real.audience.startDonation({...donation,platforms:['chzzk']},1000);
  assert.equal(real.endDemo(1200),false);assert.ok(real.poll.active&&real.audience.raffle.active&&real.audience.donationPoll.active);
});

test('an earlier confirmed source rebases automatic markers while keeping acquisition and manual offsets',()=>{
  for(const automatic of [true,false]){
    const e=new Engine();e.start('방송',0,700000,{automatic,startedAt:400000});
    e.attachSources([{platform:'chzzk',channelId:'a',key:'chzzk:a:one',broadcastId:'one',live:true,startedAt:400000}]);
    const marker=e.mark('표시','auto',{sourceAt:299000},700000);
    e.attachSources([{platform:'youtube',channelId:'b',key:'youtube:b:two',broadcastId:'two',live:true,startedAt:100000}]);
    assert.equal(e.current.startedAt,automatic?100000:400000);
    assert.equal(marker.at,automatic?600000:300000);
    assert.equal(marker.timecode,automatic?'00:10:00':'00:05:00');
    assert.equal(marker.evidence.sourceAt,automatic?599000:299000);
    assert.equal(e.mark('새 표시','manual',null,700000).timecode,automatic?'00:10:00':'00:05:00');
    assert.equal(e.current.captureStartedAt,700000);
  }
});

test("fractional commands cannot change an existing whole-number vote", () => {
  const engine = new Engine();
  engine.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1000);
  const message = { platform: "chzzk", userId: "viewer", text: "!투표2" };
  engine.ingest(message, 1100);
  for (const text of ["!투표1.5", "!투표1.0", "!투표1,000", "!투표12.5"])
    engine.ingest({ ...message, text }, 1200);
  assert.deepEqual(engine.poll.counts, [0, 1]);
  engine.ingest({ ...message, text: "!투표1 바꿀게요" }, 1300);
  assert.deepEqual(engine.poll.counts, [1, 0]);
});

test("a final YouTube tally arriving before publish completion is retained and cannot be overwritten later", () => {
  const engine = new Engine();
  engine.start("recorded poll", 0, 500);
  const final = counts => ({ id: "remote-poll", snippet: { pollDetails: { status: "closed", metadata: { options: counts.map(tally => ({ tally: String(tally) })) } } } });
  engine.updateYoutubePoll(final([3, 1]), 1000);
  const poll = engine.preparePoll("Q", ["A", "B"], "native", ["youtube"], "!투표", null, 1100);
  poll.youtubeId = "remote-poll";
  engine.activatePoll(poll);
  engine.updateYoutubePoll({ id: poll.youtubeId, snippet: { pollDetails: { status: "active", metadata: { options: [{ tally: "0" }, { tally: "0" }] } } } }, 1200);
  assert.equal(poll.active, false);
  assert.deepEqual(poll.youtubeCounts, [3, 1]);
  engine.updateYoutubePoll(final([0, 9]), 1300);
  assert.deepEqual(poll.youtubeCounts, [3, 1]);
  engine.createPoll("next", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1400);
  engine.updateYoutubePoll(final([0, 12]), 1500);
  assert.deepEqual(poll.youtubeCounts, [3, 1]);
  assert.deepEqual(engine.current.polls[0].youtubeCounts, [3, 1]);
});

test("canonical Korean commands count once and invisible prefixes are rejected before a poll starts", () => {
  const engine = new Engine();
  engine.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1000);
  engine.ingest({ platform: "chzzk", userId: "viewer", text: "!투표1".normalize("NFD") }, 1100);
  assert.deepEqual(engine.poll.counts, [1, 0]);
  engine.endPoll(1200);
  for (const prefix of ["\u200b!", "!\u2060"])
    assert.throws(() => engine.createPoll("Q", ["A", "B"], "chat", ["chzzk"], prefix, null, 1300), /접두어/);
});

test("all participation tools apply the same timer boundary to future provider timestamps", () => {
  const engine = new Engine();
  engine.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", 1, 1000);
  engine.audience.startRaffle({ title: "R", entryMode: "any", keyword: "", platforms: ["chzzk"], subscribersOnly: false, excludeWinners: true, timerSeconds: 1 }, 1000);
  engine.audience.startDonation({ question: "D", options: ["A", "B"], platforms: ["chzzk"], chatPrefix: "!투표", currency: "KRW", minimumMicros: 1000000, plural: true, timerSeconds: 1 }, 1000);
  const chat = { platform: "chzzk", userId: "valid", id: "valid", text: "!투표1", timestamp: 1100 };
  engine.ingest(chat, 1100);
  engine.ingest({ ...chat, userId: "future", id: "future", text: "!투표2", timestamp: 2001 }, 1999);
  for (const row of [chat, { ...chat, userId: "future", id: "future", text: "!투표2", timestamp: 2001 }])
    engine.ingest({ ...row, kind: "donation", id: "paid-" + row.id, currency: "KRW", amountMicros: 1000000 }, row.id === "valid" ? 1100 : 1999);
  assert.deepEqual(engine.poll.counts, [1, 0]);
  assert.deepEqual(engine.audience.donationPoll.counts, [1, 0]);
  assert.equal(engine.audience.candidates.size, 1);
  engine.endPoll(2500);
  assert.equal(engine.poll.closedAt, 2000);
});
test("standalone voting survives a restart and recording boundaries without creating a timeline result", () => {
  const e = new Engine();
  e.createPoll("Q", ["A", "B"], "chat", ["youtube", "chzzk"], "!투표", 2, 1000);
  const vote = { platform: "youtube", userId: "one", id: "a", text: "!투표1" };
  e.ingest(vote, 1100);
  e.ingest({ ...vote, id: "b", text: "!투표2" }, 1200);
  e.ingest({ ...vote, id: "catchup" }, 1250, { historical: true });
  assert.deepEqual(e.poll.counts, [0, 1]);
  assert.equal(e.chatCount, 0);
  assert.equal(e.sessions.length, 0);
  const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
  restored.start("optional timeline", 0, 1300);
  restored.ingest(vote, 1400);
  restored.ingest({ ...vote, platform: "chzzk", timestamp: 1250 }, 1500);
  assert.deepEqual(restored.poll.counts, [1, 1], "late valid chat counts once across the recording boundary");
  assert.equal(restored.chatCount, 0);
  restored.stop(1600);
  restored.ingest({ ...vote, id: "c" }, 1700);
  restored.ingest({ ...vote, userId: "late", id: "d" }, 3000);
  restored.endPoll(3000);
  assert.deepEqual(restored.poll.counts, [2, 0]);
  assert.equal(restored.sessions[0].polls, undefined);
});
test("a poll that outlives its original recording archives there, including after legacy state restoration", () => {
  const e = new Engine();
  const original = e.start("original", 0, 1000);
  e.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1100);
  const saved = JSON.parse(JSON.stringify(e.persisted()));
  delete saved.poll.recordingId;
  const restored = new Engine(saved);
  restored.stop(1200);
  restored.start("unrelated", 0, 1400);
  restored.ingest({ platform: "chzzk", userId: "viewer", text: "!투표2" }, 1500);
  restored.endPoll(1600);
  assert.equal(restored.sessions[0].id, original.id);
  assert.deepEqual(restored.sessions[0].polls, [restored.poll]);
  assert.deepEqual(restored.poll.counts, [0, 1]);
  assert.equal(restored.current.polls, undefined);
});

test("actual v0.4.12 active poll restoration uses capture ownership across overlapping broadcast offsets", () => {
  const saved=structuredClone(require('./fixtures/poll-v0.4.12-recording-boundary.json').state);
  const restored=new Engine(saved);
  assert.equal(restored.poll.recordingId,'11111111-1111-4111-8111-111111111111');
  assert.deepEqual(restored.poll.counts,[1,1]);
  restored.endPoll(100400);
  assert.deepEqual(restored.sessions.find(row=>row.id==='11111111-1111-4111-8111-111111111111').polls,[restored.poll]);
  assert.equal(restored.current.polls,undefined);
  assert.equal(new Engine(structuredClone(restored.persisted())).poll.recordingId,'11111111-1111-4111-8111-111111111111');
});

test("legacy ownership preserves explicit owners and does not guess across capture gaps or ambiguous sessions", () => {
  const fixture=()=>structuredClone(require('./fixtures/poll-v0.4.12-recording-boundary.json').state);
  for(const owner of [null,'11111111-1111-4111-8111-111111111111']){
    const saved=fixture();saved.poll.recordingId=owner;
    assert.equal(new Engine(saved).poll.recordingId,owner);
  }
  const gap=fixture();gap.poll.openedAt=100250;
  assert.equal(new Engine(gap).poll.recordingId,null,'broadcast offset is not evidence of recording ownership');
  const ambiguous=fixture();ambiguous.current.captureStartedAt=100050;
  assert.equal(new Engine(ambiguous).poll.recordingId,null,'overlapping capture intervals have no unique owner');
  const missing=fixture();delete missing.poll.openedAt;
  assert.equal(new Engine(missing).poll.recordingId,null);
  const archived=fixture();archived.sessions[0].polls=[{...archived.poll,active:false}];archived.poll.active=false;delete archived.poll.openedAt;
  assert.equal(new Engine(archived).poll.recordingId,archived.sessions[0].id,'an existing archive association is authoritative');
  const old=fixture();delete old.current.captureStartedAt;delete old.sessions[0].captureStartedAt;old.current.startedAt=100300;old.sessions[0].startedAt=100000;
  assert.equal(new Engine(old).poll.recordingId,old.sessions[0].id,'older recordings without captureStartedAt retain interval support');
  const donation=fixture();donation.audience.donationPoll={...donation.poll,kind:'donation'};
  assert.equal(new Engine(donation).audience.donationPoll.recordingId,donation.sessions[0].id);
});

test("marker uses broadcast offset and can export after ending", () => {
  const e = new Engine();
  e.start("테스트", 60, 100000);
  const m = e.mark("성공", "manual", null, 105000);
  assert.equal(m.timecode, "00:01:05");
  e.stop(110000);
  assert.match(e.summary(), /00:01:05/);
  assert.equal(e.current, null);
  assert.equal(timecode(3600000), "01:00:00");
});
test("burst from multiple participants triggers once, one spammer does not", () => {
  const e = new Engine();
  e.start("burst", 0, 100000);
  for (let i = 0; i < 30; i++)
    e.ingest({ platform: "chzzk", userId: "spam", text: "ㅋㅋㅋ" }, 100000 + i);
  assert.equal(e.current.markers.length, 0);
  for (let i = 0; i < 20; i++)
    e.ingest(
      { platform: "chzzk", userId: `user${i}`, text: "ㅋㅋㅋ" },
      101000 + i,
    );
  assert.equal(e.current.markers.length, 1);
  assert.equal(e.current.markers[0].kind, "auto");
});
test("deduplicates YouTube delivery and retains one latest vote per platform account", () => {
  const e = new Engine();
  e.start("vote");
  e.createPoll("Q", ["A", "B"], "chat");
  const m = { platform: "youtube", id: "a", userId: "one", text: "!투표1" };
  e.ingest(m);
  e.ingest(m);
  e.ingest({ ...m, id: "b", text: "!투표2" });
  e.ingest({ platform: "chzzk", userId: "one", text: "!투표2" });
  assert.deepEqual(e.poll.counts, [0, 2]);
  assert.equal(e.chatCount, 3);
  e.endPoll();
  e.ingest({ platform: "chzzk", userId: "new", text: "!투표2" });
  assert.deepEqual(e.poll.counts, [0, 2]);
});
test("delayed chat from before the poll is recorded without casting a vote in the new poll", () => {
  const e = new Engine();
  e.start("recording", 0, 1000);
  e.createPoll("first", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1000);
  e.endPoll(1800);
  e.createPoll("second", ["A", "B"], "chat", ["chzzk"], "!투표", null, 2000);
  const message = { platform: "chzzk", userId: "viewer", text: "!투표2" };
  e.ingest({ ...message, timestamp: 1799 }, 2100);
  assert.equal(e.chatCount, 1);
  assert.deepEqual(e.poll.counts, [0, 0]);
  e.ingest({ ...message, timestamp: 2000 }, 2110);
  e.ingest({ ...message, userId: "other", text: "!투표1" }, 2120);
  assert.deepEqual(e.poll.counts, [1, 1]);
});

test("native YouTube poll counts never double count YouTube chat votes", () => {
  const e = new Engine();
  e.start("native");
  e.createPoll("Q", ["A", "B"], "native");
  e.poll.youtubeId = "poll";
  e.ingest({ platform: "youtube", userId: "yt", text: "!투표1" });
  e.ingest({ platform: "chzzk", userId: "ch", text: "!투표2" });
  e.updateYoutubePoll({
    id: "poll",
    snippet: {
      pollDetails: { metadata: { options: [{ tally: "4" }, { tally: "7" }] } },
    },
  });
  assert.deepEqual(e.poll.counts, [0, 1]);
  assert.deepEqual(e.poll.youtubeCounts, [4, 7]);
  e.updateYoutubePoll({
    id: "another",
    snippet: {
      pollDetails: {
        metadata: { options: [{ tally: "99" }, { tally: "99" }] },
      },
    },
  });
  assert.deepEqual(e.poll.youtubeCounts, [4, 7]);
});
test("timed number polls reject votes at the deadline and preserve it across restart", () => {
  const e = new Engine(); e.start("timer", 0, 1000);
  e.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", 90, 1000);
  assert.equal(e.poll.endsAt - e.poll.openedAt, 90000);
  e.ingest({ platform: "chzzk", userId: "early", text: "!투표1" }, 90999);
  const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
  assert.equal(restored.poll.endsAt, 91000);
  restored.ingest({ platform: "chzzk", userId: "late", text: "!투표2" }, 91000);
  restored.ingest({ platform: "chzzk", userId: "early", text: "!투표2" }, 92000);
  assert.deepEqual(restored.poll.counts, [1, 0]);
  restored.endPoll(restored.poll.endsAt);
  assert.equal(restored.poll.active, false);
  assert.equal(restored.poll.closedAt, 91000);
  assert.equal(restored.current.polls.length, 1);
  assert.deepEqual(restored.current.polls[0].counts, [1, 0]);
});

test("number poll timers are optional, validate duration before replacing results and allow manual early close", () => {
  const e = new Engine(); e.start("timer");
  const previous = e.createPoll("Q", ["A", "B"]);
  assert.equal(previous.endsAt, null); e.endPoll();
  for (const seconds of [0, -1, 1.5, 86401, NaN, "60"]) {
    assert.throws(() => e.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", seconds), /타이머/);
    assert.equal(e.poll, previous);
  }
  e.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", 86400, 1000);
  e.endPoll(2000);
  assert.equal(e.poll.closedAt, 2000);
  assert.equal(e.poll.endsAt, 86401000);
});

test("native polls retain live counts past the requested deadline and archive confirmed closure", () => {
  const e = new Engine(); e.start("native", 0, 1000);
  e.createPoll("Q", ["A", "B"], "native", ["youtube"], "!투표", 1, 1000);
  e.poll.youtubeId = "remote-poll";
  const result = (status, count) => ({ id: "remote-poll", snippet: { pollDetails: { metadata: { status, options: [{ tally: String(count) }, { tally: "0" }] } } } });
  e.updateYoutubePoll(result("active", 2), 1999);
  e.updateYoutubePoll(result("active", 20), 2000);
  assert.deepEqual(e.poll.youtubeCounts, [20, 0]);
  e.updateYoutubePoll(result("closed", 3), 2500);
  assert.equal(e.current.polls[0].closedAt, 2500, "platform-confirmed closure archives its confirmation time");
  e.endPoll(e.poll.endsAt);
  assert.equal(e.poll.closedAt, 2500,'a later local end cannot backdate an already confirmed native close');
  assert.deepEqual(e.current.polls[0].youtubeCounts, [3, 0]);
  assert.equal(e.current.polls[0].youtubeTallyFinal, true);
});

test("only a complete closed YouTube tally finalizes results even after a recording and restart", () => {
  const e = new Engine();
  e.start("first", 0, 1000);
  e.createPoll("Q", ["A", "B"], "native", ["chzzk", "youtube"], "!투표", null, 1000);
  e.poll.youtubeId = "remote";
  const update = (status, tallies) => ({
    id: "remote", snippet: { pollDetails: { status, metadata: { options: tallies.map(tally => ({ tally })) } } }
  });
  e.updateYoutubePoll(update("active", ["3", "1"]), 1500);
  e.updateYoutubePoll(update("closed", ["3", undefined]), 2000);
  assert.equal(e.poll.active, false);
  assert.ok(!e.poll.youtubeTallyFinal);
  e.stop(2100);
  const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
  restored.start("next", 0, 2200);
  restored.updateYoutubePoll(update("active", ["99", "1"]), 2500);
  assert.deepEqual(restored.poll.youtubeCounts, [3, 1]);
  restored.updateYoutubePoll(update("closed", ["0", "5"]), 3000);
  restored.updateYoutubePoll(update("active", ["0", "0"]), 3500);
  assert.equal(restored.poll.youtubeTallyFinal, true);
  assert.deepEqual(restored.poll.youtubeCounts, [0, 5]);
  assert.deepEqual(restored.sessions[0].polls, [restored.poll]);
  assert.equal(restored.poll.closedAt, 2000);
  assert.equal(restored.current.polls, undefined);
});

test("late closed YouTube tallies find the superseded poll in its original recording", () => {
  for (const newRecording of [false, true]) {
    const e = new Engine();
    e.start("first", 0, 1000);
    const original = e.createPoll("first", ["A", "B"], "native", ["youtube"], "!투표", null, 1000);
    original.youtubeId = "first-remote";
    const update = (status, tallies) => ({
      id: original.youtubeId, snippet: { pollDetails: { status, metadata: { options: tallies.map(tally => ({ tally })) } } }
    });
    e.updateYoutubePoll(update("active", ["3", "2"]), 1400);
    e.updateYoutubePoll(update("closed", ["3", undefined]), 1500);
    if (newRecording) { e.stop(1600); e.start("next", 0, 1700); }
    const current = e.createPoll("second", ["X", "Y"], "native", ["youtube", "chzzk"], "!투표", null, 2000);
    current.youtubeId = "second-remote";
    e.ingest({ platform: "chzzk", userId: "viewer", text: "!투표1" }, 2100);
    const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
    const history = newRecording ? restored.sessions[0] : restored.current;
    restored.updateYoutubePoll(update("active", ["4", "9"]), 2500);
    restored.updateYoutubePoll(update("closed", ["3", undefined]), 2600);
    assert.deepEqual(history.polls[0].youtubeCounts, [3, 2]);
    assert.ok(!history.polls[0].youtubeTallyFinal);
    for (let i = 0; i < 2; i++) restored.updateYoutubePoll(update("closed", ["3", "7"]), 3000 + i);
    assert.equal(history.polls.length, 1);
    assert.equal(history.polls[0].id, original.id);
    assert.equal(history.polls[0].closedAt, 1500);
    assert.equal(history.polls[0].youtubeTallyFinal, true);
    assert.deepEqual(history.polls[0].youtubeCounts, [3, 7]);
    assert.equal(restored.poll.id, current.id);
    assert.equal(restored.poll.active, true);
    assert.equal(restored.poll.youtubeCounts, null);
    assert.deepEqual(restored.poll.counts, [1, 0]);
  }
});

test("restored sessions preserve markers and voter deduplication", () => {
  const e = new Engine();
  e.start("persist");
  e.mark("marker");
  e.createPoll("Q", ["A", "B"]);
  e.ingest({ platform: "chzzk", userId: "one", text: "!투표1" });
  const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
  assert.equal(restored.current.markers.length, 1);
  assert.equal(restored.poll.active, true);
  restored.ingest({ platform: "chzzk", userId: "one", text: "!투표2" });
  assert.deepEqual(restored.poll.counts, [0, 1]);
  assert.equal(restored.voters.size, 1);
});
test("ignores chat before session start and invalid votes", () => {
  const e = new Engine();
  e.start("old", 0, 200000);
  e.createPoll("Q", ["A", "B"]);
  e.ingest(
    { platform: "youtube", userId: "old", text: "!투표1", timestamp: 100000 },
    200001,
  );
  for (const text of [
    "1",
    "!투표0",
    "!투표3",
    "오늘 !투표1",
    " !투표1",
    "!투표",
  ])
    e.ingest({ platform: "chzzk", userId: text, text }, 200002);
  assert.equal(e.chatCount, 6);
  assert.deepEqual(e.poll.counts, [0, 0]);
});
test("rejects invalid session and poll state transitions", () => {
  const e = new Engine();
  assert.throws(() => e.mark());
  assert.throws(() => e.stop());
  assert.throws(() => e.start("bad", NaN));
  e.start("valid");
  assert.throws(() => e.start("twice"));
  assert.throws(() => e.createPoll("Q", ["A", "A"]));
  e.createPoll("Q", ["A", "B"]);
  assert.throws(() => e.createPoll("Q2", ["C", "D"]));
});

test("YouTube-only poll excludes CHZZK votes but continues collecting chat reactions", () => {
  const e = new Engine();
  e.start("YouTube only");
  e.createPoll("Q", ["A", "B"], "native", ["youtube"]);
  e.poll.youtubeId = "native";
  e.ingest({ platform: "chzzk", userId: "ch", text: "!투표1" });
  e.ingest({ platform: "youtube", userId: "yt", text: "!투표2" });
  e.updateYoutubePoll({
    id: "native",
    snippet: {
      pollDetails: { metadata: { options: [{ tally: "3" }, { tally: "4" }] } },
    },
  });
  assert.deepEqual(e.poll.counts, [0, 0]);
  assert.deepEqual(e.poll.youtubeCounts, [3, 4]);
  assert.equal(e.chatCount, 2);
  assert.equal(e.voters.size, 0);
});
test("CHZZK-only poll ignores YouTube votes and retains its selection after restart", () => {
  const e = new Engine();
  e.start("CHZZK only");
  const selected = ["chzzk"];
  e.createPoll("Q", ["A", "B"], "chat", selected);
  selected.push("youtube");
  e.ingest({ platform: "youtube", userId: "one", text: "!투표1" });
  e.ingest({ platform: "chzzk", userId: "one", text: "!투표2" });
  const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
  restored.ingest({ platform: "youtube", userId: "two", text: "!투표1" });
  assert.deepEqual(restored.poll.platforms, ["chzzk"]);
  assert.deepEqual(restored.poll.counts, [0, 1]);
  assert.equal(e.chatCount, 2);
});
test("legacy saved polls preserve their original platform scope", () => {
  const e = new Engine();
  e.start("legacy");
  e.createPoll("Q", ["A", "B"], "native");
  const saved = JSON.parse(JSON.stringify(e.persisted()));
  delete saved.poll.platforms;
  delete saved.poll.chatPrefix;
  delete saved.poll.votePolicy;
  const restored = new Engine(saved);
  assert.deepEqual(restored.poll.platforms, ["chzzk", "youtube"]);
  restored.ingest({ platform: "chzzk", userId: "ch", text: "2" });
  restored.ingest({ platform: "chzzk", userId: "ch", text: "1" });
  assert.equal(restored.poll.chatPrefix, "");
  assert.equal(restored.poll.votePolicy, "first");
  assert.deepEqual(restored.poll.counts, [0, 1]);
});
test("invalid or empty platform selections never create a poll", () => {
  const e = new Engine();
  e.start("invalid");
  for (const selection of [
    [],
    ["other"],
    ["youtube", "youtube"],
    ["demo"],
    null,
  ]) {
    assert.throws(
      () => e.createPoll("Q", ["A", "B"], "native", selection),
      /플랫폼/,
    );
    assert.equal(e.poll, null);
  }
  assert.throws(
    () => e.createPoll("Q", ["A", "B"], "native", ["chzzk"]),
    /플랫폼/,
  );
});

test("reference commands accept optional spaces and trailing text and move the previous vote", () => {
  const e = new Engine();
  e.start("reference");
  e.createPoll("Q", ["A", "B"]);
  assert.equal(e.poll.chatPrefix, "!투표");
  assert.equal(e.poll.votePolicy, "latest");
  e.ingest({
    platform: "youtube",
    userId: "one",
    id: "a",
    text: "!투표1 좋다",
  });
  e.ingest({ platform: "youtube", userId: "one", id: "b", text: "!투표 2" });
  e.ingest({
    platform: "youtube",
    userId: "one",
    id: "a",
    text: "!투표1 좋다",
  });
  e.ingest({ platform: "youtube", userId: "one", id: "c", text: "!투표2" });
  e.ingest({ platform: "chzzk", userId: "one", text: "!투표01" });
  assert.deepEqual(e.poll.counts, [1, 1]);
  assert.equal(e.voters.size, 2);
  const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
  restored.ingest({ platform: "youtube", userId: "one", text: "!투표1" });
  restored.ingest({ platform: "youtube", userId: "one", text: "!투표99" });
  assert.deepEqual(restored.poll.counts, [2, 0]);
  assert.equal(restored.voters.size, 2);
  restored.endPoll();
  restored.ingest({ platform: "youtube", userId: "one", text: "!투표2" });
  assert.deepEqual(restored.poll.counts, [2, 0]);
});

test("custom prefixes are literal, persisted, and isolated from other commands", () => {
  const e = new Engine();
  e.start("custom");
  e.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "#.");
  for (const text of ["!투표1", "#x1", " #.1", "#.99999999999999999999999"])
    e.ingest({ platform: "chzzk", userId: text, text });
  e.ingest({ platform: "chzzk", userId: "one", text: "#. 1 후기" });
  const restored = new Engine(JSON.parse(JSON.stringify(e.persisted())));
  assert.equal(restored.poll.chatPrefix, "#.");
  restored.ingest({ platform: "chzzk", userId: "one", text: "#.2" });
  assert.deepEqual(restored.poll.counts, [0, 1]);
  assert.equal(restored.voters.size, 1);
});

test("number-only mode accepts exact numbers and rejects surrounding text", () => {
  const e = new Engine();
  e.start("bare");
  e.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "");
  for (const text of ["!투표1", "1번", "12", "1 2"])
    e.ingest({ platform: "chzzk", userId: "one", text });
  e.ingest({ platform: "chzzk", userId: "one", text: " 1 " });
  e.ingest({ platform: "chzzk", userId: "one", text: "2" });
  assert.deepEqual(e.poll.counts, [0, 1]);
  assert.equal(e.voters.size, 1);
});

test("invalid prefixes do not create or replace a poll", () => {
  const e = new Engine();
  e.start("invalid");
  for (const prefix of [
    null,
    3,
    {},
    " ".repeat(1),
    "x".repeat(13),
    "bad" + String.fromCharCode(10),
  ]) {
    assert.throws(
      () => e.createPoll("Q", ["A", "B"], "chat", ["chzzk"], prefix),
      /접두어/,
    );
    assert.equal(e.poll, null);
  }
});
