const { app } = require("electron");
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { waitFor } = require("./layout-check.cjs");
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE || path.join(__dirname, "../release/participation-profile-" + Date.now());
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ autoRecord: false, trayEnabled: false }));
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F20";
const { AuthManager } = require("../electron/oauth.cjs");
const platformModule = require("../electron/platforms.cjs");
const monitorModule = require("../electron/broadcast-monitor.cjs");
const livePlatforms = { chzzk: true, youtube: true, twitch: true };
const channels = [{ platform: "chzzk", channelId: "a".repeat(32) }, { platform: "youtube", channelId: "fixture-youtube" }, { platform: "twitch", channelId: "123" }];
const snapshot = AuthManager.prototype.snapshot;
AuthManager.prototype.snapshot = function () {
  const state = snapshot.call(this);
  for (const channel of channels) state.accounts[channel.platform] = { ...channel, connected: true, configured: true, name: "테스트 방송" };
  return state;
};
AuthManager.prototype.monitoringChannels = () => channels;
AuthManager.prototype.chatConfig = async () => ({ chzzkChannelId: channels[0].channelId, youtube: true, liveChatId: "fixture-chat", twitch:true, twitchUserId:channels[2].channelId });
let platforms, monitor, main, phase = "initializing";
monitorModule.BroadcastMonitor = class extends monitorModule.BroadcastMonitor {
  constructor(options) { super(options); monitor = this; }
};
platformModule.Platforms = class extends platformModule.Platforms {
  constructor(...args) { super(...args); platforms = this; }
  async readBroadcast(channel, now) { return { ...channel, live: livePlatforms[channel.platform], broadcastId: "fixture-live", startedAt: now - 60000, liveChatId: "fixture-chat", observedAt: now }; }
  async connect(config) {
    this.config = config;
    this.status.chzzk = this.status.youtube = this.status.twitch = "연결됨";
    this.live.chzzk = this.live.youtube = this.live.twitch = true;
    this.notify();
  }
  async ensureConnected(config) { await this.connect(config); }
  async publishPoll(poll) { poll.youtubeId = "native-" + poll.id; }
  async closePoll(poll) { if(poll.mode==='native')this.engine.updateYoutubePoll({id:poll.youtubeId,snippet:{pollDetails:{status:'closed',metadata:{options:poll.options.map(()=>({tally:'0'}))}}}}); }
};
const timeout = setTimeout(() => { console.error("Participation timed out at " + phase); app.exit(1); }, 45000);
app.on("browser-window-created", (_event, win) => {
  if (main) return;
  main = win;
  win.setOpacity(0);
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once("did-finish-load", async () => {
    const js = (fn, ...args) => win.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")");
    const call = async (action, payload = {}) => {
      const result = await js((action, payload) => window.assist.call(action, payload), action, payload);
      assert.ok(result.ok, result.error);
      return result.data;
    };
    const chat = (id, text = "!투표1") => ({ platform: "chzzk", id, userId: id, text });
    const paid = id => ({ ...chat(id), kind: "donation", amountMicros: 1000000, currency: "KRW" });
    const start = async timerSeconds => {
      await call("poll-start", { question: "Q", options: ["A", "B"], platforms: ["chzzk"], youtubeMethod: "chat", timerSeconds });
      await call("raffle-start", { title: "R", platforms: ["chzzk"], entryMode: "any", keyword: "", subscribersOnly: false, excludeWinners: true, timerSeconds });
      await call("donation-start", { question: "D", options: ["A", "B"], platforms: ["chzzk"], chatPrefix: "!투표", currency: "KRW", minimumMicros: 1000000, plural: true, timerSeconds });
    };
    try {
      await waitFor(() => js(() => !!document.querySelector('[data-workspace-ready="true"]')), "workspace");
      await waitFor(() => platforms.status.chzzk === "연결됨", "fixture chat connection");
      await call("start", { title: "queued participation" });
      const queue = platforms.ingress;
      queue.maxMemoryBytes = 512;

      phase = "manual closing with durable queued input";
      await start(null);
      const old = { poll: platforms.engine.poll.id, raffle: platforms.engine.audience.raffle.id, donation: platforms.engine.audience.donationPoll.id };
      queue.processing = true;
      for (let index = 0; index < 1001; index++) platforms.receive(chat("chat-" + index));
      for (let index = 0; index < 5; index++) platforms.receive(paid("paid-" + index));
      const stops = [call("poll-stop", { id: old.poll }), call("raffle-stop", { id: old.raffle }), call("donation-stop", { id: old.donation })];
      await waitFor(() => [platforms.engine.poll, platforms.engine.audience.raffle, platforms.engine.audience.donationPoll].every(tool => Number.isFinite(tool.closingAt)), "all receipt boundaries frozen");
      queue.push(chat("late-chat", "!투표2"), platforms.engine.poll.closingAt);
      queue.push({ ...paid("late-paid"), text: "!투표2" }, platforms.engine.audience.donationPoll.closingAt);
      queue.processing = false;
      queue.schedule();
      await Promise.all(stops);
      assert.deepEqual(platforms.engine.poll.counts, [1001, 0]);
      assert.equal(platforms.engine.audience.candidates.size, 1001);
      assert.deepEqual(platforms.engine.audience.donationPoll.counts, [5, 0]);
      const raw = await call("timeline-analysis", { sessionId: platforms.engine.current.id });
      assert.deepEqual([raw.chats, raw.donations], [1002, 6]);

      phase = "live edits finish already received inputs under the old rules";
      await start(null);
      const edit = (poll, extra = {}) => ({ id: poll.id, revision: poll.settingsRevision || 0, question: poll.question,
        options: poll.options.slice(), optionIndices: poll.options.map((_, index) => index), platforms: poll.platforms.slice(), chatPrefix: poll.chatPrefix,
        ...poll.donation, ...extra });
      await call("poll-update", edit(platforms.engine.poll, { options: ["A", "B", "C"], optionIndices: [0, 1, null] }));
      await call("donation-update", edit(platforms.engine.audience.donationPoll, { options: ["A", "B", "C"], optionIndices: [0, 1, null] }));
      const raffleId = platforms.engine.audience.raffle.id;
      await call("raffle-configure", { id: raffleId, changes: { entryMode: "keyword", keyword: "!이전" } });
      queue.processing = true;
      platforms.receive(chat("old-keyword", "!이전"));
      platforms.receive(chat("future-keyword", "!새키워드"));
      platforms.receive(chat("pending-ballot", "!투표3"));
      platforms.receive({ ...paid("pending-donation"), text: "!투표3" });
      const request = (action, payload) => js((action, payload) => window.assist.call(action, payload), action, payload);
      const edits = [request("poll-update", edit(platforms.engine.poll, { options: ["A", "B"], optionIndices: [0, 1] })),
        request("donation-update", edit(platforms.engine.audience.donationPoll, { options: ["A", "B"], optionIndices: [0, 1] })),
        request("raffle-configure", { id: raffleId, changes: { keyword: "!새키워드" } })];
      await waitFor(() => queue.waiters.length >= 3, "all live edits await admitted inputs", 2000);
      assert.equal(platforms.engine.audience.raffle.config.keyword, "!이전");
      queue.processing = false; queue.schedule();
      const editResults = await Promise.all(edits);
      assert.deepEqual(editResults.map(result => result.ok), [false, false, true]);
      assert.deepEqual(platforms.engine.poll.counts, [0, 0, 1]);
      assert.deepEqual(platforms.engine.audience.donationPoll.counts, [0, 0, 1]);
      assert.deepEqual([...platforms.engine.audience.candidates.values()].map(person => person.userId), ["old-keyword"]);

      phase = "platform toggles respect whether participation was enabled at receipt";
      await call("raffle-toggle", { id: raffleId, field: "platforms", platform: "chzzk" });
      for (const enabled of [false, true]) {
        queue.processing = true;
        platforms.receive(chat(enabled ? "enabled-viewer" : "disabled-viewer", "!새키워드"));
        const toggling = call("raffle-toggle", { id: raffleId, field: "platforms", platform: "chzzk" });
        await waitFor(() => queue.waiters.length >= 1, "platform toggle awaits admitted input", 2000);
        queue.processing = false; queue.schedule(); await toggling;
        assert.equal(platforms.engine.audience.candidates.has("chzzk:disabled-viewer"), false);
        assert.equal(platforms.engine.audience.candidates.has("chzzk:enabled-viewer"), enabled);
      }
      assert.equal(platforms.engine.audience.eligible().length, 0);
      await call("raffle-toggle", { id: raffleId, field: "platforms", platform: "chzzk" });
      assert.equal(platforms.engine.audience.eligible().length, 2);
      const staleEdits = [edit(platforms.engine.poll), edit(platforms.engine.audience.donationPoll)];
      await Promise.all([call("poll-stop"), call("raffle-stop"), call("donation-stop")]);
      await start(null);
      for (const [index, action] of ["poll-update", "donation-update"].entries())
        assert.equal((await request(action, staleEdits[index])).ok, false, "old settings cannot change a new round");
      assert.equal(platforms.engine.poll.question, "Q");
      assert.equal(platforms.engine.audience.donationPoll.question, "D");
      await Promise.all([call("poll-stop"), call("raffle-stop"), call("donation-stop")]);

      phase = "old windows cannot close or draw a new round";
      await start(null);
      platforms.receive(chat("new-round-viewer"));
      await platforms.drain();
      assert.equal(platforms.engine.audience.candidates.size, 1);
      for (const [action, id] of [["poll-stop", old.poll], ["raffle-stop", old.raffle], ["raffle-draw", old.raffle], ["donation-stop", old.donation]]) {
        const result = await js((action, id) => window.assist.call(action, { id, reducedMotion: true }), action, id);
        assert.equal(result.ok, false, action);
      }
      assert.ok(platforms.engine.poll.active && platforms.engine.audience.raffle.active && platforms.engine.audience.donationPoll.active);
      await Promise.all([call("poll-stop"), call("raffle-stop"), call("donation-stop")]);

      phase = "automatic deadlines drain their existing receipt queue";
      await start(1);
      queue.processing = true;
      platforms.receive(chat("timed-viewer"));
      platforms.receive(paid("timed-donor"));
      await waitFor(() => [platforms.engine.poll, platforms.engine.audience.raffle, platforms.engine.audience.donationPoll].every(tool => Number.isFinite(tool.closingAt)), "automatic closing boundaries", 5000);
      queue.processing = false;
      queue.schedule();
      await waitFor(() => !platforms.engine.poll.active && !platforms.engine.audience.raffle.active && !platforms.engine.audience.donationPoll.active, "all tools finalized");
      assert.deepEqual(platforms.engine.poll.counts, [1, 0]);
      assert.equal(platforms.engine.audience.candidates.size, 1);
      assert.deepEqual(platforms.engine.audience.donationPoll.counts, [1, 0]);

      phase = "draw includes queued candidates and duplicate clicks share the result";
      await call("raffle-start", { title: "draw", platforms: ["chzzk"], entryMode: "any", keyword: "", subscribersOnly: false, excludeWinners: true });
      queue.processing = true;
      for (let index = 0; index < 501; index++) platforms.receive(chat("draw-" + index));
      const id = platforms.engine.audience.raffle.id;
      const draws = [call("raffle-draw", { id, reducedMotion: true }), call("raffle-draw", { id, reducedMotion: true })];
      await waitFor(() => Number.isFinite(platforms.engine.audience.raffle.closingAt), "draw closing boundary");
      queue.processing = false;
      queue.schedule();
      const results = await Promise.all(draws);
      assert.equal(results[0].id, results[1].id);
      assert.equal(results[0].participantCount, 501);
      assert.equal(platforms.engine.audience.raffle.active, false);
      await call("raffle-resume", { id });
      assert.equal(platforms.engine.audience.raffle.active, true);
      assert.equal(platforms.engine.audience.raffle.closingAt, undefined);
      await call("raffle-stop", { id });

      phase = "native admission stays open until the platform confirms closure";
      await call("poll-start", { question: "native mixed", options: ["A", "B"], platforms: ["chzzk", "youtube"], youtubeMethod: "native" });
      let release;
      const confirmNativeClose=platforms.closePoll.bind(platforms);
      platforms.closePoll = async poll => {await new Promise(resolve => { release = resolve; });await confirmNativeClose(poll);};
      platforms.receive(chat("before-native-stop"));
      const closing = call("poll-stop", { id: platforms.engine.poll.id });
      await waitFor(() => typeof release === "function", "native endpoint closing");
      assert.ok(Number.isFinite(platforms.engine.poll.closeRequestedAt));
      assert.equal(platforms.engine.poll.closingAt,undefined);
      platforms.receive(chat("after-native-stop", "!투표2"));
      await platforms.drain();
      release();
      await closing;
      assert.deepEqual(platforms.engine.poll.counts, [1, 1]);
      platforms.receive(chat("after-native-confirmation", "!투표2"));await platforms.drain();
      assert.deepEqual(platforms.engine.poll.counts, [1, 1]);
      const sessionId = platforms.engine.current.id;
      await call("stop");

      phase = "a pending date deletion confirmation does not suspend the vote deadline";
      platforms.closePoll = confirmNativeClose;
      await call("poll-start", { question: "deadline during confirmation", options: ["A", "B"], platforms: ["chzzk"], youtubeMethod: "chat", timerSeconds: 1 });
      platforms.receive(chat("confirmation-viewer"));
      await platforms.drain();
      const calendar = await call("timeline-calendar", { sessionId });
      const date = calendar.days[0].date;
      const selected = await call("timeline-calendar", { sessionId, dates: [date] });
      const { dialog } = require("electron");
      const showMessageBox = dialog.showMessageBox;
      let answer;
      dialog.showMessageBox = async () => new Promise(resolve => { answer = resolve; });
      const deleting = call("timeline-delete-dates", { sessionId, dates: [date], token: selected.token });
      await waitFor(() => typeof answer === "function", "date deletion confirmation pending");
      await waitFor(() => !platforms.engine.poll.active, "vote deadline while confirmation remains open", 5000);
      assert.deepEqual(platforms.engine.poll.counts, [1, 0]);
      answer({ response: 0 });
      assert.equal((await deleting).canceled, true);
      dialog.showMessageBox = showMessageBox;

      phase = "publishing time does not consume the timer or retain an ended recording owner";
      await call("start", { title: "before publish" });
      const beforePublish = platforms.engine.current.id;
      let publish;
      platforms.publishPoll = async poll => {
        await new Promise(resolve => { publish = resolve; });
        poll.youtubeId = "delayed-native";
      };
      const starting = call("poll-start", { question: "delayed publication", options: ["A", "B"], platforms: ["youtube"], youtubeMethod: "native", timerSeconds: 1 });
      await waitFor(() => typeof publish === "function", "publication response pending");
      await call("stop");
      await call("start", { title: "after publish" });
      await new Promise(resolve => setTimeout(resolve, 1200));
      publish();
      await starting;
      const activated = platforms.engine.poll;
      assert.equal(activated.endsAt - activated.openedAt, 1000);
      assert.ok(activated.active && activated.endsAt > Date.now());
      assert.equal(activated.recordingId, platforms.engine.current.id);
      assert.notEqual(activated.recordingId, beforePublish);
      await waitFor(() => !activated.active, "full timer after publication", 4000);
      assert.ok(!platforms.engine.sessions.find(session => session.id === beforePublish).polls?.some(poll => poll.id === activated.id));
      assert.ok(platforms.engine.current.polls.some(poll => poll.id === activated.id));

      phase = "a late endpoint error cannot override a confirmed final tally";
      platforms.publishPoll = async poll => { poll.youtubeId = "late-error"; };
      platforms.closePoll = async poll => {
        platforms.engine.updateYoutubePoll({ id: poll.youtubeId, snippet: { pollDetails: { status: "closed", metadata: { options: [{ tally: "2" }, { tally: "5" }] } } } });
        throw Error("late endpoint response lost");
      };
      await call("poll-start", { question: "confirmed final", options: ["A", "B"], platforms: ["youtube"], youtubeMethod: "native" });
      await call("poll-stop");
      assert.deepEqual(platforms.engine.poll.youtubeCounts, [2, 5]);
      assert.equal(platforms.engine.poll.youtubeTallyFinal, true);
      await call("stop");

      phase = "closed and excluded rosters keep current subscriber observations and winner chat";
      await call("raffle-stop");
      await call("raffle-start", { title:"membership", platforms:["chzzk"], entryMode:"any", keyword:"", subscribersOnly:false, excludeWinners:false, timerSeconds:null });
      platforms.receive({ ...chat("former-subscriber"), subscriber:true });
      platforms.receive({ ...chat("new-subscriber"), subscriber:false });
      await platforms.drain();await call("raffle-stop");
      platforms.receive({ ...chat("former-subscriber","배지 없음"),id:"lost-badge",subscriber:false });
      platforms.receive({ ...chat("new-subscriber","새 구독"),id:"new-badge",subscriber:true });
      await platforms.drain();
      const membershipId=platforms.engine.audience.raffle.id;
      await call("raffle-toggle",{id:membershipId,field:"subscribersOnly"});
      assert.deepEqual(platforms.engine.audience.eligible().map(person=>person.userId),["new-subscriber"]);
      const membershipDraw=await call("raffle-draw",{id:membershipId,reducedMotion:true});
      assert.equal(membershipDraw.winner.userId,"new-subscriber");
      await call("raffle-toggle",{id:membershipId,field:"platforms",platform:"chzzk"});
      platforms.receive(chat("new-subscriber","감사합니다"));
      platforms.receive({...chat("new-subscriber","다음 채팅"),id:"next-winner-message"});
      await platforms.drain();
      assert.deepEqual(platforms.engine.audience.winnerChat.messages.map(message=>message.text),["감사합니다","다음 채팅"]);
      await call("raffle-winner-close",{id:membershipDraw.id});

      phase = "an earlier offline observation cannot close newly opened Twitch rounds";
      platforms.closePoll=async()=>{};
      const readBroadcast=platforms.readBroadcast;let offlineResponse;
      platforms.readBroadcast=async function(channel,now){
        const info=await readBroadcast.call(this,channel,now);
        if(channel.platform==='twitch'){await new Promise(resolve=>{offlineResponse=resolve;});return {...info,live:false};}
        return info;
      };
      const earlierLookup=monitor.poll();await waitFor(()=>!!offlineResponse,'old Twitch lookup pending');
      await new Promise(resolve=>setTimeout(resolve,25));
      await call('poll-start',{question:'new Twitch vote',options:['A','B'],platforms:['twitch'],youtubeMethod:'chat'});
      await call('raffle-start',{title:'new Twitch raffle',platforms:['twitch'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:true,timerSeconds:null});
      offlineResponse();await earlierLookup;
      assert.equal(platforms.engine.poll.active,true,'a lookup that began before this round cannot close it');
      assert.equal(platforms.engine.audience.raffle.active,true);
      platforms.readBroadcast=readBroadcast;await monitor.poll();
      platforms.receive({...chat('twitch-one','!투표1'),platform:'twitch'});
      platforms.receive({...chat('twitch-two','!투표2'),platform:'twitch'});await platforms.drain();
      assert.deepEqual(platforms.engine.poll.counts,[1,1]);assert.equal(platforms.engine.audience.candidates.size,2);
      await Promise.all([call('poll-stop'),call('raffle-stop')]);

      phase = "only the selected platform must end for its tools to close";
      platforms.closePoll = confirmNativeClose;
      await start(null);
      livePlatforms.chzzk = false;
      await monitor.poll();
      assert.equal(monitor.status.youtube.live, true);
      assert.equal(monitor.status.twitch.live, true);
      assert.equal(platforms.engine.poll.active, false);
      assert.equal(platforms.engine.audience.raffle.active, false);
      assert.equal(platforms.engine.audience.donationPoll.active, false);
      console.log("PASS: queued manual/automatic closing, exact receipt order, archived originals, stale round IDs, shared draw result and native close latency.");
      clearTimeout(timeout);
      app.quit();
    } catch (error) { console.error(phase + ": " + error.stack); app.exit(1); }
  });
});
require("../electron/main.cjs");
