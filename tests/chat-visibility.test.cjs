const test = require("node:test");
const assert = require("node:assert/strict");
const { ChatVisibility } = require("../electron/chat-visibility.cjs");
const { Engine } = require("../electron/engine.cjs");

const target = { platform: "chzzk", userId: "fixture", name: "테스트 당첨자" };
const chat = (text, timestamp) => ({ ...target, id: text, text, timestamp });

test("the eye follows one account across reopened rooms and draws without filtering other viewers", () => {
  const gate = new ChatVisibility(), engine = new Engine();
  const other = { ...target, userId: "another" }, twin = { ...target, platform: "twitch" };
  engine.audience.startRaffle({ title: "개별 표시", platforms: ["chzzk"], entryMode: "any", keyword: "", subscribersOnly: false, excludeWinners: false }, 1000);
  engine.ingest(chat("opening", 1100), 1100);
  const { participant: { key } } = engine.openViewerChat(1, target, 1200);
  engine.audience.drawRaffle(true, 1200, () => 0);
  const winner = () => gate.audience(engine.snapshot().audience, key).raffle.winnerChat;
  const view = () => gate.project(engine.viewerChats.snapshot(1));
  gate.setPerson(key, true, 0, 1250);
  assert.equal(winner().lastMessage, null);
  assert.equal(view().visibility.hidden, true);
  assert.equal(gate.hidden, false);
  for (const [person, body] of [[other, "another viewer"], [twin, "other platform"]]) {
    engine.ingest({ ...chat(body, 1300), ...person }, 1300);
    assert.equal(gate.project(engine.openViewerChat(2, person, 1301)).lastMessage.text, body);
  }
  engine.ingest(chat("hidden", 1400), 1400);
  engine.openViewerChat(1, target, 1450);
  assert.equal(view().lastMessage, null);
  assert.deepEqual(winner().messages, []);
  gate.set(true, 0, 1500);
  assert.equal(gate.project(engine.viewerChats.snapshot(2)).lastMessage, null);
  gate.set(false, gate.revision, 1600);
  engine.ingest(chat("still hidden", 1650), 1650);
  assert.equal(winner().visibility.hidden, true);
  assert.deepEqual(view().messages, []);
  assert.throws(() => gate.setPerson(key, false, 0, 1700));
  gate.setPerson(key, false, view().visibility.revision, 1700);
  engine.ingest(chat("fresh", 1800), 1800);
  engine.ingest(chat("late", 1690), 1900);
  for (const room of [winner(), view()]) {
    assert.equal(room.lastMessage, null);
    assert.deepEqual(room.messages.map(m => m.text), ["fresh"]);
    assert.equal(room.messages[0].position, room.messageCount - 1);
  }
  assert.equal(engine.audience.winnerChat.lastMessage.text, "opening");
});

test("hiding applies across winner and viewer windows without mutating the draw or stored chat", () => {
  const gate = new ChatVisibility(), engine = new Engine();
  engine.audience.startRaffle({ title: "표시 검사", platforms: ["chzzk"], entryMode: "any", keyword: "", subscribersOnly: false, excludeWinners: false }, 1000);
  engine.ingest(chat("opening", 1100), 1100);
  engine.openViewerChat(1, target, 1200);
  const draw = engine.audience.drawRaffle(true, 1200, () => 0);
  engine.ingest(chat("waiting", 1300), 1300);
  const before = engine.snapshot().audience;
  assert.equal(gate.audience(before), before);
  assert.equal(before.raffle.winnerChat.lastMessage.text, "opening");
  gate.set(true, 0, 1400);
  engine.ingest(chat("hidden", 1500), 1500);
  engine.openViewerChat(2, target, 1600);
  const views = () => [gate.audience(engine.snapshot().audience).raffle.winnerChat,
    ...[1, 2].map(owner => gate.project(engine.viewerChats.snapshot(owner)))];
  const stored = engine.checkpoint();
  for (const view of views()) {
    assert.equal(view.lastMessage, null);
    assert.deepEqual(view.messages, []);
    assert.equal(view.messageCount, 0);
  }
  const raffle = gate.audience(engine.snapshot().audience).raffle;
  assert.equal(raffle.latestDraw.id, draw.id);
  assert.equal(raffle.latestDraw.winner.name, target.name);
  assert.equal(raffle.candidateCount, 1);
  assert.equal(engine.audience.winnerChat.messages.at(-1).text, "hidden");
  assert.equal(engine.viewerChats.snapshot(2).lastMessage.text, "hidden");
  gate.set(false, gate.revision, 1700);
  assert.deepEqual(engine.checkpoint().liveChatOpenings, stored.liveChatOpenings);
  assert.equal(gate.project(engine.openViewerChat(3, target, 1701)).lastMessage, null);
  engine.ingest(chat("new", 1800), 1800);
  engine.ingest(chat("late", 1550), 1900);
  for (const view of views()) {
    assert.equal(view.lastMessage, null);
    assert.deepEqual(view.messages.map(row => row.text), ["new"]);
    assert.equal(view.messages[0].position, view.messageCount - 1);
  }
  assert.equal(gate.project(engine.openViewerChat(4, target, 2000)).lastMessage.text, "new");
});

test("a stale or malformed resume cannot reveal an older window or a delayed archive opening", () => {
  const gate = new ChatVisibility();
  const room = { lastMessage: null, loading: true, messages: [], messageCount: 0 };
  assert.equal(gate.project(null), null);
  assert.throws(() => gate.set("false", 0));
  gate.set(true, 0, 1000);
  const first = gate.revision;
  gate.set(true, first, 1050);
  assert.throws(() => gate.set(false, first, 1070));
  assert.throws(() => gate.set(false, undefined, 1090));
  assert.equal(gate.hidden, true);
  assert.equal(gate.project(room).loading, true);
  gate.set(false, gate.revision, 1100);
  for (const [timestamp, receivedAt] of [[1200, 1000], [1000, 1200], [1100, 1100], [1200, undefined]]) {
    const restored = { ...room, loading: false, lastMessage: { ...chat("old", timestamp), receivedAt } };
    assert.equal(gate.project(restored).lastMessage, null);
    assert.equal(gate.allows(restored.lastMessage), false);
  }
  assert.equal(gate.allows({ timestamp: 1101, receivedAt: 1102 }), true);
  gate.set(true, gate.revision, 1200);
  assert.equal(gate.allows({ timestamp: 1300, receivedAt: 1300 }), false);
  gate.set(false, gate.revision, 1400);
  assert.equal(gate.allows({ timestamp: 1300, receivedAt: 1300 }), false);
});
