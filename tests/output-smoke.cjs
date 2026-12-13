// Real operator and audience renderers, with a temporary profile and synthetic chat only.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { waitFor, settleUI } = require("./layout-check.cjs");
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);
app.setPath("userData", profile);
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
fs.mkdirSync(profile, { recursive: true });
fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({
  autoRecord: false, trayEnabled: true, drawAnimationsEnabled: true, raffleCharacterEnabled: true, chatSpeechEnabled: false,
}));
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F21";
require("../electron/oauth.cjs").AuthManager.prototype.monitoringChannels = () => [];
let main, stage, engine, connections, phase = "loading", rollover = 0;
const frames = [], channels = new Set();
const affinity = win => {
  const lib = require("koffi").load(path.join(process.env.SystemRoot, "System32", "user32.dll"));
  const read = lib.func("int __stdcall GetWindowDisplayAffinity(uintptr_t handle, _Out_ uint32_t *value)");
  const handle = win.getNativeWindowHandle(), result = [0];
  return read(handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE(), result) ? result[0] : null;
};
const platforms = require("../electron/platforms.cjs");
platforms.Platforms = class extends platforms.Platforms {
  constructor(...args) { super(...args); engine = this.engine; connections = this; }
};
const js = (win, fn, ...args) => win.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")");
const screenText = () => js(stage, () => document.body.innerText);
const root = (fn, ...args) => js(main, fn, ...args);
const workspace = async (action, data) => {
  const result = await root((a, d) => window.assist.workspace(a, d), action, data);
  assert.ok(result.ok, result.error);
  return result.data;
};
async function sync() {
  assert.ok((await root(() => window.assist.call("state"))).ok);
  await settleUI(main);
}
async function shot(name, win = stage, publicName) {
  if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS !== "1") return;
  const folder = path.join(__dirname, "../release/streamer-output");
  fs.mkdirSync(folder, { recursive: true });
  // Warm up a hidden compositor before reading its pixels. An initial capture
  // can still be the previous animation frame even after the DOM has changed.
  if (win === main) await settleUI(main);
  const shots = [[name, win]];
  if (publicName) shots.push([publicName, stage]);
  await Promise.all(shots.map(async ([, target]) => {
    await target.webContents.capturePage();
    target.webContents.invalidate();
  }));
  await new Promise(resolve => setTimeout(resolve, name === "winner" ? 1550 : ["roulette-result", "settings", "control", "quick"].includes(name) ? 800 : 130));
  // Capture both clocks in one turn, even if saving the operator PNG is slow.
  const pages = await Promise.all(shots.map(([, target]) => target.webContents.capturePage()));
  shots.forEach(([label], i) => {
    assert.ok(!pages[i].isEmpty(), label);
    fs.writeFileSync(path.join(folder, label + ".png"), pages[i].toPNG());
  });
}
async function click(s) {
  await waitFor(() => root(sel => !!document.querySelector(sel + ":enabled"), s), s);
  await root(sel => document.querySelector(sel).click(), s);
  await new Promise(resolve => setTimeout(resolve, 24));
}
async function input(s, value) {
  await root((sel, v) => {
    const e = document.querySelector(sel);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, v);
    e.dispatchEvent(new Event("input", { bubbles: true }));
  }, s, String(value));
  await new Promise(resolve => setTimeout(resolve, 24));
}
async function menu() {
  if (!await root(() => document.querySelector("#output-panel").matches(":popover-open"))) await click(".output-trigger");
  await waitFor(() => root(() => !!document.querySelector("#output-panel:popover-open")), "output menu");
}
async function select(kind) {
  await menu();
  await click('[data-output-tool="' + kind + '"]');
  await waitFor(() => root(() => !document.querySelector("#output-panel:popover-open")), "selection applied");
  await check(kind);
}
async function check(kind, content = "") {
  await waitFor(() => stage && !stage.isDestroyed() && js(stage, (k, text) =>
    document.querySelector(".audience-screen")?.dataset.screen === k && document.body.innerText.includes(text), kind, content),
    kind + " screen " + content, 9000);
  await settleUI(stage);
  assert.equal(stage.getTitle(), "Streamer Assist · 송출", "a title-matched capture follows every scene");
  assert.notEqual(main.getTitle(), stage.getTitle());
  assert.doesNotMatch(await screenText(), /PRIVATE|방송 타임라인|기록 중|프로필|설정|AI 분석|채팅 기록/);
  assert.equal(await js(stage, () => document.querySelectorAll("button,input,select,textarea,nav,dialog,a").length), 0);
}
async function checkHeader(width, height) {
  main.setContentSize(width, height);
  await waitFor(() => root(w => window.innerWidth === w, width), "header " + width);
  const bounds = await root(() => {
    const strip = document.querySelector(".workspace-tabstrip");
    const tabs = [...strip.querySelectorAll("[data-tab]")];
    const header = document.querySelector(".app-header");
    const quick = document.querySelector(".output-quick")?.getBoundingClientRect();
    return { hidden: tabs.filter(t => !t.offsetWidth).length, count: tabs.length, strip: strip.clientWidth, contents: strip.scrollWidth,
      header: header.clientWidth, content: header.scrollWidth, reachable: quick && !!document.elementFromPoint(quick.x + 7, quick.y + 7)?.closest(".output-quick") };
  });
  assert.ok(bounds.reachable && bounds.hidden === 0 && bounds.header >= bounds.content &&
    (bounds.count > 5 || bounds.strip + 1 >= bounds.contents), width + " header " + JSON.stringify(bounds));
}
function shortcut(win, key, chord = true) {
  let used = false;
  win.webContents.emit("before-input-event", { preventDefault() { used = true; } }, {
    key, code: key === "Escape" ? key : "Key" + key, type: "keyDown", control: chord, shift: chord,
  });
  assert.equal(used, true, key);
}
const selectors = { switch: '#output-panel [role="switch"]' };
const ids = ["chzzk", "youtube", "twitch"];
const raffle = { title: "오늘 함께 게임할 분", entryMode: "keyword", keyword: "!참여", platforms: ids,
  timerSeconds: 180, subscribersOnly: false, excludeWinners: true };
