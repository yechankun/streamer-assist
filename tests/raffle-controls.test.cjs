const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AudienceTools } = require("../electron/audience.cjs");
const { stripYoutubeRecords } = require("../electron/youtube-data.cjs");
const config = { title: "추첨", platforms: ["chzzk", "youtube", "twitch"], entryMode: "any", keyword: "!참여", subscribersOnly: false, excludeWinners: true, timerSeconds: null };
const chat = (userId, platform = "chzzk", text = "참여") => ({ platform, userId, id: userId + text, name: userId, text });
const create = () => { const a = new AudienceTools(); a.startRaffle(config, 1000); a.ingest(chat("one"), 1100); a.ingest(chat("two", "youtube"), 1101); a.ingest(chat("three", "twitch"), 1102); return a; };

test("the next raffle only replaces the closed roster the operator prepared it from", () => {
  const a = create();
  const next = () => {
    const { id, title, config, settingsRevision, closedAt, latestDraw } = a.raffle;
    return { title, ...config, replacing: { id, revision: settingsRevision || 0, closedAt, drawId: latestDraw?.id ?? null } };
  };
  a.stopRaffle(1200);
  const original = next();
  assert.throws(() => a.startRaffle({ ...original, timerSeconds: 0 }, 1210), /타이머/);
  assert.equal(a.candidates.size, 3);
  a.resumeRaffle(a.raffle.id, 1300);
  a.ingest(chat("four"), 1310);
  a.stopRaffle(1320);
  assert.throws(() => a.startRaffle(original, 1330), /변경/);
  const beforeDraw = next();
  a.drawRaffle(true, 1340, () => 0);
  assert.throws(() => a.startRaffle(beforeDraw, 1350), /변경/);
  const beforeEdit = next();
  a.configureRaffle({ id: a.raffle.id, changes: { subscribersOnly: true, keyword: "!선물", entryMode: "keyword" } }, 1360);
  assert.throws(() => a.startRaffle(beforeEdit, 1370), /변경/);
  assert.throws(() => a.startRaffle({ ...config, replacing: null }, 1380), /변경/);
  assert.equal(a.raffle.draws.length, 1);
  assert.equal(a.candidates.size, 4);
  const valid = next();
  const fresh = a.startRaffle(valid, 1400);
  assert.notEqual(fresh.id, original.replacing.id);
  assert.equal(fresh.config.subscribersOnly, true);
  assert.equal(fresh.config.keyword, "!선물");
  assert.equal(a.raffle.draws.length, 0);
  assert.equal(a.candidates.size, 0);
  assert.equal(a.drawn.size, 0);
  a.stopRaffle(1500);
  assert.throws(() => a.startRaffle(valid, 1550), /변경/);
  assert.equal(a.raffle.id, fresh.id);
});

test('turning off every visible platform also removes hidden disconnected targets without losing entrants',()=>{
  const a=create(),id=a.raffle.id;
  a.toggleRaffle({id,field:'platforms',platform:'chzzk',visiblePlatforms:['chzzk','twitch']},1200);
  assert.deepEqual(a.raffle.config.platforms,['twitch']);
  a.toggleRaffle({id,field:'platforms',platform:'twitch',visiblePlatforms:['chzzk','twitch']},1201);
  assert.deepEqual(a.raffle.config.platforms,[]);assert.equal(a.snapshot().raffle.eligibleCount,0);assert.equal(a.candidates.size,3);
  assert.throws(()=>a.drawRaffle(true,1202,()=>0),/참여자/);
  a.toggleRaffle({id,field:'platforms',platform:'chzzk',visiblePlatforms:['chzzk','twitch']},1203);
  assert.equal(a.snapshot().raffle.eligibleCount,1);
  assert.throws(()=>a.toggleRaffle({id,field:'platforms',platform:'youtube',visiblePlatforms:['chzzk']},1204),/조건/);
});

test('a temporarily excluded participant retains their latest message for a later winner',()=>{
  const a=create(),id=a.raffle.id;
  a.configureRaffle({id,changes:{platforms:['youtube','twitch']}},1200);
  a.ingest({...chat('one','chzzk','플랫폼을 꺼둔 사이의 마지막 채팅'),id:'while-off'},1300);
  a.configureRaffle({id,changes:{platforms:['chzzk']}},1400);
  a.drawRaffle(true,1500,()=>0);
  assert.equal(a.snapshot().raffle.winnerChat.lastMessage.text,'플랫폼을 꺼둔 사이의 마지막 채팅');
});

