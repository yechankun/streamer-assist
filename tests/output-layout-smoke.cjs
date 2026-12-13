// Layout boundaries in the real capture renderer. This process has no operator
// state, connected platform or speech service.
const { app, BrowserWindow, ipcMain } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { waitFor } = require("./layout-check.cjs");
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
const platforms = ["chzzk", "youtube", "twitch"];
const title = "여름밤 시청자와 함께하는 게임 대회 ".repeat(7).slice(0, 100);
const labels = ["A", "B", "C", "D"].map(c => c + " 시청자와 함께하는 합동 방송".repeat(4).slice(0, 49));
const roster = Array.from({ length: 240 }, (_, i) => ({
  name: ["구름", "시청자", "활짝핀해바라기", "🍓아이스크림", "지구별여행자", "오후의서점에서"][i % 6] + (i + 1),
  platform: platforms[i % 3],
}));
const active = { phase: "open", title, platforms, seconds: 86400 };
const vote = { kind: "poll", ...active, counts: [98342, 98342, 13, 94], hidden: false,
  prefix: "!투표", options: labels, native: true };
const raffle = { kind: "raffle", ...active, count: roster.length, eligibilityRevision: 0, size: 38,
  subscribersOnly: true, keyword: "!오늘의게임대기열에참가하고싶어요", revision: 1 };
const wheel = { kind: "roulette", title: "오늘의 행운 룰렛",
  items: Array.from({ length: 12 }, (_, i) => ({ name: (i + 1) + "번 " + ["초코라떼", "별빛 모험", "오늘의 추천곡", "랜덤 퀴즈"][i % 4],
    weight: i + 1, colorSlot: i })), winner: 11, running: false, rotation: 0, duration: 0, elapsed: 0, from: 0 };
const winner = { kind: "winner", title: "추첨", turn: "pixel", animations: false, character: true,
  winner: { name: "여름밤의여행자".repeat(20), platform: "chzzk" } };
