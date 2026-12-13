const { app, ipcMain } = require("electron");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");

const profile = process.env.STREAMER_BENCH_PROFILE, file = process.env.STREAMER_BENCH_REPORT;
assert.ok(profile && file && !fs.readdirSync(profile).length);
app.setPath("userData", profile);
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F19";
fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({
  autoRecord: false, trayEnabled: true, chatSpeechEnabled: false,
}));
require("../electron/oauth.cjs").AuthManager.prototype.monitoringChannels = () => [];
global.fetch = async () => { throw Error("External HTTP is disabled in the benchmark"); };

const cores = os.cpus().length, small = process.argv.includes("--small");
const { batch, batches, spacing, seed } = small
  ? { batch: 5, batches: 20, spacing: 200, seed: 100 }
  : { batch: 25, batches: 80, spacing: 50, seed: 2000 };
let engine, connections, main, stage, sample;
for (const [target, method] of [
  [require("../electron/record-store.cjs").RecordStore.prototype, "save"],
  [require("../electron/record-store.cjs").RecordStore.prototype, "saveObservations"],
  [require("../electron/engine.cjs").Engine.prototype, "checkpoint"],
]) {
  const original = target[method];
  target[method] = function (...args) {
    if (!sample) return original.apply(this, args);
    const at = performance.now();
    try { return original.apply(this, args); }
    finally {
      const item = sample.storage[method] ??= { calls: 0, ms: 0 };
      item.calls++;
      item.ms = round(item.ms + performance.now() - at);
    }
  };
}
const platforms = require("../electron/platforms.cjs");
platforms.Platforms = class extends platforms.Platforms {
  constructor(...args) { super(...args); engine = this.engine; connections = this; }
};

// Instrument at the actual IPC boundary. Don't count the benchmark's own reads.
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, callback) => handle(channel, async (event, ...args) => {
  const stats = sample, result = await callback(event, ...args);
  if (stats && channel === "output:names") {
    stats.publicRequests++;
    stats.publicRows += result.length;
  }
  if (stats && channel === "assist:call" && args[0] === "raffle-participants") {
    stats.operatorRequests++;
    stats.operatorRows += result?.data?.participants?.length || 0;
  }
  return result;
});
app.on("browser-window-created", (_event, win) => {
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.setFocusable(false);
  win.setSkipTaskbar(true);
  const send = win.webContents.send.bind(win.webContents);
  win.webContents.send = (channel, ...args) => {
    if (sample && channel === "output:frame") sample.frames++;
    if (sample && channel === "assist:state") {
      sample.snapshots++;
      sample.recentRows += args[0].audience?.raffle?.candidates?.length || 0;
      // Sample once per phase, and only retain the byte count.
      sample.stateBytes ??= Buffer.byteLength(JSON.stringify(args[0]));
    }
    return send(channel, ...args);
  };
  if (!main) {
    main = win;
    win.webContents.once("did-finish-load", () => {
      win.showInactive();
      run().catch(error => { console.error(error.stack); app.exit(1); });
    });
  } else {
    stage = win;
    win.on("closed", () => { if (stage === win) stage = null; });
  }
});

