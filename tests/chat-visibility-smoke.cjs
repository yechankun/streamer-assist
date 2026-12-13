// Real window, IPC, and queue lifecycle. No OS voice or online service is used.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { waitFor, settleUI } = require("./layout-check.cjs");
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);
app.setPath("userData", profile);
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
fs.mkdirSync(profile, { recursive: true });
const choice = { backend: "browser", voice: "test-ko", lang: "ko-KR", local: true };
fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({
  autoRecord: false, trayEnabled: false, drawAnimationsEnabled: false, chatSpeechEnabled: true, speechVoice: choice,
}));
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F21";
require("../electron/oauth.cjs").AuthManager.prototype.monitoringChannels = () => [];

let main, engine, speech, settings;
const preferences = require("../electron/preferences.cjs");
preferences.Preferences = class extends preferences.Preferences {
  constructor(...args) { super(...args); settings = this; }
};
const platforms = require("../electron/platforms.cjs");
platforms.Platforms = class extends platforms.Platforms {
  constructor(...args) { super(...args); engine = this.engine; }
};
const local = require("../electron/local-speech.cjs");
local.LocalSpeech = class extends local.LocalSpeech {
  constructor(...args) { super(...args); speech = this; }
  worker() { return Promise.resolve({ voices: [] }); }
};
const js = (win, fn, ...args) => win.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")");
async function call(win, action, payload = {}) {
  const result = await js(win, (a, p) => window.assist.call(a, p), action, payload);
  assert.equal(result.ok, true, result.error);
  return result.data;
}
async function ready(win) {
  await waitFor(() => js(win, () => !!document.querySelector('[data-workspace-ready="true"]')), "workspace", 10000);
  await js(win, () => {
    window.reads = [];
    window.cancels = 0;
    const synth = new EventTarget();
    synth.getVoices = () => [{ voiceURI: "test-ko", name: "Test", lang: "ko-KR", localService: true }];
    synth.speak = prompt => { window.reads.push(prompt.text); window.lastRead = prompt; };
    synth.cancel = () => { window.cancels++; };
    Object.defineProperty(window, "speechSynthesis", { value: synth });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class { constructor(text) { this.text = text; } } });
  });
}
async function click(win, selector) {
  await waitFor(() => js(win, s => !!document.querySelector(s + ':enabled:not([aria-disabled="true"])'), selector), selector);
  await js(win, s => document.querySelector(s).click(), selector);
  await settleUI(win);
}
function ctrlH(win, repeat = false) {
  let consumed = false;
  win.webContents.emit("before-input-event", { preventDefault: () => { consumed = true; } },
    { type: "keyDown", code: "KeyH", key: "H", control: true, shift: true, isAutoRepeat: repeat });
  return consumed;
}
const target = name => ({ platform: "chzzk", userId: name, name });
const ingest = (name, text, timestamp = Date.now()) => engine.ingest({ ...target(name), text, timestamp, id: text }, Date.now());
const toggle = "dialog[open] .chat-visibility-toggle";
const closeViewer = '[aria-label="시청자 채팅 닫기"]';
async function verifyHidden(win, all = true) {
  await waitFor(() => js(win, () => {
    const dialog = document.querySelector("dialog[open]");
    return dialog?.querySelector(".chat-hidden") && !dialog.querySelector('[role="log"]') &&
      dialog.querySelector(".chat-speech-toggle")?.disabled && dialog.querySelector(".chat-voice-settings")?.disabled;
  }), "chat omitted from visible and accessible log");
  if (!all) return;
  assert.equal(speech.owner, null);
  assert.equal(speech.queue.length + speech.suspended.length + speech.failed.size, 0);
}
async function run() {
  await ready(main);
  if (process.argv.includes("--low-memory")) assert.equal(app.isHardwareAccelerationEnabled(), false);
  assert.equal(await js(main, () => document.querySelector(".output-controls")), null);
  assert.equal((await js(main, () => window.assist.workspace("output", { action: "show", kind: "standby" }))).ok, false);
  await click(main, ".home-demo-start");
  await waitFor(() => js(main, () => !!document.querySelector(".home-demo-stop")), "test chat active");
  await call(main, "demo", { enabled: true });
  await click(main, ".home-demo-stop");
  await waitFor(() => js(main, () => !!document.querySelector(".home-demo-start")), "test chat off");
  assert.ok(!engine.current);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  const protection = '#settings-general [aria-label="작업 창 캡처 제외"]';
  await click(main, ".settings-tab");
  assert.equal(await js(main, () => document.querySelector("#settings-output, [aria-controls=settings-output]")), null);
  if (process.platform === "win32") {
    await click(main, protection);
    await waitFor(() => main.isContentProtected(), "workspace capture protection");
  }
  await js(main, () => window.assist.workspace("open", { id: "timeline" }));
  const prior = new Set(BrowserWindow.getAllWindows());
  await js(main, () => window.assist.workspace("new-window", { id: "timeline" }));
  const other = () => BrowserWindow.getAllWindows().find(win => !prior.has(win));
  await waitFor(other, "second window");
  const second = other();
  await ready(second);
  if (process.platform === "win32") {
    assert.ok(second.isContentProtected(), "a detached timeline respects capture exclusion");
    await click(main, ".settings-tab");
    await click(main, protection);
    await waitFor(() => !main.isContentProtected() && !second.isContentProtected(), "both windows can be captured again");
  }

  ingest("first", "first-opening");
  await call(main, "viewer-chat-open", target("first"));
  await waitFor(() => js(main, () => window.reads.length === 1), "first read");
  ingest("second", "second-opening");
  await call(second, "viewer-chat-open", target("second"));
  await waitFor(() => js(second, () => window.reads.length === 1), "second read");
  ingest("second", "queued");
  await call(second, "state");
  await waitFor(() => speech.queue.length === 1 && speech.suspended.length === 1, "two windows in queue");
  const marker = settings.value.shortcut;
  settings.value.shortcut = "CommandOrControl+Shift+H";
  assert.equal(ctrlH(second), false, "marker binding must keep priority");
  settings.value.shortcut = marker;
  settings.capturing = true;
  assert.equal(ctrlH(second), false, "shortcut capture must keep priority");
  settings.capturing = false;
  assert.ok(ctrlH(second, true));
  await settleUI(second);
  assert.equal(speech.active.text, "second-opening");
  await click(main, toggle);
  await verifyHidden(main, false);
  assert.equal(speech.active.text, "second-opening");
  assert.equal(speech.suspended.length, 0, "only the first viewer stopped");
  assert.equal(speech.queue.length, 1);
  assert.deepEqual(await js(second, () => Array.from(document.querySelectorAll(".winner-chat-messages p"), e => e.textContent)), ["second-opening", "queued"]);
  const stale = engine.viewerChats.snapshot(main.id).id;
  await click(main, closeViewer);
  const third = await call(main, "viewer-chat-open", target("third"));
  const rejected = await js(main, id => window.assist.speech("visibility", { channel: "viewer:" + id, hidden: true, revision: 0 }), stale);
  assert.equal(rejected.ok, false);
  assert.equal(third.visibility, undefined);
  await click(main, closeViewer);
  await call(main, "viewer-chat-open", target("first"));
  await verifyHidden(main, false);
  await click(main, toggle);
  assert.ok(ctrlH(second));
  await verifyHidden(main);
  await verifyHidden(second);
  assert.equal(await js(second, () => window.cancels > 0), true);
  const hiddenAt = Date.now();
  ingest("first", "hidden-body", hiddenAt);
  await click(second, closeViewer);
  const opened = await call(second, "viewer-chat-open", target("first"));
  assert.equal(opened.lastMessage, null);
  assert.deepEqual(opened.messages, []);
  await verifyHidden(second);
  const preview = await js(second, voice => window.assist.speech("start", {
    channel: "test-preview", preview: true, choice: voice,
  }), choice);
  assert.equal(preview.data.active, false);
  await click(main, toggle);
  await waitFor(() => speech.currentRequest?.ready && speech.owner.windowId === main.id, "saved speech preference resumed");
  await settleUI(main);
  await settleUI(second);
  assert.equal(speech.owner.windowId, main.id);
  assert.equal(speech.suspended.length, 0);
  assert.deepEqual(await js(second, () => window.reads), ["second-opening"]);
  assert.equal(await js(main, () => document.querySelector('[role="log"]').children.length), 0);
  assert.deepEqual(await js(main, () => window.reads), ["first-opening"]);
  ingest("first", "fresh");
  await call(main, "state");
  await waitFor(() => js(main, () => window.reads.at(-1) === "fresh"), "new messages can play");
  await js(main, () => window.lastRead.onend());
  await waitFor(() => !speech.active, "new message completed");
  ingest("first", "delayed", hiddenAt);
  await call(main, "state");
  await settleUI(main);
  assert.deepEqual(await js(main, () => window.reads), ["first-opening", "fresh"]);
  assert.deepEqual(await js(second, () => window.reads), ["second-opening"]);
  assert.deepEqual(await js(main, () => Array.from(document.querySelectorAll(".winner-chat-messages p"), node => node.textContent)), ["fresh"]);
  await click(second, closeViewer);
  await click(main, closeViewer);

  await js(main, () => window.assist.workspace("open", { id: "raffle" }));
  engine.audience.startRaffle({ title: "테스트", platforms: ["chzzk"], entryMode: "any", keyword: "", subscribersOnly: false, excludeWinners: false });
  ingest("당첨자", "winner-body");
  const draw = engine.audience.drawRaffle(true, Date.now(), () => 0);
  await call(main, "state");
  await waitFor(() => speech.active?.text === "winner-body", "winner read");
  await click(main, toggle);
  await verifyHidden(main);
  const sameWinner = await call(second, "viewer-chat-open", target("당첨자"));
  assert.equal(sameWinner.lastMessage, null);
  await verifyHidden(second);
  await click(second, closeViewer);
  ingest("별도시청자", "독립된 채팅");
  const separate = await call(second, "viewer-chat-open", target("별도시청자"));
  assert.equal(separate.lastMessage.text, "독립된 채팅");
  await waitFor(() => speech.active?.text === "독립된 채팅", "unrelated viewer keeps speech");
  await click(second, closeViewer);
  await click(main, toggle);
  assert.ok(ctrlH(main));
  await verifyHidden(main);
  assert.ok(ctrlH(main));
  await settleUI(main);
  await verifyHidden(main);
  assert.equal(await js(main, () => document.querySelector(".winner-identity")?.textContent.includes("당첨자")), true);
  await click(main, toggle);
  await waitFor(() => speech.currentRequest?.ready, "winner resumes");
  assert.equal(speech.active, null);
  await call(main, "raffle-winner-close", { id: draw.id });
}
app.once("browser-window-created", (_event, win) => {
  main = win;
  win.webContents.once("did-finish-load", async () => {
    try {
      await run();
      console.log("PASS: split windows, capture protection, per-viewer eyes and emergency chat/voice pause.");
      app.quit();
    } catch (error) { console.error(error.stack); app.exit(1); }
  });
});
require("../electron/main.cjs");