test("keyword entry accepts canonical Korean and Unicode word boundaries", () => {
  const a = new AudienceTools();
  a.startRaffle({ ...config, entryMode: "keyword" }, 1000);
  for (const [index, separator] of [" ", "\u3000", "\u00a0", "\n"].entries())
    a.ingest(chat("viewer-" + index, "chzzk", "!참여".normalize("NFD") + separator + "안녕하세요"), 1100);
  assert.equal(a.candidates.size, 4);
  a.ingest(chat("wrong", "chzzk", "!참여자"), 1100);
  assert.equal(a.candidates.size, 4);
  for (const keyword of ["\u200b!참여", "!참\u2060여"])
    assert.throws(() => a.configureRaffle({ id: a.raffle.id, changes: { keyword } }), /참여 방식/);
});
test("drawing closes recruitment atomically, freezes entrants, and keeps winner chat running", () => {
  const a = create(), draw = a.drawRaffle(false, 1200, () => 0);
  assert.equal(a.raffle.active, false); assert.equal(a.raffle.closedAt, 1200);
  a.ingest(chat("late"), 1300); assert.equal(a.candidates.size, 3);
  a.ingest(chat(draw.winner.userId, draw.winner.platform, "당첨 후 채팅"), 1301);
  assert.equal(a.winnerChat.messages.at(-1).text, "당첨 후 채팅");
  assert.equal(a.getRaffleReel(draw.id).length, 3);
});
test("empty and failed random draws leave recruitment open", () => {
  const a = new AudienceTools(); a.startRaffle(config, 1000);
  assert.throws(() => a.drawRaffle(false, 1100, () => 0)); assert.equal(a.raffle.active, true);
  a.ingest(chat("one"), 1200);
  assert.throws(() => a.drawRaffle(false, 1300, () => -1)); assert.equal(a.raffle.active, true);
});
test("closed raffle allows all filters off and reversible partial changes without losing entrants or history", () => {
  const a = create(); a.drawRaffle(true, 1200, () => 0); const id = a.raffle.id;
  a.configureRaffle({ id, changes: { platforms: [] } }, 1300);
  a.configureRaffle({ id, changes: { subscribersOnly: true } }, 1301);
  a.configureRaffle({ id, changes: { excludeWinners: false } }, 1302);
  assert.equal(a.raffle.active, false); assert.deepEqual(a.raffle.config.platforms, []);
  assert.equal(a.snapshot().raffle.eligibleCount, 0); assert.equal(a.candidates.size, 3); assert.equal(a.raffle.draws.length, 1);
  a.configureRaffle({ id, changes: { platforms: ["chzzk", "twitch"], subscribersOnly: false } }, 1400);
  assert.equal(a.snapshot().raffle.eligibleCount, 2); assert.equal(a.raffle.config.excludeWinners, false);
  a.resumeRaffle(id, 1500); a.ingest(chat("new"), 1600);
  assert.equal(a.candidates.size, 4); assert.equal(a.raffle.id, id); assert.equal(a.raffle.openedAt, 1000);
  assert.equal(a.raffle.draws.length, 1);
});
test("timer starts at confirmation time and restarts a closed roster without clearing data", () => {
  const a = create(), id = a.raffle.id; a.stopRaffle(1200);
  a.configureRaffle({ id, changes: { timerSeconds: 30 }, resume: true }, 10000);
  assert.equal(a.raffle.active, true); assert.equal(a.raffle.endsAt, 40000); assert.equal(a.raffle.closedAt, undefined);
  a.configureRaffle({ id, changes: { subscribersOnly: true } }, 11000); assert.equal(a.raffle.endsAt, 40000);
  a.configureRaffle({ id, changes: { timerSeconds: null } }, 12000); assert.equal(a.raffle.endsAt, null);
  a.configureRaffle({ id, changes: { timerSeconds: 1 } }, 20000); a.expire(21000);
  assert.equal(a.raffle.active, false); assert.equal(a.raffle.closedAt, 21000); assert.equal(a.candidates.size, 3);
});
test("both reopening controls ignore late entries from the closed interval across a restart", () => {
  for (const timer of [false, true]) {
    let a = create();
    const { id } = a.raffle;
    a.stopRaffle(2000);
    if (timer) a.configureRaffle({ id, changes: { timerSeconds: 10 }, resume: true }, 4000);
    else a.resumeRaffle(id, 4000);
    a = new AudienceTools(JSON.parse(JSON.stringify(a.persisted())));
    a.configureRaffle({ id, changes: { timerSeconds: 15 } }, 4050);
    a.ingest({ ...chat("late"), timestamp: 3000 }, 4100);
    a.ingest({ ...chat("on-time"), timestamp: 4000 }, 4101);
    assert.deepEqual([...a.candidates.values()].map(p => p.userId), ["one", "two", "three", "on-time"]);
  }
});
test("invalid partial changes and edits during a draw do not mutate the raffle", () => {
  const a = create(), id = a.raffle.id;
  for (const changes of [{ platforms: ["invalid"] }, { platforms: ["demo", "chzzk"] }, { timerSeconds: 0 }, { active: true }, { subscribersOnly: 1 }, { entryMode: "keyword", keyword: "" }]) {
    const before = JSON.stringify(a.persisted()); assert.throws(() => a.configureRaffle({ id, changes }, 1200)); assert.equal(JSON.stringify(a.persisted()), before);
  }
  assert.throws(() => a.configureRaffle({ id: "old", changes: { platforms: [] } }, 1200));
  a.drawRaffle(false, 1300, () => 0);
  assert.throws(() => a.configureRaffle({ id, changes: { excludeWinners: false } }, 1400));
  assert.throws(() => a.resumeRaffle(id, 1400));
});
test("YouTube cleanup preserves non-YouTube candidates when every platform filter is disabled", () => {
  const a = create(); a.configureRaffle({ id: a.raffle.id, changes: { platforms: [] } }, 1200);
  const clean = stripYoutubeRecords({ audience: a.persisted() });
  assert.deepEqual(clean.audience.raffle.config.platforms, []);
  assert.deepEqual(clean.audience.raffle.candidates.map(p => p.platform), ["chzzk", "twitch"]);
});
test("rapid platform and rule toggles merge against the current backend state", () => {
  const a = create(), id = a.raffle.id;
  for (const platform of ["chzzk", "youtube", "twitch"]) a.toggleRaffle({ id, field: "platforms", platform }, 1200);
  assert.deepEqual(a.raffle.config.platforms, []); assert.equal(a.eligible().length, 0);
  a.toggleRaffle({ id, field: "subscribersOnly" }, 1201);
  a.toggleRaffle({ id, field: "excludeWinners" }, 1201);
  a.toggleRaffle({ id, field: "subscribersOnly" }, 1201);
  assert.equal(a.raffle.config.subscribersOnly, false); assert.equal(a.raffle.config.excludeWinners, false);
  for (const platform of ["youtube", "chzzk"]) a.toggleRaffle({ id, field: "platforms", platform }, 1202);
  assert.deepEqual(a.raffle.config.platforms, ["youtube", "chzzk"]);
  for (const bad of [{ field: "active" }, { field: "platforms", platform: "bad" }, { field: "platforms", platform: "demo" }])
    assert.throws(() => a.toggleRaffle({ id, ...bad }, 1203));
});

