// Exercise shared app-level collection across multiple real renderer instances.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { waitFor, settleUI } = require("./layout-check.cjs");
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE || path.join(__dirname, "../release/collection-profile-" + Date.now());
fs.mkdirSync(profile, { recursive: true }); app.setPath("userData", profile);
fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ autoRecord: false }));
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F16";
const platformsModule = require("../electron/platforms.cjs"), monitorModule = require("../electron/broadcast-monitor.cjs");
const { AuthManager } = require("../electron/oauth.cjs");
const counts = { platforms: 0, monitors: 0, connects: 0, chatRequests: 0, broadcastRequests: 0, pollCloses: 0 };
let platforms, monitor, main, youtubeError = "", live = true;
const channel = { platform: "youtube", channelId: "shared-channel", name: "공통 수집 채널" };
let monitoredChannel = channel, broadcastId = "shared-live";
const snapshot = AuthManager.prototype.snapshot;
AuthManager.prototype.snapshot = function () { const state = snapshot.call(this); state.accounts.youtube = { configured: true, connected: true, name: channel.name }; return state; };
AuthManager.prototype.monitoringChannels = () => [monitoredChannel];
AuthManager.prototype.chatConfig = async () => monitoredChannel.platform === "chzzk"
  ? { chzzkChannelId: monitoredChannel.channelId }
  : { youtube: true, liveChatId: "shared-chat", twitch: false, twitchStatus: "미연결" };
