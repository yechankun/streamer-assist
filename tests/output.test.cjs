const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { AudienceTools } = require("../electron/audience.cjs");
const { outputFrame, outputNames, wheels } = require("../electron/output-frame.cjs");
const { OutputWindow } = require("../electron/output-window.cjs");
const { setWindowExclusion, changeWorkspaceExclusion, incompleteExclusion } = require("../electron/workspace-capture.cjs");

const platforms = ["chzzk", "youtube", "twitch"];
const config = {
  title: "같이 게임할 분", platforms, entryMode: "keyword", keyword: "!참여",
  subscribersOnly: false, excludeWinners: true, timerSeconds: 60,
};
function setup() {
  const draft = {
    "roulette.view": "stage", "roulette.title": "게임 고르기",
    "roulette.items": [{ name: "게임 A", weight: 2, id: "PRIVATE" }, { name: "게임 B", weight: 3, id: "PRIVATE" }],
    "roulette.origin": { kind: "manual" }, "roulette.library": "PRIVATE",
  };
  const workspace = {
    layout: { value: { windows: [{ tabs: [{ id: "wheel", kind: "roulette", mode: "loaded" }] }] } },
    draft: () => draft, epochs: { wheel: 1 },
  };
  const context = {
    now: 2000, workspace, preferences: { raffleNameSize: 24, raffleCharacterEnabled: true, broadcastProfile: "PRIVATE" },
    connections: Object.fromEntries(platforms.map(p => [p, "연결됨"])),
    engine: { audience: new AudienceTools(), pollResults: [], roundNow: () => context.now, current: { title: "PRIVATE" } },
  };
  return context;
}
function start(ctx, n = 3) {
  const a = ctx.engine.audience;
  a.startRaffle(config, 1000);
  for (let i = 0; i < n; i++) {
    a.ingest({ platform: platforms[i % 3], id: "PRIVATE-event-" + i, userId: "PRIVATE-user-" + i,
      name: "참가자" + i, text: "!참여 PRIVATE-message", subscriber: i % 2 === 0 }, 1100 + i);
  }
  return { kind: "raffle", id: a.raffle.id };
}
function poll(ctx, overrides = {}) {
  ctx.engine.poll = { id: "PRIVATE-identifier", mode: "chat", question: "오늘의 게임", options: ["A", "B"],
    platforms, counts: [137, 313], chatPrefix: "!투표", active: true, endsAt: 5000, recordingId: "PRIVATE",
    youtubeMessageId: "PRIVATE", settingsHistory: [{ question: "PRIVATE" }], ...overrides };
  return { kind: "poll", id: ctx.engine.poll.id };
}
const wheel = { kind: "roulette", id: "wheel", epoch: 1 };
const noPrivate = obj => assert.doesNotMatch(JSON.stringify(obj), /PRIVATE|recording|userId|chatId|lastMessage|voters|settingsHistory|selectedVoice|profileObserved/);