// Slow the clock to stay at the opening split between faces while Chromium
// measures the actual perspective transforms at each capture size.
const sparseDraws = [1, 2, 3].map(total => ({
  kind: "drawing", title: "오늘 함께 게임할 분", total, turn: "split-" + total,
  elapsed: 0, duration: 3600000,
  rows: ["온유", "로켓고양이", "달고나"].slice(0, total).map((name, index) => ({
    index, participant: { name, platform: platforms[index] },
  })),
}));
let win, sequence = 0;
const js = (fn, ...args) => win.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")");
let pageOffset = 0, pageRequests = 0;
ipcMain.handle("output:names", (_event, _seq, start) => {
  pageRequests++;
  pageOffset = start;
  return roster.slice(start, start + 120);
});
async function show(frame, width, height) {
  const seq = ++sequence;
  const resized = win.getContentSize().join() !== [width, height].join();
  if (resized) win.setContentSize(width, height);
  // Each measurement is a new draw. A reused turn continues its monotonic
  // clock, so later resolutions would measure a different angle.
  win.webContents.send("output:frame", { sequence: seq, ...frame,
    ...(frame.kind === "drawing" && { turn: frame.turn + "-" + seq }) });
  await waitFor(() => js((kind, w, h, expected) =>
    document.querySelector(".audience-screen")?.dataset.screen === kind &&
    innerWidth === w && innerHeight === h &&
    (kind !== "raffle" || !!document.querySelector(".screen-roster li")) &&
    (kind !== "drawing" || Number(document.querySelector(".raffle-reel-track")?.dataset.total) === expected.total) &&
    (kind !== "poll" || (document.querySelector(".screen-heading")?.getAttribute("aria-label") === expected.label &&
      document.querySelector(".screen-command")?.textContent === expected.command)),
  frame.kind, width, height, {
    total: frame.total,
    label: frame.phase === "closed" ? "최종 결과" : frame.phase === "pending" ? "최종 집계 중" : "투표 중",
    command: frame.phase === "closed" ? "공동 1위" : (frame.prefix || "") + "1",
  }),
  "audience layout " + [frame.kind, width, height].join(" "));
  // In a hidden window innerWidth can update before the compositor runs
  // ResizeObserver. Inspect the same laid-out frame a capture could see.
  if (resized) {
    win.webContents.invalidate();
    await win.webContents.capturePage();
    await js(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  }
  await new Promise(resolve => setTimeout(resolve, 45));
}
async function shot(name) {
  if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS !== "1") return;
  const folder = path.join(__dirname, "../release/streamer-output");
  fs.mkdirSync(folder, { recursive: true });
  await win.webContents.capturePage();
  await new Promise(resolve => setTimeout(resolve, 300));
  fs.writeFileSync(path.join(folder, name + ".png"), (await win.webContents.capturePage()).toPNG());
}
function measure() {
  const problems = [];
  const box = node => node.getBoundingClientRect();
  const check = (element, parent, tolerance = 1.5) => {
    const b = box(element), p = box(parent);
    if (b.left < p.left - tolerance || b.right > p.right + tolerance || b.bottom > p.bottom + tolerance ||
        b.top < p.top - tolerance || b.width < 1 || b.height < 1)
      problems.push([element.className || element.tagName, parent.className, ...[b.width, b.height, p.width, p.height].map(Math.round)]);
  };
  const stage = document.querySelector(".audience-screen");
  for (const node of document.querySelectorAll(".screen-heading > div, .screen-instructions, .screen-winner h1, .screen-answer, .screen-legend li, .wheel-frame, .screen-rest > *"))
    check(node, stage);
  for (const node of document.querySelectorAll(".screen-fit > span, .screen-roster li:not([hidden]), .screen-legend li, .screen-command > span"))
    check(node, node.parentElement, 2);
  for (const node of document.querySelectorAll(".screen-votes, .screen-command, .screen-answer-name")) check(node, node.closest(".screen-answer"));
  for (const node of document.querySelectorAll(".screen-command .screen-fit > span")) {
    if (node.scrollWidth > node.clientWidth + 1 || node.offsetHeight > parseFloat(getComputedStyle(node).lineHeight) + 1)
      problems.push(["split command", node.innerText, node.scrollWidth, node.clientWidth]);
  }
  const heading = document.querySelector(".screen-heading");
  if (heading && heading.scrollWidth > heading.clientWidth + 1) problems.push(["heading overflow", heading.scrollWidth, heading.clientWidth]);
  if (stage.dataset.screen === "raffle" && !document.querySelector(".screen-roster li:not([hidden])")) problems.push(["empty roster"]);
  if (stage.dataset.screen === "drawing") {
    const reel = document.querySelector(".raffle-reel");
    const names = [...reel.querySelectorAll(".participant-display-name")].filter(node => node.offsetHeight);
    if (!names.some(node => box(node).height / node.offsetHeight > .5)) problems.push(["empty or flattened draw"]);
    for (const node of names) check(node, reel);
    const visible = names.map(box).sort((a, b) => a.top - b.top);
    if (visible.some((row, i) => i > 0 && visible[i - 1].bottom > row.top)) problems.push(["overlapping entrants"]);
  }
  return problems;
}
async function verify() {
  const sizes = [[1280, 720], [960, 540], [720, 405], [480, 270], [540, 960], [700, 700], [1280, 360]];
  const cases = [vote, { ...vote, phase: "closed", platforms: [], seconds: null, native: false, prefix: null },
    { ...vote, kind: "donation", price: { amount: 1000, currency: "KRW", plural: false }, native: false },
    raffle, wheel, winner, { kind: "standby" }, { kind: "break", seconds: 7200 },
    { ...vote, native: false, prefix: "!방송다음주합동게임대회", hidden: true, counts: null },
    { ...vote, phase: "pending", seconds: null, platforms: [], native: false, prefix: null, counts: null },
    { ...vote, options: labels.slice(0,2), counts: [0,0], native: false, prefix: "" },
    { ...winner, character: false }, ...sparseDraws];
  const problems = [];
  for (const [width, height] of sizes) {
    for (const [i, f] of cases.entries()) {
      await show(f, width, height);
      if (i < 8 && (width === 480 || width === 540 || width === 1280 && height === 720 && f.kind === "roulette"))
        await shot(f.kind + "-" + (f.phase || "display") + "-" + width);
      if (i === 8 && width === 480) await shot("long-command-480");
      if (f.kind === "drawing" && f.total === 2 && width === 1280 && height === 720) await shot("drawing-pair");
      const issues = await js(measure);
      if (issues.length) problems.push({ width, height, kind: f.kind, phase: f.phase, index: i, problems: issues.slice(0, 3) });
    }
  }
  assert.deepEqual(problems, []);
  await show({ ...raffle, count: 3 }, 1280, 720);
  const sendRoster = change => win.webContents.send("output:frame", { sequence, ...raffle, ...change });
  const rowCount = () => js(() => document.querySelectorAll(".screen-roster li").length);
  await waitFor(async () => await rowCount() === 3, "initial small roster");
  sendRoster({ count: 6 });
  await waitFor(async () => await rowCount() === 6, "append new names");
  assert.equal(pageOffset, 3, "only request names beyond the previous end");
  sendRoster({ count: 125 });
  await waitFor(async () => await rowCount() === 120, "full page");
  const requests = pageRequests;
  sendRoster({ title: "참여자 추가" });
  await waitFor(() => js(() => document.querySelector(".screen-heading h1").innerText === "참여자 추가"), "new tally frame");
  await js(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  assert.equal(pageRequests, requests, "no reload for additions beyond a full page");
  const original = roster[0].name;
  roster[0].name = "새닉네임";
  sendRoster({ revision: 2 });
  await waitFor(() => js(() => document.querySelector(".screen-roster li")?.innerText === "새닉네임"), "profile edit");
  assert.equal(pageOffset, 0, "renames refresh the page");
  roster[0].name = original;
  sendRoster({ eligibilityRevision: 1, revision: 2, count: 1 });
  await waitFor(() => js(first => document.querySelectorAll(".screen-roster li").length === 1 &&
    document.querySelector(".screen-roster li")?.innerText === first, original), "filter change clears cached names");
  await show(raffle, 1280, 720);
  const pageInfo = () => js(() => {
    const names = [...document.querySelectorAll(".screen-roster li:not([hidden])")];
    return { count: names.length, last: names.at(-1)?.innerText,
      overflows: names.some(n => n.getBoundingClientRect().bottom > n.parentElement.getBoundingClientRect().bottom + 1) };
  });
  await waitFor(async () => !(await pageInfo()).overflows, "first roster layout");
  const { count: visible } = await pageInfo();
  assert.ok(visible > 0 && visible < 120);
  await waitFor(() => pageOffset > 0, "automatic page break", 9000);
  assert.equal(pageOffset, visible, "no nickname skipped at the automatic page break");
  await waitFor(() => js(name => document.querySelector(".screen-roster li:not([hidden]) .participant-display-name")?.innerText === name, roster[visible].name),
    "first visible name of next page");
  console.log("PASS: " + cases.length * sizes.length + " audience layouts across widescreen, small and portrait sizes, plus continuous roster paging.");
}
app.whenReady().then(async () => {
  const connected = new Promise(resolve => ipcMain.once("output:ready", resolve));
  win = new BrowserWindow({ show: false, frame: false, width: 1280, height: 720,
    webPreferences: { preload: path.join(__dirname, "../electron/output-preload.cjs"), sandbox: true,
      contextIsolation: true, backgroundThrottling: false, nodeIntegration: false, partition: "test-output" } });
  await win.loadFile(path.join(__dirname, "../dist/output.html"));
  await connected;
  await verify();
  app.quit();
}).catch(error => { console.error(error.stack); app.exit(1); });