const query = (win, fn, ...args) => win.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")");
async function wait(predicate, label) {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await delay(50);
  }
  throw Error("Timed out waiting for " + label);
}
async function workspace(action, payload) {
  const result = await query(main, (a, p) => window.assist.workspace(a, p), action, payload);
  assert.ok(result.ok, result.error);
}
async function show(kind, id) {
  await workspace("output", { action: "show", kind, id });
  await wait(() => stage && query(stage, key => document.querySelector(".audience-screen")?.dataset.screen === key, kind), kind);
  stage.setContentSize(1280, 720);
}
async function metrics(win) {
  if (!win) return null;
  const client = win.webContents.debugger;
  if (!client.isAttached()) {
    client.attach("1.3");
    await client.sendCommand("Performance.enable");
  }
  const { metrics } = await client.sendCommand("Performance.getMetrics");
  return Object.fromEntries(metrics.map(row => [row.name, row.value]));
}
const round = n => Math.round(n * 100) / 100;
function compare(before, after) {
  if (!before || !after) return null;
  return {
    taskMs: round((after.TaskDuration - before.TaskDuration) * 1000),
    scriptMs: round((after.ScriptDuration - before.ScriptDuration) * 1000),
    layouts: after.LayoutCount - before.LayoutCount,
    styles: after.RecalcStyleCount - before.RecalcStyleCount,
    heapMiB: round(after.JSHeapUsedSize / 1048576),
  };
}
function processTotals() {
  const data = app.getAppMetrics();
  return {
    cpuMs: data.reduce((s, row) => s + row.cpu.cumulativeCPUUsage * 1000, 0),
    privateMiB: round(data.reduce((s, row) => s + (row.memory.privateBytes || 0), 0) / 1024),
    processes: data.map(row => ({
      role: row.pid === main.webContents.getOSProcessId() ? "operator"
        : row.pid === stage?.webContents.getOSProcessId() ? "output" : row.type,
      privateMiB: round(row.memory.privateBytes / 1024),
      workingSetMiB: round(row.memory.workingSetSize / 1024),
    })),
    mainMemory: Object.fromEntries(Object.entries(process.memoryUsage()).map(([k,v]) => [k, round(v / 1048576)])),
  };
}
const phases = [];
async function measure(name, send, validate, during) {
  await delay(420);
  for (const win of [main, stage].filter(Boolean)) {
    assert.ok(win.isVisible() && await query(win, () => !document.hidden), "renderer inactive");
  }
  const loop = monitorEventLoopDelay({ resolution: 10 });
  const operator = await metrics(main), output = await metrics(stage);
  const counters = { snapshots: 0, frames: 0, operatorRequests: 0, operatorRows: 0, publicRequests: 0, publicRows: 0, recentRows: 0, storage: {} };
  const start = processTotals(), usage = process.cpuUsage(), at = performance.now();
  sample = counters;
  loop.enable();
  if (during) await during();
  if (send) {
    for (let i = 0; i < batches; i++) {
      if (i) await delay(Math.max(0, at + i * spacing - performance.now()));
      for (let j = 0; j < batch; j++) send(i * batch + j);
    }
    await connections.drain();
  }
  const duration = during ? 2500 : send ? batches * spacing + 350 : 6800;
  await delay(Math.max(350, at + duration - performance.now()));
  loop.disable();
  sample = null;
  const cpu = process.cpuUsage(usage), end = processTotals(), ms = performance.now() - at;
  const result = {
    name, ms: round(ms), messages: send ? batch * batches : 0,
    mainCpuMs: round((cpu.user + cpu.system) / 1000),
    cpuPct: round((end.cpuMs - start.cpuMs) * 100 / ms / cores), privateMiB: end.privateMiB,
    processes: end.processes, mainMemory: end.mainMemory,
    loopP99Ms: round(loop.percentile(99) / 1e6), operator: compare(operator, await metrics(main)),
    output: compare(output, await metrics(stage)), ...counters,
  };
  if (validate) await validate();
  phases.push(result);
  console.log(JSON.stringify(result));
}

