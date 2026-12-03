const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AudienceTools } = require("../electron/audience.cjs");
const { Engine } = require("../electron/engine.cjs");
const { parseDonation, parseChat } = require("../electron/chzzk.cjs");
const { youtubeMessage } = require("../electron/platforms.cjs");
const raffle = {
  title: "",
  platforms: ["chzzk", "youtube"],
  entryMode: "any",
  keyword: "!참여",
  subscribersOnly: false,
  excludeWinners: true,
  timerSeconds: null,
};
const donation = {
  question: "다음 게임?",
  options: ["A", "B"],
  platforms: ["chzzk", "youtube"],
  chatPrefix: "!투표",
  currency: "KRW",
  minimumMicros: 1e9,
  plural: false,
  timerSeconds: null,
};
const chat = (user, overrides = {}) => ({
  platform: "chzzk",
  userId: user,
  name: user,
  text: "안녕하세요",
  timestamp: 1001,
  ...overrides,
});

test('a future sender timestamp cannot pin the opening chat or subscriber observation', () => {
  const a = new AudienceTools();
  const r = a.startRaffle({ ...raffle, subscribersOnly: true, excludeWinners: false }, 1000);
  a.ingest(chat('viewer', { id:'ahead', text:'시계가 앞선 채팅', name:'과거 이름', subscriber:true, timestamp:10000 }),1100);
  a.ingest(chat('viewer', { id:'current', text:'현재 채팅', name:'현재 이름', subscriber:false, timestamp:1200 }),1200);
  assert.equal(a.lastChats.get('chzzk:viewer').text,'현재 채팅');
  assert.equal(a.candidates.get('chzzk:viewer').name,'현재 이름');
  assert.equal(a.candidates.get('chzzk:viewer').subscriber,false);
  assert.deepEqual(a.eligible(),[]);
  a.ingest(chat('viewer', { id:'delayed', text:'지연된 과거 채팅', subscriber:true, timestamp:1150 }),1300);
  assert.equal(a.lastChats.get('chzzk:viewer').text,'현재 채팅','genuinely older messages still cannot replace newer chat');
  assert.equal(a.candidates.get('chzzk:viewer').subscriber,false);
  const restored = new AudienceTools(JSON.parse(JSON.stringify(a.persisted())));
  assert.deepEqual(restored.eligible(),[],'current membership survives restoration');
  assert.throws(()=>restored.drawRaffle(true,1400),/추첨 가능한 참여자/);
  a.configureRaffle({id:r.id,changes:{subscribersOnly:false}},1400);
  a.drawRaffle(true,1500,()=>0);
  assert.equal(a.winnerChat.lastMessage.text,'현재 채팅');
});

test('a future subscriber observation cannot keep a former subscriber eligible', () => {
  const a = new AudienceTools(); a.startRaffle({ ...raffle, subscribersOnly: true }, 1000);
  a.ingest(chat('former', { timestamp: 61000, subscriber: true }), 1100);
  a.ingest(chat('former', { timestamp: 1200, subscriber: false }), 1200);
  assert.equal(a.eligible().length, 0);
  assert.equal(new AudienceTools(JSON.parse(JSON.stringify(a.persisted()))).eligible().length, 0);
});

test("subscriber observations stay current after recruitment ends or a platform is excluded", () => {
  for (const closed of [false, true]) {
    const a = new AudienceTools();
    const r = a.startRaffle({ ...raffle, subscribersOnly: true }, 1000);
    a.ingest(chat("former-member", { subscriber: true }), 1001);
    a.ingest(chat("still-member", { subscriber: true }), 1001);
    if (closed) a.stopRaffle(1100);
    else a.configureRaffle({ id:r.id, changes:{ platforms:[] } },1100);
    a.ingest(chat("former-member", { subscriber:false, name:"현재 이름", timestamp:1200 }),1200);
    a.ingest(chat("late-new", { subscriber:true, timestamp:1200 }),1200);
    if (!closed) a.configureRaffle({ id:r.id, changes:{ platforms:["chzzk"] } },1300);
    assert.deepEqual(a.eligible().map(person=>person.userId),["still-member"]);
    assert.equal(a.candidates.get("chzzk:former-member").name,"현재 이름");
    assert.equal(a.candidates.has("chzzk:late-new"),false);
    const restored = new AudienceTools(JSON.parse(JSON.stringify(a.persisted())));
    assert.deepEqual(restored.eligible().map(person=>person.userId),["still-member"]);
    const winner=restored.drawRaffle(true,1400,()=>0);
    assert.equal(winner.winner.userId,"still-member");
  }
});

