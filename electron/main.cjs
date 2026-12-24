const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  ipcMain,
  dialog,
  shell,
  safeStorage,
  clipboard,
  screen,
  powerMonitor,
  protocol,
} = require("electron");
const videoScheme = require("./video-protocol.cjs");
let videoProjects, videoSpeech, videoFilms;
// Prefer smaller heaps for short-lived chat and checkpoint objects. The
// Electron main isolate already exists, while renderers start later. Keep
// custom renderer flags intact and never impose a fixed heap limit.
require("node:v8").setFlagsFromString("--optimize-for-size");
if (!app.commandLine.hasSwitch("js-flags")) {
  app.commandLine.appendSwitch("js-flags", "--optimize-for-size");
}
const { WorkspaceWindows } = require("./workspace-windows.cjs");
const { setWindowExclusion, changeWorkspaceExclusion, incompleteExclusion } = require("./workspace-capture.cjs");
const { WorkspaceLayout } = require('./workspace-layout.cjs');
const { purgeYoutubeLibrary } = require('./roulette-library.cjs');
const { resolveRouletteImport, normalizeRouletteOrigin, youtubeRouletteOrigin } = require('./roulette-origin.cjs');
const { LocalSpeech } = require("./local-speech.cjs");
const { ChatVisibility } = require("./chat-visibility.cjs");
const chatVisibility = new ChatVisibility();
const speech = new LocalSpeech({
  canResume: owner => {
    const context = chatSpeechContext(owner);
    return !!context && preferences.value.chatSpeechEnabled && context.caller.isVisible() && !context.caller.isMinimized();
  },
  onResume: owner => ({ firstRead: readOpeningChat(owner) }),
  notify: (owner, status) => {
    const target = workspace?.all().find(win => win.id === owner.windowId);
    target?.webContents.send("assist:speech-state", { channel: owner.channel, session: owner.session, ...status });
  }
});
const fs = require("node:fs");
const path = require("node:path");
const { Engine, timecode } = require("./engine.cjs");
const {RoundClocks}=require('./round-clocks.cjs');
const { withoutDeletedHighlights } = require("./chat-window.cjs");
const { raffleEntryState } = require("./raffle-entry-notice.mjs");
const { pollEntryState } = require("./poll-entry-state.mjs");
const { platformNames,onlyDemo } = require('./participation-platforms.cjs');
const { RecordStore } = require("./record-store.cjs");
const { HistoryClear } = require("./history-clear.cjs");
const { DateCleanup } = require("./date-cleanup.cjs");
const { dayKey } = require("./timeline-history.cjs");
const {previewSource}=require('./chat-preview-source.cjs');
const {participantKey}=require('./chat-analysis.cjs');
const { TimelineStore } = require("./timeline-store.cjs");
const { exportTimeline } = require("./timeline-export.cjs");
const { editorTimeline, editorTimelineDialog } = require("./editor-timeline.cjs");
const { writeExport, settleExports } = require('./export-files.cjs');
const {exportScope,exportScopeMetadata,describeExportScope}=require('./export-scope.cjs');
const {sessionLabel,sessionExportStem}=require('./session-label.mjs');
const { resolveSessionMarkers } = require("./marker-samples.cjs");
const {
  BroadcastReaders,
  BroadcastMonitor,
  recordingDecision,
} = require("./broadcast-monitor.cjs");
const { startupSettings } = require("./startup.cjs");
const { spinRoulette } = require("./roulette.cjs");
const { Platforms, pollAnnouncement } = require("./platforms.cjs");
const {donationAnnouncement}=require('./chat-guide.cjs');
const { AuthManager } = require("./oauth.cjs");
const privacyPolicy = require("../resources/privacy.json");
const { Preferences, shortcutLabel, normalizeSpeechVoice } = require("./preferences.cjs");
const { WindowsShortcuts } = require('./windows-shortcuts.cjs');
const { loadAppIcon } = require("./app-icon.cjs");
const platformInfo = require("./platform-info.json");
const { RuntimeActivity, StatePublisher } = require("./runtime-activity.cjs");
const { CaptureStore } = require("./capture-store.cjs");
const { ReplayManager } = require("./replay-manager.cjs");
const { admitReplayTask } = require('./replay-task.cjs');
const { IngressQueue } = require("./ingress-queue.cjs");
const { stripYoutubeRecords, cleanRecordRecovery, expiredSession, expireYoutubeRecords, targetsYoutube } = require("./youtube-data.cjs");
const youtubeConsent = require("./youtube-consent.cjs");
const aiObservers = new WeakSet();
// Draggable header regions trigger a native menu rather than a DOM contextmenu.
app.on("browser-window-created", (_event, win) => {
  win.on("system-context-menu", event => event.preventDefault());
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !input.control || !input.shift || input.alt || input.meta ||
        !preferences || preferences.capturing) return;
    if (input.code !== "KeyH" || preferences.value.shortcut === "CommandOrControl+Shift+H" ||
        !workspace?.all().includes(win)) return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    setChatVisibility(true);
  });
  win.on("show", () => {
    if (preferences?.value.excludeWorkspaceCapture && workspace?.all().includes(win) && !win.isContentProtected()) {
      try { setWindowExclusion(win, true); }
      catch { setNotice("작업 창 캡처 제외를 확인하세요."); }
    }
    broadcast(true, win);
  });
  win.on("restore", () => broadcast(true, win));
  win.webContents.on("did-start-loading", () => aiObservers.delete(win));
});
let window,
  workspace,
  tray,
  engine,
  platforms,
  auth,
  preferences,
  markerShortcuts,
  appIcon,
  captureTimer,
  captureWindow,
  shortcutNotice,
  quitting = false,
  demoTimer,
  activity,
  stateFile,
  records,
  timelineStore,
  aiRuntime,
  aiComponents,
  aiService,
  replay,
  monitor,
  savedRevision = -1,
  savedAt = 0,
  persistenceRetryAt = 0,
  recordStoreReady = false;
let noticeTone = "warning";
function setNotice(message, tone = "warning") {
  notice = message;
  noticeTone = tone;
}
let notice = "",
  pollBusy = false,
  connectionRequest = 0,
  chatsPaused = false;
let connectionsSuspended=false,wakeConnections=false;
let recordingStop = null;
let historyCleaner, historyClearing=false, historyClearFlight=null, historyCleanupFlight=null, historyRecoveryBlocked=false,observationRecoveryBlocked=false;
let dateCleanup,dateCleanupFlight=null;
let pollStart = null, pollStop = null, pollEndRetryAt = 0;
const audienceStops = new Map();
const audienceRetries = new Map();
let youtubeRemovalRetry, youtubePolicyTimer, youtubePolicyTask, youtubeRevokePrompt = false, aiConsentPrompt = false;
const dev = !app.isPackaged && process.argv.includes("--dev");
const publisher = new StatePublisher({
  windows: () => workspace?.all() || (window ? [window] : []),
  build: createSnapshot,
  send: (target, snapshot) => target.webContents.send("assist:state", {
    ...snapshot, windowFrame: { maximized: target.isMaximized(), fullscreen: target.isFullScreen() },
    viewerChat: chatVisibility.project(engine.viewerChats.snapshot(target.id)),
    settings: { ...snapshot.settings, shortcutCapturing: preferences.capturing && captureWindow === target },
  }),
});
const defaultShortcut =
  (!app.isPackaged && process.env.STREAMER_ASSIST_SHORTCUT) ||
  (dev ? "CommandOrControl+Alt+F8" : "CommandOrControl+Shift+F8");