monitorModule.BroadcastReaders.prototype.read = async function (target) {
  counts.broadcastRequests++;
  if (youtubeError) throw new Error(youtubeError);
  return { ...target, live, broadcastId, liveChatId: target.platform === "youtube" && live ? "shared-chat" : "",
    title: "공통 방송", viewers: 42, startedAt: Date.now() - 1000, observedAt: Date.now() };
};
const OriginalPlatforms = platformsModule.Platforms;
platformsModule.Platforms = class extends OriginalPlatforms {
  constructor(...args) { super(...args); this.youtubeStreamFactory=undefined; counts.platforms++; platforms = this; }
  async connect(...args) { counts.connects++; return super.connect(...args); }
  async chzzkConnect() {
    this.chat = { closed: false, disconnect() { this.closed = true; } };
    this.status.chzzk = "연결됨";
    this.live.chzzk = true;
  }
  async api(_platform, url) {
    assert.ok(url.includes("/liveChat/messages"), "collection fixture allows only its local simulated chat request");
    counts.chatRequests++;
    // Keep the fixture polling until recording starts, even if opening windows takes more than a second.
    return { pollingIntervalMillis: this.engine.current ? 60000 : 1000, nextPageToken: "next",
      items: this.engine.current ? [{ id: "shared-message", authorDetails: { channelId: "viewer-1", displayName: "공유 시청자" }, snippet: { type: "textMessageEvent", publishedAt: new Date().toISOString(), textMessageDetails: { messageText: "모든 탭에서 보는 채팅" } } }] : [] };
  }
};
const OriginalMonitor = monitorModule.BroadcastMonitor;
monitorModule.BroadcastMonitor = class extends OriginalMonitor { constructor(options) { super({ ...options, interval: 60000 }); counts.monitors++; monitor = this; } };
const run = (win, fn, ...args) => win.webContents.executeJavaScript("(" + fn.toString() + ")(" + args.map(value => JSON.stringify(value)).join(",") + ")");
const call = (win, action, payload = {}) => run(win, (action, payload) => window.assist.call(action, payload), action, payload);
async function workspace(win, action, payload = {}) { const result = await run(win, (action, payload) => window.assist.workspace(action, payload), action, payload); assert.ok(result.ok, result.error); return result.data; }
const shared = win => run(win, () => new Promise(resolve => { const off = window.assist.subscribe(state => { off(); resolve(state); }); void window.assist.call("state"); }));
const timeout = setTimeout(() => { console.error("Shared collection timed out"); app.exit(1); }, 30000);
let finished = false;
app.once("will-quit", event => {
  if (!finished) {
    event.preventDefault();
    console.error("The app exited before collection recovery finished.");
    app.exit(1);
  }
});
app.on("browser-window-created", (_event, win) => {
  win.webContents.setBackgroundThrottling(false);
  if (main) return; main = win;
  win.webContents.once("did-finish-load", async () => {
    try {
      await waitFor(() => run(main, () => !!document.querySelector('[data-workspace-ready="true"]')), "shared shell ready");
      await waitFor(() => platforms?.status.youtube === "연결됨" && monitor?.status.youtube?.live, "single initial platform collector");
      const baseline = { connects: counts.connects, chats: counts.chatRequests, broadcasts: counts.broadcastRequests };
      await workspace(main, "open", { id: "timeline" });
      const copy = await workspace(main, "new-tab", { id: "timeline" });
      const separate = await workspace(main, "new-window", { id: "timeline" });
      await waitFor(() => BrowserWindow.getAllWindows().length === 2, "timeline second window");
      const child = BrowserWindow.getAllWindows().find(win => win !== main);
      await waitFor(() => run(child, () => !!document.querySelector('[data-workspace-ready="true"] main:not([hidden])')), "second timeline ready");
      assert.equal(counts.platforms, 1); assert.equal(counts.monitors, 1);
      assert.equal(Object.keys(platforms.workers).length, 3);
      assert.equal(counts.connects, baseline.connects, "new tabs/windows do not create collection connections");
      assert.equal(counts.broadcastRequests, baseline.broadcasts, "new renderers do not poll platforms");
      const start = async (action, payload) => {
        const result = await call(main, action, { platforms: ["youtube"], ...payload });
        assert.ok(result.ok, result.error);
      };
      await start("poll-start", { question: "기록 없는 투표", options: ["A", "B"], youtubeMethod: "chat" });
      await start("raffle-start", { title: "추첨", entryMode: "any", keyword: "", subscribersOnly: false, excludeWinners: false });
      await start("donation-start", { question: "후원", options: ["A", "B"], chatPrefix: "!도네", currency: "KRW", minimumMicros: 1000000, plural: false });
      const chatVote = { platform: "youtube", userId: "standalone-viewer", name: "시청자", text: "!투표1", id: "before-recording" };
      platforms.receive(chatVote);
      await platforms.drain();
      assert.deepEqual(platforms.engine.poll.counts, [1, 0]);
      assert.equal(platforms.engine.current, null);
      assert.equal(platforms.engine.sessions.length, 0);
      const starts = await Promise.all([call(main, "start", { title: "공유 기록" }), call(child, "start", { title: "중복 시작" })]);
      assert.equal(starts.filter(result => result.ok).length, 1, "one recording session across concurrent views");
      await waitFor(() => platforms.engine.current?.telemetry.chats === 1, "single chat poll writes one shared record");
      platforms.engine.seen.clear();
      platforms.receive({ platform: "youtube", id: "shared-message", userId: "viewer-1", name: "공유 시청자", text: "모든 탭에서 보는 채팅", timestamp: Date.now() });
      await platforms.drain();
      const deduplicated = await call(main, "timeline-history", { sessionId: platforms.engine.current.id, limit: 10 });
      assert.ok(deduplicated.ok, deduplicated.error);
      assert.equal(deduplicated.data.events.length, 1);
      assert.equal(platforms.engine.current.telemetry.chats, 1, "durable duplicate counts also correct the live recording header");
      assert.equal(counts.connects, baseline.connects, "recording start reuses the existing collector");
      assert.deepEqual(platforms.engine.poll.counts, [1, 0]);
      assert.ok((await call(main, "poll-stop")).ok);
      assert.equal(platforms.engine.current.polls, undefined);
      await monitor.poll();
      const marked = await call(child, "mark", { label: "보조 창의 공유 마커" }); assert.ok(marked.ok, marked.error);
      const first = await shared(main), second = await shared(child);
      assert.deepEqual(second.current, first.current); assert.equal(first.current.telemetry.chats, 1);
      assert.equal(first.current.telemetry.viewerSamples, 1); assert.equal(first.current.markers.length, 1);
      const histories = await Promise.all([call(main, "timeline-history", { limit: 10 }), call(child, "timeline-history", { limit: 10 })]);
      assert.ok(histories.every(result => result.ok)); assert.deepEqual(histories[0].data.events, histories[1].data.events);
      assert.equal(histories[0].data.events.filter(event => event.type === "chat").length, 1);
      const sessionId = first.current.id;
      await workspace(main, "close-tab", { id: "timeline" }); await workspace(main, "close-tab", { id: copy.id }); await workspace(child, "close-tab", { id: separate.id });
      assert.equal(platforms.engine.current.id, sessionId, "closing all timeline views leaves common recording alive");
      assert.equal(platforms.status.youtube, "연결됨"); assert.equal(counts.connects, baseline.connects);
      const reopened = await workspace(child, "open", { id: "timeline" }); await settleUI(child);
      assert.equal((await shared(child)).current.id, sessionId);
      assert.ok(await run(child, id => !!document.querySelector('[data-workspace-instance="' + id + '"] .telemetry-session'), reopened.id));
      youtubeError = "YouTube 방송 조회 권한이 없습니다. 방송 채널 계정을 다시 연결하세요.";
      await monitor.poll();
      await workspace(child, "open", { id: "settings", section: "platforms" });
      await waitFor(() => run(child, expected => document.querySelector('.youtube-account .account-status')?.title === expected, youtubeError), "YouTube monitor error reaches connection settings");
      assert.equal((await shared(main)).monitoring.platforms.youtube.live, null);
      assert.ok(await run(child, () => document.querySelector('.youtube-account .account-status')?.textContent.includes("방송 확인")));
      assert.equal(platforms.engine.current.id, sessionId, "query failure preserves shared recording");
      youtubeError = "";
      await monitor.poll();
      await waitFor(() => run(child, () => document.querySelector('.youtube-account .account-status')?.title === "연결됨"), "recovered YouTube query clears the error");
      assert.equal(counts.connects, baseline.connects, "YouTube query recovery reuses the existing chat connection");
      let timerCloses = 0, releaseTimer;
      const previousPoll = platforms.engine.poll;
      platforms.publishPoll = async () => { throw Error("fixture publication failed"); };
      const failed = await call(main, "poll-start", {question:"실패한 발행",options:["A","B"],platforms:["youtube"],youtubeMethod:"native"});
      assert.equal(failed.ok,false);
      assert.equal(platforms.engine.poll,previousPoll);
      assert.equal(platforms.engine.current.polls,undefined);
      platforms.publishPoll = async poll => { poll.youtubeId = "shared-native-timer"; };
      platforms.closePoll = async poll => {
        timerCloses++;
        await new Promise(resolve => { releaseTimer = resolve; });
        platforms.engine.updateYoutubePoll({ id: poll.youtubeId, snippet: { pollDetails: { metadata: { status: "closed", options: [{ tally: "3" }, { tally: "1" }] } } } });
      };
      const timerPoll = await call(main, "poll-start", { question: "공유 타이머", options: ["A", "B"], platforms: ["youtube"], youtubeMethod: "native", timerSeconds: 1 });
      assert.ok(timerPoll.ok, timerPoll.error);
      const endAt = platforms.engine.poll.endsAt;
      await workspace(main, "open", { id: "poll" });
      await workspace(main, "close-tab", { id: "poll" });
      await waitFor(() => timerCloses === 1, "closed number poll view still ends its native platform poll");
      const manualStops = [call(main, "poll-stop"), call(child, "poll-stop")];
      await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(timerCloses, 1, "manual and automatic stops share one platform operation");
      releaseTimer(); assert.ok((await Promise.all(manualStops)).every(result => result.ok));
      const endedPoll = (await shared(child)).poll;
      assert.equal(endedPoll.active, false);
      assert.equal(endedPoll.closeRequestedAt, endAt);
      assert.ok(endedPoll.closedAt >= endAt && endedPoll.closedAt <= platforms.engine.roundNow(platforms.engine.poll), 'native poll closes at the confirmed response, after the requested deadline');
      assert.deepEqual(endedPoll.youtubeCounts, [3, 1]);
      assert.equal(platforms.engine.current.polls.filter(p => p.id === endedPoll.id).length, 1);
      let retries = 0;
      platforms.closePoll = async poll => {
        if (++retries === 1) throw new Error("temporary platform outage");
        platforms.engine.updateYoutubePoll({ id: poll.youtubeId, snippet: { pollDetails: { metadata: { status: "closed", options: [{ tally: "3" }, { tally: "1" }] } } } });
      };
      assert.ok((await call(main, "poll-start", { question: "자동 종료 재시도", options: ["A", "B"], platforms: ["youtube"], youtubeMethod: "native", timerSeconds: 1 })).ok);
      await waitFor(() => retries === 1, "failed native close is reported");
      assert.match((await shared(main)).notice, /자동 종료에 실패/);
      await waitFor(() => !platforms.engine.poll.active, "native timer automatically retries a failed close", 8000);
      assert.equal(retries, 2); assert.equal((await shared(child)).notice, "");
      await start("poll-start", { question: "기록 종료 후에도 집계", options: ["A", "B"], youtubeMethod: "chat" });
      platforms.closePoll = async () => { counts.pollCloses++; };
      let release, drains = 0;
      const drain = platforms.drain.bind(platforms);
      platforms.drain = async () => { drains++; await new Promise(resolve => { release = resolve; }); await drain(); };
      const stopping = [call(main, "stop"), call(child, "stop")];
      await waitFor(() => drains === 1, "single common recording stop");
      await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(drains, 1);
      release(); assert.ok((await Promise.all(stopping)).every(result => result.ok));
      platforms.drain = drain;
      const stopped = await shared(main); assert.equal(stopped.current, null); assert.equal(stopped.sessions.length, 1);
      assert.equal((await shared(child)).sessions[0].id, stopped.sessions[0].id);
      assert.equal(counts.pollCloses, 0);
      assert.equal(platforms.status.youtube, "연결됨");
      assert.equal(stopped.poll.active, true);
      assert.equal(stopped.audience.raffle.active, true);
      assert.equal(stopped.audience.donationPoll.active, true);
      platforms.receive({ ...chatVote, id: "after-recording", userId: "second-viewer", text: "!투표2" });
      platforms.receive({ ...chatVote, kind: "donation", id: "paid", text: "!도네2", currency: "KRW", amountMicros: 1000000 });
      await platforms.drain();
      const after = await shared(child);
      assert.deepEqual(after.poll.counts, [0, 1]);
      assert.deepEqual(after.audience.donationPoll.counts, [0, 1]);
      assert.equal(after.audience.raffle.candidateCount, stopped.audience.raffle.candidateCount + 1);
      assert.equal(after.sessions[0].telemetry.chats, 1);
      assert.ok((await call(child, "poll-stop")).ok);
      platforms.closePoll = async poll => {
        platforms.engine.updateYoutubePoll({ id: poll.youtubeId, snippet: { pollDetails: { status: "closed", metadata: { options: [{ tally: "1" }, { tally: "2" }] } } } });
      };
      await start("poll-start", { question: "기록 없는 기본 투표", options: ["A", "B"], youtubeMethod: "native", timerSeconds: 1 });
      await waitFor(() => platforms.engine.poll.youtubeTallyFinal, "native timer closes and collects the tally without recording");
      assert.deepEqual(platforms.engine.poll.youtubeCounts, [1, 2]);
      assert.equal(platforms.engine.current, null);
      await start("poll-start", { question: "방송 종료", options: ["A", "B"], youtubeMethod: "chat" });
      live = false;
      await monitor.poll();
      const offline = await shared(child);
      assert.equal(offline.poll.active, false);
      assert.equal(offline.audience.raffle.active, false);
      assert.equal(offline.audience.donationPoll.active, false);
      live = true;
      await monitor.poll();
      assert.ok((await call(main, "start", {title:"종료 복구"})).ok);
      const journal = platforms.engine.journal, flush = journal.flush.bind(journal);
      let rejected = false;
      journal.flush = async session => {
        if (session && !rejected) { rejected = true; journal.failure = "fixture disk full"; return false; }
        return flush(session);
      };
      const connectsBeforeQuit = counts.connects;
      app.quit();
      await waitFor(() => rejected && counts.connects > connectsBeforeQuit && platforms.status.youtube === "연결됨", "failed quit resumes live collection");
      platforms.receive({...chatVote,id:"after-failed-quit",text:"수집 재개"});
      await platforms.drain();
      const recovered = await call(main,"timeline-history",{sessionId:platforms.engine.current.id,limit:10});
      assert.ok(recovered.ok, recovered.error);
      assert.ok(recovered.data.events.some(e => e.text === "수집 재개"));
      journal.flush = flush;
      const { RecordStore } = require("../electron/record-store.cjs");
      const save = RecordStore.prototype.save;
      let metadataFailure = false;
      RecordStore.prototype.save = function (value) {
        if (!metadataFailure && journal.closing) {
          metadataFailure = true;
          throw Error("fixture disk full after final chat flush");
        }
        return save.call(this, value);
      };
      platforms.engine.mark("마지막 마커");
      app.quit();
      await waitFor(() => metadataFailure && !journal.closing && platforms.status.youtube === "연결됨", "failed metadata save restarts the capture writer");
      RecordStore.prototype.save = save;
      platforms.receive({ ...chatVote, id: "after-metadata-failure", text: "원본 저장 재개" });
      await platforms.drain();
      const resumed = await call(main, "timeline-history", { sessionId: platforms.engine.current.id, limit: 10 });
      assert.ok(resumed.ok, resumed.error);
      assert.ok(resumed.data.events.some(event => event.text === "원본 저장 재개"));
      assert.ok((await call(main, "stop")).ok);
      monitoredChannel = { platform: "chzzk", channelId: "a".repeat(32), name: "치지직 채널" };
      live = false;
      assert.ok((await call(main, "auto-record-set", { enabled: true })).ok);
      await waitFor(() => monitor.status.chzzk?.live === false && !monitor.polling, "CHZZK starts offline");
      live = true;
      broadcastId = "chzzk-first";
      await monitor.poll();
      const firstChzzk = platforms.engine.current?.id;
      assert.ok(firstChzzk);
      assert.equal(platforms.status.chzzk, "연결됨");
      assert.ok((await call(main, "stop")).ok);
      await monitor.poll();
      assert.equal(platforms.engine.current, null, "manual stop suppresses only this broadcast");
      live = false;
      await monitor.poll();
      const previousChat = platforms.chat;
      previousChat.disconnect();
      live = true;
      broadcastId = "chzzk-second";
      await monitor.poll();
      const nextChzzk = platforms.engine.current?.id;
      assert.ok(nextChzzk);
      assert.notEqual(nextChzzk, firstChzzk);
      assert.notEqual(platforms.chat, previousChat);
      assert.equal(platforms.chat.closed, false);
      platforms.receive({ platform: "chzzk", id: "second-stream", userId: "viewer-2", name: "시청자", text: "다음 방송 채팅" });
      await platforms.drain();
      const nextHistory = await call(main, "timeline-history", { sessionId: nextChzzk, limit: 10 });
      assert.ok(nextHistory.ok, nextHistory.error);
      assert.ok(nextHistory.data.events.some(event => event.text === "다음 방송 채팅"));
      finished = true;
      clearTimeout(timeout);
      console.log("PASS: shared collection across windows, standalone chat and native votes, raffle and donations survive recording changes and close on confirmed stream end");
      app.quit();
    } catch (error) { clearTimeout(timeout); console.error(error); console.error(counts); app.exit(1); }
  });
});
require("../electron/main.cjs");