test("winner chat continues when a platform is removed from future draws", () => {
  const a = new AudienceTools(), r=a.startRaffle(raffle,1000);
  a.ingest(chat("winner",{id:"before"}),1001);
  const draw=a.drawRaffle(true,1100,()=>0);
  a.configureRaffle({id:r.id,changes:{platforms:[]}},1200);
  a.ingest(chat("winner",{id:"after",text:"당첨 후 인사",timestamp:1300}),1300);
  a.ingest(chat("other",{id:"other",text:"다른 시청자",timestamp:1300}),1300);
  assert.equal(a.winnerChat.drawId,draw.id);
  assert.deepEqual(a.winnerChat.messages.map(message=>message.text),["당첨 후 인사"]);
  assert.equal(a.candidates.size,1);
  a.closeWinnerChat(draw.id);
  a.ingest(chat("winner",{id:"closed",timestamp:1400}),1400);
  assert.equal(a.winnerChat,null);
});
test("ordinary chat refreshes an enrolled keyword entrant's membership before a subscriber-only draw", () => {
  const tools = new AudienceTools();
  const session = tools.startRaffle({ ...raffle, entryMode: "keyword" }, 1000);
  const send = (id, subscribed, text, time) => tools.ingest(parseChat({
    msgTypeCode: 1, msg: text, msgTime: time,
    profile: { userIdHash: id, nickname: id, streamingProperty: subscribed ? { subscription: {} } : {} },
  }), time);
  send("joined", false, raffle.keyword, 1001);
  send("left", true, raffle.keyword, 1002);
  send("joined", true, "hello", 1003);
  send("left", false, "hi", 1004);
  send("never-entered", true, "hi", 1005);
  tools.configureRaffle({ id: session.id, changes: { subscribersOnly: true } }, 1006);
  assert.deepEqual(tools.getRaffleParticipants({ id: session.id }).participants.map(p => [p.userId,p.eligible]),
    [["joined",true],["left",false]]);
  assert.equal(tools.drawRaffle(false,1007).winner.userId, "joined");
});

test('paid profiles refresh enrolled raffle membership with or without an active donation poll',()=>{
  for(const closed of [false,true])for(const hasPoll of [false,true]){
    const tools=new AudienceTools(),r=tools.startRaffle({...raffle,platforms:['chzzk'],subscribersOnly:true,excludeWinners:false},1000);
    tools.ingest(chat('member',{subscriber:true}),1001);const opening=tools.lastChats.get('chzzk:member').text;
    if(hasPoll)tools.startDonation({...donation,platforms:['chzzk']},1000);
    if(closed)tools.stopRaffle(1002);else tools.configureRaffle({id:r.id,changes:{platforms:[]}},1002);
    const paid=parseDonation({msgTypeCode:10,msgSn:'membership-donation',msg:'!투표2',msgTime:1100,profile:{userIdHash:'member',nickname:'현재 이름'},extras:{payAmount:1000}});
    tools.ingest(paid,1100);assert.equal(tools.candidates.get('chzzk:member').subscriber,false);assert.equal(tools.candidates.get('chzzk:member').name,'현재 이름');
    assert.equal(tools.lastChats.get('chzzk:member').text,opening,'a paid message does not replace the last chat');
    if(!closed)tools.configureRaffle({id:r.id,changes:{platforms:['chzzk']}},1200);
    assert.equal(tools.snapshot().raffle.eligibleCount,0);assert.deepEqual(tools.eligible(),[]);if(hasPoll)assert.deepEqual(tools.donationPoll.counts,[0,1]);
    const restored=new AudienceTools(JSON.parse(JSON.stringify(tools.persisted())));assert.deepEqual(restored.eligible(),[]);assert.throws(()=>restored.drawRaffle(true,1300),/추첨 가능한 참여자/);
    tools.ingest({...paid,id:'regained',timestamp:1400,subscriber:true},1400);assert.equal(tools.snapshot().raffle.eligibleCount,1);assert.equal(tools.eligible()[0].userId,'member');
    tools.ingest({...paid,id:'only-paid',timestamp:1500,userId:'only-paid',subscriber:true},1500);assert.equal(tools.candidates.size,1,'donation alone does not enroll');
  }
});