async function verify() {
  await waitFor(() => root(() => !!document.querySelector('[data-workspace-ready="true"]')), "workspace", 10000);
  if (process.argv.includes("--low-memory")) {
    assert.equal(app.isHardwareAccelerationEnabled(), false);
  }
  main.setContentSize(1280, 800);
  await sync();
  await shot("home", main);
  phase = "disconnected rehearsal";
  await click(".home-demo-start");
  await waitFor(() => root(() => !!document.querySelector(".home-demo-stop")), "test chat active");
  // A repeated command from another operator must not flip the switch back.
  assert.ok((await root(() => window.assist.call("demo", { enabled: true }))).ok);
  await click(".home-demo-stop");
  await waitFor(() => root(() => !!document.querySelector(".home-demo-start")), "test chat off");
  assert.ok(!engine.current && !stage);
  phase = "opening safe standby";
  await select("standby");
  assert.equal(stage.getTitle(), "Streamer Assist · 송출");
  assert.ok(stage.webContents.isAudioMuted());
  assert.notEqual(stage.webContents.session, main.webContents.session);
  assert.deepEqual(await js(stage, () => [typeof window.assist, typeof require, Object.keys(window.output).sort()]), ["undefined", "undefined", ["names", "subscribe"]]);
  const prefs = stage.webContents.getLastWebPreferences();
  assert.ok(prefs.contextIsolation && prefs.sandbox && !prefs.nodeIntegration && !prefs.devTools);
  stage.setContentSize(1280, 720);
  await check("standby", "잠시 후 만나요");
  await shot("standby");

  phase = "workspace capture exclusion";
  await menu();
  assert.equal(await root(s => document.querySelector(s).ariaChecked, selectors.switch), "false");
  if (process.platform === "win32") {
    await click(selectors.switch);
    await waitFor(() => main.isContentProtected(), "operator protection");
    assert.equal(stage.isContentProtected(), false);
    assert.equal(affinity(main), 17);
    assert.equal(affinity(stage), 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(profile, "preferences.json"))).excludeWorkspaceCapture, true);
    await workspace("open", { id: "timeline" });
    const before = new Set(BrowserWindow.getAllWindows());
    await workspace("new-window", { id: "timeline" });
    const other = () => BrowserWindow.getAllWindows().find(win => !before.has(win));
    await waitFor(other, "second protected operator window");
    const second = other();
    assert.ok(second.isContentProtected());
    assert.equal(affinity(second), 17);
    await menu();
    await click(selectors.switch);
    await waitFor(() => !main.isContentProtected() && !second.isContentProtected(), "all operators restored");
    assert.equal(stage.isContentProtected(), false);
    await check("standby");
  }
  await menu();
  await click(".output-break button");
  await check("break", "잠깐 쉬어 갈게요");
  assert.match(await screenText(), /0[45]:\d{2}/);
  await shot("break");
  shortcut(stage, "Escape", false);
  await check("standby");
  phase = "public roster while reviewing private settings";
  for (const p of ids) connections.status[p] = "연결됨";
  await workspace("open", { id: "raffle" });
  engine.audience.startRaffle(raffle);
  const names = ["온유", "새벽비", "로켓고양이", "구름산책", "별빛", "유자차", "네모난감자", "가을숲", "백야",
    "조용한바다", "바닐라라떼", "밤하늘", "라임소다", "지구별여행자", "치즈빵", "오후의햇살", "은하수", "푸른달",
    "코코아", "햇살가득", "달고나", "스노우볼", "늘봄", "피치", "민트초코", "초록잎", "파도소리", "단풍", "은빛바람"];
  for (const [i, name] of names.entries()) engine.ingest({ id: "PRIVATE-event-" + i, userId: "PRIVATE-id-" + i,
    name, platform: ids[i % 3], text: "!참여 PRIVATE-message-" + i, subscriber: i % 2 === 0, timestamp: Date.now() }, Date.now());
  assert.equal(engine.audience.candidates.size, names.length);
  await sync();
  await waitFor(() => root(() => !!document.querySelector(".output-quick")), "one-click active raffle");
  for (const width of [900, 1024, 1152, 1280, 1440, 1600]) await checkHeader(width, 720);
  assert.ok((await root(() => window.assist.call("text-scale-set", { scale: 150 }))).ok);
  await checkHeader(900, 650);
  await shot("compact", main);
  assert.ok((await root(() => window.assist.call("text-scale-set", { scale: 100 }))).ok);
  await checkHeader(1280, 800);
  await shot("quick", main);
  if (process.argv.includes("--hidden")) {
    main.webContents.debugger.attach("1.3");
    await main.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  }
  await click(".raffle-title-edit");
  await input(".raffle-inline-title", "PRIVATE-title-draft");
  await root(() => document.querySelector(".output-quick").focus());
  await click(".output-quick");
  await check("raffle", "로켓고양이");
  assert.match(await screenText(), /!참여/);
  assert.equal(engine.audience.raffle.title, raffle.title);
  const cancelEdit = sel => root(s => {
    const edit = document.querySelector(s);
    if (!edit || !edit.value.startsWith("PRIVATE-")) return false;
    edit.focus();
    edit.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return true;
  }, sel);
  assert.ok(await cancelEdit(".raffle-inline-title"));
  await root(() => document.querySelector(".raffle-inline-keyword").focus());
  await input(".raffle-inline-keyword", "PRIVATE-keyword");
  await root(() => document.querySelector(".output-trigger").focus());
  await menu();
  await sync();
  assert.equal(engine.audience.raffle.config.keyword, raffle.keyword);
  await root(() => document.querySelector("#output-panel").hidePopover());
  assert.ok(await cancelEdit(".raffle-inline-keyword"));
  await root(() => document.activeElement.blur());
  await check("raffle", "로켓고양이");
  await shot("operator", main, "raffle");
  const seq = frames.at(-1).sequence;
  assert.deepEqual(await js(stage, n => window.output.names(n, 0), seq),
    names.map((name, i) => ({ name, platform: ids[i % 3] })));
  assert.deepEqual(await js(stage, n => window.output.names(n, -1), seq), []);
  const toggleYoutube = async () => {
    const a = engine.audience;
    a.toggleRaffle({ id: a.raffle.id, field: "platforms", platform: "youtube", visiblePlatforms: ids },
      engine.roundNow(a.raffle));
    await sync();
  };
  await toggleYoutube();
  await waitFor(async () => {
    const text = await screenText();
    return text.includes(names[2]) && !text.includes(names[1]);
  }, "only eligible names remain on air");
  assert.ok(await root(name => document.body.innerText.includes(name), names[1]));
  await toggleYoutube();
  await check("raffle", names[1]);
  await menu();
  await shot("control", main, "while-control");
  await click('[aria-label="송출 설정"]');
  await waitFor(() => root(() => !!document.querySelector("#settings-output")), "operator settings");
  await settleUI(main);
  assert.equal(await root(() => !!document.querySelector(".output-quick")), false);
  await check("raffle", "로켓고양이");
  await shot("settings", main, "while-settings");
  assert.equal(frames.at(-1).sequence, seq);
  const target = { platform: "twitch", userId: "PRIVATE-id-2", name: names[2] };
  assert.ok((await root(t => window.assist.call("viewer-chat-open", t), target)).ok);
  await waitFor(() => root(() => document.body.innerText.includes("PRIVATE-message-2")), "operator chat");
  await check("raffle", names[2]);
  await click('[aria-label="시청자 채팅 닫기"]');
  phase = "draw, winner and safe rollover";
  const draw = engine.audience.drawRaffle(false, engine.roundNow(engine.audience.raffle), () => 2);
  await sync();
  await check("drawing", "추첨 중");
  await waitFor(() => js(stage, () => !!document.querySelector('.raffle-reel-track[data-animating="true"]')), "live reel");
  await shot("drawing");
  await check("winner", draw.winner.name);
  assert.equal(frames.at(-1).winner.name, names[2]);
  assert.ok(await js(stage, () => !!document.querySelector(".screen-winner .winner-character-stage")));
  await waitFor(() => js(stage, () => !!document.querySelector('.winner-celebration[data-running="true"]')), "celebration on the output");
  await shot("winner");
  await root(id => window.assist.call("raffle-winner-close", { id }), draw.id);
  await check("raffle", "모집 종료");
  engine.audience.startRaffle({ ...raffle, title: "PRIVATE-new-session" });
  await sync();
  await check("standby");
  assert.deepEqual(await js(stage, n => window.output.names(n, 0), seq), []);
  phase = "before first vote, hidden counts and reveal";
  const poll = engine.createPoll("다음 방송에서 뭘 할까요?", ["시청자와 함께 게임", "심야 라디오", "공포 게임", "요리 도전"],
    "chat", ids, "!", 90, Date.now(), true);
  poll.counts = [67, 30, 67, 4];
  await workspace("open", { id: "poll" });
  await sync();
  await waitFor(() => root(() => !!document.querySelector('main:not([hidden]) .broadcast-poll')), "poll active");
  await select("poll");
  await check("poll", "결과 비공개");
  assert.doesNotMatch(await screenText(), /67|30표|168표|%|위/);
  assert.equal(frames.at(-1).counts, null);
  await shot("hidden-poll");
  const visibility = 'main:not([hidden]) .broadcast-poll .hide-results';
  await waitFor(() => root(s => document.querySelector(s)?.innerText.includes("송출에 공개"), visibility), "explicit public reveal");
  await click(visibility);
  await sync();
  await check("poll", "168표");
  await shot("poll");
  if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS === "1") {
    stage.setContentSize(1600, 900);
    await settleUI(stage);
    await shot("store-output-poll");
    stage.setContentSize(1280, 720);
    await settleUI(stage);
  }
  await click(visibility);
  await check("poll", "결과 비공개");
  phase = "checking the tally privately";
  engine.endPoll();
  await sync();
  await check("poll", "투표 종료");
  const preview = 'main:not([hidden]) .poll-local-preview';
  await click(preview);
  await waitFor(() => root(() => document.querySelector('.broadcast-stats')?.innerText.includes('168')), "one-click preview");
  assert.ok(poll.resultsHidden);
  assert.equal(await root(s => document.querySelector(s).getAttribute("aria-pressed"), preview), "true");
  assert.ok(await root(s => document.querySelector(s).innerText.includes("송출에 공개"), visibility));
  assert.ok(!await root(() => document.querySelector('.poll-primary-controls')?.innerText.includes("결과로 룰렛")));
  await check("poll", "결과 비공개");
  assert.equal(frames.at(-1).counts, null);
  await shot("local-preview", main, "while-local-preview");
  await workspace("open", { id: "timeline" });
  await waitFor(() => root(s => !document.querySelector(s), preview), "left current poll");
  await workspace("open", { id: "poll" });
  await waitFor(() => root(s => document.querySelector(s)?.getAttribute("aria-pressed") === "false", preview), "preview cleared when leaving the tab");
  assert.equal(await root(() => document.querySelector('.broadcast-stats')?.innerText.includes('168')), false);
  await click('main:not([hidden]) .broadcast-poll .poll-results-trigger');
  await click(".poll-result-preview");
  await waitFor(() => root(() => document.querySelector(".poll-result-total")?.innerText.includes("168표")), "private poll preview");
  await check("poll", "결과 비공개");
  assert.equal(frames.at(-1).counts, null);
  assert.doesNotMatch(await screenText(), /67표|30표|168표|%|위/);
  await shot("private-preview", main, "while-preview");
  await click('[aria-label="지난 투표 결과 닫기"]');
  await click(preview);
  await click(visibility);
  await check("poll", "최종 결과");
  await waitFor(() => root(s => !document.querySelector(s), preview), "public reveal clears local preview");
  assert.equal(await js(stage, () => document.querySelectorAll('.screen-answer[data-winner="true"]').length), 2);
  await shot("result");
  shortcut(main, "B");
  await check("standby");
  phase = "donation thresholds";
  engine.audience.startDonation({ question: "오늘의 추가 미션은?", options: ["한 판 더", "랜덤 댄스", "노래 한 곡"],
    platforms: ids.slice(0, 2), chatPrefix: "!", currency: "KRW", minimumMicros: 1000000000, plural: true, timerSeconds: null });
  engine.audience.donationPoll.counts = [10, 4, 7];
  await sync();
  await select("donation");
  await check("donation", "1,000원");
  assert.match(await screenText(), /21표/);
  await shot("donation");
  phase = "roulette draft, actual spin and editor";
  await workspace("open", { id: "roulette" });
  await waitFor(() => root(() => !!document.querySelector(".roulette-form-bottom")), "wheel editor");
  assert.equal(await root(() => !!document.querySelector('[data-output-tool="roulette"]')), false);
  const wheel = ["시청자 추천곡", "랜덤 퀴즈", "다음 기회에", "리듬게임 한 판", "5분 연장"];
  await input('[aria-label="룰렛 제목"]', "오늘의 보너스");
  for (const [i, text] of wheel.entries()) {
    if (i >= await root(() => document.querySelectorAll(".roulette-item-list li").length)) await click('[aria-label="룰렛 항목 추가"]');
    await input('[aria-label="룰렛 항목 ' + (i + 1) + '"]', text);
    await input('[aria-label="룰렛 가중치 ' + (i + 1) + '"]', [3, 5, 7, 1, 4][i]);
  }
  await click(".roulette-form-bottom .primary");
  await sync();
  await select("roulette");
  await check("roulette", "오늘의 보너스");
  await shot("roulette");
  await click(".roulette-spin");
  await check("roulette", "룰렛 회전 중");
  await check("roulette", "당첨 결과");
  const won = await root(() => document.querySelector(".roulette-outcome strong")?.innerText);
  assert.equal(await js(stage, () => document.querySelector("h1").innerText), won);
  await shot("roulette-result");
  await click(".roulette-stage-heading button");
  await check("standby");
  phase = "close and reopen without restoring a round";
  const { workArea } = require("electron").screen.getPrimaryDisplay();
  stage.setBounds({ x: workArea.x + 40, y: workArea.y + 40, width: 700, height: 430 });
  await waitFor(() => stage.getNormalBounds().width === 700, "compact capture placement");
  const placement = stage.getNormalBounds();
  await select("donation");
  await menu();
  await click(".output-close");
  await waitFor(() => stage.isDestroyed(), "closed output");
  await select("standby");
  assert.deepEqual(stage.getNormalBounds(), placement, "restored capture size and position");
  assert.equal(frames.at(-1).kind, "standby");
  assert.equal(rollover, 2);
  assert.deepEqual([...channels], ["output:frame"]);
  assert.doesNotMatch(JSON.stringify(frames), /PRIVATE|userId|subscriber"|winnerChat|sessionId|recordingId|preferences|history|settings|lastMessage|sourceKey|chatId/);
  await workspace("output", { action: "close" });
}
app.on("browser-window-created", (_event, win) => {
  if (!main) {
    main = win;
    win.webContents.once("did-finish-load", async () => {
      try {
        await verify();
        console.log("PASS: separate audience IPC, Windows operator protection, roster, reel, voting, roulette, timers, controls and safe rollover.");
        app.quit();
      } catch (error) {
        console.error("FAIL", phase, error.stack, "windows", BrowserWindow.getAllWindows().map(w => [
          w.getTitle(), path.basename(w.webContents.getURL()), w.webContents.getLastWebPreferences()?.partition,
        ]), "frames", frames.length, frames.at(-1)?.kind, "stage", !!stage);
        app.exit(1);
      }
    });
  } else if (win.webContents.session !== main.webContents.session) {
    stage = win;
    rollover++;
    if (process.argv.includes("--hidden")) win.showInactive = () => {};
    const send = win.webContents.send.bind(win.webContents);
    win.webContents.send = (channel, ...args) => {
      channels.add(channel);
      if (channel === "output:frame") frames.push(args[0]);
      return send(channel, ...args);
    };
  }
});
require("../electron/main.cjs");