test("confirming the unchanged timer keeps its original deadline, revision and roster", () => {
  const a = new AudienceTools();
  a.startRaffle({ ...config, timerSeconds: 5 }, 1000);
  a.ingest(chat("before"), 2000);
  const before = JSON.stringify(a.persisted());
  a.configureRaffle({ id: a.raffle.id, changes: { timerSeconds: 5 }, expectedEndsAt: 6000, resume: false }, 3000);
  assert.equal(JSON.stringify(a.persisted()), before);
  a.ingest(chat("after"), 6160);
  a.expire(6160);
  assert.equal(a.raffle.active, false);
  assert.equal(a.raffle.closedAt, 6000);
  assert.deepEqual([...a.candidates.keys()], ["chzzk:before"]);
});

test("a stale active timer cannot reopen a completed roster; reopening requires an explicit action", () => {
  const a = new AudienceTools();
  a.startRaffle({ ...config, timerSeconds: 5 }, 1000);
  const id = a.raffle.id;
  assert.throws(() => a.configureRaffle({ id, changes: { timerSeconds: 12 }, expectedEndsAt: 6000, resume: false }, 6040), /종료/);
  assert.equal(a.raffle.active, false);
  assert.equal(a.raffle.closedAt, 6000);
  a.ingest(chat("late"), 6100);
  assert.equal(a.candidates.size, 0);
  a.configureRaffle({ id, changes: { timerSeconds: 5 }, expectedEndsAt: 6000, resume: true }, 7000);
  assert.equal(a.raffle.active, true);
  assert.equal(a.raffle.endsAt, 12000);
  const before = JSON.stringify(a.persisted());
  assert.throws(() => a.configureRaffle({ id, changes: { timerSeconds: 12 }, expectedEndsAt: 6000, resume: false }, 7100), /변경/);
  assert.throws(() => a.configureRaffle({ id, changes: { timerSeconds: 5 }, resume: true }, 7100), /진행 중/);
  assert.equal(JSON.stringify(a.persisted()), before);
});

test("unchanged rule controls preserve the revision and keyword mode keeps the latest saved keyword", () => {
  const a = create(), id = a.raffle.id;
  const before = JSON.stringify(a.persisted());
  a.configureRaffle({ id, changes: { entryMode: "any", keyword: "!참여" } }, 1200);
  assert.equal(JSON.stringify(a.persisted()), before);
  a.configureRaffle({ id, changes: { keyword: "!새참여" } }, 1300);
  a.configureRaffle({ id, changes: { entryMode: "keyword" } }, 1400);
  assert.equal(a.raffle.config.keyword, "!새참여");
  a.ingest(chat("old", "chzzk", "!참여"), 1500);
  a.ingest(chat("new", "chzzk", "!새참여"), 1501);
  assert.equal(a.candidates.has("chzzk:old"), false);
  assert.equal(a.candidates.has("chzzk:new"), true);
  a.configureRaffle({ id, changes: { entryMode: "any", keyword: "" } }, 1600);
  a.configureRaffle({ id, changes: { entryMode: "keyword" } }, 1700);
  assert.equal(a.raffle.config.keyword, "!참여");
});