test('older, historical, replay and anonymous paid messages cannot rewrite current raffle membership',()=>{
  const tools=new AudienceTools();tools.startRaffle({...raffle,subscribersOnly:true},1000);tools.ingest(chat('member',{subscriber:true}),1001);
  const paid={kind:'donation',platform:'chzzk',userId:'member',id:'paid',text:'',currency:'KRW',amountMicros:1e9,timestamp:1200,subscriber:false};
  tools.ingest(paid,1200);assert.equal(tools.snapshot().raffle.eligibleCount,0);
  for(const changes of [{timestamp:1100},{historical:true,timestamp:1300},{replay:true,timestamp:1300},{userId:null,timestamp:1300}])tools.ingest({...paid,...changes,subscriber:true},1400);
  assert.equal(tools.candidates.get('chzzk:member').subscriber,false);assert.equal(tools.snapshot().raffle.eligibleCount,0);
  tools.ingest({...paid,timestamp:1500,subscriber:undefined},1500);assert.equal(tools.snapshot().raffle.eligibleCount,0,'unknown status preserves the last known observation');
  tools.ingest({...paid,timestamp:1600,subscriber:true},1600);assert.equal(tools.snapshot().raffle.eligibleCount,1);
});
test("reset clears only a finished raffle and persists an empty roster", () => {
  const tools = new AudienceTools();
  const {id} = tools.startRaffle(raffle, 1000);
  tools.startDonation(donation, 1000);
  tools.ingest(chat("winner"), 1001);
  assert.throws(() => tools.resetRaffle(id, 1002));
  const draw = tools.drawRaffle(false, 1003);
  assert.throws(() => tools.resetRaffle(id, draw.endsAt - 1));
  assert.throws(() => tools.resetRaffle("previous-session", draw.endsAt));
  tools.resetRaffle(id, draw.endsAt);
  assert.equal(tools.snapshot().raffle, null);
  assert.equal(tools.persisted().raffleReel, null);
  assert.equal(new AudienceTools(tools.persisted()).snapshot().raffle, null);
  assert.equal(tools.snapshot().donationPoll.active, true);
  const next = tools.startRaffle(raffle, draw.endsAt + 1);
  assert.notEqual(next.id, id);
  assert.deepEqual(tools.getRaffleParticipants({id:next.id}).participants, []);
});
test('paged participant wall includes early entrants outside the recent-100 snapshot and preserves order, updates and restart', () => {
  const a=new AudienceTools();a.startRaffle(raffle,1000);
  for(let i=0;i<135;i++)a.ingest(chat('viewer-'+i),1001+i);
  const id=a.raffle.id;
  assert.equal(a.snapshot().raffle.candidates.length,100);
  assert.equal(a.getRaffleParticipants({id,offset:0,limit:20}).participants[0].userId,'viewer-0');
  const final=a.getRaffleParticipants({id,offset:120,limit:20});
  assert.equal(final.total,135);assert.equal(final.participants.length,15);assert.equal(final.participants.at(-1).userId,'viewer-134');
  const revision=a.snapshot().raffle.rosterRevision;
  a.ingest(chat('viewer-0',{name:'바뀐 이름'}),1200);
  assert.ok(a.snapshot().raffle.rosterRevision>revision);
  assert.equal(a.getRaffleParticipants({id,offset:0,limit:1}).participants[0].name,'바뀐 이름');
  const restored=new AudienceTools(a.persisted());
  assert.equal(restored.getRaffleParticipants({id,offset:0,limit:1}).participants[0].name,'바뀐 이름');
  for(const input of [{id:'stale'},{id,offset:-1},{id,offset:0.5},{id,limit:121},{id,limit:0}])assert.throws(()=>a.getRaffleParticipants(input));
});
const paid = (id, user, text = "!투표1", amountMicros = 1e9, extra = {}) => ({
  ...chat(user),
  kind: "donation",
  id,
  text,
  amountMicros,
  currency: "KRW",
  ...extra,
});
test("raffle collects fresh selected-platform text once per identity and draws without replacement", () => {
  const a = new AudienceTools();
  a.startRaffle(raffle, 1000);
  a.ingest(chat("one"), 1001);
  a.ingest(chat("one"), 1002);
  a.ingest(chat("one", { platform: "youtube" }), 1003);
  a.ingest(chat("late", { timestamp: 999 }), 1004);
  a.ingest(chat("demo", { platform: "demo" }), 1004);
  a.ingest(paid("not-chat", "paid"), 1004);
  assert.equal(a.snapshot().raffle.candidateCount, 2);
  const first = a.drawRaffle(false, 1010, () => 1);
  assert.equal(first.winner.platform, "youtube");
  assert.throws(() => a.drawRaffle(false, 1011));
  const second = a.drawRaffle(true, 4010, () => 0);
  assert.equal(second.winner.platform, "chzzk");
  assert.throws(() => a.drawRaffle(true, 4011));
});
test("raffle keyword and membership filters, deadline and previous winners survive restoration", () => {
  const a = new AudienceTools();
  a.startRaffle(
    { ...raffle, entryMode: "keyword", subscribersOnly: true, timerSeconds: 1 },
    1000,
  );
  a.ingest(chat("no-member", { text: "!참여" }), 1001);
  a.ingest(chat("wrong", { text: "앞 !참여", subscriber: true }), 1001);
  a.ingest(chat("right", { text: "!참여 응모", subscriber: true }), 1001);
  a.drawRaffle(true, 1010, () => 0);
  const b = new AudienceTools(JSON.parse(JSON.stringify(a.persisted())));
  b.ingest(chat("after", { subscriber: true, text: "!참여" }), 2000);
  assert.equal(b.raffle.active, false);
  assert.equal(b.raffle.closedAt, 1010, "drawing already closed recruitment before the saved timer deadline");
  assert.equal(b.snapshot().raffle.candidateCount, 1);
  assert.equal(b.snapshot().raffle.eligibleCount, 0);
  b.startRaffle({ ...raffle, excludeWinners: false }, 3000);
  b.ingest(chat("again", { timestamp: 3001 }), 3001);
  assert.equal(b.drawRaffle(true, 3002, () => 0).winner.name, "again");
  assert.equal(b.drawRaffle(true, 3003, () => 0).winner.name, "again");
});
for (const count of [1, 2, 137, 10000]) {
  test(`raffle reel has exactly ${count} eligible identities in one cycle and lands on the secure winner`, () => {
    const a = new AudienceTools();
    a.startRaffle(raffle, 1000);
    for (let i = 0; i < count; i++) a.ingest(chat("viewer-" + i), 1001);
    const eligible = a.eligible(), index = Math.floor(count / 2);
    let randomCalls = 0;
    const draw = a.drawRaffle(false, 1010, (limit) => {
      assert.equal(limit, count); randomCalls++; return index;
    });
    const reel = a.getRaffleReel(draw.id);
    assert.equal(randomCalls, 1);
    assert.equal(draw.participantCount, count);
    assert.equal(reel.length, count);
    assert.equal(new Set(reel.map(p => p.key)).size, count);
    assert.deepEqual(reel, [...eligible.slice(index + 1), ...eligible.slice(0, index + 1)]);
    assert.deepEqual(reel.at(-1), draw.winner);
    assert.equal(a.snapshot().raffle.candidates.length, Math.min(100, count));
    assert.ok(!("raffleReel" in a.snapshot()));
    assert.ok(!("participants" in a.snapshot().raffle.latestDraw));
    const b = new AudienceTools(JSON.parse(JSON.stringify(a.persisted())));
    assert.deepEqual(b.getRaffleReel(draw.id), reel, "restart preserves the frozen playback roster");
  });
}
test("raffle reel freezes draw-time names and filters, keeping only the latest roster outside history", () => {
  const a = new AudienceTools();
  a.startRaffle({ ...raffle, subscribersOnly: true }, 1000);
  for (const user of ["one", "two", "three"]) a.ingest(chat(user, { subscriber: true }), 1001);
  a.ingest(chat("not-a-member"), 1001);
  const first = a.drawRaffle(false, 1010, () => 0);
  const frozen = JSON.parse(JSON.stringify(a.getRaffleReel(first.id)));
  a.ingest(chat("two", { name: "changed-name", subscriber: true }), 1011);
  a.ingest(chat("late", { subscriber: true }), 1011);
  assert.deepEqual(a.getRaffleReel(first.id), frozen, "incoming chat cannot change an in-progress reel");
  assert.equal(a.candidates.size, 3, "drawing closed recruitment before late chat");
  a.resumeRaffle(a.raffle.id, 4010);
  a.ingest(chat("two", { name: "changed-name", subscriber: true, timestamp: 4011 }), 4011);
  a.ingest(chat("late", { subscriber: true, timestamp: 4011 }), 4011);
  const second = a.drawRaffle(false, 4012, () => 1);
  const next = a.getRaffleReel(second.id);
  assert.equal(second.participantCount, 3);
  assert.ok(!next.some(p => p.key === first.winner.key), "previous winner is excluded before freezing the next reel");
  assert.ok(!next.some(p => p.userId === "not-a-member"));
  assert.ok(next.some(p => p.name === "changed-name"));
  assert.deepEqual(next.at(-1), second.winner);
  assert.throws(() => a.getRaffleReel(first.id));
  const saved = JSON.parse(JSON.stringify(a.persisted()));
  assert.equal(saved.raffleReel.id, second.id);
  assert.ok(saved.raffle.draws.every(draw => !("participants" in draw)));
  assert.deepEqual(new AudienceTools(saved).getRaffleReel(second.id), next);
  delete saved.raffleReel;
  assert.deepEqual(new AudienceTools(saved).getRaffleReel(second.id), [second.winner], "legacy saved results remain readable");
  a.stopRaffle(7010);
  a.startRaffle(raffle, 7012);
  assert.equal(a.persisted().raffleReel, null, "new recruitment releases the last roster");
});
test("unchanged recruitment snapshots reuse bounded data and invalidate after membership changes", () => {
  const a = new AudienceTools(); a.startRaffle(raffle, 1000);
  const empty = a.snapshot(); assert.equal(a.snapshot(), empty);
  a.ingest(chat("viewer", {subscriber:true}), 1001);
  const joined = a.snapshot(); assert.notEqual(joined, empty); assert.equal(joined.raffle.candidateCount, 1);
  for (let i = 0; i < 1000; i++) a.ingest(chat("viewer", {subscriber:true}), 1002);
  assert.equal(a.snapshot(), joined, "repeated participant messages do not rebuild an unchanged roster");
  a.ingest(chat("viewer", {name:"new name",subscriber:false}), 1003);
  assert.notEqual(a.snapshot(), joined); assert.equal(a.snapshot().raffle.candidates[0].name,"new name");
});
test("completed playback memory is released without losing candidates, winners or draw history", () => {
  const a = new AudienceTools(); a.startRaffle(raffle,1000);
  for(let i=0;i<137;i++)a.ingest(chat("viewer-"+i),1001);
  const draw=a.drawRaffle(false,1010,()=>55);
  assert.equal(a.releaseRaffleReel(4009),false);assert.equal(a.getRaffleReel(draw.id).length,137);
  assert.equal(a.releaseRaffleReel(4010),true);assert.equal(a.persisted().raffleReel,null);
  assert.equal(a.snapshot().raffle.candidateCount,137);assert.deepEqual(a.snapshot().raffle.latestDraw.winner,draw.winner);
  assert.deepEqual(a.getRaffleReel(draw.id),[draw.winner]);assert.equal(a.releaseRaffleReel(9999),false);
});