if (dev) {
  const profile = path.join(__dirname, "../.dev/profile");
  fs.mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
  process.on("message", (message) => {
    if (message?.type === "dev-shutdown") app.quit();
  });
}
// Electron needs this before ready, after choosing the development profile.
const preferencesFile = path.join(app.getPath("userData"), "preferences.json");
const lowMemoryActive = process.argv.includes("--low-memory") || Preferences.lowMemoryAtStartup(preferencesFile);
if (lowMemoryActive) app.disableHardwareAcceleration();
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, commandLine = []) => {
    if (commandLine.includes('--hidden')) return;
    showWindow();
  });
  app.whenReady().then(async () => {
    records = new RecordStore(app.getPath("userData"), safeStorage);
    const { VideoProjects } = require("./video-projects.cjs");
    videoProjects = new VideoProjects(app.getPath("userData"), safeStorage);
    videoProjects.drafts = new (require("./video-draft-files.cjs").DraftFiles)(app.getPath("userData"),videoProjects);
    protocol.handle(videoScheme, request => videoProjects.stream(request));
    stateFile = records.file;
    historyCleaner=new HistoryClear(app.getPath("userData"),safeStorage,records,{
      // Authentication work uses this folder too; it contains no analysis
      // prompt and must remain at its original path while sign-in completes.
      preserveJobIds:()=>[...(aiService?.loginAttempts?.values()||[])].map(attempt=>attempt.directoryId).filter(Boolean),
    });
    try{const recovery=await historyCleaner.recover();if(recovery.pending)setNotice('기록 삭제는 완료했으며 이전 파일 정리를 다시 시도합니다.');}
    catch{historyRecoveryBlocked=true;setNotice('기록 삭제 복구를 완료하지 못했습니다. 기존 파일을 보존하고 있습니다. 앱을 다시 실행해 복구하세요.');}
    dateCleanup=new DateCleanup(app.getPath('userData'),safeStorage);
    try{if(!historyRecoveryBlocked)dateCleanup.load();}catch{historyRecoveryBlocked=true;setNotice('날짜 삭제 작업을 읽지 못했습니다. 기존 파일을 보존하고 있으니 앱을 다시 실행해 복구하세요.');}
    let saved = {};
    try {
      saved = records.load({recoverPending:true});
      if(records.recoveryNotice)setNotice(records.recoveryNotice,'status');
    } catch(error) {
      if(error.code==='OBSERVATIONS_CORRUPT'){
        saved=records.load({observations:false});observationRecoveryBlocked=!historyRecoveryBlocked;historyRecoveryBlocked=true;recordStoreReady=true;
        if(observationRecoveryBlocked)setNotice(error.message);
      }else{
        setNotice(historyRecoveryBlocked?'기록 삭제 복구를 완료하지 못했습니다. 기존 파일을 보존하고 있습니다. 앱을 다시 실행해 복구하세요.':
          "저장 파일을 읽지 못했습니다. 원본을 백업하고 새 기록을 시작합니다.");
        if(!historyRecoveryBlocked)records.backupCorrupt();
      }
    }
    timelineStore = safeStorage.isEncryptionAvailable() ? new CaptureStore(path.join(app.getPath("userData"),"timeline-data"),safeStorage,{
      notify: broadcast,
      onCounts: counts => {
        const session = [engine?.current, ...(engine?.sessions || [])].find(row => row?.id === counts.id);
        if (!session) return;
        const telemetry = { chats: counts.chats, donations: counts.donations, participants: counts.participants, viewerSamples: counts.viewerSamples };
        if (JSON.stringify(session.telemetry) !== JSON.stringify(telemetry)) {
          session.telemetry = telemetry;
          engine.revision++;
        }
      },
    }) : new TimelineStore(path.join(app.getPath("userData"),"timeline-data"),safeStorage);
    let deletionRecovery={updated:[]};
    try{if(!historyRecoveryBlocked&&!dateCleanup.pending)deletionRecovery=timelineStore.recoverDeletions?await timelineStore.recoverDeletions():timelineStore.recoverDateDeletions();}
    catch(error){setNotice('날짜 기록 삭제를 복구하지 못했습니다. '+error.message);}
    if(!historyRecoveryBlocked)await timelineStore.warm?.(saved.current);
    engine = new Engine(saved, { journal: timelineStore,roundClocks:new RoundClocks(saved.roundClocks) });
    for(const row of deletionRecovery.updated){const session=[engine.current,...engine.sessions].find(session=>session?.id===row.id);if(session)session.telemetry=row.telemetry;}
    if(deletionRecovery.updated.length)engine.revision++;
    engine.endDemo();
    timelineStore.ensureMetadata=()=>{if(!recordStoreReady)persist(true,true);};
    timelineStore.pollClosingSequence=()=>platforms?.ingress?.receiptClock;
    timelineStore.commitPollEnd=(snapshot,owner)=>{
      if(owner!==engine)return;
      records.save({...owner.checkpoint(snapshot),monitorSuppression:[...(monitor?.suppressed||[])]});
      savedRevision=owner.revision+1;savedAt=Date.now();persistenceRetryAt=0;recordStoreReady=true;
    };
    if(timelineStore.key&&!historyRecoveryBlocked)replay=new ReplayManager({root:app.getPath("userData"),store:timelineStore,auth:null,engine,notify:()=>{if(platforms){persist(false);broadcast();}}});
    // Save the installation's stable viewer-ID salt before any chat chunk can be flushed.
    if (records.available()&&!historyRecoveryBlocked) {
      try{records.save({ ...engine.checkpoint(), monitorSuppression: saved.monitorSuppression || [] });savedRevision = engine.revision;recordStoreReady=true;}
      catch{persistenceRetryAt=Date.now()+1000;setNotice('기록 저장을 다시 시도합니다.');}
    }
    markerShortcuts=process.platform==='win32'?new WindowsShortcuts():globalShortcut;
    const preferencesOptions = {
      file: preferencesFile,
      defaultShortcut,
      shortcuts: markerShortcuts,
      onMark: () => mark(),
      onShortcutState: state=>{
        if(quitting)return;
        updateTray();
        if(state.shortcutRegistered){if(shortcutNotice&&notice===shortcutNotice)setNotice('');shortcutNotice=null;}
        broadcast();
      },
    };
    try {
      preferences = new Preferences(preferencesOptions);
    } catch {
      fs.copyFileSync(
        preferencesFile,
        preferencesFile + ".corrupt-" + Date.now(),
      );
      fs.unlinkSync(preferencesFile);
      preferences = new Preferences(preferencesOptions);
      setNotice("설정 파일을 읽지 못해 기본 설정을 복원했습니다.");
    }
    auth = new AuthManager({
      file: path.join(app.getPath("userData"), "accounts.enc"),
      storage: safeStorage,
      openBrowser: (url) => shell.openExternal(url),
      notify: broadcast,
      thumbnail: bytes => {
        const image = nativeImage.createFromBuffer(bytes);
        const size = image.getSize();
        if (image.isEmpty() || size.width > 4096 || size.height > 4096) return "";
        return image.resize({width:64,height:64,quality:"good"}).toDataURL();
      },
      dev,
      releaseConfigFile: app.isPackaged
        ? path.join(process.resourcesPath, "oauth-client.json")
        : null,
    });
    if(replay){replay.auth=auth;replay.providers.auth=auth;}
    const ingress=timelineStore.key&&!historyRecoveryBlocked?new IngressQueue({engine,store:timelineStore,notify:broadcast,commit:checkpointReceipts}):null;
    platforms = new Platforms(engine, broadcast, auth,{ingress,onBroadcast:info=>void monitor?.observe(info),youtubeStreamFactory:options=>new(require("./youtube-stream.cjs").YouTubeStream)(options),commitPage:async(position,current)=>{
      await platforms.ingress?.drain();if(engine.current){if(!(await timelineStore.flush(engine.current)))throw Error("채팅 저장 복구 중");engine.retryCapture(20000);if(engine.captureRetries.size||!(await timelineStore.flush(engine.current)))throw Error("채팅 재수용 대기 중");}
      if(position===undefined||current&&!current())return;
      const previous=engine.youtubeChatPosition,{sameYoutubePosition}=require('./youtube-position.cjs');
      if(sameYoutubePosition(previous,position)&&(!position||position.committedAt-previous.committedAt<60000))return;
      engine.youtubeChatPosition=position;engine.revision++;
      try{checkpointReceipts(engine);}catch(error){engine.youtubeChatPosition=previous;engine.revision++;throw error;}
    }});
    await ingress?.restore();
    try{await replay?.recoverTimings();}catch(error){setNotice("다시보기 시각 보정을 복구하지 못했습니다. "+error.message);}
    platforms.setBroadcastReader(new BroadcastReaders(auth,auth.fetcher||fetch,()=>engine.current?.sources||[]));
    monitor = new BroadcastMonitor({
      reader: { read: (channel, now) => platforms.readBroadcast(channel, now) },
      onUpdate: updateBroadcasts,
      // Suppression is checkpoint metadata even when no recording changes.
      onSuppressionChange: () => { engine.revision++;activity?.refresh(); },
    });
    monitor.suppressed = new Map(saved.monitorSuppression || []);
    if(dateCleanup.pending&&!historyRecoveryBlocked)try{await resumeDateCleanup();}catch(error){setNotice('날짜 기록 정리를 다시 시도합니다. '+error.message);}
    if (engine.current&&!historyRecoveryBlocked&&!historyCleaner.pendingCleanup&&!records.recoveryNotice) setNotice("이전 방송 기록을 복원했습니다.", "status");
    auth.onYoutubeCleanup = cleanupYoutubeData;
    auth.onYoutubeInvalidated = () => {
      isolateYoutube();
      setNotice("YouTube 권한이 만료되거나 철회되어 관련 데이터를 정리합니다.");
      scheduleYoutubeRemoval(0);
    };
    auth.onTwitchInvalidated = () => {
      // Invalidation can originate from a profile/API request, outside the
      // socket's validation timer. Retire its producers immediately.
      connectionRequest++;
      monitor.removePlatform('twitch');
      platforms.disconnectPlatform('twitch');
      void (async () => {
        await syncChats();
        await updateBroadcasts(Object.values(monitor.status), Date.now());
      })().catch(error => { setNotice(error.message);broadcast(); });
    };
    if (!historyRecoveryBlocked&&auth.vault.accounts.youtubeRemoval) {
      try { await auth.revokeYoutube(); }
      catch (error) { setNotice(error.message); scheduleYoutubeRemoval(); }
    }
    if (!historyRecoveryBlocked&&auth.hasYoutubeConsent() && !auth.vault.accounts.youtubeRemoval) {
      try { await applyYoutubeRetention(); }
      catch (error) { setNotice(error.message); }
    }
    if(!historyRecoveryBlocked&&engine.audience.winnerChat)await restoreWinnerOpening(engine.audience.raffle.latestDraw);
    youtubePolicyTimer = setInterval(() => { void maintainYoutubePolicy(); }, 3600000);
    youtubePolicyTimer.unref?.();
    appIcon = loadAppIcon(
      nativeImage,
      app.isPackaged ? process.resourcesPath : undefined,
    );
    window = new BrowserWindow({
      width: 1240,
      height: 850,
      minWidth: 900,
      minHeight: 650,
      frame: false,
      show:
        !process.argv.includes("--hidden") || !preferences.value.trayEnabled,
      backgroundColor: "#111214",
      title: dev ? "Streamer Assist · 개발 모드" : "Streamer Assist",
      icon: appIcon,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    markerShortcuts.attach?.(window);
    Menu.setApplicationMenu(null);
    workspace = new WorkspaceWindows({
      main: window, BrowserWindow, screen, icon: appIcon, dev,
      onPrepare: win => {
        if (!preferences.value.excludeWorkspaceCapture) return;
        try { setWindowExclusion(win, true); }
        catch { setNotice("작업 창 캡처 제외를 적용하지 못했습니다. 송출 전 미리보기를 확인하세요."); }
      },
      hidden: process.argv.includes("--hidden") && preferences.value.trayEnabled,
      file: path.join(app.getPath("userData"), "workspace-layout.json"),
      broadcast: () => broadcast(true),
      drawAnimations: () => preferences.value.drawAnimationsEnabled !== false,
      resolveImport: payload => {
        const result=resolveRouletteImport(engine,payload);
        if((auth.vault.accounts.youtubeRemoval||auth.vault.accounts.youtubeMaintenance)&&(result.origin?.kind==='legacy'||youtubeRouletteOrigin(result.origin)))throw Error('YouTube 데이터 정리가 끝난 뒤 투표 결과를 가져오세요.');
        return result;
      },
      onLegacyClassified:()=>{if(auth.vault.accounts.youtubeRemoval)scheduleYoutubeRemoval(0);else if(auth.vault.accounts.youtubeMaintenance)void maintainYoutubePolicy();},
      onSettings: (target, payload) => target.webContents.send("assist:workspace-settings", payload),
      isShortcutCapturing: () => preferences.capturing,
      onBlur: target => cancelShortcutCapture(target),
      onHidden: target => speech.stopWindow(target.id),
      onMainChanged: target => {
        window=target;markerShortcuts.attach?.(target);
        if(!preferences.capturing)preferences.register();else preferences.notifyShortcut();
      },
      onMainClose: closeMainWindow,
      onClosed: target => { engine.viewerChats.close(target.id); speech.stopWindow(target.id); },
    });
    window.webContents.on("did-finish-load", () => {
      workspace.emit(); broadcast(true);
    });
    window.webContents.on('did-stop-loading',()=>{
      if(auth.vault.accounts.youtubeRemoval)scheduleYoutubeRemoval(0);
      // A process-local hourly timer never fires in short app sessions. The
      // account's durable check timestamps decide whether startup verification
      // is due, including paused accounts; fresh checks remain cached.
      else if(auth.hasYoutubeConsent())void maintainYoutubePolicy();
    });
    workspace.restore();
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.on("close", event => closeMainWindow(event, window));
    window.on("show", () => broadcast());
    window.on("maximize", () => broadcast());
    window.on("unmaximize", () => broadcast());
    window.on("blur", () => cancelShortcutCapture(window));
    window.webContents.on("did-start-loading", () => {
      cancelShortcutCapture(window);
      if (workspace.drag?.source === "main") workspace.finish(true);
    });
    updateTray();
    if (!preferences.register()){
      shortcutNotice=shortcutLabel(preferences.value.shortcut)+" 단축키 등록 실패. 설정에서 다른 조합을 지정하세요.";
      setNotice(shortcutNotice);
    }
    if (dev) {
      window.on("page-title-updated", (event) => event.preventDefault());
      window.webContents.on("before-input-event", (event, input) => {
        if (
          input.type === "keyDown" &&
          input.key === "F12" &&
          !input.control &&
          !input.alt &&
          !input.meta &&
          !preferences.capturing
        ) {
          event.preventDefault();
          window.webContents.toggleDevTools();
        }
      });
      window.webContents.once("did-finish-load", async () => {
        const renderer = await window.webContents.executeJavaScript(
          "new Promise(resolve => { const deadline = Date.now() + 10000; const check = () => { const value = { uiReady: !!document.querySelector('main:not([hidden])'), bridgeReady: typeof window.assist?.call === 'function' }; if (value.uiReady && value.bridgeReady || Date.now() >= deadline) resolve(value); else setTimeout(check, 40); }; check(); })",
        );
        if (process.connected) process.send({ type: "dev-ready", ...renderer });
        if (process.argv.includes("--devtools"))
          window.webContents.openDevTools({ mode: "detach" });
      });
      window.loadURL("http://127.0.0.1:5173");
    } else window.loadFile(path.join(__dirname, "../dist/index.html"));
    activity = new RuntimeActivity({
      read: () => ({
        recording: (!historyBusy||!!dateCleanupFlight) && !historyRecoveryBlocked && !!engine.current, dirty: (!historyBusy||!!dateCleanupFlight) && !historyRecoveryBlocked && savedRevision !== engine.revision,
        saveAt: Math.max(savedAt + 5000, persistenceRetryAt),
        deadlines: historyRecoveryBlocked||historyClearing?[]:[
          engine.audience.raffle?.active && !audienceStops.has("raffle") ? scheduledRoundEnd(engine.audience.raffle,participationRetry('raffle',engine.audience.raffle)) : null,
          engine.audience.donationPoll?.active && !audienceStops.has("donation") ? scheduledRoundEnd(engine.audience.donationPoll,participationRetry('donation',engine.audience.donationPoll)) : null,
          engine.audience.reel ? engine.roundClocks.wallDeadline(engine.audience.raffle,engine.audience.raffle.latestDraw?.endsAt) : null,
          historyBusy ? null : replay?.nextAt,
          engine.poll?.active && !pollBusy ? scheduledRoundEnd(engine.poll,pollEndRetryAt) : null,
          engine.hasPendingPollFinals()&&!pollBusy?retryWallTime(pollEndRetryAt):null,
          historyCleaner.pendingCleanup&&!historyBusy&&!historyCleanupFlight?historyCleaner.retryAt:null,
          dateCleanup.pending&&!historyBusy&&!dateCleanupFlight?dateCleanup.retryAt:null,
        ],
      }),
      run: (now, maintenance) => {
        if(historyRecoveryBlocked||historyClearing)return;
        if(historyCleaner.pendingCleanup&&!historyBusy&&now>=historyCleaner.retryAt)retryHistoryCleanup();
        if(dateCleanup.pending&&!historyBusy&&now>=dateCleanup.retryAt)void resumeDateCleanup().catch(error=>{setNotice('날짜 기록 정리를 다시 시도합니다. '+error.message);broadcast();});
        for (const [kind, tool] of [["raffle", engine.audience.raffle], ["donation", engine.audience.donationPoll]]) {
          if (tool?.active && engine.roundNow(tool) >= participationDeadline(tool) && performance.now()>=participationRetry(kind,tool) && !audienceStops.has(kind))
            void finishAudience(kind, { id: tool.id }, engine.roundNow(tool)).catch(error => { setNotice(error.message); broadcast(); });
        }
        if(engine.hasPendingPollFinals()&&performance.now()>=pollEndRetryAt&&!pollBusy){
          try{engine.retryPendingPollFinals(engine.roundNow(engine.poll));pollEndRetryAt=0;}
          catch(error){pollEndRetryAt=performance.now()+5000;setNotice(error.message);}
        }
        const poll = engine.poll;
        if (poll?.active && engine.roundNow(poll) >= participationDeadline(poll) && performance.now() >= pollEndRetryAt && !pollBusy)
          void finishPoll(true);
        engine.audience.releaseRaffleReel();
        if (historyBusy&&!dateCleanupFlight) return;
        engine.retryCapture();
        engine.recent.expire(now);
        if(!historyBusy)replay?.tick(now);
        broadcast();
        if (maintenance && engine.current) timelineStore.flush(engine.current);
        persist(false);
      },
    });
    activity.refresh();
    powerMonitor.on('suspend',suspendChatConnections);
    powerMonitor.on('resume',resumeChatConnections);
    if (
      Object.values(auth.snapshot().accounts).some(
        (account) => account.connected,
      )
    )
      void syncChats().catch((error) => {
        setNotice(error.message);
        broadcast();
      });
  });
}
function aiTargets() {
  return (workspace?.all() || []).filter(target => aiObservers.has(target) && target.isVisible() && !target.isMinimized());
}
function ensureAiService() {
  if (aiService) return aiService;
  const { RuntimeManager } = require("./ai-runtime.cjs"), { ComponentManager } = require("./ai-components.cjs"), { CommonAiService } = require("./ai-service.cjs");
  const root = require("./ai-storage-root.cjs").aiStorageRoot(app.getPath("userData"));
  aiComponents = new ComponentManager({ root, storage: safeStorage, notify: () => aiService?.emit?.() });
  aiRuntime = new RuntimeManager({ root, notify: () => aiService?.emit?.() });
  aiService = new CommonAiService({
    root, storage: safeStorage, runtime: aiRuntime, components: aiComponents, api: require("./ai-api.cjs"),
    isObserved: () => aiTargets().length > 0,
    notify: snapshot => { for (const target of aiTargets()) target.webContents.send("assist:ai-state", snapshot); },
    shellOpenExternal: url => shell.openExternal(url),
  });
  return aiService;
}
function currentLivePlatforms() {
  return Object.fromEntries(Object.keys(platformInfo).map(platform => [platform,
    monitor?.status[platform]?.live === true,
  ]));
}
function broadcast(force = false, target) {
  activity?.refresh();
  publisher.request(force, target);
}
function winnerChatKey() {
  const draw = engine.audience.raffle?.latestDraw;
  if (!draw || draw.id !== engine.audience.winnerChat?.drawId) return;
  return participantKey(engine.identitySalt, draw.winner.platform, draw.winner.userId);
}
function workspaceAudience(snapshot) {
  const view = chatVisibility.audience(snapshot, winnerChatKey());
  if (!view.raffle) return view;
  // The roster already pages through raffle-participants. Even when another
  // tab is active, a state broadcast used to include 100 recent names and IDs.
  const { candidates, ...raffle } = view.raffle;
  return { ...view, raffle: { ...raffle, hasDemoCandidates: candidates.some(row => row.platform === "demo") } };
}
function createSnapshot() {
  const storageStatus=timelineStore?.status(engine.current);
  const snapshot = engine.snapshot();
  return {
      ...snapshot,
      audience: workspaceAudience(snapshot.audience),
      roundClocks:engine.roundClocks.packet(engine.clockTools()),
      appInfo: {
        version: require("../package.json").version,
        distribution: dev
          ? "development"
          : process.windowsStore === true
            ? "msix"
            : "nsis",
      },
      connections: platforms.status,
      monitoring: monitor?.snapshot(),
      recordStorage: {...storageStatus,contentRevision:timelineStore?.contentRevision||0,pending:(storageStatus?.pending||0)+(platforms?.ingress?.pending||0),ingressPending:platforms?.ingress?.pending||0,ingressBytes:platforms?.ingress?.bytes||0,unmatchedIngress:platforms?.ingress?.unmatched||0,corruptIngress:platforms?.ingress?.corrupt||0,error:platforms?.ingress?.error||timelineStore?.failure||(platforms?.ingress?.corrupt?"손상된 수신 파일 "+platforms.ingress.corrupt+"개를 보존했습니다. 정상 채팅은 계속 처리합니다.":platforms?.ingress?.unmatched?"방송 정보를 찾지 못한 수신 기록 "+platforms.ingress.unmatched+"건을 암호화 보관했습니다.":"")},
      replay: replay?.snapshot(),
      livePlatforms: currentLivePlatforms(),
      demo: !!demoTimer,
      notice,
      noticeTone,
      shortcut: preferences.value.shortcut,
      settings: {
        ...preferences.snapshot(),
        lowMemoryActive,
        captureIncomplete: incompleteExclusion(workspace?.all() || []),
        chatHidden: chatVisibility.hidden,
        chatVisibilityRevision: chatVisibility.revision,
        ...startupSettings(app, process.windowsStore === true),
        recordsEncrypted: records.available(),
      },
      auth: auth.snapshot(),
      youtubePolicy: { version: youtubeConsent.version, retentionDays: youtubeConsent.RETENTION_DAYS },
    };
}
function closeMainWindow(event, target) {
  if(!quitting&&((preferences.value.trayEnabled&&tray&&!tray.isDestroyed())||workspace.all().length>1)){event.preventDefault();target.hide();}
  else if (!quitFlushed && timelineStore?.shutdown) { event.preventDefault(); app.quit(); }
  else if (!quitting) app.quit();
}
function showWindow() {
  if (!window || window.isDestroyed()) return;
  workspace?.revealHidden();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
function updateTray() {
  if (!preferences.value.trayEnabled) {
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
    if (!workspace.all().some(target => target.isVisible())) showWindow();
    return;
  }
  if (!tray || tray.isDestroyed()) {
    tray = new Tray(appIcon);
    tray.on("double-click", showWindow);
  }
  const label = shortcutLabel(preferences.value.shortcut);
  const registered=preferences.snapshot().shortcutRegistered,capturing=preferences.capturing;
  tray.setToolTip(
    (dev ? "Streamer Assist 개발 모드" : "Streamer Assist") +
      " · " +
      label +
      (capturing?" 입력 중":registered?" 마커":" 등록 필요"),
  );
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Streamer Assist 열기", click: showWindow },
      { label: "하이라이트 마커 기록 (" + (capturing?"단축키 입력 중":registered?label:"단축키 등록 필요") + ")", click: () => mark() },
      { type: "separator" },
      { label: "완전히 종료", click: () => app.quit() },
    ]),
  );
}
function cancelShortcutCapture(target) {
  if (target && captureWindow && target !== captureWindow) return;
  clearTimeout(captureTimer);
  captureWindow = null;
  if (!preferences?.capturing || quitting) return;
  try {
    preferences.cancelCapture();
  } catch (error) {
    shortcutNotice=error.message;
    setNotice(error.message);
  }
  broadcast();
}
function checkpointReceipts(owner){
  if(owner!==engine||historyRecoveryBlocked)throw Error('수신 기록의 방송 상태를 저장할 수 없습니다.');
  if(recordStoreReady&&savedRevision===owner.revision)return;
  // clearHistory drains and closes this queue before starting its transaction;
  // committing the old state here also makes a failed deletion recoverable.
  if(records.canSaveObservations(owner))records.saveObservations(owner);
  else records.save({...owner.checkpoint(),monitorSuppression:[...(monitor?.suppressed||[])]});
  savedRevision=owner.revision;savedAt=Date.now();persistenceRetryAt=0;recordStoreReady=true;
}
function persist(immediate = true, required = false) {
  if(historyRecoveryBlocked||historyClearing){if(required)throw Error('기록 삭제 복구가 끝난 뒤 저장하세요.');return;}
  if (!immediate && Date.now() < persistenceRetryAt) return;
  if (!immediate && Date.now() - savedAt < 5000) return;
  if (!engine || savedRevision === engine.revision) return;
  try {
    if(records.canSaveObservations(engine))records.saveObservations(engine);
    else records.save({
      ...engine.checkpoint(),
      monitorSuppression: [...(monitor?.suppressed || [])],
    });
    savedRevision = engine.revision;
    savedAt = Date.now();
    persistenceRetryAt = 0;
    recordStoreReady = true;
    if(records.cleanupError)setNotice(records.cleanupError);
    else if(notice === "기록 저장 실패. 내보내기로 기록을 보관하세요.")setNotice("");
  } catch {
    persistenceRetryAt = Date.now() + 5000;
    setNotice("기록 저장 실패. 내보내기로 기록을 보관하세요.");
    if (required) throw Error("방송 상태를 저장하지 못했습니다.");
  }
}
function mark(label) {
  if(historyRecoveryBlocked||historyClearing)return;
  try {
    engine.mark(label);
    persist();
    broadcast();
  } catch (error) {
    setNotice(error.message);
    broadcast();
  }
}
function stopDemo() {
  clearInterval(demoTimer);
  demoTimer = null;
  engine?.endDemo();
}
function suspendChatConnections(){
  if(connectionsSuspended||quitting||demoTimer)return;
  connectionsSuspended=true;
  wakeConnections=!chatsPaused&&!!(platforms?.config||monitor?.active);
  // Retire in-flight lookups and socket callbacks before sleep. Preserve the
  // committed YouTube cursor and all recording/participation state.
  connectionRequest++;monitor?.stop();
  platforms?.disconnect({preserveYoutubePosition:true});
  broadcast(true);
}
function resumeChatConnections(){
  if(!connectionsSuspended)return;
  connectionsSuspended=false;const reconnect=wakeConnections;wakeConnections=false;
  if(!reconnect||quitting||demoTimer||chatsPaused)return;
  for(const worker of Object.values(platforms.workers))worker.invalidateBroadcast();
  void syncChats(undefined,true).catch(error=>{setNotice(error.message);broadcast();});
  broadcast(true);
}
async function syncChats(liveInfos, force = false) {
  if(historyRecoveryBlocked||historyClearing||chatsPaused||connectionsSuspended)return;
  const requestId = ++connectionRequest;
  const channels = auth.monitoringChannels();
  const recording = engine.current;
  if (!demoTimer && recording?.recordingMode === "automatic" && recording.sources?.length &&
    !channels.some(channel => recording.sources.some(source => source.platform === channel.platform && source.channelId === channel.channelId)))
    await finishRecording(true, recording.id);
  if (requestId !== connectionRequest || quitting) return;
  if (!demoTimer) monitor?.configure(channels);
  const yt = liveInfos?.find(info => info.platform === "youtube");
  // A temporary broadcast lookup failure can coincide with another platform reconnecting.
  const liveChatId = yt?.live === true ? yt.liveChatId :
    yt?.live === null && platforms.config?.youtube ? platforms.config.liveChatId : "";
  const twitch = channels.find((channel) => channel.platform === "twitch");
  const config = liveInfos
    ? {
        chzzkChannelId:
          channels.find((channel) => channel.platform === "chzzk")?.channelId ||
          "",
        youtube: !!liveChatId,
        liveChatId: liveChatId || "",
        youtubeChatSuspended:yt?.live===true&&!liveChatId,
        youtubeStatus: yt?.live===true&&!liveChatId?"채팅 사용 중지":"방송 대기",
        twitch: !!twitch,
        twitchUserId: twitch?.channelId || "",
        twitchStatus: "미연결",
      }
    : await auth.chatConfig((channel, now) => platforms.readBroadcast(channel, now, force ? 0 : 30000));
  if (requestId !== connectionRequest || quitting) return;
  if (config.youtube || config.chzzkChannelId || config.twitch||config.youtubeChatSuspended)
    await (force ? platforms.connect(config) : platforms.ensureConnected(config));
  else platforms.disconnect({preserveYoutubePosition:!!auth.vault.accounts.youtube&&!auth.vault.accounts.youtube.paused});
  if (requestId !== connectionRequest || quitting) return;
  if (!config.youtube) platforms.status.youtube = config.youtubeStatus;
  if (!config.twitch) platforms.status.twitch = config.twitchStatus;
  broadcast();
}
function retryHistoryCleanup(){
  if(historyCleanupFlight||historyClearing||historyRecoveryBlocked||!historyCleaner?.pendingCleanup)return;
  historyCleanupFlight=historyCleaner.recover().then(result=>{
    if(!result.pending&&notice==='기록 삭제는 완료했으며 이전 파일 정리를 다시 시도합니다.')setNotice('이전 기록 파일 정리를 완료했습니다.','status');
  }).catch(()=>{historyRecoveryBlocked=true;setNotice('기록 삭제 복구를 완료하지 못했습니다. 앱을 다시 실행해 복구하세요.');})
    .finally(()=>{historyCleanupFlight=null;broadcast();});
}
async function clearHistory(){
  historyBusy=true;historyClearing=true;
  const previousSuppression=new Map(monitor.suppressed),resumeConnections=monitor.active||!!platforms.config;
  let committed=false,queueClosed=false;
  try{
    connectionRequest++;monitor.suppressCurrent();monitor.stop();platforms.disconnect();
    await platforms.drain();
    const ai=ensureAiService();await ai.quiesceAnalysis();
    await platforms.ingress?.close();queueClosed=true;
    const operation=async()=>{
      await timelineStore.shutdown?.();
      try{
        let cleared;
        const result=await historyCleaner.execute(({id,temporary})=>{
          cleared=new Engine({}, {journal:timelineStore,roundClocks:engine.roundClocks});
          records.save({...cleared.checkpoint(),historyGeneration:id,monitorSuppression:[...monitor.suppressed]},{temporary});
        });
        committed=true;dateCleanup.forget();
        // The metadata generation is committed. Only the staged, old paths may
        // now be removed; new captures/results always use canonical paths.
        engine=cleared;platforms.engine=cleared;
        if(replay){replay.engine=cleared;replay.jobs.clear();replay.unreadable=false;replay.loadError='';replay.scheduleError='';}
        videoSpeech?.close();
        videoProjects.drafts.clear();
        videoProjects.streams.clear();
        ai.clearResults({removeFile:false});speech.close();
        savedRevision=cleared.revision;savedAt=Date.now();persistenceRetryAt=0;recordStoreReady=true;
        setNotice(result.pending?'기록 삭제는 완료했으며 이전 파일 정리를 다시 시도합니다.':'방송·참여·투표 기록을 삭제했습니다.',result.pending?'warning':'status');
        try{fs.mkdirSync(ai.jobsDirectory,{recursive:true});if(auth.vault.accounts.youtubeMaintenance)auth.saveAccount('youtubeMaintenance',null);}
        catch{setNotice('기록 삭제는 완료했습니다. AI 작업 폴더 또는 연결 상태를 복구하려면 앱을 다시 실행하세요.');}
      }finally{timelineStore.resetAfterMaintenance?.();}
    };
    if(timelineStore.withMaintenance)await timelineStore.withMaintenance(operation);else await operation();
  }catch(error){
    historyRecoveryBlocked=historyCleaner.blocked;
    if(!committed)monitor.suppressed=previousSuppression;
    throw error;
  }finally{
    if(queueClosed&&!historyRecoveryBlocked){
      platforms.ingress=timelineStore.key?new IngressQueue({engine,store:timelineStore,notify:broadcast,commit:checkpointReceipts}):null;
      if(!committed)try{await platforms.ingress?.restore();}catch{historyRecoveryBlocked=true;setNotice('기록은 보존했습니다. 수신 대기 기록을 복구하려면 앱을 다시 실행하세요.');}
    }
    historyBusy=false;historyClearing=false;
    if(resumeConnections&&!historyRecoveryBlocked&&!quitting)void syncChats().catch(error=>{setNotice(error.message);broadcast();});
    broadcast();
  }
}
async function resumeDateCleanup(){
  if(dateCleanupFlight)return dateCleanupFlight;
  historyBusy=true;
  const operation=(async()=>{
    const plan=dateCleanup.pending;let data;
    const selected=()=>plan.targets.map(target=>engine.sessions.find(session=>session.id===target.id)).filter(Boolean);
    try{
      await platforms.ingress?.drain();await platforms.ingress?.assertRecoverable();
      await dateCleanup.run({
        purge:pending=>ensureAiService().deleteResultsForDates(pending.targets.map(target=>({...target,timeZone:pending.timeZone}))),
        remove:async pending=>{
          engine.purgeChatPreviews(pending.targets.map(target=>({...target,timeZone:pending.timeZone})));speech.pruneDeleted();broadcast(true);
          const sessions=selected(),dates=[...new Set(pending.targets.flatMap(target=>target.dates))];
          if(sessions.length)data=await timelineStore.deleteDates(sessions,dates,{currentId:engine.current?.id,timeZone:pending.timeZone});
        },
        finalize:async pending=>{
          engine.purgeChatPreviews(pending.targets.map(target=>({...target,timeZone:pending.timeZone})));speech.pruneDeleted();
          const sessions=selected();await replay?.reconcileRecords(sessions.map(session=>session.id));
          const updated=[];
          for(const target of pending.targets){
            const session=sessions.find(session=>session.id===target.id);if(!session)continue;
            if(timelineStore.refreshCounts)session.telemetry=await timelineStore.refreshCounts(session);
            else{const summary=timelineStore.summary(session);session.telemetry={chats:summary.chats,donations:summary.donations,participants:summary.participants,viewerSamples:summary.viewers.length};}
            const markers=withoutDeletedHighlights(session,target.dates,event=>dayKey(event.timestamp??event.observedAt,pending.timeZone));
            if(markers.length!==(session.markers||[]).length){session.analysisComputedAt=null;session.analysisDeferred=true;}
            session.markers=markers;timelineStore.recovered.delete(session.id);
            updated.push({id:session.id,dates:target.dates,telemetry:session.telemetry});
          }
          engine.revision++;persist(true,true);records.clearObservationRecovery();
          data={...data,dates:[...new Set(pending.targets.flatMap(target=>target.dates))],updated};
        },
      });
      setNotice('선택한 날짜의 기록을 삭제했습니다.','status');
      return data;
    }finally{historyBusy=false;broadcast();}
  })();
  dateCleanupFlight=operation;
  try{return await operation;}finally{dateCleanupFlight=null;}
}
function participationDeadline(tool) {
  return Math.min(tool?.endsAt ?? Infinity, tool?.closingAt ?? Infinity);
}
function participationRetry(kind,tool){const row=audienceRetries.get(kind);return row?.id===tool?.id?row.at:0;}
function retryWallTime(at){return Date.now()+Math.max(0,at-performance.now());}
function scheduledRoundEnd(tool,retry=0){const at=engine.roundClocks.wallDeadline(tool,participationDeadline(tool));return at===null?null:Math.max(at,retryWallTime(retry));}
async function restoreWinnerOpening(draw){
  const owner=engine,chat=owner.audience.winnerChat;
  if(!draw||chat?.drawId!==draw.id||chat.lastMessage)return;
  owner.audience.winnerOpening(draw.id,true);
  let opening=null;try{opening=await recordedOpeningChat(draw.winner,draw.startedAt);}catch{setNotice('당첨자의 직전 채팅을 기록에서 불러오지 못했습니다.');}
  if(engine===owner)owner.audience.winnerOpening(draw.id,false,opening);
}
async function recordedOpeningChat(participant,until,viewer=false){
  if(!participant||!timelineStore.lastLiveChat||historyClearing||historyRecoveryBlocked)return null;
  const owner=engine,store=timelineStore,raffle=owner.audience.raffle;if(!viewer&&(!raffle||!owner.audience.candidates.has(participant.key)))return null;
  const sessions=historySessions(),key=typeof participant.userId==='string'?participantKey(owner.identitySalt,participant.platform,participant.userId):participant.participantKey;
  if(typeof key!=='string'||!/^[\w-]{43}$/.test(key))return null;
  if(!sessions.length)return null;
  const read=async()=>({revision:store.contentRevision,event:await store.lastLiveChat(sessions,{platform:participant.platform,participantKey:key,...(!viewer?{from:raffle.openedAt,raffleId:raffle.id}:{}),until})});
  const result=store.withSnapshot?await store.withSnapshot(read):await read(),event=result.event;
  if(!event||engine!==owner||timelineStore!==store||result.revision!==store.contentRevision||!viewer&&(owner.audience.raffle?.id!==raffle.id||!owner.audience.candidates.has(participant.key))||historyClearing||historyRecoveryBlocked||quitting)return null;
  if(participant.platform==='youtube'&&(auth.vault.accounts.youtubeRemoval||auth.vault.accounts.youtubeMaintenance))return null;
  if(dateCleanup.pending?.targets.some(target=>target.id===event.sessionId&&target.dates.includes(dayKey(event.timestamp,dateCleanup.pending.timeZone))))return null;
  return owner.restoredChat(participant,event);
}
function beginParticipationClose(tool, now) {
  if (Number.isFinite(tool.closingAt)) return tool.closingAt;
  tool.closingAt = Math.min(now, tool.endsAt ?? now);
  tool.closingSequence = platforms.ingress?.receiptClock;
  engine.audience.changed();
  return tool.closingAt;
}
function checkDrawEligibility(tool,input){
  if(input.draw&&Object.hasOwn(input,'eligibilityRevision')&&(!Number.isSafeInteger(input.eligibilityRevision)||input.eligibilityRevision!==(tool.eligibilityRevision||0)))throw Object.assign(Error('추첨 조건이 변경됐습니다. 명단을 확인한 뒤 다시 추첨하세요.'),{code:'stale-raffle-eligibility'});
}
async function finishAudience(kind, input = {}, now) {
  const tool = kind === "raffle" ? engine.audience.raffle : engine.audience.donationPoll;
  now??=engine.roundNow(tool);
  if (input.id && tool?.id !== input.id) throw Error("현재 참여 회차를 확인하세요.");
  if (!tool) {
    if (input.draw) throw Error("추첨 가능한 참여자가 없습니다.");
    return;
  }
  const pending = audienceStops.get(kind);
  if (pending) {
    const result = await pending.promise;
    if (!input.draw || pending.draw) return result;
    return finishAudience(kind, input, now);
  }
  checkDrawEligibility(tool,input);
  const closingAt = tool.active ? beginParticipationClose(tool, now) : tool.closedAt;
  const operation = (async () => {
    try {
      await platforms.drain();
      const current = kind === "raffle" ? engine.audience.raffle : engine.audience.donationPoll;
      if (current?.id !== tool.id) throw Error("현재 참여 회차를 확인하세요.");
      checkDrawEligibility(current,input);
      let result;
      if (input.draw){
        result=engine.audience.drawRaffle(input.reducedMotion??false);
        await restoreWinnerOpening(result);
      }
      else if (kind === "raffle") engine.audience.stopRaffle(closingAt);
      else engine.audience.stopDonation(closingAt);
      audienceRetries.delete(kind);
      persist();
      broadcast();
      return result;
    } catch (error) {
      if(error.code!=='stale-raffle-eligibility')audienceRetries.set(kind,{id:tool.id,at:performance.now()+5000});
      if (input.draw && tool.active) {
        delete tool.closingAt;
        delete tool.closingSequence;
        engine.audience.changed();
      }
      throw error;
    }
  })();
  const entry = { draw: input.draw === true, promise: null };
  entry.promise = operation.finally(() => {
    if (audienceStops.get(kind) === entry) audienceStops.delete(kind);
    activity?.refresh();
  });
  audienceStops.set(kind, entry);
  return entry.promise;
}
async function finishPoll(automatic = false, expectedId) {
  if (expectedId && engine.poll?.id !== expectedId) throw Error("현재 투표 회차를 확인하세요.");
  if (pollStop) return pollStop;
  if (pollBusy) throw new Error("투표 요청을 처리 중입니다.");
  const poll = engine.poll;
  if(!poll?.active){if(poll?.mode==='native'&&!poll.youtubeTallyFinal)await platforms.refreshPoll(poll);return;}
  const now=engine.roundNow(poll),closingAt=poll.mode==='native'?null:beginParticipationClose(poll,now);
  if(poll.mode==='native'&&!Number.isFinite(poll.closeRequestedAt)){poll.closeRequestedAt=Math.min(now,poll.endsAt??now);engine.revision++;broadcast();}
  pollBusy = true;
  const operation = (async () => {
    try {
      await platforms.drain();
      persist(true,true);
      await platforms.closePoll(poll);
      if(poll.mode==='native'&&poll.active&&!poll.pendingYoutubeFinal&&!poll.youtubeClosed&&!poll.youtubeTallyFinal)throw Error('YouTube 투표 종료를 확인하지 못했습니다.');
      if (engine.poll === poll&&poll.active) engine.endPoll(closingAt??engine.roundNow(poll));
      pollEndRetryAt = 0;
      if (automatic && notice.startsWith("투표 자동 종료에 실패")) setNotice("");
    } catch (error) {
      if (!poll.active && poll.youtubeTallyFinal) {
        pollEndRetryAt = 0;
        if (notice.startsWith("투표 자동 종료에 실패")) setNotice("");
      } else {
        pollEndRetryAt = performance.now() + 5000;
        if (!automatic) throw error;
        setNotice("투표 자동 종료에 실패해 다시 시도합니다. " + error.message);
      }
    }
    persist();
    broadcast();
  })();
  pollStop = operation;
  try { await operation; }
  finally { pollStop = null; pollBusy = false; activity?.refresh(); }
}
async function finishRecording(automatic = false, expectedId, endedAt) {
  if (expectedId && engine.current?.id !== expectedId) throw Error("현재 방송 기록을 확인하세요.");
  if (recordingStop) return recordingStop;
  if (!engine.current) return;
  const operation = (async () => {
    await platforms.drain();
    const completed=engine.current;
    if (expectedId && completed?.id !== expectedId) throw Error("현재 방송 기록을 확인하세요.");
    if(!(await timelineStore.flush(completed)))throw Error(timelineStore.failure||"미저장 채팅을 복구한 뒤 방송 기록을 종료하세요.");
    engine.retryCapture(20000);
    if(engine.captureRetries.size||!(await timelineStore.flush(completed)))throw Error("미저장 채팅 복구를 기다리고 있습니다.");
    const now=engine.recordingNow(),stoppedAt=automatic&&Number.isFinite(endedAt)?Math.max(completed.startedAt,Math.min(now,endedAt)):now,snapshot=engine.prepareStop(stoppedAt),candidate=snapshot.sessions[0],suppression=new Map(monitor?.suppressed||[]);
    replay?.prepareAfterStop(candidate);
    if (!automatic) monitor?.suppressCurrent(completed.sources);
    try{records.save({...engine.checkpoint(snapshot),monitorSuppression:[...(monitor?.suppressed||[])]});}
    catch(error){if(monitor)monitor.suppressed=suppression;throw error;}
    if(candidate.replaySchedule)completed.replaySchedule=candidate.replaySchedule;
    if(candidate.replay)completed.replay=candidate.replay;
    engine.stop(stoppedAt);
    savedRevision=engine.revision;savedAt=Date.now();persistenceRetryAt=0;recordStoreReady=true;
    try{replay?.afterStop(completed);}catch{setNotice('방송 기록은 종료했습니다. 다시보기 예약 저장을 다시 시도합니다.');}
    broadcast();
  })();
  recordingStop = operation;
  try { return await operation; }
  finally { if (recordingStop === operation) recordingStop = null; activity?.refresh(); }
}
async function updateBroadcasts(infos, now) {
  if (quitting || demoTimer || historyBusy&&!dateCleanupFlight || historyRecoveryBlocked) return;
  if (auth.vault.accounts.youtubeRemoval || auth.vault.accounts.youtubeMaintenance) infos = infos.filter(info => info.platform !== 'youtube');
  const observedRecording = engine.current?.id ?? null, observedMonitor = monitor.generation, observedRevision = monitor.revision;
  const currentObservation = () => monitor.generation === observedMonitor && monitor.revision === observedRevision;
  const live = infos.filter((info) => info.live === true);
  const twitchWithdrawn = !auth.snapshot().accounts.twitch.connected;
  const offline = new Set(infos.filter(info => info.live === false).map(info => info.platform));
  if (offline.size) {
    const targetsOffline = (targets, openedAt = 0) => {
      const remaining = targets?.filter(platform => platform !== 'twitch' || !twitchWithdrawn);
      // A revoked account cannot hold other broadcasts open. A round with no
      // connected targets stays available for explicit retargeting or closing.
      return remaining?.length && remaining.every(platform => offline.has(platform) &&
        (infos.find(info => info.platform === platform)?.observedAt ?? now) >= openedAt);
    };
    const { raffle, donationPoll } = engine.audience;
    const poll = engine.poll;
    if (raffle?.active && targetsOffline(raffle.config.platforms, raffle.resumedAt ?? raffle.openedAt)) await finishAudience("raffle", { id: raffle.id });
    if (!currentObservation()) return;
    if (donationPoll?.active && engine.audience.donationPoll?.id === donationPoll.id && targetsOffline(donationPoll.platforms, donationPoll.openedAt))
      await finishAudience("donation", { id: donationPoll.id });
    if (!currentObservation()) return;
    if (poll?.active && engine.poll === poll && !pollBusy && targetsOffline(poll.platforms, poll.openedAt)) {
      try { await finishPoll(false, poll.id); }
      catch {
        // The native poll endpoint may already be closed with the stream.
        if (engine.poll === poll && poll.active) engine.endPoll();
      }
    }
    if (engine.poll === poll && poll?.mode === "native" && !poll.active && poll.youtubeId &&
      !poll.youtubeTallyFinal && !poll.youtubeTallyUnavailable && !poll.pendingYoutubeFinal?.counts &&
      targetsOffline(["youtube"], poll.openedAt)) {
      // The ended YouTube transport cannot deliver the missing final event. Preserve
      // provisional counts and make the existing explicit reconciliation available.
      engine.updateYoutubePoll({ id: poll.youtubeId, finalTallyUnavailable: true,
        snippet: { pollDetails: { status: "closed" } } });
    }
  }
  if ((engine.current?.id ?? null) !== observedRecording || !currentObservation()) return;
  const decision = recordingDecision(
    engine.current,
    infos,
    preferences.value.autoRecord,
    (info) => monitor.allow(info),
    now,
  );
  if (decision.action === "restart") {
    await finishRecording(true, engine.current.id);
    if (engine.current || !currentObservation() || quitting || !preferences.value.autoRecord) return;
  }
  if (decision.action === "start" || decision.action === "restart") {
    engine.start(decision.title, 0, now, {
      automatic: true,
      titlePlatform: live.find(info => monitor.allow(info))?.platform,
      startedAt: decision.startedAt,
      sources: [],
      chatCaptureMode: preferences.value.chatCaptureMode,
      replayAutoAnalyze: preferences.value.replayAutoAnalyze,
    });
  }
  if (engine.current) {
    // Keep an automatic session tied to its existing broadcasts while automatic
    // detection is disabled. Audience tools remain independent of capture.
    const captureInfos = engine.current.recordingMode === 'automatic' && !preferences.value.autoRecord
      ? infos.filter(info => engine.current.sources.some(source => source.platform === info.platform && source.channelId === info.channelId &&
        (!source.broadcastId || !info.broadcastId || String(source.broadcastId) === String(info.broadcastId)))) : infos;
    if(engine.current.recordingMode==='automatic'){
      const excluded=new Set(engine.current.excludedRecordingPlatforms||[]);
      for(const info of infos){
        if(!monitor.allow(info)||info.live===true&&!captureInfos.includes(info))excluded.add(info.platform);
        else if(info.live===true)excluded.delete(info.platform);
      }
      engine.setRecordingExclusions([...excluded]);
    }
    if (decision.action === "stop") {
      // A confirmed end is lifecycle metadata, not an observed zero audience.
      await finishRecording(true, engine.current.id, decision.endedAt);
      setNotice("모든 연결 방송이 종료되어 기록을 저장하고 자동 종료했습니다.", "status");
    }else{
      engine.attachSources(captureInfos.filter(info => info.live === true));
      engine.sampleViewers(captureInfos, now);
    }
  }
  const youtube = infos.find((info) => info.platform === "youtube");
  await platforms.chat?.observeBroadcast?.(infos.find(info => info.platform === "chzzk"));
  if (!currentObservation()) return;
  const chzzk = live.find(info => info.platform === "chzzk");
  const twitch = infos.find(info => info.platform === "twitch" && typeof info.live === "boolean");
  const needsChzzk = chzzk && (!platforms.chat || platforms.chat.closed || platforms.config?.chzzkChannelId !== chzzk.channelId);
  const needsTwitch = twitch && auth.vault.accounts.twitch && (!platforms.twitchChat?.active || platforms.config?.twitchUserId !== twitch.channelId);
  const needsYoutube=youtube?.live===true&&((platforms.config?.liveChatId||'')!==(youtube.liveChatId||'')||!youtube.liveChatId&&platforms.status.youtube!=='채팅 사용 중지');
  if (needsChzzk || needsTwitch || needsYoutube) {
    await syncChats(infos);
  }
  persist();
  broadcast();
}
function historySessions(id) {
  const sessions = [...(engine.current ? [engine.current] : []), ...engine.sessions];
  return id ? [findSession(id)] : sessions;
}
let historyBusy = false, dateDeletePrompt = false;
function scheduleYoutubeRemoval(delay = 60000) {
  clearTimeout(youtubeRemovalRetry);
  youtubeRemovalRetry = setTimeout(async () => {
    if (quitting || !auth.vault.accounts.youtubeRemoval) return;
    if (historyBusy || recordingStop || pollBusy) { scheduleYoutubeRemoval(); return; }
    try { const result = await auth.revokeYoutube(); setNotice(result.revoked ? "YouTube 권한 철회와 관련 데이터 삭제를 완료했습니다." : "만료된 YouTube 연결 정보와 관련 데이터 정리를 완료했습니다.", "status"); await syncChats(); }
    catch (error) { setNotice(error.message); scheduleYoutubeRemoval(); }
    broadcast();
  }, delay);
  youtubeRemovalRetry.unref?.();
}
async function cleanupYoutubeData() { return cleanYoutubeHistory(); }
async function purgeYoutubeRouletteData(before) {
  if(workspace)return workspace.purgeYoutubeRoulettes(before);
  // Startup cleanup runs before any window exists. Retire the durable data
  // now, and keep the deletion ticket pending until its browser cache is scrubbed.
  const layout=new WorkspaceLayout(path.join(app.getPath('userData'),'workspace-layout.json'));
  const plan=purgeYoutubeLibrary(layout.value,before);
  if(plan.ids.length)layout.update(next=>{next.rouletteLibrary=plan.library;});
  throw Error('앱 화면이 준비되면 룰렛 저장소 정리를 다시 시도합니다.');
}
function isolateYoutube({preserveYoutubePosition=false}={}) {
  connectionRequest++;
  monitor?.removePlatform('youtube');
  platforms.disconnectPlatform('youtube',{preserveYoutubePosition});
}
function expiredYoutubeSessions(before) {
  const sessions = historySessions();
  const known = new Set(sessions.map(session => session.id));
  for (const id of fs.readdirSync(timelineStore.directory).filter(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)))
    if (!known.has(id)) sessions.push({ id, startedAt: 0, orphaned: true });
  return sessions.filter(session => (expiredSession(session, before) && !session.youtubeDataExpiredAt)
    || session.chatCaptureMode === "replay" && !session.youtubeLiveCaptured && !session.youtubeReplayRemovedAt);
}
function journalSessions(sessions) {
  return sessions.filter(session => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(session.id));
}
async function youtubeConsentPreview() {
  const before = Date.now() - youtubeConsent.RETENTION_DAYS * 86400000;
  const sessions = expiredYoutubeSessions(before);
  const inventory = await timelineStore.platformInventory(journalSessions(sessions), "youtube");
  const metadataIds = sessions.filter(session => session.sources?.some(source => source.platform === "youtube")).map(session => session.id);
  const affected = [...new Set([...inventory.sessionIds, ...metadataIds])];
  const service = ensureAiService();
  return { version: youtubeConsent.version, before, ...inventory, affectedSessions: affected.length,
    aiResults: service.results.filter(item => service.retentionMatches(item, before, affected)).length,
    includesRecoveryRecords: fs.readdirSync(records.directory).some(name => /^records.+\.enc|^sessions\.json/.test(name)) };
}
async function applyYoutubeRetention() {
  if (!auth.hasYoutubeConsent()) return;
  if (!auth.vault.accounts.youtubeMaintenance) auth.saveAccount("youtubeMaintenance", {
    requestedAt: Date.now(), before: Date.now() - youtubeConsent.RETENTION_DAYS * 86400000, affectedSessionIds: [],
  });
  try { await cleanYoutubeHistory(auth.vault.accounts.youtubeMaintenance.before); }
  catch (error) { isolateYoutube({preserveYoutubePosition:true}); throw error; }
  auth.saveAccount("youtubeMaintenance", null);
}
async function maintainYoutubePolicy(verify = true) {
  if (quitting || historyBusy || historyRecoveryBlocked || recordingStop || pollBusy || youtubePolicyTask || !auth.hasYoutubeConsent() || auth.vault.accounts.youtubeRemoval) return;
  youtubePolicyTask = (async () => {
    try {
      await applyYoutubeRetention();
      if(verify)await auth.verifyYoutubeAuthorization();
      await syncChats();
    } catch (error) { setNotice(error.message); }
    finally { youtubePolicyTask = null; broadcast(); }
  })();
  await youtubePolicyTask;
}
async function cleanYoutubeHistory(before) {
  if (historyBusy || recordingStop || pollBusy) throw new Error("진행 중인 기록 작업이 끝나면 YouTube 데이터 정리를 재시도합니다.");
  historyBusy = true;
  let resumeIngress;
  try {
    await purgeYoutubeRouletteData(before);
    if (before != null) await platforms.ingress?.removeUnmatchedPlatform("youtube",before);
    if (before != null && !expiredYoutubeSessions(before).length) {
      const saved = { ...engine.checkpoint(), monitorSuppression: [...(monitor?.suppressed || [])] }, expired = expireYoutubeRecords(saved, [], before);
      if (JSON.stringify(saved) === JSON.stringify(expired)) {
        await ensureAiService().deleteResultsForRetention(before, []);
        cleanRecordRecovery(records, [], before);
        return;
      }
    }
    isolateYoutube({preserveYoutubePosition:before!=null}); stopDemo();
    await platforms.ingress?.drain();
    // Keep other sockets receiving, but dispatch only after the archive writers
    // and engine metadata have finished their coordinated rewrite.
    resumeIngress = platforms.ingress?.pause();
    await platforms.ingress?.removeUnmatchedPlatform("youtube",before);
    engine.retryCapture(20000);
    if ([...engine.captureRetries.values()].some(row => row.message.platform !== "youtube"))
      throw new Error("다른 플랫폼의 미저장 기록을 복구한 뒤 YouTube 정리를 재시도하세요.");
    const worker = platforms.workers.youtube;
    await worker.broadcastRequest?.promise.catch(() => {});
    worker.broadcastRevision++; worker.broadcast = null; worker.broadcastRequest = null;
    platforms.broadcastReader.youtube = null; platforms.youtubePageToken = null;
    const retention = before != null;
    const candidates = retention ? expiredYoutubeSessions(before) : historySessions();
    engine.purgePlatformPreviews('youtube',{sessionIds:candidates.map(session=>session.id),before});
    speech.pruneDeleted();
    speech.remove(owner=>/^(viewer:|winner:)/.test(owner.channel)&&!chatSpeechContext(owner));
    broadcast(true);
    await replay?.removeYoutube(retention ? new Set(candidates.map(session => session.id)) : undefined);
    const sessions = journalSessions(candidates);
    const affectedIds = sessions.filter(s => (s.sources || []).some(source => source.platform === "youtube")).map(s => s.id);
    if (retention) await ensureAiService().deleteResultsForRetention(before, affectedIds);
    else await ensureAiService().deleteResultsForPlatform("youtube", affectedIds);
    for (const session of sessions) {
      if (timelineStore.prepare) await timelineStore.prepare(session);
      else if (!(await timelineStore.flush(session))) throw new Error("저장 복구가 필요해 YouTube 정리를 완료하지 못했습니다.");
    }
    const ticketKey = retention ? "youtubeMaintenance" : "youtubeRemoval";
    const result = await timelineStore.deletePlatform(sessions, "youtube", { includeOrphans: !retention, onAffected: id => {
      const ticket = auth.vault.accounts[ticketKey];
      if (!ticket.affectedSessionIds?.includes(id))
        auth.saveAccount(ticketKey, { ...ticket, affectedSessionIds: [...(ticket.affectedSessionIds || []), id] });
    } });
    const affected = auth.vault.accounts[ticketKey].affectedSessionIds || [];
    for (const row of result.updated) row.removed ||= affected.includes(row.id);
    if (retention) await ensureAiService().deleteResultsForRetention(before, [...affectedIds, ...affected]);
    else await ensureAiService().deleteResultsForPlatform("youtube", [...affectedIds, ...affected]);
    const saved = { ...engine.checkpoint(), monitorSuppression: [...monitor.suppressed] };
    const cleaned = retention ? expireYoutubeRecords(saved, result.updated, before) : stripYoutubeRecords(saved, result.updated);
    if (retention) {
      for (const session of cleaned.sessions.filter(session => expiredSession(session, before))) session.youtubeDataExpiredAt = Date.now();
      for (const session of cleaned.sessions.filter(session => session.chatCaptureMode === "replay" && !session.youtubeLiveCaptured)) session.youtubeReplayRemovedAt = Date.now();
      if (cleaned.current && expiredSession(cleaned.current, before)) cleaned.current.youtubeRetentionStartedAt = Date.now();
    }
    records.save(cleaned);
    const next = engine.applyCleanedState(cleaned);
    speech.pruneDeleted();
    speech.remove(owner=>/^(viewer:|winner:)/.test(owner.channel)&&!chatSpeechContext(owner));
    engine = next; platforms.engine = next;
    if (platforms.ingress) platforms.ingress.engine = next;
    if (replay) replay.engine = next;
    monitor.suppressed = new Map(cleaned.monitorSuppression);
    timelineStore.recovered?.clear();
    savedRevision = next.revision; savedAt = Date.now();
    cleanRecordRecovery(records, result.updated, before);
  } finally { historyBusy = false; resumeIngress?.(); broadcast(); }
}
function syncHistoryMetadata() {
  if (!timelineStore.recovered.size) return;
  let changed = false;
  for (const [id, telemetry] of timelineStore.recovered) {
    const session = engine.sessions.find(s => s.id === id);
    if (session) { session.telemetry = telemetry; changed = true; }
  }
  timelineStore.recovered.clear();
  if (changed) { engine.revision++; persist(); broadcast(); }
}
function findSession(id) {
  const session = id
    ? engine.current?.id === id
      ? engine.current
      : engine.sessions.find((s) => s.id === id)
    : engine.current || engine.sessions[0];
  if (!session) throw new Error("조회할 방송 기록이 없습니다.");
  return session;
}
function checkConnectionChange({allowInitialConnection=true,resumingYoutube=false}={}) {
  if (demoTimer) throw new Error("테스트 채팅을 끈 후 계정을 연결하세요.");
  if (
    pollBusy ||
    ((engine.poll?.active ||
      engine.audience.raffle?.active ||
      engine.audience.donationPoll?.active) &&
      (platforms.config||!allowInitialConnection)&&!resumingYoutube)
  )
    throw new Error("투표 종료 후 연결을 변경하세요.");
}
function checkAddedVotePlatforms(requested, previous, options) {
  const added = requested?.filter(platform => !previous?.includes(platform));
  if (added?.length) platforms.pollConfiguration(added, {
    demo: !!demoTimer, accounts: auth.snapshot().accounts, livePlatforms: currentLivePlatforms(), ...options,
  });
}
ipcMain.handle("assist:window", (event, action) => {
  const target = workspace?.owner(event);
  if (!target) throw new Error("허용되지 않은 요청");
  switch (action) {
    case "minimize":
      target.minimize();
      break;
    case "toggle-maximize":
      workspace.rememberBounds(target);
      target.isMaximized() ? target.unmaximize() : target.maximize();
      break;
    case "toggle-fullscreen":
      workspace.rememberBounds(target);
      target.setFullScreen(!target.isFullScreen());
      break;
    case "exit-fullscreen":
      target.setFullScreen(false);
      break;
    case "close":
      target.close();
      break;
    default:
      throw new Error("지원하지 않는 창 동작");
  }
  return { maximized: !target.isDestroyed() && target.isMaximized(), fullscreen: !target.isDestroyed() && target.isFullScreen() };
});
ipcMain.handle("assist:workspace", async (event, action, payload) => {
  const target = workspace?.owner(event);
  if (!target && workspace?.isRetired(event)) return {ok:false, error:"창이 이미 닫혔습니다."};
  if (!target) throw new Error("허용되지 않은 요청");
  try { return { ok: true, data: await workspace.handle(target, action, payload) }; }
  catch (error) { if(action==='draft')target.webContents.send('assist:workspace-error',error.message);return { ok: false, error: error.message }; }
});
let lastSpokenWinnerDraw;
let speechSelectionRevision = 0;
let speechEnableWindowId = null;
const lastSpokenViewerRoom = new WeakMap();
const chatOpeningDelayMs = 800;
function openingReadState(id, get, set) {
  const previous = get();
  return {
    firstRead: previous?.id !== id || previous.failed === true,
    retryOpening: previous?.id === id && previous.failed === true,
    markRead: () => {
      const marker = { id, failed: false }; set(marker);
      return () => { if (get() === marker) marker.failed = true; };
    },
  };
}
function currentConversation(owner) {
  const caller = workspace?.all().find(win => win.id === owner.windowId);
  if (!caller) return null;
  const viewer = engine.viewerChats.snapshot(caller.id), winner = engine.audience.winnerChat;
  if (viewer && owner.channel === "viewer:" + viewer.id)
    return { caller, key: viewer.participant.key, chat: viewer };
  if (viewer || !winner || owner.channel !== "winner:" + winner.drawId) return null;
  const layout = workspace.snapshot(caller);
  if (layout.tabs?.find(tab => tab.id === layout.active)?.kind === "raffle")
    return { caller, key: winnerChatKey(), chat: winner };
  return null;
}
function chatSpeechContext(owner) {
  const context = currentConversation(owner);
  if (!context || context.chat.loading || chatVisibility.isHidden(context.key)) return null;
  const { caller, chat } = context;
  const opening = chat.drawId
    ? openingReadState(chat.drawId, () => lastSpokenWinnerDraw, marker => { lastSpokenWinnerDraw = marker; })
    : openingReadState(chat.id, () => lastSpokenViewerRoom.get(caller), marker => lastSpokenViewerRoom.set(caller, marker));
  return { ...context, ...opening };
}
function readOpeningChat(owner) {
  const context = chatSpeechContext(owner);
  if (!context || !preferences.value.chatSpeechEnabled || !context.firstRead) return false;
  const onError = context.markRead();
  if (chatVisibility.allows(context.chat.lastMessage, context.key)) speech.speak(owner, context.chat.lastMessage.text,{source:previewSource(context.chat.lastMessage),onError,token:context.chat.lastMessage.token});
  return true;
}
function setChatVisibility(hidden, revision, windowId) {
  chatVisibility.set(hidden, revision);
  // Invalidate pending voice lookups as well as playing and suspended
  // speech. This session-only control must not depend on a settings write.
  speechSelectionRevision++;
  if (chatVisibility.hidden) speech.stopAll();
  else speechEnableWindowId = windowId;
  publisher.request(true);
}
function setPersonVisibility(owner, hidden, revision) {
  // Resolve the account from the current dialog, never from a renderer-supplied
  // name or user ID. Opening a different dialog invalidates the old request.
  const key = currentConversation(owner)?.key;
  chatVisibility.setPerson(key, hidden, revision);
  if (hidden) {
    const channels = new Set();
    for (const room of engine.viewerChats.channels.values()) {
      if (room.participant.key === key) channels.add("viewer:" + room.id);
    }
    if (winnerChatKey() === key) channels.add("winner:" + engine.audience.winnerChat.drawId);
    speech.remove(current => channels.has(current.channel.replace(/:preview$/, "")));
  } else speechEnableWindowId = owner.windowId;
  publisher.request(true);
}
ipcMain.handle("assist:speech", async (event, action, payload = {}) => {
  const caller = workspace?.owner(event);
  if (!caller || typeof payload.channel !== "string" || !/^[\w:-]{1,120}$/.test(payload.channel)) return { ok: false, error: "허용되지 않은 음성 요청입니다." };
  if (payload.session !== undefined && (typeof payload.session !== "string" || !/^[\w-]{1,80}$/.test(payload.session))) return { ok: false, error: "허용되지 않은 음성 요청입니다." };
  const owner = { windowId: caller.id, channel: payload.channel, session: payload.session };
  try {
    if (action === "visibility") {
      if (owner.channel === "visibility") setChatVisibility(payload.hidden, payload.revision, caller.id);
      else setPersonVisibility(owner, payload.hidden, payload.revision);
      return { ok: true };
    }
    if (chatVisibility.hidden && action === "start") return { ok: true, data: { active: false } };
    if (action === "inventory") {
      const inventory = await speech.worker().catch(() => ({ voices: [] }));
      return { ok: true, data: { ...inventory, selection: preferences.value.speechVoice, revision: speechSelectionRevision } };
    }
    if (action === "selection") return { ok: true, data: { selection: preferences.value.speechVoice, revision: speechSelectionRevision } };
    if (["select", "start"].includes(action) && payload.revision !== undefined && payload.revision !== speechSelectionRevision)
      throw Error("음성 설정이 다른 창에서 변경되었습니다. 현재 목소리와 전송 안내를 다시 확인하세요.");
    if (action === "select") {
      const choice = normalizeSpeechVoice(payload.choice);
      if (JSON.stringify(choice) === JSON.stringify(preferences.value.speechVoice)) return { ok: true };
      preferences.setSpeechVoice(choice);
      const restart = [speech.currentRequest, ...speech.suspended.slice().reverse()].find(request => request && !request.preview && speech.canResume(request.owner))?.owner;
      speechSelectionRevision++; speech.stopAll();
      for (const target of workspace.all()) target.webContents.send("assist:speech-state", {
        channel: "selection", active: false, selection: preferences.value.speechVoice, revision: speechSelectionRevision,
        ...(restart?.windowId === target.id ? { restartChannel: restart.channel } : {}),
      });
      return { ok: true };
    }
    if (action === "start") {
      const choice = normalizeSpeechVoice(payload.choice ?? null);
      if (payload.preview === true) return { ok: true, data: await speech.start(owner, choice, true) };
      const context = chatSpeechContext(owner);
      if (!preferences.value.chatSpeechEnabled || !context) return { ok: true, data: { active: false } };
      if (payload.activation === 'preference' && caller.id !== speechEnableWindowId) return { ok: true, data: { active: false } };
      // Enabling a conversation opened muted starts with future messages. A
      // failed playback remains eligible for an explicit retry of its opening.
      if (payload.readOpening === false && !context.retryOpening) context.markRead();
      const firstRead = chatSpeechContext(owner).firstRead;
      const data = await speech.start(owner, choice, false, firstRead ? chatOpeningDelayMs : 0, payload.activation === 'open');
      if (data.active && firstRead) {
        if (!chatSpeechContext(owner) || !preferences.value.chatSpeechEnabled) {
          speech.stop(owner);
          return { ok: true, data: { active: false } };
        }
        readOpeningChat(owner);
      }
      return { ok: true, data: { ...data, firstRead } };
    }
    if (action === "speak") {
      if(speech.preview)return {ok:true,data:{accepted:speech.speak(owner,payload.text)}};
      const context=chatSpeechContext(owner);
      if(!context||!preferences.value.chatSpeechEnabled)return {ok:true,data:{accepted:false}};
      const message=[context.chat.lastMessage,...context.chat.messages].find(row=>row&&row.text===payload.text&&(!payload.token||row.token===payload.token));
      // A renderer may have queued this call before the deletion snapshot.
      if(!chatVisibility.allows(message,context.key))return {ok:true,data:{accepted:true,skipped:true}};
      return {ok:true,data:{accepted:speech.speak(owner,message.text,{source:previewSource(message),token:message.token})}};
    }
    if (action === "progress") return {ok:true,data:{accepted:speech.choice?.backend==="browser"&&speech.progress(owner,payload.id,payload)}};
    if (action === "complete") { if (speech.choice?.backend === "browser") speech.complete(owner, payload.id, payload.error === true); return { ok: true }; }
    if (action === "stop") { speech.stop(owner); return { ok: true }; }
    return { ok: false, error: "지원하지 않는 음성 동작입니다." };
  } catch (error) { return { ok: false, error: error.message, ...(error.code === 'NATIVE_SPEECH_UNAVAILABLE' ? {data:{fallbackLocal:true}} : {}) }; }
});
ipcMain.on("assist:ai-subscription", (event, observed) => {
  const target = workspace?.owner(event); if (!target || typeof observed !== "boolean") return;
  if (observed) aiObservers.add(target); else aiObservers.delete(target);
});
const historyRequests=new (require('./history-requests.cjs').HistoryRequests)();
ipcMain.handle("assist:call", async (event, action, payload = {}) => {
  const caller = workspace?.owner(event);
  if (!caller && workspace?.isRetired(event)) return {ok:false, error:"창이 이미 닫혔습니다."};
  if (!caller) throw new Error("허용되지 않은 요청");
  if(action==='timeline-history-cancel'){historyRequests.cancel(caller,payload.readerId);return{ok:true};}
  const isAiAction = action.startsWith("ai-");
  const readOnly = ["state", "broadcast-profiles", "poll-results", "youtube-consent-preview", "replay-state", "replay-counts", "replay-discover", "raffle-reel", "raffle-participants", "timeline-calendar", "timeline-history", "timeline-query", "timeline-analysis", "timeline-viewers", "timeline-participants", "ai-state", "ai-model-options", "ai-results-get", "ai-job-status", "ai-preview", "ai-update-check", "ai-adapter-check"].includes(action);
  try {
    if (quitting && action !== "state") throw Error("방송 기록을 저장하고 있습니다.");
    if(historyRecoveryBlocked&&!['state','privacy-open','privacy-link-open'].includes(action)&&!(observationRecoveryBlocked&&readOnly))throw Error(observationRecoveryBlocked?'최신 채팅 저장소를 복구한 뒤 앱을 다시 실행하세요. 기존 방송 기록은 계속 조회할 수 있습니다.':'기록 삭제 복구를 완료하지 못했습니다. 기존 파일을 보존하고 있으니 앱을 다시 실행해 복구하세요.');
    if(historyClearing&&!['state','raffle-reel','raffle-participants','viewer-chat-close','raffle-winner-close'].includes(action))throw Error('전체 기록을 정리 중입니다.');
    if(dateCleanup.pending&&['timeline-delete-dates','replay-start','replay-analyze','timeline-rebuild'].includes(action))throw Error('이전 날짜 기록 정리를 다시 시도하고 있습니다.');
    const independentPollStop = action === 'poll-stop' && engine.poll?.platforms?.length && engine.poll.mode !== 'native' && !targetsYoutube(engine.poll);
    const rouletteTab = action === 'roulette-spin' && payload.instanceId && workspace.layout.tab(payload.instanceId);
    const rouletteDraft = rouletteTab && workspace.draft(payload.instanceId);
    const rouletteOrigin=rouletteDraft&&normalizeRouletteOrigin(rouletteDraft['roulette.origin'],rouletteDraft['roulette.lastImport']);
    const independentRoulette = rouletteTab && rouletteTab.window.id === workspace.id(caller) && rouletteTab.tab.kind === 'roulette' &&
      rouletteTab.tab.mode === 'loaded' && rouletteOrigin?.kind!=='legacy' && !youtubeRouletteOrigin(rouletteOrigin);
    const independentYoutubeAction = independentPollStop || independentRoulette;
    const removal = auth.vault.accounts.youtubeRemoval;
    if (removal && (!removal.localDone || removal.rouletteCleanupVersion !== 1) && !independentYoutubeAction && !["state", "privacy-open", "privacy-link-open", "auth-youtube-revoke", "auth-cancel", "viewer-chat-close", "raffle-winner-close"].includes(action))
      throw new Error("YouTube 데이터 정리가 끝날 때까지 기다리세요. 설정에서 정리를 재시도할 수 있습니다.");
    if (auth.vault.accounts.youtubeMaintenance && !independentYoutubeAction && !["state", "youtube-consent-preview", "youtube-consent-accept", "auth-youtube-revoke", "auth-cancel", "privacy-open", "privacy-link-open", "stop", "poll-stop", "raffle-stop", "donation-stop", "history-clear", "viewer-chat-close", "raffle-winner-close"].includes(action))
      throw new Error("YouTube 보관 정책 적용 중입니다. 플랫폼 연결에서 정리를 재시도할 수 있습니다.");
    if (readOnly && !["state", "broadcast-profiles", "raffle-reel", "raffle-participants", "ai-state", "ai-model-options", "ai-results-get", "ai-job-status"].includes(action) && historyBusy) throw new Error("선택한 기록을 정리 중입니다.");
    if((historyBusy||dateDeletePrompt)&&action==='start')throw Error('기록 정리가 끝난 뒤 방송 기록을 시작하세요.');
    if (action.startsWith("video-")) {
      const owner = engine;
      const session = payload.sessionId === "" ? null : findSession(payload.sessionId);
      const origin = session?.startedAt;
      const valid = () => {
        if (owner !== engine || quitting || historyClearing || historyBusy || dateCleanup.pending ||
            (session && (session.id !== payload.sessionId || findSession(session.id).startedAt !== origin)))
          throw Error("방송 기록이 변경되었습니다. 영상을 다시 열어 주세요.");
      };
      const check = () => {
        valid();
        if (caller.isDestroyed()) throw Error("영상 창이 닫혔습니다.");
      };
      check();
      const options = {projects:videoProjects, session, payload, caller, dialog, check};
      const recogniser = () => videoSpeech ??= new (require("./video-speech.cjs").VideoSpeech)(app.getPath("userData"));
      if (action.startsWith("video-speech-")) {
        recogniser();
        return {ok:true,data:await videoSpeech.handle(action,options)};
      }
      if (["video-directions-read","video-directions-close","video-reference-open"].includes(action)) {
        return {ok:true,data:await require("./video-directions.cjs").handle(action,options,shell)};
      }
      if (action==="video-plan" || action.startsWith("video-draft-")) {
        return {ok:true, data:await require("./video-draft.cjs").handleDraft(action, options)};
      }
      if (action === "video-index") {
        return {ok:true, data:videoProjects.saved([null,...(engine.current ? [engine.current] : []),...engine.sessions])};
      }
      if (action === "video-copy") {
        const clip = videoProjects.clip(videoProjects.read(session), payload.clipId);
        const text = require("./video-analysis.cjs").editText(clip,payload.itemId);
        clipboard.writeText(text);
        return {ok:true,data:true};
      }
      if (action === "video-export") {
        return {ok:true, data:await require("./video-analysis.cjs").exportVideoFrames(options)};
      }
      if (action === "video-run") {
        if (aiConsentPrompt) throw Error("전송 확인이 진행 중입니다.");
        aiConsentPrompt = true;
        try {
          const data = await require("./video-analysis.cjs").runVideo({...options, service:ensureAiService()});
          return {ok:true, data};
        } finally { aiConsentPrompt = false; }
      }
      if (action.startsWith("video-films")) {
        videoFilms ??= new (require("./studio/films.cjs").Films)({root:app.getPath("userData"), projects:videoProjects, storage:videoProjects.storage, speech:recogniser});
        if (action !== "video-films-ask") return {ok:true, data:await videoFilms.handle(action, {...options, valid, shell, service:ensureAiService()})};
        if (aiConsentPrompt) throw Error("전송 확인이 진행 중입니다.");
        aiConsentPrompt = true;
        try { return {ok:true, data:await videoFilms.handle(action, {...options, valid, service:ensureAiService()})}; }
        finally { aiConsentPrompt = false; }
      }
      if (["video-remove","video-relink"].includes(action) && aiService?.currentJob()?.videoId === payload.clipId)
        throw Error("이 영상의 분석을 먼저 취소해 주세요.");
      const data = await videoProjects.handle(action, payload, session, options);
      if (action === "video-remove" && !data.canceled) require("./studio/films.cjs").forget(videoProjects, payload.clipId);
      return {ok:true, data};
    }
    if (isAiAction) ensureAiService();
    if (audienceStops.has("raffle") && ["raffle-start", "raffle-reset", "raffle-resume", "raffle-update", "raffle-configure", "raffle-toggle"].includes(action))
      throw Error("모집 마감을 처리 중입니다.");
    if (audienceStops.has("donation") && ["donation-start", "donation-update"].includes(action))
      throw Error("도네 투표 마감을 처리 중입니다.");
    if (!readOnly && !isAiAction && !["replay-start","replay-analyze"].includes(action) && action !== "shortcut-cancel") setNotice("");
    let data;
    switch (action) {
      case "capture-exclusion-set":
        changeWorkspaceExclusion(workspace.all(), preferences, payload.enabled);
        break;
      case "viewer-chat-open": {
        const owner=engine,room=owner.openViewerChat(caller.id,payload);
        speech.stopWindow(caller.id);
        const participant=owner.viewerParticipant(payload)||{platform:room.participant.platform,participantKey:room.participant.key};
        if(!room.lastMessage){
          owner.viewerChats.openingState(caller.id,room.id,true);
          let opening=null;try{opening=await recordedOpeningChat(participant,room.openedAt,true);}catch{setNotice('시청자의 직전 채팅을 기록에서 불러오지 못했습니다.');}
          if(engine===owner)owner.viewerChats.openingState(caller.id,room.id,false,opening);
        }
        data=chatVisibility.project(engine.viewerChats.snapshot(caller.id));
        break;
      }
      case "viewer-chat-close":
        if (engine.viewerChats.snapshot(caller.id)?.id === payload.id) speech.stop({ windowId: caller.id, channel: "viewer:" + payload.id });
        engine.viewerChats.close(caller.id, payload.id);
        break;
      case "roulette-spin":
        data = payload.instanceId ? workspace.prepareRoulette(caller,payload) : spinRoulette(payload.items);
        break;
      case "raffle-start": {
        const config = platforms.pollConfiguration(payload.platforms, {
          demo: !!demoTimer,
          accounts: auth.snapshot().accounts,
          livePlatforms: currentLivePlatforms(),
          youtubeMethod: "chat",
        });
        engine.audience.startRaffle({
          ...payload,
          platforms: config.platforms,
        });
        break;
      }
      case "raffle-stop":
        await finishAudience("raffle", payload);
        break;
      case "raffle-reset": {
        const drawId = engine.audience.raffle?.latestDraw?.id;
        engine.audience.resetRaffle(payload.id);
        if (drawId) speech.stopChannel("winner:" + drawId);
        break;
      }
      case "raffle-resume":
        data = engine.audience.resumeRaffle(payload.id);
        break;
      case "raffle-configure":
        await platforms.drain();
        if (audienceStops.has("raffle")) throw Error("모집 종료 요청을 처리 중입니다.");
        // Eligibility filters do not connect a platform. Empty selections and
        // disconnected sources are valid when editing an existing roster.
        data = engine.audience.configureRaffle(payload);
        break;
      case "raffle-toggle":
        await platforms.drain();
        if (audienceStops.has("raffle")) throw Error("모집 종료 요청을 처리 중입니다.");
        data = engine.audience.toggleRaffle(payload);
        break;
      case "raffle-update": {
        await platforms.drain();
        if (audienceStops.has("raffle")) throw Error("모집 종료 요청을 처리 중입니다.");
        const previous = engine.audience.raffle?.config.platforms || [];
        checkAddedVotePlatforms(payload.platforms, previous);
        data = engine.audience.updateRaffle(payload);
        break;
      }
      case "raffle-draw": {
        const previous = engine.audience.raffle?.latestDraw?.id;
        data = await finishAudience("raffle", { ...payload, draw: true });
        if (previous) speech.stopChannel("winner:" + previous);
        break;
      }
      case "raffle-reel":
        return { ok: true, data: payload.window===true?engine.audience.getRaffleReelWindow(payload.id,payload):engine.audience.getRaffleReel(payload.id) };
      case "raffle-participants":
        return { ok: true, data: engine.audience.getRaffleParticipants(payload) };
      case "raffle-winner-close":
        engine.audience.closeWinnerChat(payload.id);
        speech.stopChannel("winner:" + payload.id);
        break;
      case "raffle-copy": {
        await platforms.drain();
        engine.audience.expire();
        const r = engine.audience.snapshot().raffle;
        if (!r) throw new Error("참여자 모집을 먼저 시작하세요.");
        const entry = raffleEntryState(r, platforms.status, !!demoTimer);
        const targets = platformNames(entry.platforms), where = targets ? targets + ' 채팅' : '채팅';
        const guide = entry.notice ?? ((r.config.entryMode === "any"
          ? where + "에 아무 말이나 입력하면 참여됩니다."
          : where + "에서 " + r.config.keyword + "를 메시지 앞에 입력하면 참여됩니다.") +
          " | 1인 1회 참여" + (r.config.subscribersOnly ? " · 구독자/멤버십 전용" : ""));
        clipboard.writeText("[시청자 추첨] " + r.title + " | " + guide);
        break;
      }
      case "donation-start": {
        const config = platforms.pollConfiguration(payload.platforms, {
          demo: !!demoTimer,
          accounts: auth.snapshot().accounts,
          livePlatforms: currentLivePlatforms(),
          youtubeMethod: "chat",
          feature: "donation",
        });
        engine.audience.startDonation({
          ...payload,
          platforms: config.platforms,
        });
        break;
      }
      case "donation-stop":
        await finishAudience("donation", payload);
        break;
      case "donation-update": {
        await platforms.drain();
        if (audienceStops.has("donation")) throw Error("투표 종료 요청을 처리 중입니다.");
        const previous = engine.audience.donationPoll?.platforms || [];
        checkAddedVotePlatforms(payload.platforms, previous, { feature: "donation" });
        data = engine.audience.updateDonation(payload);
        break;
      }
      case "donation-copy": {
        const p = engine.audience.donationPoll;
        if (!p) throw new Error("도네 투표를 먼저 시작하세요.");
        const entry = pollEntryState(p, platforms.status, !!demoTimer);
        if (entry.notice) throw Error(entry.notice);
        clipboard.writeText(donationAnnouncement({...p,platforms:entry.platforms}));
        break;
      }
      case "state":
        broadcast(true, caller);
        return { ok: true };
      case "startup-settings":
        await shell.openExternal("ms-settings:startupapps");
        break;
      case "privacy-open":
        await shell.openExternal(privacyPolicy.url);
        break;
      case "privacy-link-open": {
        const links = youtubeConsent.links();
        const link = links.find(value => value.url === payload.url);
        if (!link) throw new Error("등록된 개인정보 안내 링크만 열 수 있습니다.");
        await shell.openExternal(link.url);
        break;
      }
      case "youtube-consent-preview":
        data = await youtubeConsentPreview();
        break;
      case "youtube-consent-accept":
        checkConnectionChange();
        if (historyBusy || youtubePolicyTask) throw new Error("기록 정리가 끝난 뒤 동의를 적용하세요.");
        auth.acceptYoutubeConsent(payload);
        await applyYoutubeRetention();
        await auth.verifyYoutubeAuthorization();
        setNotice("YouTube 약관·개인정보·보관 정책 동의를 적용했습니다.", "status");
        break;
      case "support-open":
        await shell.openExternal(
          "https://github.com/yechankun/streamer-assist/issues",
        );
        break;
      case "thanks-open":
        await shell.openExternal("https://www.youtube.com/@mo_ve_");
        break;
      case "history-clear": {
        if (historyBusy || pollBusy) throw new Error("진행 중인 작업이 끝나면 기록을 삭제하세요.");
        if(replay?.active)throw Error("다시보기 수집·분석을 중지한 뒤 기록을 삭제하세요.");
        if (payload.confirm !== true)
          throw new Error("기록 삭제 확인이 필요합니다.");
        if (
          engine.current ||
          engine.poll?.active ||
          engine.audience.raffle?.active ||
          engine.audience.donationPoll?.active ||
          engine.audience.raffle?.latestDraw?.endsAt > engine.roundNow(engine.audience.raffle)
        )
          throw new Error("방송 기록·모집·투표·추첨을 종료한 뒤 삭제하세요.");
        historyClearFlight=clearHistory();
        try{await historyClearFlight;}finally{historyClearFlight=null;}
        break;
      }
      case "start":
        engine.start(payload.title, Number(payload.offset || 0),Date.now(),{chatCaptureMode:preferences.value.chatCaptureMode,replayAutoAnalyze:preferences.value.replayAutoAnalyze});
        engine.attachSources(Object.values(monitor?.status || {}).filter(info => info.live === true));
        if (
          !demoTimer && Object.values(auth.snapshot().accounts).some(
            (account) => account.connected,
          )
        )
          void syncChats().catch((error) => {
            setNotice(error.message);
            broadcast();
          });
        break;
      case "mark":
        if (payload.sessionId && engine.current?.id !== payload.sessionId) throw Error("현재 방송 기록을 확인하세요.");
        engine.mark(payload.label);
        break;
      case "stop":
        await finishRecording(false, payload.sessionId);
        break;
      case "chzzk-select":
        checkConnectionChange();
        if (await auth.selectChzzkChannel(payload.channel, checkConnectionChange) !== false) await syncChats();
        break;
      case "auth-login":
        checkConnectionChange();
        await auth.login(payload.platform);
        window.show();
        window.focus();
        await syncChats(undefined, true);
        break;
      case "auth-cancel":
        auth.cancel();
        break;
      case "auth-youtube-pause":
        if (typeof payload.paused !== "boolean") throw new Error("연결 상태를 확인하세요.");
        checkConnectionChange({allowInitialConnection:false,resumingYoutube:payload.paused===false&&auth.vault.accounts.youtube?.paused===true});
        auth.pauseYoutube(payload.paused);
        if(payload.paused)platforms.clearYoutubePosition();
        await syncChats();
        break;
      case "auth-youtube-revoke": {
        if (historyBusy || youtubeRevokePrompt) throw new Error("YouTube 정리가 진행 중입니다.");
        const check = () => {
          if (pollBusy || recordingStop || engine.poll?.active || engine.audience.raffle?.active || engine.audience.donationPoll?.active)
            throw new Error("투표와 참여자 모집을 종료한 뒤 권한을 철회하세요.");
        };
        if (!auth.vault.accounts.youtubeRemoval) {
          check();
          const approved=auth.vault.accounts.youtube;
          const approvedChannel=approved?.channelId,approvedGrant=approved?.refreshToken||approved?.accessToken;
          youtubeRevokePrompt = true;
          try {
            const choice = await dialog.showMessageBox(caller, {
              type: "warning", buttons: ["취소", "철회 및 삭제"], defaultId: 0, cancelId: 0,
              title: "YouTube 권한 철회 및 데이터 삭제", message: "Google 접근 권한을 철회하고 이 PC의 YouTube 데이터를 삭제할까요?",
              detail: "모든 방송의 YouTube 채팅·슈퍼챗·참여자·시청자 정보와 관련 저장·복구 기록을 삭제합니다. 여러 플랫폼을 합산한 자동 마커·투표·추첨 결과·AI 결과와 출처가 불명확한 자동 분석도 삭제됩니다. YouTube 투표에서 가져온 룰렛도 삭제하며, 이전 버전의 출처가 없는 룰렛은 포함 여부를 확인합니다. 다른 플랫폼의 원본 기록과 직접 작성한 마커는 유지합니다.\n\nYouTube 수집은 중지됩니다. 다른 플랫폼에서 정리 중 받은 채팅은 정리 후 처리합니다. 내보낸 파일과 외부 AI 서비스·CLI가 보관한 기록은 별도로 삭제해야 합니다. 이 작업은 되돌릴 수 없습니다.",
            });
            if (choice.response !== 1) { data = { canceled: true }; break; }
            check();
            const current=auth.vault.accounts.youtube;
            if(!!current!==!!approved||current?.channelId!==approvedChannel||(current?.refreshToken||current?.accessToken)!==approvedGrant)
              throw new Error("YouTube 연결이 변경되었습니다. 현재 계정의 권한 철회를 다시 확인하세요.");
          } finally { youtubeRevokePrompt = false; }
        }
        try {
          isolateYoutube();
          data = await auth.revokeYoutube();
          setNotice(data.revoked ? "YouTube 권한 철회와 관련 데이터 삭제를 완료했습니다." : "만료된 YouTube 연결 정보와 관련 데이터 정리를 완료했습니다.", "status");
          await syncChats();
        } catch (error) { scheduleYoutubeRemoval(); throw error; }
        break;
      }
      case "auth-logout":
        checkConnectionChange();
        if (
          engine.poll?.active ||
          engine.audience.raffle?.active ||
          engine.audience.donationPoll?.active
        )
          throw new Error(
            "투표와 참여자 모집을 종료한 뒤 계정 연결을 해제하세요.",
          );
        if (!Object.hasOwn(platformInfo, payload.platform))
          throw new Error("지원하지 않는 플랫폼입니다.");
        if (payload.platform === "youtube") throw new Error("YouTube는 연결 일시 중지 또는 권한 철회 및 데이터 삭제를 선택하세요.");
        connectionRequest++;
        await auth.logout(payload.platform);
        await syncChats();
        break;
      case "connect":
        checkConnectionChange();
        chatsPaused = false;
        await syncChats(undefined, true);
        break;
      case "disconnect":
        if (
          pollBusy ||
          engine.poll?.active ||
          engine.audience.raffle?.active ||
          engine.audience.donationPoll?.active
        )
          throw new Error("투표와 참여자 모집을 종료한 뒤 연결을 해제하세요.");
        chatsPaused = true;
        monitor?.stop();
        connectionRequest++;
        platforms.disconnect();
        break;
      case "demo":
        if (typeof payload?.enabled === "boolean" && !!demoTimer === payload.enabled) break;
        if (demoTimer) {
          stopDemo();
          await syncChats(undefined, true);
          break;
        }
        if (
          platforms.config ||
          engine.poll?.active && engine.poll.mode!=="demo" && !onlyDemo(engine.poll.platforms) ||
          engine.audience.raffle?.active && !onlyDemo(engine.audience.raffle.config.platforms) ||
          engine.audience.donationPoll?.active && !onlyDemo(engine.audience.donationPoll.platforms)
        )
          throw new Error("실제 연결과 투표·모집을 종료한 후 테스트하세요.");
        monitor?.stop();
        demoTimer = setInterval(() => {
          if (quitting) return;
          engine.sampleViewers([
            {
              platform: "demo",
              live: true,
              viewers: 120 + Math.round(30 * Math.sin(Date.now() / 10000)),
            },
          ]);
          for (let i = 0; i < 20; i++)
            engine.ingest({
              platform: "demo",
              name: "테스트 시청자 " + (i + 1),
              subscriber: i % 2 === 0,
              userId: "demo-" + i,
              text:
                i % 3 === 0
                  ? "ㅋㅋㅋㅋ 대박"
                  : (engine.poll?.chatPrefix ?? "!투표") + String((i % 4) + 1),
            });
          const raffle = engine.audience.raffle;
          if (raffle?.active && raffle.config.entryMode === "keyword")
            for (let i = 0; i < 8; i++)
              engine.ingest({
                platform: "demo",
                userId: "demo-" + i,
                name: "테스트 시청자 " + (i + 1),
                subscriber: i % 2 === 0,
                text: raffle.config.keyword,
              });
          const donation = engine.audience.donationPoll;
          if (donation?.active)
            for (let i = 0; i < donation.options.length; i++)
              engine.ingest({
                kind: "donation",
                platform: "demo",
                id: "demo-paid-" + Date.now() + ":" + i,
                userId: "donation-demo-" + i,
                name: "테스트 후원자 " + (i + 1),
                text: donation.chatPrefix + (i + 1),
                currency: donation.donation.currency,
                amountMicros: donation.donation.minimumMicros * (i + 1),
              });
          broadcast();
        }, 3000);
        break;
      case "poll-start": {
        if (pollBusy) throw new Error("투표 요청을 처리 중입니다.");
        const config = platforms.pollConfiguration(payload.platforms, {
          demo: !!demoTimer,
          accounts: auth.snapshot().accounts,
          livePlatforms: currentLivePlatforms(),
          youtubeMethod: payload.youtubeMethod,
        });
        const poll = engine.preparePoll(
          payload.question,
          payload.options,
          config.mode,
          config.platforms,
          payload.chatPrefix,
          payload.timerSeconds,
          Date.now(),
          payload.resultsHidden,
        );
        pollBusy = true;
        pollEndRetryAt = 0;
        const operation=(async()=>{try {
          const published = poll.mode === "native" ? await platforms.publishPoll(poll) : null;
          const timerDuration = poll.endsAt == null ? null : poll.endsAt - poll.openedAt;
          poll.openedAt = Date.now();
          poll.endsAt = timerDuration == null ? null : poll.openedAt + timerDuration;
          poll.recordingId = engine.current?.id ?? null;
          engine.activatePoll(poll);
          if (published) engine.updateYoutubePoll(published);
          persist(true,true);
          if (poll.mode !== "demo")
            setNotice(
              poll.mode === "chat" ||
              poll.platforms.some((platform) => platform !== "youtube")
                ? "투표가 시작됐습니다. ‘투표 안내 복사’로 선택한 플랫폼의 채팅에 참여 명령을 알려주세요."
                : "YouTube 실시간 투표가 시작됐습니다.", "status");
        } finally {
          pollBusy = false;
        }})();
        pollStart=operation;try{await operation;}finally{if(pollStart===operation)pollStart=null;}
        break;
      }
      case "poll-copy": {
        if (!engine.poll) throw new Error("투표를 먼저 만드세요.");
        const entry = pollEntryState(engine.poll, platforms.status, !!demoTimer);
        if (entry.notice) throw Error(entry.notice);
        clipboard.writeText(pollAnnouncement({ ...engine.poll, platforms: entry.platforms }));
        setNotice("투표 안내를 복사했습니다. 방송 채팅에 붙여 넣으세요.", "status");
        break;
      }
      case "poll-stop":
        await finishPoll(false, payload.id);
        break;
      case "poll-results":
        return { ok: true, data: engine.listPollResults(payload) };
      case 'poll-final-refresh': {
        const poll=engine.poll?.id===payload.id?engine.poll:engine.pollResults.find(row=>row.id===payload.id);
        if(!poll||poll.mode!=='native')throw Error('확인할 YouTube 투표를 찾지 못했습니다.');
        if(!poll.youtubeTallyFinal)await platforms.refreshPoll(poll);
        data=engine.listPollResults({id:poll.id}).items[0];
        break;
      }
      case "poll-results-visibility":
        data=engine.setPollResultsHidden(payload);
        break;
      case "poll-update": {
        if (pollBusy) throw Error("투표 요청을 처리 중입니다.");
        await platforms.drain();
        if (pollBusy || pollStop) throw Error("투표 요청을 처리 중입니다.");
        const p = engine.poll;
        checkAddedVotePlatforms(payload.platforms, p?.platforms, { youtubeMethod: p?.mode === "native" ? "native" : "chat" });
        data = engine.updatePoll(payload);
        break;
      }
      case "auto-record-set":
        preferences.setAutoRecord(payload.enabled);
        engine.revision++;
        if (payload.enabled) {
          monitor.clearSuppression();
          // Reconcile an already observed end/rollover before the next lookup
          // can overwrite it. Use the monitor queue to serialize lifecycle work.
          await monitor.dispatch(monitor.generation, true);
          monitor.configure(auth.monitoringChannels());
          void monitor.poll();
        }
        break;
      case "capture-mode-set":
        preferences.setCaptureMode(payload.mode,payload.autoAnalyze);engine.revision++;break;
      case "timeline-calendar":
        if (historyBusy) throw new Error("선택한 기록을 정리 중입니다.");
        data = await timelineStore.catalog(historySessions(payload.sessionId), engine.current?.id, payload.dates || [], {allowPartial:payload.allowPartial===true});
        break;
      case "replay-state": data=replay?.snapshot();break;
      case "replay-counts": if(!replay)throw Error("암호화 저장소를 사용할 수 없습니다.");data=await replay.refreshCounts(payload.sessionId);break;
      case "replay-discover":if(!replay)throw Error("암호화 저장소를 사용할 수 없습니다.");data=await replay.discover(payload.sessionId);break;
      case "replay-start":
        if(historyBusy)throw Error("기록 정리가 끝난 뒤 수집하세요.");
        if(!replay)throw Error("암호화 저장소를 사용할 수 없습니다.");
        data=await admitReplayTask(onAccepted=>replay.start(payload.sessionId,payload,{onAccepted}),error=>{setNotice(error.message);broadcast();});break;
      case "replay-cancel": replay?.cancel(payload.sessionId);break;
      case "replay-analyze":
        if(historyBusy)throw Error("기록 정리가 끝난 뒤 분석하세요.");
        if(!replay)throw Error("암호화 저장소를 사용할 수 없습니다.");
        data=await admitReplayTask(onAccepted=>replay.analyze(payload.sessionId,{onAccepted}),error=>{setNotice(error.message);broadcast();});break;
      case "replay-tool-install":
        if(!replay)throw Error("암호화 저장소를 사용할 수 없습니다.");
        void replay.tools.ensure(payload.platform).catch(error=>{setNotice(error.message);broadcast();});data={started:true};break;
      case "replay-tool-remove":if(!replay)throw Error("수집 도구를 확인하세요.");replay.tools.remove(payload.platform);break;
      case "timeline-history":
        if (historyBusy) throw new Error("선택한 기록을 정리 중입니다.");
        data = await historyRequests.run(caller,payload.readerId,signal=>timelineStore.queryAll(historySessions(payload.sessionId), payload,{signal}));
        break;
      case "timeline-delete-dates": {
        if(replay?.active)throw Error("다시보기 수집·분석을 중지한 뒤 기록을 삭제하세요.");
        if (historyBusy||dateDeletePrompt) throw new Error("선택한 기록을 정리 중입니다.");
        const sessions = historySessions(payload.sessionId);
        const preview = await timelineStore.catalog(sessions, engine.current?.id, payload.dates || []);
        if (!preview.selectedDates.length) throw new Error("삭제할 날짜를 선택하세요.");
        if (preview.days.some(d => preview.selectedDates.includes(d.date) && d.protected))
          throw new Error("기록 중인 방송의 날짜는 종료 후 삭제할 수 있습니다.");
        if (preview.token !== payload.token) throw new Error("기록이 변경되었습니다. 날짜와 용량을 다시 확인하세요.");
        if(historyBusy||dateDeletePrompt)throw Error('선택한 기록을 정리 중입니다.');
        dateDeletePrompt = true;
        let ownsHistoryLock=false;
        try {
          const targetSessions=sessions.filter(session=>preview.days.some(day=>preview.selectedDates.includes(day.date)&&day.sessions.includes(session.id)));
          const targetDescription='대상 방송 '+targetSessions.length+'개\n'+targetSessions.slice(0,8).map(sessionLabel).join('\n')+(targetSessions.length>8?'\n외 '+(targetSessions.length-8)+'개':'');
          const confirmation = await dialog.showMessageBox(caller, {
            type: "warning", title: "선택 날짜 기록 삭제",
            message: preview.selectedDates.length + "개 날짜의 모든 플랫폼 채팅·후원·시청자 기록을 삭제할까요?",
            detail: targetDescription+"\n\n"+preview.selectedDates.join(", ") + "\n\n선택한 기록 파일: " + (preview.selectedBytes / 1048576).toFixed(2) + " MiB\n다른 날짜와 방송 마커는 유지됩니다. 삭제한 원문은 복구할 수 없습니다.",
            buttons: ["취소", "선택 기록 삭제"], defaultId: 0, cancelId: 0, noLink: true
          });
          if (confirmation.response !== 1) { data = { canceled: true }; break; }
          if(historyBusy)throw Error('선택한 기록을 정리 중입니다.');
          if(replay?.active)throw Error('다시보기 수집·분석을 중지한 뒤 기록을 삭제하세요.');
          const latest=await timelineStore.catalog(sessions,engine.current?.id,preview.selectedDates);
          if(latest.token!==preview.token)throw Error('기록이 변경되었습니다. 날짜와 용량을 다시 확인하세요.');
          if(historyBusy)throw Error('선택한 기록을 정리 중입니다.');
          if(replay?.active)throw Error('다시보기 수집·분석을 중지한 뒤 기록을 삭제하세요.');
          const targets=sessions.map(session=>({id:session.id,startedAt:session.startedAt,dates:latest.days.filter(day=>preview.selectedDates.includes(day.date)&&day.sessions.includes(session.id)).map(day=>day.date)})).filter(target=>target.dates.length);
          historyBusy=true;ownsHistoryLock=true;
          await platforms.ingress?.drain();await platforms.ingress?.assertRecoverable();
          dateCleanup.begin({targets,timeZone:latest.timeZone});
          data=await resumeDateCleanup();
        } finally { dateDeletePrompt=false;if(ownsHistoryLock)historyBusy = false; if(data?.updated?.length)timelineStore.invalidateHistory?.(); }
        break;
      }
      case "timeline-query":
        data = await timelineStore.query(
          findSession(payload.sessionId),
          payload,
        );
        break;
      case "timeline-viewers":
        data=await timelineStore.basicSummary(findSession(payload.sessionId));
        break;
      case "timeline-analysis":
        {const session=findSession(payload.sessionId);data=engine.current?.id===session.id&&session.chatCaptureMode!=="live"&&timelineStore.basicSummary?{...await timelineStore.basicSummary(session,payload),analysisDeferred:true}:await timelineStore.analyze(session,payload);}
        break;
      case 'timeline-participants':{
        const session=findSession(payload.sessionId);
        data=await timelineStore.participants(session,payload,{basic:engine.current?.id===session.id&&session.chatCaptureMode!=='live'});
        break;
      }
      case "timeline-export": {
        const requested = findSession(payload.sessionId);
        const filters=exportScope(payload);
        const includeIdentity = payload.includeIdentity === true;
        const scopeLabel = describeExportScope(exportScopeMetadata(filters, includeIdentity));
        const result = await dialog.showSaveDialog(caller, {
          title:"AI 분석용 기록 저장 · "+(includeIdentity ? "공개 ID 포함" : "가명 처리")+" · "+sessionLabel(requested)+" · "+scopeLabel,
          defaultPath: sessionExportStem(requested)+".analysis.jsonl",
          filters: [{ name: "AI 분석용 JSON Lines", extensions: ["jsonl"] }],
        });
        if (result.canceled || !result.filePath) break;
        if(historyBusy)throw Error("기록 정리가 끝난 뒤 내보내세요.");
        const session=findSession(requested.id);
        const saved=await exportTimeline(
          timelineStore,
          session,
          result.filePath,
          includeIdentity,
          filters||{},
        );
        setNotice(
          saved?"AI 분석용 기록을 저장했습니다. 채팅 본문은 원문이며 외부 AI 연결은 아직 수행하지 않습니다.":"더 최근에 요청한 내보내기 파일을 유지했습니다.", "status");
        break;
      }
      case "export": {
        const requested = findSession(payload.sessionId);
        const json = payload.format === "json";
        const timetable = payload.format === "editor-timeline";
        const result = await dialog.showSaveDialog(caller, timetable ? editorTimelineDialog(requested) : {
          title:"기록 저장 · "+sessionLabel(requested),
          defaultPath: `${sessionExportStem(requested)}.${json ? "json" : "md"}`,
          filters: [
            {
              name: json ? "JSON" : "Markdown",
              extensions: [json ? "json" : "md"],
            },
          ],
        });
        if (!result.canceled && result.filePath) {
          if(historyBusy)throw Error("기록 정리가 끝난 뒤 내보내세요.");
          const write=async temporary=>{
            const session = findSession(requested.id);
            let contents;
            if (timetable) {
              contents = editorTimeline(session.markers);
            } else {
              const snapshot = structuredClone(session);
              snapshot.markers = await resolveSessionMarkers(timelineStore, snapshot);
              contents = json ? JSON.stringify(snapshot, null, 2) : engine.summary(snapshot);
            }
            await require('node:fs/promises').writeFile(temporary,contents,{encoding:'utf8',flag:'wx',mode:0o600});
          };
          const saved=await writeExport(result.filePath,write,timelineStore.withSnapshot?.bind(timelineStore));
          if(!saved)setNotice("더 최근에 요청한 내보내기 파일을 유지했습니다.","status");
          else if(timetable)setNotice("제목·메모·채팅 없이 편집용 시간표를 저장했습니다.","status");
        }
        break;
      }
      case "shortcut-capture":
        if (!caller.isFocused())
          throw new Error("앱 창에서 단축키를 변경하세요.");
        if (captureWindow && captureWindow !== caller) cancelShortcutCapture();
        captureWindow = caller;
        preferences.beginCapture();
        clearTimeout(captureTimer);
        captureTimer = setTimeout(cancelShortcutCapture, 30000);
        break;
      case "shortcut-cancel":
        cancelShortcutCapture(caller);
        break;
      case "shortcut-set":
        if (preferences.capturing && captureWindow !== caller) throw new Error("단축키를 입력 중인 창에서 변경하세요.");
        clearTimeout(captureTimer);
        preferences.setShortcut(payload.shortcut);
        captureWindow = null;
        updateTray();
        break;
      case "low-memory-set":
        preferences.setLowMemory(payload.enabled);
        break;
      case "tray-set":
        preferences.setTray(payload.enabled);
        updateTray();
        break;
      case "text-scale-set":
        preferences.setTextScale(payload.scale);
        break;
      case "raffle-name-size-set":
        if(Object.hasOwn(payload,'delta'))preferences.adjustRaffleNameSize(payload.delta);
        else preferences.setRaffleNameSize(payload.size);
        break;
      case "raffle-character-set":
        preferences.setRaffleCharacter(payload.enabled);
        break;
      case "chat-speech-set":
        preferences.setChatSpeech(payload.enabled);
        if (payload.enabled) speechEnableWindowId = caller.id;
        if (!preferences.value.chatSpeechEnabled) speech.stopChats();
        break;
      case "draw-animations-set":
        preferences.setDrawAnimations(payload.enabled);
        if(payload.enabled===false)workspace?.rouletteRuns?.disable();
        break;
      case "broadcast-profiles":
        await auth.refreshProfiles();
        break;
      case "broadcast-profile-set":
        preferences.setBroadcastProfile(payload.platform);
        break;
      case "login-startup":
        if (process.windowsStore === true)
          throw new Error(
            "MSIX 자동 시작은 Windows 시작 앱 설정에서 관리하세요.",
          );
        if (!app.isPackaged)
          throw new Error("Windows 자동 시작 설정은 설치 버전에서 사용하세요.");
        app.setLoginItemSettings({
          openAtLogin: !!payload.enabled,
          args: ["--hidden"],
        });
        break;
      default:
        if (isAiAction && aiService) {
          const aiContext = {
            dialog, shell, timelineStore, sessions: historySessions,
            historyBusy:historyBusy||!!dateCleanup.pending, isHistoryBusy: () => historyBusy||!!dateCleanup.pending,
            assertAnalysisConsent: preview => { if (preview.includesYoutube) { auth.requireYoutubeConsent(); if (!auth.vault.accounts.youtube) throw new Error("YouTube 데이터를 분석하려면 본인 채널을 다시 연결하세요."); } },
          };
          if (action === "ai-run") {
            if (aiConsentPrompt) throw new Error("AI 전송 확인이 이미 진행 중입니다.");
            aiConsentPrompt = true;
            try {
              const sourceStore=timelineStore,sourceRevision=timelineStore.contentRevision;
              aiContext.assertHistoryUnchanged=()=>{
                if(sourceStore!==timelineStore||timelineStore.contentRevision!==sourceRevision)
                  throw new Error("선택한 기록이 변경되었습니다. 전송 확인 화면을 다시 열어 주세요.");
              };
              const selection = aiService.analysisSelection(payload);
              const target = JSON.stringify(selection);
              const preview = await aiService.handle("ai-preview", payload, aiContext);
              aiContext.assertAnalysisConsent(preview);
              if (preview.includesYoutube) await auth.verifyYoutubeAuthorization();
              aiContext.assertHistoryUnchanged();
              if(JSON.stringify(aiService.analysisSelection(payload))!==target)
                throw new Error("전송 대상 설정이 변경되었습니다. 확인 화면을 다시 열어 주세요.");
              const scope = preview.scope || payload.scope || {};
              const selectedIds = payload.scope?.sessionIds;
              const broadcastScope = scope.sessionId ? findSession(scope.sessionId).title :
                selectedIds ? `선택한 방송 ${selectedIds.length}개 (${selectedIds.slice(0, 3).map(id => sessionLabel(findSession(id))).join(", ")}${selectedIds.length > 3 ? " 외 " + (selectedIds.length - 3) + "개" : ""})` :
                "전체 방송";
              const relativeScope=scope.from!=null||scope.to!=null?`\n방송 경과 시간: ${timecode(scope.from??0)} ~ ${scope.to==null?"끝":timecode(scope.to)}`:"";
              const mode = selection.config.mode === "cli" ? "CLI" : "API";
              const markerDisclosure = (preview.totalMarkers ? `\n마커 ${preview.sampledMarkers.toLocaleString()}개 샘플 / ${preview.totalMarkers.toLocaleString()}개` : "") +
                (preview.truncated ? "\n일부 원문 제외 · 마커를 포함한 전체 집계와 제한된 샘플을 전송합니다." : "");
              const choice = await dialog.showMessageBox(caller, {
                type: "question", buttons: ["취소", "동의하고 분석"], defaultId: 0, cancelId: 0,
                title: "AI 분석 자료 전송 확인", message: `${selection.provider.name} (${mode})에 선택한 기록과 요청을 보낼까요?`,
                detail: `모델: ${selection.config.model}\n범위: ${broadcastScope} · ${scope.platform || "전체 플랫폼"} · ${scope.dateFrom || "처음"} ~ ${scope.dateTo || "최근"}${relativeScope}\n전송 자료: ${preview.sampledEvents.toLocaleString()}건 샘플 / ${preview.totalEvents.toLocaleString()}건, 약 ${Math.ceil(preview.bytes / 1024)}KB${markerDisclosure}\n식별 정보: ${payload.includeIdentity === true ? "공개 닉네임·계정 ID 포함" : "닉네임 가명화·공개 계정 ID 제외"}\n\n분석 요청: ${aiService.redact(payload.prompt || "").slice(0, 600)}\n\n채팅·후원 본문은 원문이며 본문 안의 개인정보는 자동으로 제거되지 않습니다. Google 토큰과 AI API 키는 분석 자료에 포함하지 않습니다. 실행 시점에 선택 범위의 기록이 추가될 수 있습니다. 제공자·CLI의 보관 및 데이터 사용 조건은 별도로 적용되며 앱에서 결과를 삭제해도 그 사본이 삭제되지는 않습니다.`,
              });
              if (choice.response !== 1) { data = { canceled: true }; break; }
              if (historyBusy || JSON.stringify(aiService.analysisSelection(payload)) !== target)
                throw new Error("기록이나 전송 대상 설정이 변경되었습니다. 확인 화면을 다시 열어 주세요.");
              aiContext.assertHistoryUnchanged();
              aiContext.assertAnalysisConsent(preview);
            } finally { aiConsentPrompt = false; }
          }
          data = await aiService.handle(action, payload, aiContext);
          break;
        }
        throw new Error("알 수 없는 요청");
    }
    if (readOnly) syncHistoryMetadata();
    else if (isAiAction) broadcast();
    else { persist(); broadcast(true, caller); broadcast(); }
    return { ok: true, data };
  } catch (error) {
    if (!readOnly && !isAiAction && !["replay-start","replay-analyze"].includes(action)) { if(action==='shortcut-set')shortcutNotice=error.message;setNotice(error.message); broadcast(); }
    return { ok: false, error: isAiAction ? aiService?.redact?.(error.message) || "AI 요청을 완료하지 못했습니다." : error.message };
  }
});
let quitDrain=null,quitFlushed=false;
app.on("before-quit", event => {
  if(quitFlushed)return;
  if(timelineStore?.shutdown){
    event.preventDefault();if(quitDrain)return;quitting=true;
    const resumeConnections = monitor?.active || !!platforms?.config;
    const interruptedReplay = replay?.active;
    connectionRequest++;monitor?.stop();
    activity?.close();publisher.close();
    quitDrain=(async()=>{
      clearTimeout(youtubeRemovalRetry);
      await youtubePolicyTask?.catch(() => {});
      await auth?.youtubeRemovalTask?.catch(() => {});
      await pollStart?.catch(()=>{});await pollStop?.catch(()=>{});
      await historyClearFlight?.catch(()=>{});
      await historyCleanupFlight?.catch(()=>{});
      await dateCleanupFlight?.catch(()=>{});
      platforms?.disconnect({preserveYoutubePosition:true});
      await replay?.close();
      await platforms?.drain();
      await settleExports();
      if (engine.current) {
        if (!(await timelineStore.flush(engine.current))) throw Error(timelineStore.failure);
        engine.retryCapture(20000);
        if (engine.captureRetries.size || !(await timelineStore.flush(engine.current)))
          throw Error("미저장 채팅 복구를 기다리고 있습니다.");
      }
      await timelineStore.shutdown();
      engine.endDemo();
      if(!historyRecoveryBlocked)persist(true, true);
      await platforms?.ingress?.close();
      workspace?.shutdown();aiService?.shutdown();auth?.cancel();stopDemo();clearTimeout(captureTimer);clearInterval(youtubePolicyTimer);
      quitFlushed=true;app.quit();
    })().catch(async error => {
      quitting = false;
      timelineStore.closing = false;
      if (platforms?.ingress) platforms.ingress.closed = false;
      if (replay) {
        replay.closed = false;
        const job = replay.jobs.get(interruptedReplay?.id);
        if (job?.status === "paused") {
          job.status = interruptedReplay.kind === "analysis" ? "analysis-queued" : "waiting";
          job.nextAt = Date.now();
        }
      }
      publisher.closed = false;
      if (activity) { activity.closed = false; activity.refresh(); }
      if (workspace) workspace.quitting = false;
      if (preferences?.capturing) cancelShortcutCapture();
      setNotice(error.message || "기록 저장 실패");
      showWindow(); broadcast(true);
      try {
        if (auth?.vault.accounts.youtubeRemoval) scheduleYoutubeRemoval();
        else if (resumeConnections && !demoTimer) await syncChats();
      } catch (connectionError) { setNotice([error.message, connectionError.message].join(" ")); broadcast(); }
      finally { quitDrain = null; }
    });
    return;
  }
  quitting = true;
  try { workspace?.shutdown(); } catch (error) { console.error(error.message); }
  connectionRequest++;
  stopDemo();
  activity?.close();
  publisher.close();
  clearTimeout(captureTimer);
  monitor?.stop();
  if (engine?.current) timelineStore?.flush(engine.current);
  platforms?.disconnect({preserveYoutubePosition:true});
  auth?.cancel();
  aiService?.shutdown();
  persist();
});
app.on("will-quit", () => {videoSpeech?.close();videoProjects?.drafts?.clear();preferences?.close();speech.close();markerShortcuts?.unregisterAll();globalShortcut.unregisterAll();});
