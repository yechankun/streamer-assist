const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ViewerChats } = require("../electron/viewer-chat.cjs");
const { Engine } = require("../electron/engine.cjs");
const { participantKey } = require("../electron/chat-analysis.cjs");
const target = { platform: "chzzk", userId: "viewer", name: "같은 이름" };
const chat = (id, extra = {}) => ({ ...target, id, text: "메시지 " + id, timestamp: 1100, ...extra });

test('a sender clock ahead of the receiver cannot pin a viewer opening message and profile', () => {
  const rooms = new ViewerChats('salt');
  rooms.ingest(chat('ahead',{timestamp:10000,name:'과거 이름',subscriber:true}),1100);
  rooms.ingest(chat('current',{timestamp:1200,name:'현재 이름',subscriber:false}),1200);
  rooms.ingest(chat('delayed',{timestamp:1150,name:'지연 이름',subscriber:true}),1300);
  const room=rooms.open(1,target,1400);
  assert.equal(room.lastMessage.text,'메시지 current');
  assert.equal(room.participant.name,'현재 이름');assert.equal(room.participant.subscriber,false);
});
test('a fresh chat sent before opening but delivered afterwards is shown once without replacing the frozen opening',()=>{
  const rooms=new ViewerChats('salt');rooms.ingest(chat('opening',{timestamp:1000}),1000);const room=rooms.open(1,target,1200);
  rooms.ingest(chat('late',{timestamp:1150,text:'late before opening'}),1300);rooms.ingest(chat('late',{timestamp:1150,text:'late before opening'}),1301);
  rooms.ingest(chat('queued',{timestamp:1160,text:'received before opening, dispatched after'}),1170);
  assert.equal(rooms.snapshot(1).id,room.id);assert.equal(rooms.snapshot(1).lastMessage.text,'메시지 opening');assert.deepEqual(rooms.snapshot(1).messages.map(row=>row.text),['late before opening','received before opening, dispatched after']);
});

test("viewer previews isolate exact accounts and windows, freeze the previous chat and ignore replay/duplicates", () => {
  const rooms = new ViewerChats("salt");
  rooms.ingest(chat("before"), 1100);
  const first = rooms.open(1, target, 1200);
  rooms.open(2, { ...target, platform: "youtube" }, 1200);
  assert.equal(first.lastMessage.text, "메시지 before");
  for (const extra of [{ userId: "other" }, { platform: "youtube" }, { historical: true }, { replay: true }, { timestamp: 1100 }, { kind: "donation" }])
    rooms.ingest(chat("ignored", { timestamp: 1300, ...extra }), 1300);
  rooms.ingest(chat("live", { timestamp: 1300 }), 1300);
  rooms.ingest(chat("live", { timestamp: 1300 }), 1301);
  assert.equal(rooms.snapshot(1).messageCount, 2);
  assert.equal(rooms.snapshot(1).lastMessage.text, "메시지 before");
  assert.equal(rooms.snapshot(2).messages[0].id, "youtube:ignored");
  assert.deepEqual(rooms.snapshot(1).messages.map(row=>row.id),["chzzk:ignored","chzzk:live"]);
  rooms.close(1, "stale"); assert.ok(rooms.snapshot(1));
  rooms.close(1, first.id); assert.equal(rooms.snapshot(1), null); assert.ok(rooms.snapshot(2));
});

test("history participant keys open the same live identity, with bounded memory and no saved chat previews", () => {
  const engine = new Engine(); const rooms = engine.viewerChats;
  const key = participantKey(engine.identitySalt, target.platform, target.userId);
  rooms.open(1, { platform: target.platform, name: target.name, participantKey: key }, 1000);
  for (let index = 0; index < 100; index++) engine.ingest(chat(String(index), { timestamp: 1100 + index, text: "runtime-preview-" + index }), 1100 + index);
  assert.equal(rooms.snapshot(1).messageCount, 100); assert.equal(rooms.snapshot(1).messages.length, 50);
  assert.equal(rooms.snapshot(1).messages[0].text, "runtime-preview-50");
  engine.ingest(chat("0", { timestamp: 1200, text: "duplicate old message" }), 1200);
  assert.equal(rooms.snapshot(1).messageCount, 100, "duplicates remain suppressed after leaving the visible 50-message window");
  assert.equal(JSON.stringify(engine.persisted()).includes("runtime-preview"), false);
  for (let index = 0; index < 1000; index++) rooms.ingest(chat(String(index), { userId: "other-" + index }), 2000);
  assert.equal(rooms.recent.size, 500);
  assert.equal(rooms.open(2, target, 400000).lastMessage, null);
  assert.throws(() => rooms.open(3, { ...target, userId: "", participantKey: "invalid" }));
});