test("winner preview freezes the latest chat and follows only the exact winner even after recruitment closes", () => {
  const a = new AudienceTools();
  a.startRaffle({ ...raffle, entryMode: "keyword", keyword: "!참여" }, 1000);
  a.ingest(chat("winner", { id: "entry", text: "!참여", timestamp: 1001 }), 1001);
  a.ingest(chat("winner", { id: "latest", text: "마지막으로 남긴 채팅", timestamp: 1004 }), 1004);
  a.stopRaffle(1005);
  a.ingest(chat("winner", { id: "after-recruitment", text: "모집이 끝났네요", timestamp: 1006 }), 1006);
  const draw = a.drawRaffle(false, 1010, () => 0);
  assert.equal(a.snapshot().raffle.winnerChat.lastMessage.text, "모집이 끝났네요");
  a.ingest(chat("winner", { platform: "youtube", id: "other-platform", text: "다른 플랫폼", timestamp: 1011 }), 1011);
  a.ingest(chat("other", { name: "winner", id: "same-name", text: "동명이인", timestamp: 1011 }), 1011);
  a.ingest(paid("donation", "winner", "후원", 1e9, { timestamp: 1011 }), 1011);
  a.ingest(chat("winner", { id: "stale", text: "지연된 옛 채팅", timestamp: 1009 }), 1011);
  a.ingest(chat("winner", { id: "live", text: "제가 당첨됐나요?", timestamp: 1012 }), 1012);
  a.ingest(chat("winner", { id: "live", text: "제가 당첨됐나요?", timestamp: 1012 }), 1013);
  const details = a.snapshot().raffle.winnerChat;
  assert.equal(details.drawId, draw.id);
  assert.equal(details.lastMessage.text, "모집이 끝났네요", "draw-time message stays fixed");
  assert.deepEqual(details.messages.map(row => row.text), ["지연된 옛 채팅","제가 당첨됐나요?"], "late pre-draw and animation-time chat are retained without duplicates");
  assert.equal(a.snapshot().raffle.candidateCount, 1);
});
test('winner preview accepts a fresh chat delivered after drawing even when its sender timestamp precedes the draw',()=>{
  const a=new AudienceTools();a.startRaffle(raffle,1000);a.ingest(chat('winner',{id:'entry',text:'opening',timestamp:1100}),1100);a.drawRaffle(true,1200,()=>0);
  a.ingest(chat('winner',{id:'late',text:'sent before drawing',timestamp:1150}),1300);a.ingest(chat('winner',{id:'late',text:'sent before drawing',timestamp:1150}),1301);
  a.ingest(chat('winner',{id:'queued',text:'received before drawing, dispatched after',timestamp:1160}),1170);
  assert.equal(a.winnerChat.lastMessage.text,'opening');assert.deepEqual(a.winnerChat.messages.map(row=>row.text),['sent before drawing','received before drawing, dispatched after']);
});