test("the only source-free view is standby and unrelated operations cannot be selected", () => {
  const ctx = setup();
  assert.deepEqual(outputFrame(null, ctx), { kind: "standby" });
  for (const kind of ["ai", "timeline", "viewerChat", "recording", "settings", "history", "__proto__"]) {
    assert.equal(outputFrame({ kind, id: "PRIVATE" }, ctx), null);
  }
  assert.deepEqual(outputNames(null, ctx, 0), []);
  assert.equal(outputFrame({ kind: "break", until: 62001 }, ctx).seconds, 61);
  assert.equal(outputFrame({ kind: "break", until: 0 }, ctx).seconds, 0);
});
test("only current entrants' names and platforms appear on the public roster", () => {
  const ctx = setup(), source = start(ctx, 250), a = ctx.engine.audience;
  const view = outputFrame(source, ctx);
  assert.equal(view.seconds, 59);
  assert.equal(view.count, 250);
  assert.equal(view.keyword, "!참여");
  assert.deepEqual(outputNames(source, ctx, 0)[0], { name: "참가자0", platform: "chzzk" });
  assert.equal(outputNames(source, ctx, 0).length, 120);
  assert.equal(outputNames(source, ctx, 240).length, 10);
  for (const start of [-1, NaN, "0", 0.5, 250, 1e12]) assert.deepEqual(outputNames(source, ctx, start), []);
  assert.deepEqual(outputNames({ ...source, id: "other" }, ctx, 1), []);
  noPrivate([view, outputNames(source, ctx, 0)]);
  a.toggleRaffle({ id: source.id, field: "platforms", platform: "youtube", visiblePlatforms: platforms }, ctx.now);
  assert.equal(outputFrame(source, ctx).count, 167);
  assert.deepEqual(outputNames(source, ctx, 1)[0], { name: "참가자2", platform: "twitch" });
  assert.equal(outputNames(source, ctx, 120).length, 47);
  assert.deepEqual(outputNames(source, ctx, 167), []);
  assert.ok(outputNames(source, ctx, 0).every(row => row.platform !== "youtube"));
  assert.equal(a.rosterRows.length, 250);
  ctx.connections.chzzk = "미연결";
  ctx.connections.twitch = "미연결";
  assert.equal(outputFrame(source, ctx).phase, "paused");
  assert.equal(outputFrame(source, ctx).keyword, null);
  a.rosterRows[0].name = "시청자 PRIVAT";
  assert.equal(outputNames(source, ctx, 0)[0].name, "시청자");
});
test("roster pages remain valid on append and expire for profile and eligibility edits", () => {
  const ctx = setup(), source = start(ctx, 120), a = ctx.engine.audience;
  const initial = outputFrame(source, ctx);
  a.ingest({ platform: "chzzk", userId: "new", name: "새 참여자", text: "!참여" }, 2001);
  const appended = outputFrame(source, ctx);
  assert.equal(appended.count, 121);
  assert.equal(appended.revision, initial.revision);
  assert.equal(appended.eligibilityRevision, initial.eligibilityRevision);
  a.ingest({ platform: "chzzk", userId: "PRIVATE-user-0", name: "새 이름", text: "!", subscriber: true }, 2002);
  const edited = outputFrame(source, ctx);
  assert.ok(edited.revision > initial.revision);
  assert.equal(a.snapshot().raffle.rosterEditRevision, edited.revision);
  assert.equal(edited.eligibilityRevision, initial.eligibilityRevision);
  assert.equal(outputNames(source, ctx, 0)[0].name, "새 이름");
  a.configureRaffle({ id: source.id, changes: { subscribersOnly: true } }, 2003);
  assert.ok(outputFrame(source, ctx).eligibilityRevision > edited.eligibilityRevision);
  assert.equal(outputNames(source, ctx, 0).length, 60);
});
test("filtered pages keep entry order, resume incrementally and clear when all platforms are off", () => {
  const ctx = setup(), source = start(ctx, 800), a = ctx.engine.audience;
  const set = changes => a.configureRaffle({ id: source.id, changes }, ctx.now);
  set({ subscribersOnly: true });
  const isEligible = a.isEligible.bind(a);
  let scans = 0;
  a.isEligible = row => { scans++; return isEligible(row); };
  assert.equal(outputNames(source, ctx, 0).at(-1).name, "참가자238");
  assert.ok(scans <= 240);
  scans = 0;
  assert.equal(outputNames(source, ctx, 60).at(-1).name, "참가자358");
  assert.ok(scans <= 121);
  assert.equal(outputNames(source, ctx, 360).length, 40);
  a.ingest({ platform: "twitch", userId: "last", name: "추가", text: "!참여", subscriber: true }, ctx.now);
  assert.equal(outputNames(source, ctx, 360).at(-1).name, "추가");
  a.ingest({ platform: "chzzk", userId: "PRIVATE-user-0", name: "참가자0", text: "!", subscriber: false }, ctx.now);
  assert.equal(outputNames(source, ctx, 0)[0].name, "참가자2");
  set({ platforms: [] });
  assert.equal(outputFrame(source, ctx).count, 0);
  assert.deepEqual(outputNames(source, ctx, 0), []);
  set({ subscribersOnly: false, platforms });
  assert.equal(outputFrame(source, ctx).count, 801);
  assert.equal(outputNames(source, ctx, 1)[0].name, "참가자1");
});
test("the winner uses the real reel clock and never sends chat, regardless of animation changes", () => {
  const ctx = setup(), source = start(ctx, 300), a = ctx.engine.audience;
  const draw = a.drawRaffle(false, ctx.now, () => 179);
  assert.ok(a.winnerChat.lastMessage);
  ctx.preferences.drawAnimationsEnabled = false;
  const frame = outputFrame(source, ctx);
  assert.equal(frame.kind, "drawing");
  assert.equal(frame.total, 300);
  assert.equal(frame.rows.length, 96);
  assert.equal(frame.rows.find(row => row.index === 0).participant.name, draw.winner.name);
  assert.equal(frame.winner, undefined);
  assert.deepEqual(outputNames(source, ctx, 0), []);
  noPrivate(frame);
  ctx.now = draw.endsAt;
  const winner = outputFrame(source, ctx);
  assert.equal(winner.kind, "winner");
  assert.equal(winner.winner.name, draw.winner.name);
  noPrivate(winner);
  a.closeWinnerChat(draw.id);
  const closed = outputFrame(source, ctx);
  assert.equal(closed.phase, "closed");
  assert.equal(closed.keyword, null);
  assert.equal(closed.count, 299);
  assert.ok(!outputNames(source, ctx, 120).some(row => row.name === draw.winner.name));
  a.startRaffle({ ...config, title: "PRIVATE" }, ctx.now + 1);
  assert.equal(outputFrame(source, ctx), null);
});
test("hidden and incomplete native totals have no public counts, even for previously mixed polls", () => {
  const ctx = setup(), source = poll(ctx, { resultsHidden: true });
  assert.equal(outputFrame(source, ctx).counts, null);
  noPrivate(outputFrame(source, ctx));
  const p = ctx.engine.poll;
  Object.assign(p, { mode: "native", platforms: ["chzzk"], resultsHidden: false,
    dataPlatforms: ["youtube", "chzzk"], counts: [2, 1], youtubeCounts: [3, 4], youtubeTallyFinal: false });
  assert.deepEqual(outputFrame(source, ctx).counts, [5, 5]);
  p.closeRequestedAt = 2000;
  assert.equal(outputFrame(source, ctx).phase, "closing");
  assert.equal(outputFrame(source, ctx).prefix, "!투표");
  assert.equal(outputFrame(source, ctx).counts, null);
  p.active = false;
  assert.equal(outputFrame(source, ctx).phase, "pending");
  assert.equal(outputFrame(source, ctx).counts, null);
  p.youtubeTallyFinal = true;
  assert.deepEqual(outputFrame(source, ctx).counts, [5, 5]);
  p.dataPlatforms = p.platforms = ["youtube"];
  assert.deepEqual(outputFrame(source, ctx).counts, [3, 4]);
  p.settingsHistory.push({ platforms: ["twitch"] });
  assert.deepEqual(outputFrame(source, ctx).counts, [5, 5]);
  p.youtubeCounts = [3];
  assert.equal(outputFrame(source, ctx).counts, null);
  p.id = "replacement";
  assert.equal(outputFrame(source, ctx), null);
});
test("donation instructions use the current amount, currency and only reachable platforms", () => {
  const ctx = setup(), a = ctx.engine.audience;
  a.startDonation({ question: "미션", options: ["노래", "춤"], platforms: ["chzzk", "youtube"], chatPrefix: "",
    currency: "KRW", minimumMicros: 1e9, plural: true, resultsHidden: true, timerSeconds: null }, 1000);
  const source = { kind: "donation", id: a.donationPoll.id };
  ctx.connections.youtube = "미연결";
  const frame = outputFrame(source, ctx);
  assert.equal(frame.prefix, "");
  assert.deepEqual(frame.platforms, ["chzzk"]);
  assert.deepEqual(frame.price, { amount: 1000, currency: "KRW", plural: true });
  assert.equal(frame.counts, null);
  ctx.connections.chzzk = "미연결";
  assert.equal(outputFrame(source, ctx).price, null);
});
test("hidden poll weights cannot reappear through a derived roulette, including an archived source", () => {
  const ctx = setup(), source = poll(ctx, { active: false });
  const draft = ctx.workspace.draft();
  draft["roulette.origin"] = source;
  assert.equal(wheels(ctx.workspace, ctx.engine).length, 1);
  noPrivate(outputFrame(wheel, ctx));
  ctx.engine.poll.resultsHidden = true;
  assert.equal(outputFrame(wheel, ctx), null);
  assert.deepEqual(wheels(ctx.workspace, ctx.engine), []);
  ctx.engine.pollResults.push(ctx.engine.poll);
  poll(ctx, { id: "new" });
  assert.equal(outputFrame(wheel, ctx), null);
  ctx.engine.pollResults[0].resultsHidden = false;
  assert.equal(outputFrame(wheel, ctx).kind, "roulette");
  ctx.workspace.epochs.wheel++;
  assert.equal(outputFrame(wheel, ctx), null);
});

class TestWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.frames = [];
    this.webContents = Object.assign(new EventEmitter(), {
      mainFrame: {}, setWindowOpenHandler() {}, setAudioMuted: enabled => { this.muted = enabled; },
      send: (channel, value) => { assert.equal(channel, "output:frame"); this.frames.push(value); },
    });
    this.event = { sender: this.webContents, senderFrame: this.webContents.mainFrame };
  }
  isMinimized() { return true; }
  restore() { this.restored = true; }
  show() {}
  focus() {}
  loadFile() { return Promise.resolve(); }
  isDestroyed() { return !!this.destroyed; }
  destroy() { this.destroyed = true; this.emit("closed"); }
}
function output(t) {
  const ctx = setup(), errors = [];
  const target = new OutputWindow({
    BrowserWindow: TestWindow, read: () => ctx, changed: () => {}, failed: msg => errors.push(msg),
    workArea: () => ({ width: 1600, height: 900 }),
  });
  t.after(() => target.close());
  return { ctx, errors, target };
}
test("the output bridge requires the current owner, its main frame and the published sequence", t => {
  const { ctx, target } = output(t), source = start(ctx);
  target.select(source);
  const win = target.win;
  assert.ok(win.muted && win.options.webPreferences.sandbox && !win.options.webPreferences.nodeIntegration);
  assert.deepEqual(win.frames, []);
  const other = { sender: {}, senderFrame: win.event.senderFrame };
  target.connected(other);
  assert.deepEqual(win.frames, []);
  target.connected(win.event);
  const version = win.frames[0].sequence;
  assert.equal(target.names(win.event, version, 0).length, 3);
  assert.deepEqual(target.names(other, version, 0), []);
  assert.deepEqual(target.names({ sender: win.webContents, senderFrame: {} }, version, 0), []);
  target.select({ kind: "standby" });
  assert.equal(win.frames.at(-1).kind, "standby");
  assert.equal(win.restored, undefined);
  assert.deepEqual(target.names(win.event, version, 0), []);
  target.select(source);
  assert.deepEqual(target.names(win.event, version, 0), []);
  target.close();
  assert.equal(target.status().open, false);
  target.select({ kind: "standby" });
  assert.deepEqual(target.win.frames, []);
  target.connected(target.win.event);
  assert.equal(target.win.frames.length, 1);
});
test("a break expires to standby, invalid durations do not replace it and previous rounds never return", t => {
  const { ctx, target } = output(t);
  target.select(poll(ctx));
  const win = target.win;
  target.connected(win.event);
  target.select({ kind: "break", minutes: 2 });
  assert.equal(win.frames.at(-1).seconds, 120);
  for (const minutes of [0, 121, "2", 1.2, Infinity]) assert.throws(() => target.select({ kind: "break", minutes }));
  assert.throws(() => target.select({ kind: "history", id: "PRIVATE" }));
  ctx.now += 120001;
  target.refresh(true);
  assert.equal(win.frames.at(-1).kind, "standby");
  assert.equal(target.status().source, null);
  assert.equal(target.timer, null);
});
test("returning to a wheel editor and refreshing the audience renderer cannot auto-publish a changed draft", t => {
  const { ctx, target } = output(t);
  target.select(wheel);
  const win = target.win;
  const draft = ctx.workspace.draft();
  draft["roulette.view"] = "setup";
  target.workspaceChanged();
  draft["roulette.view"] = "stage";
  draft["roulette.title"] = "PRIVATE";
  target.workspaceChanged();
  target.connected(win.event);
  assert.equal(win.frames.at(-1).kind, "standby");
  draft["roulette.title"] = "원래 룰렛";
  target.select(wheel);
  assert.equal(win.frames.at(-1).kind, "roulette");
  draft["roulette.items"][0].name = "PRIVATE";
  target.workspaceChanged();
  assert.equal(win.frames.at(-1).kind, "standby");
  noPrivate(win.frames);
});
test("chat traffic cannot restart the reel and malformed input cannot leave prior content up", t => {
  const { ctx, target, errors } = output(t), source = start(ctx);
  target.select(source);
  const win = target.win;
  target.connected(win.event);
  const draw = ctx.engine.audience.drawRaffle(false, ctx.now, () => 1);
  for (let i = 0; i < 30; i++) { ctx.now += 75; target.refresh(true); }
  assert.equal(win.frames.filter(frame => frame.kind === "drawing").length, 1);
  ctx.now = draw.endsAt;
  target.refresh(true);
  assert.equal(win.frames.at(-1).kind, "winner");
  target.select(wheel);
  ctx.workspace.draft()["roulette.items"] = [];
  target.refresh(true);
  assert.equal(win.frames.at(-1).kind, "standby");
  assert.equal(errors.length, 1);
});
test("workspace capture changes roll back across all windows and failed new windows are marked", () => {
  function operator() {
    return {
      exclude: false, blocked: false, isDestroyed: () => false,
      setContentProtection(value) { if (!this.blocked) this.exclude = value; },
      isContentProtected() { return this.exclude; },
    };
  }
  const values = { excludeWorkspaceCapture: false };
  const prefs = { value: values, setCaptureExclusion(value) { values.excludeWorkspaceCapture = value; } };
  const first = operator(), second = operator(), list = [first, second];
  second.blocked = true;
  assert.throws(() => changeWorkspaceExclusion(list, prefs, true));
  assert.equal(first.exclude, false);
  assert.equal(values.excludeWorkspaceCapture, false);
  assert.equal(incompleteExclusion(list), false);
  second.blocked = false;
  changeWorkspaceExclusion(list, prefs, true);
  const next = operator();
  next.blocked = true;
  assert.throws(() => setWindowExclusion(next, true));
  assert.ok(incompleteExclusion([...list, next]));
  next.blocked = false;
  list.push(next);
  changeWorkspaceExclusion(list, prefs, true);
  assert.equal(incompleteExclusion(list), false);
  assert.ok(list.every(win => win.exclude));
  prefs.setCaptureExclusion = () => { throw Error("test write error"); };
  assert.throws(() => changeWorkspaceExclusion(list, prefs, false));
  assert.ok(list.every(win => win.exclude));
});