function chat(prefix, i, index = i, text = "같이 해요") {
  return { platform: "chzzk", id: prefix + "-" + i, userId: "viewer-" + index,
    name: ["초록별", "숲", "바다", "저녁산책", "고요한파도", "푸른빛하늘"][index % 6] + index,
    text, timestamp: Date.now() };
}
async function verifyTallies(poll) {
  const expected = Array(4).fill(batch * batches / 4);
  assert.deepEqual(poll.counts, expected);
  // Verify both renderers reached the engine's final values even under load.
  for (const [win, selector] of [[main, "main:not([hidden]) .broadcast-tally b"], [stage, ".screen-votes > span"]]) {
    await wait(() => query(win, (selector, expected) => {
      const rows = Array.from(document.querySelectorAll(selector), el => Number(el.textContent.replace(/\D/g, "")));
      return rows.length === expected.length && rows.every((n, i) => n === expected[i]);
    }, selector, expected), "visible tally in " + selector);
  }
}
async function prepareRaffle(on) {
  if (engine.audience.raffle?.active) engine.audience.stopRaffle();
  engine.audience.startRaffle({ title: "오늘 함께 게임할 분", platforms: ["chzzk"], entryMode: "any", keyword: "",
    subscribersOnly: false, excludeWinners: false, timerSeconds: null });
  const id = engine.audience.raffle.id;
  for (let n = 0; n < seed; n++) engine.ingest(chat("seed-" + on, n));
  assert.equal(engine.audience.candidates.size, seed);
  await workspace("open", { id: "raffle" });
  await query(main, () => window.assist.call("state"));
  await wait(() => query(main, key => document.querySelector(".raffle-participants")?.dataset.raffleId === key &&
    !!document.querySelector(".raffle-participant-button"), id), "operator roster");
  if (on) {
    await show("raffle", id);
    await wait(() => query(stage, () => !!document.querySelector(".screen-roster li")), "output roster");
  }
}
async function run() {
  await wait(() => query(main, () => !!document.querySelector('[data-workspace-ready="true"]')), "workspace");
  main.setContentSize(1280, 800);
  connections.status.chzzk = "연결됨";
  await query(main, () => window.assist.call("state"));
  await delay(1250);
  if (!small) {
    await measure("home");
    await show("standby");
    await measure("standby");
    await workspace("output", { action: "close" });
    await wait(() => !stage, "closed stage");
  }
  for (const on of small ? [true] : [false, true]) {
    await prepareRaffle(on);
    await measure("join-" + (on ? "on" : "off"), i => connections.receive(chat("join-" + on, i, seed + i)),
      () => assert.equal(engine.audience.candidates.size, seed + batch * batches));
  }
  if (!small) await measure("repeat", i => connections.receive(chat("repeat", i)),
    () => assert.equal(engine.audience.candidates.size, seed + batch * batches));
  engine.audience.stopRaffle();
  const poll = engine.createPoll("다음 방송에서 뭘 할까요?", ["같이 게임", "라디오", "공포 게임", "요리"], "chat", ["chzzk"], "!", 180);
  await workspace("open", { id: "poll" });
  await query(main, () => window.assist.call("state"));
  await show("poll", poll.id);
  const tally = () => verifyTallies(poll);
  await measure("vote", i => connections.receive(chat("vote", i, i, "!" + (i % 4 + 1))), tally);
  if (small) return finish();
  await measure("ordinary-chat", i => connections.receive(chat("ordinary", i)), tally);
  engine.endPoll();
  await workspace("open", { id: "raffle" });
  await query(main, () => window.assist.call("state"));
  await show("raffle", engine.audience.raffle.id);
  let winner;
  await measure("draw", null, () => {
    assert.equal(engine.audience.raffle.latestDraw.participantCount, seed + batch * batches);
  }, async () => {
    const draw = await query(main, () => window.assist.call("raffle-draw", { reducedMotion: false }));
    assert.ok(draw.ok, draw.error);
    winner = draw.data.winner.name;
    for (const win of [main, stage]) {
      await wait(() => query(win, () => document.querySelector(".raffle-reel-track")?.dataset.animating === "true"), "active draw");
    }
  });
  await wait(() => query(stage, name => document.querySelector(".screen-winner")?.innerText.includes(name), winner), "winner");
  assert.ok(!engine.current);
  await query(main, () => window.assist.call("raffle-character-set", { enabled: true }));
  for (const win of [main, stage]) await wait(() => query(win, () => !!document.querySelector(".character-idle-breath")), "winner character");
  // Avoid charging a late-loading celebration to the character's idle time.
  for (const win of [main, stage]) await wait(() => query(win, () =>
    document.querySelector(".winner-celebration")?.dataset.running === "false" &&
    !document.querySelector(".winner-celebration canvas")), "finished celebration cleanup");
  await measure("winner");
  const close = await query(main, id => window.assist.call("raffle-winner-close", { id }), engine.audience.raffle.latestDraw.id);
  assert.ok(close.ok, close.error);
  const started = await query(main, () => window.assist.call("start", { title: "합성 채팅 성능 측정" }));
  assert.ok(started.ok && engine.current, started.error);
  const recorded = engine.createPoll("방송 기록 중 투표", ["A", "B", "C", "D"], "chat", ["chzzk"], "!", 180);
  await workspace("open", { id: "poll" });
  await query(main, () => window.assist.call("state"));
  await show("poll", recorded.id);
  await measure("recorded-vote", i => connections.receive({ ...chat("recorded", i, i, "!" + (i % 4 + 1)), kind: "chat" }), async () => {
    await verifyTallies(recorded);
    const raw = await connections.ingress.store.refreshCounts(engine.current);
    assert.equal(raw.chats, batch * batches);
    assert.deepEqual(await connections.ingress.rpc("list"), []);
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  finish();
}
function finish() {
  fs.writeFileSync(file, JSON.stringify({ electron: process.versions.electron, cores, phases,
    workload: { small, batch, batches, spacing, seed },
    lowMemory: process.argv.includes("--low-memory"),
    gpuCompositing: app.getGPUFeatureStatus().gpu_compositing,
    method: "Invisible, active 1280px windows and local synthetic chat. Only recorded-vote archives the input. CPU normalized by logical processors. Memory is process private commit. No forced GC." }, null, 2));
  for (const win of [main, stage]) if (win?.webContents.debugger.isAttached()) win.webContents.debugger.detach();
  app.quit();
}
require("../electron/main.cjs");