test("winner chat is bounded, released on close, replaced on redraw and never persisted", () => {
  const a = new AudienceTools(); a.startRaffle({ ...raffle, excludeWinners: false }, 1000);
  a.ingest(chat("winner", { id: "entry", text: "첫 채팅", timestamp: 1001 }), 1001);
  const first = a.drawRaffle(true, 1010, () => 0);
  for (let i = 0; i < 80; i++) a.ingest(chat("winner", { id: "live-" + i, text: "새 채팅 " + i, timestamp: 1011 + i }), 1011 + i);
  const details = a.snapshot().raffle.winnerChat;
  assert.equal(details.messageCount, 80); assert.equal(details.messages.length, 50);
  assert.equal(details.messages[0].text, "새 채팅 30"); assert.equal(details.lastMessage.text, "첫 채팅");
  assert.equal(a.persisted().raffle.winnerChat, undefined);
  assert.equal(new AudienceTools(a.persisted()).snapshot().raffle.winnerChat, null);
  assert.throws(() => a.closeWinnerChat("wrong-result"));
  a.closeWinnerChat(first.id); const closed = a.snapshot();
  a.ingest(chat("winner", { id: "closed", text: "닫은 뒤 채팅", timestamp: 1100 }), 1100);
  assert.equal(a.snapshot().raffle.winnerChat, closed.raffle.winnerChat, "closed result never collects preview messages");
  assert.equal(a.candidates.get('chzzk:winner').profileObservedAt,1100,"private roster observations remain current with the result closed");
  assert.equal(Object.hasOwn(a.snapshot().raffle.candidates[0],'profileObservedAt'),false,"private observation time is omitted from visible roster snapshots");
  const next = a.drawRaffle(true, 1110, () => 0);
  assert.notEqual(next.id, first.id); assert.equal(a.snapshot().raffle.winnerChat.lastMessage.text, "닫은 뒤 채팅");
  assert.equal(a.snapshot().raffle.winnerChat.messages.length, 0);
  a.stopRaffle(1120);a.startRaffle(raffle, 1121);
  assert.equal(a.snapshot().raffle.winnerChat, null); assert.equal(a.lastChats.size, 0);
});