test("a raffle entrant's last chat remains available when the general recent chat has expired or been evicted", () => {
  const rooms = new ViewerChats("salt");
  rooms.ingest(chat("raffle-entry"), 1100);
  const lastRaffleMessage = rooms.open(1, target, 1200).lastMessage;
  assert.equal(rooms.open(1, target, 301100, lastRaffleMessage).lastMessage, lastRaffleMessage);
  assert.equal(rooms.open(1, target, 301100).lastMessage, null);
  const historyTarget = { platform: target.platform, name: target.name,
    participantKey: participantKey("salt", target.platform, target.userId) };
  assert.equal(rooms.open(1, historyTarget, 301100, lastRaffleMessage).lastMessage, null);

  for (let index = 0; index < 500; index++) {
    rooms.ingest(chat("other-" + index, { userId: "another-viewer-" + index, timestamp: 1500 }), 1500);
  }
  assert.equal(rooms.open(1, target, 2000).lastMessage, null);
  assert.equal(rooms.open(1, target, 2000, lastRaffleMessage).lastMessage, lastRaffleMessage);

  rooms.ingest(chat("newer", { timestamp: 2200 }), 2200);
  assert.equal(rooms.open(1, target, 2300, lastRaffleMessage).lastMessage.text, "메시지 newer");
});

test("history and raffle entry points resolve the same retained live chat and current identity", () => {
  const engine = new Engine();
  engine.audience.startRaffle({ title: "직전 채팅 검사", platforms: ["chzzk"], entryMode: "any", keyword: "", subscribersOnly: false, excludeWinners: false }, 1000);
  engine.ingest(chat("entry", { name: "현재 이름", subscriber: true }), 1100);
  const history = { platform: target.platform, name: "과거 이름", subscriber: false,
    participantKey: participantKey(engine.identitySalt, target.platform, target.userId) };
  const room = engine.openViewerChat(1, history, 400000);
  assert.equal(room.lastMessage.text, "메시지 entry");
  assert.equal(room.participant.name, "현재 이름");
  assert.equal(room.participant.subscriber, true);
  assert.equal(room.participant.userId, undefined, "raw identifiers stay out of the room snapshot");
  assert.equal(engine.openViewerChat(2, target, 400000).lastMessage.text, room.lastMessage.text);
  assert.equal(engine.openViewerChat(3, { ...history, platform: "youtube" }, 400000).lastMessage, null);
});

test("live preview identities replace old history labels and preserve unknown subscription observations", () => {
  const rooms = new ViewerChats("salt");
  rooms.ingest(chat("profile", { name: "최신 이름", subscriber: true }), 1100);
  const history = { platform: target.platform, name: "이전 이름", subscriber: false,
    participantKey: participantKey("salt", target.platform, target.userId) };
  const room = rooms.open(1, history, 1200);
  assert.equal(room.participant.name, "최신 이름");
  assert.equal(room.participant.subscriber, true);
  rooms.ingest(chat("renamed", { name: "바뀐 이름", timestamp: 1300 }), 1300);
  assert.equal(rooms.snapshot(1).participant.name, "바뀐 이름");
  assert.equal(rooms.snapshot(1).participant.subscriber, true);
  rooms.ingest(chat("unsubscribed", { timestamp: 1400, subscriber: false, name: undefined }), 1400);
  assert.equal(rooms.snapshot(1).participant.subscriber, false);
  rooms.ingest(chat("replay", { timestamp: 1500, name: "오래된 다시보기", replay: true }), 1500);
  assert.equal(rooms.snapshot(1).participant.name, "바뀐 이름");
});