test("last-chat previews include entrants beyond the recent list and former recruitment limit", () => {
  const a = new AudienceTools(); a.startRaffle(raffle, 1000);
  for (let i = 0; i < 10001; i++) a.ingest(chat("viewer-" + i, { text: "참여 " + i }), 1001);
  assert.equal(a.getRaffleParticipants({id:a.raffle.id,offset:10000,limit:1}).participants[0].userId,"viewer-10000");
  assert.equal(a.snapshot().raffle.candidates.length, 100);
  a.drawRaffle(true, 1010, () => 0);
  assert.equal(a.snapshot().raffle.winnerChat.lastMessage.text, "참여 0");
});
test("donation one-person mode replaces valid choices, rejects regular chat, duplicates, stale and mismatched currency", () => {
  const a = new AudienceTools();
  a.startDonation(donation, 1000);
  a.ingest(chat("regular", { text: "!투표1" }), 1001);
  a.ingest(paid("one", "u1"), 1001);
  a.ingest(paid("one", "u1"), 1002);
  a.ingest(paid("small", "u1", "!투표2", 999e6), 1003);
  a.ingest(paid("two", "u1", "!투표2", 5e9), 1003);
  a.ingest(paid("old", "u2", "!투표1", 1e9, { timestamp: 999 }), 1003);
  a.ingest(paid("usd", "u2", "!투표1", 1e9, { currency: "USD" }), 1003);
  assert.deepEqual(a.donationPoll.counts, [0, 1]);
  assert.equal(a.donationPoll.ignoredCurrency, 1);
  const b = new AudienceTools(JSON.parse(JSON.stringify(a.persisted())));
  b.ingest(paid("two", "u1", "!투표2", 5e9), 1004);
  b.ingest(paid("new", "u1"), 1005);
  assert.deepEqual(b.donationPoll.counts, [1, 0]);
  assert.equal(b.donationPoll.acceptedEvents, 3);
});

test('foreign stickers and messages without a valid vote command do not count as currency exclusions',()=>{
  const a=new AudienceTools();a.startDonation(donation,1000);
  for(const [id,text]of [['sticker',''],['thanks','응원합니다'],['invalid','!투표99']])a.ingest(paid(id,'u',text,1e9,{currency:'USD'}),1001);
  assert.equal(a.donationPoll.ignoredCurrency,0);
  a.ingest(paid('valid-foreign','u','!투표1',1e9,{currency:'USD'}),1002);
  a.ingest(paid('valid-foreign','u','!투표1',1e9,{currency:'USD'}),1003);
  assert.equal(a.donationPoll.ignoredCurrency,1);assert.deepEqual(a.donationPoll.counts,[0,0]);
});
test("plural donations floor each transaction, accumulate and stop at the timer deadline", () => {
  const a = new AudienceTools();
  a.startDonation({ ...donation, plural: true, timerSeconds: 1 }, 1000);
  a.ingest(paid("one", "u1", "!투표 1 좋아요", 25e8), 1001);
  a.ingest(paid("two", "u1", "!투표2", 15e8), 1002);
  a.ingest(paid("three", "u1", "!투표1", 15e8), 1003);
  assert.deepEqual(a.donationPoll.counts, [3, 1]);
  a.ingest(paid("after", "u1"), 2000);
  assert.deepEqual(a.donationPoll.counts, [3, 1]);
  assert.equal(a.donationPoll.closedAt, 2000);
});
test("invalid audience settings never replace an existing completed result", () => {
  const a = new AudienceTools();
  a.startDonation(donation, 1000);
  a.stopDonation(1100);
  for (const override of [
    { minimumMicros: 0 },
    { minimumMicros: NaN },
    { currency: "USD" },
    { plural: "yes" },
    { timerSeconds: 0 },
    { options: ["A", "A"] },
  ])
    assert.throws(() => a.startDonation({ ...donation, ...override }, 2000));
  assert.equal(a.donationPoll.openedAt, 1000);
  assert.throws(() =>
    a.startRaffle({ ...raffle, keyword: "", entryMode: "keyword" }, 1000),
  );
  assert.throws(() =>
    a.startRaffle({ ...raffle, platforms: ["demo", "chzzk"] }, 1000),
  );
});
test("platform adapters preserve paid amounts, identity and memberships while ignoring anonymous or malformed paid events", () => {
  const raw = {
    msgTypeCode: 10,
    msg: "!투표2",
    msgTime: 1001,
    msgSn: "tx1",
    profile: JSON.stringify({
      userIdHash: "u",
      nickname: "닉네임",
      streamingProperty: { subscription: {} },
    }),
    extras: JSON.stringify({ payAmount: 2500 }),
  };
  const m = parseDonation(raw);
  assert.equal(m.kind, "donation");
  assert.equal(m.amountMicros, 25e8);
  assert.equal(m.subscriber, true);
  assert.equal(m.name, "닉네임");
  assert.equal(parseDonation({ ...raw, profile: null }), null);
  assert.equal(parseDonation({ ...raw, extras: '{"payAmount":-1}' }), null);
  assert.equal(parseChat({ ...raw, msgTypeCode: 1 }).subscriber, true);
  const yt = {
    id: "sc1",
    authorDetails: {
      channelId: "u",
      displayName: "Member",
      isChatSponsor: true,
    },
    snippet: {
      type: "superChatEvent",
      publishedAt: new Date(1001).toISOString(),
      superChatDetails: {
        amountMicros: "2500000",
        currency: "USD",
        userComment: "!투표1",
      },
    },
  };
  const event = youtubeMessage(yt);
  assert.equal(event.amountMicros, 2500000);
  assert.equal(event.currency, "USD");
  assert.equal(event.subscriber, true);
  assert.equal(youtubeMessage({ ...yt, authorDetails: {} }), null);
  assert.equal(
    youtubeMessage({
      ...yt,
      snippet: {
        ...yt.snippet,
        superChatDetails: {
          amountMicros: "9007199254740992",
          currency: "USD",
          userComment: "!투표1",
        },
      },
    }),
    null,
  );
});
test("audience tools can receive connected chat without a timeline, paid events never inflate normal votes or highlights", () => {
  const e = new Engine();
  e.audience.startRaffle(raffle, 1000);
  e.ingest(chat("u1"), 1001);
  assert.equal(e.snapshot().audience.raffle.candidateCount, 1);
  e.start("timeline", 0, 1000);
  e.createPoll("Q", ["A", "B"]);
  e.audience.startDonation(donation, 1000);
  const before = e.revision;
  e.ingest(paid("tx", "u1"), 1001);
  assert.equal(e.chatCount, 0);
  assert.deepEqual(e.poll.counts, [0, 0]);
  assert.deepEqual(e.audience.donationPoll.counts, [1, 0]);
  assert.ok(e.revision > before);
});
