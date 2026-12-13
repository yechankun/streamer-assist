const { randomUUID, randomBytes, createHash } = require("node:crypto");
const { participantKey, profileOf } = require("./chat-analysis.cjs");
const { AudienceTools, deadline } = require("./audience.cjs");
const {normalizeChoiceLabel,validChoiceLabel}=require('./choice-label.mjs');
const { checkSession, revisedChoices, restoreVoters, saveVoters, remapVoters, recordSingleVote, receivedBeforeClose, dataPlatforms, settingsHistory, revisedBallotRules, ballotRulesAt, ballotIndex, publicPoll, settingsUnchanged } = require("./live-options.cjs");
const { ChatWindow, mergeHighlightMarkers } = require("./chat-window.cjs");
const { migrateMarkerSamples } = require("./marker-samples.cjs");
const { ViewerChats } = require("./viewer-chat.cjs");
const {onlyDemo}=require('./participation-platforms.cjs');
const {previewSource,trackPreview,chatOrder}=require('./chat-preview-source.cjs');
const {saveChatOpenings,restoreChatOpenings,restorePendingOpening}=require('./chat-openings.cjs');
const {dayKey}=require('./timeline-history.cjs');
const {youtubePosition}=require('./youtube-position.cjs');
const {checkpointContext,checkpointMarkers}=require('./record-observations.cjs');
const {archivePoll,finalizePoll,endPoll,restoreLegacyTally}=require('./poll-state.cjs');
const { FifoCache, FifoSet } = require("./fifo-cache.cjs");
const PLATFORM_IDS = Object.keys(require("./platform-info.json"));
const {
  DEFAULT_VOTE_PREFIX,
  validateVotePrefix,
} = require("./vote-input.cjs");
const { timecode } = require('./timecode.cjs');
function stopRecording(state,now){
  if(!state.current)throw Error('진행 중인 방송이 없습니다.');
  const result=state.current;result.endedAt=now;state.sessions.unshift(result);state.current=null;return result;
}
function legacyPollOwner(poll,sessions){
  // A legacy round can outlive its recording. Broadcast offsets can overlap;
  // only the capture interval says which recording existed when it opened.
  const archived=sessions.filter(session=>session.polls?.some(row=>row.id===poll.id));
  if(archived.length)return archived.length===1?archived[0]:null;
  if(!Number.isFinite(poll.openedAt))return null;
  const matches=sessions.filter(session=>{
    const start=Number.isFinite(session.captureStartedAt)?session.captureStartedAt:session.startedAt;
    return Number.isFinite(start)&&start<=poll.openedAt&&
      (!Number.isFinite(session.endedAt)||poll.openedAt<=session.endedAt);
  });
  return matches.length===1?matches[0]:null;
}
class Engine {
  constructor(saved = {}, { journal = null,roundClocks=null } = {}) {
    this.journal = journal;
    this.roundClocks=roundClocks;
    this.youtubeChatPosition=youtubePosition(saved.youtubeChatPosition);
    this.identitySalt = saved.identitySalt || randomBytes(32).toString("hex");
    this.profiles = new FifoCache();
    this.sessions = saved.sessions || [];
    this.current = saved.current || null;
    migrateMarkerSamples(this.current);
    if(this.current)this.current.markers=mergeHighlightMarkers(this.current.markers||[],undefined,this.current.startedAt);
    for (const session of this.sessions) {
      migrateMarkerSamples(session);
      session.markers = mergeHighlightMarkers(session.markers||[],undefined,session.startedAt);
    }
    this.poll = saved.poll || null;
    this.pollResults = (saved.pollResults || []).filter(poll => poll?.id && poll.active === false);
    for(const poll of [this.poll,...this.pollResults,...[this.current,...this.sessions].flatMap(session=>session?.polls||[])])restoreLegacyTally(poll);
    // An old failed native close stored the requested deadline as if admission
    // had ended. YouTube can still be open; retain the request, not that cutoff.
    if(this.poll?.active&&this.poll.mode==='native'&&Number.isFinite(this.poll.closingAt)&&!this.poll.pendingYoutubeFinal&&!this.poll.youtubeClosed&&!this.poll.youtubeTallyFinal){
      this.poll.closeRequestedAt??=this.poll.closingAt;delete this.poll.closingAt;delete this.poll.closingSequence;
    }
    this.youtubePollEvents = new Map();
    if (this.poll && !this.poll.platforms)
      this.poll.platforms =
        this.poll.mode === "demo" ? ["demo"] : ["chzzk", "youtube"];
    if (this.poll && this.poll.chatPrefix === undefined)
      this.poll.chatPrefix = "";
    if (this.poll && !this.poll.votePolicy) this.poll.votePolicy = "first";
    this.recent = new ChatWindow();
    this.captureRetries = new Map();
    this.lastAuto = (this.current?.markers || []).reduce((latest, marker) =>
      marker.kind === "auto" && Number.isFinite(marker.at) && Number.isFinite(this.current.startedAt)
        ? Math.max(latest, marker.detectedAt ?? this.current.startedAt + marker.at) : latest, -Infinity);
    this.chatCount = this.current?.telemetry?.chats || 0;
    this.voters = restoreVoters(saved.voters);
    this.seen = new FifoSet(saved.seen || []);
    this.revision = 0;
    this.observationRevision=0;this.observationChanges=new Set();this.checkpointOwner={};
    this.viewerChats = new ViewerChats(this.identitySalt, () => this.revision++);
    this.previewSources=new FifoCache();
    this.audience = new AudienceTools(
      saved.audience || {},
      () => this.revision++,
      { roundClocks,recordingId: () => this.current?.id ?? null, donationComplete: poll => this.archivePollResult(poll),openingChanged:key=>this.observeChatChange(key),beforeDonationEnd:poll=>{
        const snapshot=structuredClone(this.persisted());snapshot.audience.donationPoll=poll;archivePoll(snapshot,poll);
        try{this.journal?.commitPollEnd?.(snapshot,this);}catch(error){this.audience.donationPoll.closingSequence??=this.journal?.pollClosingSequence?.();throw error;}
      } },
    );
    restoreChatOpenings(this.audience,saved.liveChatOpenings);
    for(const row of this.audience.lastChats.values())if(row.id){this.previewSources.set('chat:'+row.id,previewSource(row));if(this.previewSources.size>25000)this.previewSources.evictOldest();}
    const pendingOpening=restorePendingOpening(this.audience,saved.liveChatOpenings);
    this.audience.restoreWinnerChat(pendingOpening);
    if(pendingOpening?.id)this.previewSources.set('chat:'+pendingOpening.id,previewSource(pendingOpening));
    if (this.current?.endedAt) this.current = null;
    if (this.poll && this.poll.recordingId === undefined) {
      const owner = legacyPollOwner(this.poll,[this.current,...this.sessions].filter(Boolean));
      this.poll.recordingId = owner?.id ?? null;
      this.poll.openedAt ??= owner?.startedAt;
    }
    for (const session of [this.current, ...this.sessions].filter(Boolean)) {
      for (const poll of [...(session.polls || [])])
        if (poll.active === false) this.archivePollResult({ ...poll, recordingId: session.id });
    }
    if (this.poll?.active === false) this.archivePollResult(this.poll);
    const donation = this.audience.donationPoll;
    if (donation && donation.recordingId === undefined) {
      const owner = legacyPollOwner(donation,[this.current,...this.sessions].filter(Boolean));
      donation.recordingId = owner?.id ?? null;
    }
    if (donation?.active === false) this.archivePollResult(donation);
    this.roundClocks?.register(this.poll);
    this.roundClocks?.register(this.recordingClock());
    if(this.current&&!this.current.chatCaptureMode)this.current.chatCaptureMode="live";
    if (this.current && this.journal) {
      const analysis = this.journal.state(this.current.id).analysis;
      this.current.telemetry = {
        chats: analysis.chats,
        donations: analysis.donations,
        participants: analysis.participants.size,
        viewerSamples:
          this.current.telemetry?.viewerSamples || analysis.viewers.length,
      };
      this.chatCount = analysis.chats;
    }
  }
  start(title, offsetSeconds = 0, now = Date.now(), options = {}) {
    if (this.current) throw new Error("이미 방송을 기록하고 있습니다.");
    if (
      !Number.isFinite(offsetSeconds) ||
      offsetSeconds < 0 ||
      offsetSeconds > 86400
    )
      throw new Error("시작 오프셋은 0~86400초여야 합니다.");
    this.journal?.ensureMetadata?.();
    this.current = {
      id: randomUUID(),
      title: String(title || "").trim().slice(0, 120) || "새 방송",
      startedAt: Number.isFinite(options.startedAt)
        ? Math.min(now, options.startedAt)
        : now - offsetSeconds * 1000,
      captureStartedAt: now,
      recordingMode: options.automatic ? "automatic" : "manual",
      ...(options.automatic && PLATFORM_IDS.includes(options.titlePlatform) ? {titlePlatform:options.titlePlatform} : {}),
      chatCaptureMode: ["live", "deferred", "replay"].includes(options.chatCaptureMode) ? options.chatCaptureMode : "live",
      replayAutoAnalyze: options.replayAutoAnalyze === true,
      schemaVersion: 2,
      sources: options.sources || [],
      telemetry: { chats: 0, donations: 0, participants: 0, viewerSamples: 0 },
      markers: [],
    };
    this.roundClocks?.register(this.recordingClock());
    this.recent.reset();
    this.captureRetries.clear();
    this.lastAuto = -Infinity;
    this.chatCount = 0;
    if (this.poll?.active)
      this.seen = new FifoSet([...this.seen].filter(key => !key.startsWith("record:")));
    else this.seen.clear();
    this.profiles.clear();
    this.revision++;
    return this.current;
  }
  mark(
    label = "하이라이트",
    kind = "manual",
    evidence = null,
    now = this.recordingNow(),
  ) {
    if (!this.current) throw new Error("먼저 방송 기록을 시작하세요.");
    const at = Math.max(0, now - this.current.startedAt);
    const marker = {
      id: randomUUID(),
      at,
      timecode: timecode(at),
      label: String(label ?? "").trim().slice(0, 300) || "하이라이트",
      kind,
      evidence,
    };
    this.current.markers.push(marker);
    this.revision++;
    return marker;
  }
  prepareStop(now=this.recordingNow()){
    const snapshot=structuredClone(this.persisted());stopRecording(snapshot,now);return snapshot;
  }
  stop(now = this.recordingNow()) {
    if (!this.current) throw new Error("진행 중인 방송이 없습니다.");
    this.journal?.flush(this.current);
    const result=stopRecording(this,now);
    this.recent.reset();
    this.revision++;
    return result;
  }
  canRecord(message){
    return !!this.current&&!(this.current.recordingMode==='automatic'&&this.current.excludedRecordingPlatforms?.includes(message.platform));
  }
  setRecordingExclusions(platforms){
    if(this.current?.recordingMode!=='automatic')return;
    const next=PLATFORM_IDS.filter(platform=>platforms.includes(platform));
    if(JSON.stringify(next)===JSON.stringify(this.current.excludedRecordingPlatforms||[]))return;
    if(next.length)this.current.excludedRecordingPlatforms=next;else delete this.current.excludedRecordingPlatforms;
    this.revision++;
  }
  capture(message, now, historical = false,roundTimes) {
    if (!this.canRecord(message) || !this.journal) return;
    this.journal.ensureMetadata?.();
    // Transport catch-up pages are still live-connection traffic. Replay imports
    // use the archive writer directly, never this gameplay capture path.
    if (this.current.chatCaptureMode === "replay" && message.platform !== "youtube") return;
    const kind = message.kind === "donation" ? "donation" : "chat";
    if (
      ![...PLATFORM_IDS, "demo"].includes(message.platform) ||
      typeof message.text !== "string" ||
      message.text.length > 10000
    )
      return;
    const timestamp = Number.isFinite(message.timestamp)
      ? message.timestamp
      : now;
    const raffle=this.audience.raffle,roundAt=roundTimes?.[raffle?.id];
    if (timestamp < this.current.startedAt || timestamp > Math.max(now,Number.isFinite(roundAt)?roundAt:now,roundTimes?.$source??now) + 120000) return;
    if (message.platform === "youtube") { this.current.youtubeRetentionStartedAt ??= now; this.current.youtubeLiveCaptured = true; }
    if (
      kind === "donation" &&
      (!Number.isSafeInteger(message.amountMicros) ||
        message.amountMicros <= 0 ||
        !/^[A-Z]{3,12}$/.test(message.currency || ""))
    )
      return;
    const userId =
      typeof message.userId === "string" &&
      message.userId &&
      message.userId !== "anonymous"
        ? message.userId
        : null;
    if (kind === "chat" && !userId) return;
    const key = message.id
      ? "record:" +
        message.platform +
        ":" +
        createHash("sha256")
          .update(kind + ":" + message.id)
          .digest("hex")
      : null;
    if (key && this.seen.has(key)){this.trackRecordedSource(message,timestamp);return;}
    const actorKey = userId
      ? participantKey(this.identitySalt, message.platform, userId)
      : null;
    this.current.telemetry ||= {
      chats: 0,
      donations: 0,
      participants: 0,
      viewerSamples: 0,
    };
    const events = []; let signature, cachedProfile, profileKey, known = true;
    if (actorKey) {
      const profile = profileOf(message, actorKey, timestamp);
      signature = JSON.stringify({ ...profile, observedAt: 0 });
      profileKey = this.current.id + ':' + actorKey;
      cachedProfile = this.profiles.get(profileKey);
      if (cachedProfile?.signature !== signature) {
        known = this.journal.handlesParticipantCounts ? true : this.journal
          .state(this.current.id)
          .analysis.participants.has(actorKey);
        events.push({ type: "participant", ...profile });
      }
    }
    events.push({
      id: key || randomUUID(),
      type: kind,
      platform: message.platform,
      participantKey: actorKey,
      displayName: actorKey ? (message.name || "").slice(0, 120) : "익명 후원",
      subscriber:
        typeof message.subscriber === "boolean" ? message.subscriber : null,
      roles: Array.isArray(message.roles)
        ? message.roles.filter((v) => typeof v === "string").slice(0, 12)
        : [],
      text: message.text,
      timestamp,
      receivedAt: now,
      ...(this.roundClocks?{recordingReceivedAt:this.recordingNow(now,roundTimes)}:{}),
      ...(kind==='chat'&&Number.isFinite(roundAt)?{raffleReceipt:{id:raffle.id,time:roundAt,timestamp:this.roundClocks?.sourceTime(timestamp,now,roundAt,raffle)??timestamp}}:{}),
      historical,
      sourceMessageId:
        typeof message.id === "string" ? message.id.slice(0, 1024) : null,
      ...(kind === "donation"
        ? {
            amountMicros: message.amountMicros,
            currency: message.currency,
            providerType: message.providerType || "donation",
          }
        : {}),
    });
    if (this.journal.appendBatch) this.journal.appendBatch(this.current, events);
    else for (const event of events) this.journal.append(this.current, event);
    this.trackRecordedSource(message,timestamp);
    if (actorKey && signature) {
      if (!known) this.current.telemetry.participants++;
      if (!cachedProfile || timestamp >= cachedProfile.timestamp)
        this.profiles.set(profileKey, { signature, timestamp });
      if(this.profiles.size>10000)this.profiles.evictOldest();
    }
    // Admission is atomic. Failed messages are eligible for redelivery/retry.
    if(key){this.seen.add(key);if(this.seen.size>25000)this.seen.evictOldest();}
    const retryId = kind+":"+message.platform+":"+(message.id || "");
    if(this.captureRetries.delete(retryId))this.current.captureGaps=Math.max(0,(this.current.captureGaps||0)-1);
    this.current.telemetry[kind === "chat" ? "chats" : "donations"]++;
    this.revision++;
    return events.at(-1).id;
  }
  trackRecordedSource(message,timestamp){
    if(typeof message.id!=='string'||!message.id||message.id.length>1024)return;
    const key=(message.kind==='donation'?'donation:':'chat:')+message.platform+':'+message.id;
    const source=this.previewSources.get(key)||{platform:message.platform};
    if(source.deleted)return;
    source.recordingId=this.current.id;source.timestamp=timestamp;
    this.previewSources.set(key,source);if(this.previewSources.size>25000)this.previewSources.evictOldest();
  }
  sampleViewers(infos, now = Date.now()) {
    if (!this.current || !this.journal) return;
    const excluded=new Set(this.current.recordingMode==='automatic'?this.current.excludedRecordingPlatforms||[]:[]);
    const expected = new Set((this.current.sources || []).map(source => source.platform).filter(platform=>!excluded.has(platform)));
    const observed = infos.filter(info => !excluded.has(info.platform)&&(info.live === true || expected.has(info.platform)));
    for (const platform of expected)
      if (!observed.some(info => info.platform === platform)) observed.push({ platform, live: null, viewers: null });
    if (observed.some(info => info.platform === "youtube")) this.current.youtubeRetentionStartedAt ??= now;
    const sources = observed.map((info) => ({
      platform: info.platform,
      count: info.live === false ? 0 : Number.isSafeInteger(info.viewers) && info.viewers >= 0 ? info.viewers : null,
      live: info.live,
      available: info.live === false || Number.isSafeInteger(info.viewers) && info.viewers >= 0,
    }));
    this.journal.append(this.current, {
      type: "viewers",
      timestamp: now,
      sources,
    });
    this.current.telemetry ||= {
      chats: 0,
      donations: 0,
      participants: 0,
      viewerSamples: 0,
    };
    this.current.telemetry.viewerSamples++;
    this.revision++;
  }
  attachSources(infos) {
    if (!this.current) return;
    const admitted=infos.filter(info=>this.canRecord(info));
    if (admitted.some(info => info.platform === "youtube" && info.live)) this.current.youtubeRetentionStartedAt ??= Date.now();
    const before = JSON.stringify(this.current.sources || []);
    const sourceKey=s=>s.key+":"+(s.broadcastId||s.startedAt||"");
    const byKey = new Map((this.current.sources || []).map((s) => [sourceKey(s), s]));
    for (const info of admitted.filter((info) => info.live && info.key))
      byKey.set(sourceKey(info), {
        key: info.key,
        platform: info.platform,
        channelId: info.channelId,
        name: info.name,
        broadcastId: info.broadcastId,
        startedAt: info.startedAt,
        title: info.title,
        startTimeQuality: info.startedAt ? "platform" : "detected",
      });
    this.current.sources = [...byKey.values()];
    let originChanged = false;
    if (this.current.recordingMode === "automatic") {
      const starts = this.current.sources.map(source => source.startedAt).filter(at => Number.isFinite(at) && at > 0);
      const earlier = Math.min(this.current.startedAt, ...starts);
      if (earlier < this.current.startedAt) {
        const shift = this.current.startedAt - earlier;
        this.current.startedAt = earlier;
        for (const marker of this.current.markers) {
          marker.at += shift;
          marker.timecode = timecode(marker.at);
          if (Number.isFinite(marker.evidence?.sourceAt)) marker.evidence.sourceAt += shift;
        }
        this.current.analysisComputedAt = null;
        this.current.analysisDeferred = true;
        originChanged = true;
      }
    }
    if (originChanged || before !== JSON.stringify(this.current.sources)) this.revision++;
  }
  roundTools(){return[this.poll,this.audience.raffle,this.audience.donationPoll];}
  recordingClock(session=this.current){return session?{id:session.id,openedAt:session.captureStartedAt??session.startedAt}:null;}
  clockTools(session=this.current){return[...this.roundTools(),this.recordingClock(session)];}
  recordingNow(wallAt=Date.now(),stamps){const clock=this.recordingClock();return clock&&this.roundClocks?this.roundClocks.at(clock,wallAt,Number.isFinite(stamps?.[clock.id])?stamps:undefined):wallAt;}
  roundNow(tool){return this.roundClocks?.now(tool)??Date.now();}
  roundStamp(wallAt=Date.now()){return this.roundClocks?.stamp(this.clockTools(),wallAt);}
  roundReceiptTime(tool,wallAt,stamps){return this.roundClocks?this.roundClocks.at(tool,wallAt,stamps):wallAt;}
  ingest(message, now = Date.now(), { historical = false, record = true, receiptSequence,roundTimes } = {}) {
    record=record&&this.canRecord(message);
    roundTimes??=this.roundStamp(now);
    const sourceKey=typeof message.id==='string'&&message.id&&message.id.length<=1024?(message.kind==='donation'?'donation:':'chat:')+message.platform+':'+message.id:null;
    let source=sourceKey?this.previewSources.get(sourceKey):null;
    if(source?.deleted)return;
    let eventId,captureFailed=false;
    try {
      if (record) eventId = this.capture(message, now, historical,roundTimes);
    } catch (error) {
      captureFailed=true;
      if (this.journal) this.journal.failure = error.message;
      if (this.current) {
        const retryId=(message.kind==="donation"?"donation":"chat")+":"+message.platform+":"+(message.id||"");
        if(!this.captureRetries.has(retryId))this.current.captureGaps=(this.current.captureGaps||0)+1;
        if(message.id&&this.captureRetries.size<20000)this.captureRetries.set(retryId,{message,now,historical,roundTimes});
        this.revision++;
      }
    }
    const futureLimit=Math.max(now,...Object.values(roundTimes||{}).filter(Number.isFinite))+120000;
    if (historical || Number.isFinite(message.timestamp) && message.timestamp > futureLimit) return;
    source||=sourceKey?this.previewSources.get(sourceKey):null;
    source||={platform:message.platform,recordingId:null,timestamp:Number.isFinite(message.timestamp)?message.timestamp:now};
    source.platform??=message.platform;
    if(eventId||captureFailed&&record&&this.current){source.recordingId=this.current.id;source.timestamp=Number.isFinite(message.timestamp)?message.timestamp:now;}
    if(sourceKey){this.previewSources.set(sourceKey,source);if(this.previewSources.size>25000)this.previewSources.evictOldest();}
    this.viewerChats.ingest(message, now,source);
    this.audience.ingest(message, now, { receiptSequence,source,roundTimes });
    if (message.kind === "donation") return;
    const { platform, userId, text, id, timestamp } = message;
    if (
      !userId ||
      typeof text !== "string" ||
      ![...PLATFORM_IDS, "demo"].includes(platform)
    )
      return;
    const sentAt = Number.isFinite(timestamp) ? timestamp : now;
    const voteNow=this.roundReceiptTime(this.poll,now,roundTimes),voteSentAt=this.roundClocks?this.roundClocks.sourceTime(sentAt,now,voteNow,this.poll):sentAt;
    const recordChat = record && this.current && sentAt >= this.current.startedAt;
    const voteDeadline=this.poll?.mode==='native'?this.poll.closingAt:this.poll?.endsAt;
    const acceptsVotes =
      this.poll?.active &&
      receivedBeforeClose(this.poll, voteNow, receiptSequence) &&
      Math.min(voteNow, voteSentAt) >= (this.poll.openedAt ?? 0) &&
      (!Number.isFinite(voteDeadline) || (voteNow < voteDeadline && voteSentAt < voteDeadline)) &&
      (platform === "chzzk" ||
        platform === "twitch" ||
        (this.poll.mode === "chat" && platform === "youtube") ||
        (this.poll.mode === "demo" && platform === "demo"));
    const rules = acceptsVotes && ballotRulesAt(this.poll, voteNow, platform);
    const index = rules ? ballotIndex(this.poll, rules, text) : -1;
    if (!recordChat && index < 0) return;
    if (id) {
      const key = `${platform}:${id}`;
      if (this.seen.has(key)) return;
      this.seen.add(key);
      if (this.seen.size > 20000) this.seen.evictOldest();
    }
    if (index >= 0) {
      const voter = `${platform}:${userId}`;
      if (recordSingleVote(this.poll.counts, this.voters, voter, index, voteSentAt, this.poll.votePolicy === "latest"))
        this.revision++;
    }
    if (!recordChat) return;
    this.chatCount++;
    if(this.current.chatCaptureMode&&this.current.chatCaptureMode!=="live")return;
    const receivedAt=this.recordingNow(now,roundTimes);
    this.recent.push(`${platform}:${userId}`, text, receivedAt, platform, eventId);
    if (receivedAt - this.lastAuto <= 45000) return;
    const stats=this.recent.stats(receivedAt, false),unique=stats.unique,ratio=stats.ratio;
    if (
      stats.messages >= 15 &&
      unique >= 5 &&
      ratio >= 2.5 &&
      receivedAt - this.lastAuto > 45000
    ) {
      const laughs = stats.laughs;
      const evidence = {
        sourceAt: sentAt - this.current.startedAt,
        messages: stats.messages,
        unique,
        ratio: +ratio.toFixed(1),
        laughs,
        ...this.recent.sampleReferences(receivedAt),
      };
      const marker=this.mark(
        laughs >= 4 ? "웃음·감탄 반응 급증" : "채팅 반응 급증",
        "auto",
        evidence,
        sentAt,
      );
      marker.detectedAt=receivedAt;
      this.lastAuto = receivedAt;
    }
  }
  preparePoll(
    question,
    options,
    mode = "chat",
    platforms = mode === "demo" ? ["demo"] : ["chzzk", "youtube"],
    chatPrefix = DEFAULT_VOTE_PREFIX,
    timerSeconds = null,
    now = Date.now(),
    resultsHidden = false,
  ) {
    if (this.poll?.active) throw new Error("진행 중인 투표를 먼저 종료하세요.");
    if (typeof resultsHidden !== "boolean") throw Error("투표 표시 설정을 확인하세요.");
    if (
      typeof question !== "string" ||
      !question.trim() ||
      question.length > 100 ||
      !Array.isArray(options) ||
      options.length < 2 ||
      options.length > 4 ||
      options.some((o) => !validChoiceLabel(o))
    )
      throw new Error(
        "질문은 100자 이하, 선택지는 2~4개, 각각 50자 이하로 입력하세요.",
      );
    if (new Set(options.map(normalizeChoiceLabel)).size !== options.length)
      throw new Error("선택지는 서로 달라야 합니다.");
    const allowed = mode === "demo" ? ["demo"] : PLATFORM_IDS;
    if (
      !["native", "chat", "demo"].includes(mode) ||
      !Array.isArray(platforms) ||
      !platforms.length ||
      new Set(platforms).size !== platforms.length ||
      platforms.some((platform) => !allowed.includes(platform)) ||
      (mode === "native" && !platforms.includes("youtube"))
    )
      throw new Error("투표에 사용할 플랫폼을 선택하세요.");
    if (mode === "native" && platforms.length === 1 && platforms[0] === "youtube") chatPrefix = "";
    else validateVotePrefix(chatPrefix);
    const endsAt = deadline(timerSeconds, now);
    return {
      id: randomUUID(),
      recordingId: this.current?.id ?? null,
      question: question.trim(),
      options: options.map(normalizeChoiceLabel),
      counts: options.map(() => 0),
      youtubeCounts: null,
      resultsHidden,
      active: true,
      mode,
      platforms: [...platforms],
      chatPrefix,
      votePolicy: "latest",
      openedAt: now,
      endsAt,
    };
  }
  createPoll(...args) {
    return this.activatePoll(this.preparePoll(...args));
  }
  activatePoll(poll) {
    if (this.poll?.active === false) this.archivePollResult(this.poll);
    this.poll = poll;
    this.roundClocks?.register(poll);
    this.voters.clear();
    this.revision++;
    return this.poll;
  }
  updatePoll(input, now = this.roundNow(this.poll)) {
    checkSession(this.poll, input, "투표");
    const p = this.poll;
    if(Number.isFinite(p.closeRequestedAt))throw Error('YouTube 투표 종료를 확인 중입니다.');
    if (p.mode === "native" && Array.isArray(input.platforms) && input.platforms.length === 1 && input.platforms[0] === "youtube")
      input = { ...input, chatPrefix: "" };
    const next = revisedChoices(p, input);
    const allowed = p.mode === "demo" ? ["demo"] : PLATFORM_IDS;
    if (!Array.isArray(input.platforms) || !input.platforms.length || new Set(input.platforms).size !== input.platforms.length ||
      input.platforms.some(platform => !allowed.includes(platform))) throw Error("투표 플랫폼을 확인하세요.");
    if (p.mode === "native" && (!input.platforms.includes("youtube") || next.question !== p.question ||
      next.options.length !== p.options.length || next.options.some((text,index) => text !== p.options[index] || input.optionIndices[index] !== index)))
      throw Error("YouTube 기본 투표의 질문·선택지는 진행 중에 수정할 수 없습니다. 채팅 투표를 사용하세요.");
    const endsAt = Object.hasOwn(input,"timerSeconds") ? deadline(input.timerSeconds,now) : p.endsAt;
    if (p.endsAt && now >= p.endsAt) throw Error("투표가 이미 종료됐습니다.");
    if (input.optionIndices.every((index, i) => index === i) &&
      settingsUnchanged(p, { question: next.question, options: next.options, platforms: input.platforms, chatPrefix: input.chatPrefix, endsAt })) return p;
    const voters = remapVoters(this.voters, next.mapping);
    this.poll = { ...p, question:next.question, options:next.options, counts:next.counts, chatPrefix:input.chatPrefix,
      ...revisedBallotRules(p,input,now),
      platforms:input.platforms.slice(), endsAt, settingsRevision:(p.settingsRevision || 0)+1,settingsChangedAt:now,
      dataPlatforms:dataPlatforms(p,input.platforms),settingsHistory:settingsHistory(p,now),...(Object.hasOwn(input,"timerSeconds")?{timerDurationSeconds:input.timerSeconds}:{}) };
    this.voters = voters;
    this.revision++;
    return this.poll;
  }
  updateYoutubePoll(message, now = Date.now()) {
    if (message?.id === this.poll?.youtubeId && this.youtubePollEvents.has(message.id)) {
      message = this.youtubePollEvents.get(message.id);
      this.youtubePollEvents.delete(message.id);
    }
    const details = message.snippet?.pollDetails;
    if (!details || !message.id) return;
    const metadata = details.metadata;
    // streamList puts status on pollDetails; REST responses can put it in metadata.
    const closed = (details.status ?? metadata?.status) === "closed";
    let poll = this.poll;
    if (poll?.youtubeId !== message.id) {
      if (!closed) return;
      const matches = row => row.youtubeId === message.id;
      poll = this.pollResults.find(matches) || this.current?.polls?.find(matches);
      if (!poll) {
        for (const session of this.sessions) {
          poll = session.polls?.find(matches);
          if (poll) break;
        }
      }
    }
    if (!poll) {
      if (closed) {
        this.youtubePollEvents.set(message.id, message);
        if (this.youtubePollEvents.size > 100) this.youtubePollEvents.delete(this.youtubePollEvents.keys().next().value);
      }
      return;
    }
    if (poll.youtubeTallyFinal === true) return;
    if(poll===this.poll)now=this.roundReceiptTime(poll,now);
    if (poll?.mode !== "native" || (poll.platforms && !poll.platforms.includes("youtube")) || (!closed && !poll.active)) return;
    const options = metadata?.options;
    if(!closed&&(poll.pendingYoutubeFinal||poll.youtubeClosed))return;
    const valid=Array.isArray(options)&&options.length===poll.options.length&&options.every(option=>/^\d+$/.test(option?.tally)&&Number.isSafeInteger(Number(option.tally)));
    if(closed){
      poll.pendingYoutubeFinal={counts:valid?options.map(option=>Number(option.tally)):null,unavailable:message.finalTallyUnavailable===true};this.revision++;
      if(poll===this.poll)this.endPoll(now);
      else this.commitArchivedPollFinal(poll,now);
      return;
    }
    if (valid) {
      poll.youtubeCounts = options.map((o) => Number(o.tally));
      this.revision++;
    }
  }
  setPollResultsHidden({id,kind,hidden}) {
    if(!['poll','donation'].includes(kind)||typeof id!=='string'||typeof hidden!=='boolean')throw Error('투표 표시 설정을 확인하세요.');
    const current=kind==='donation'?this.audience.donationPoll:this.poll;
    const poll=current?.id===id?current:this.pollResults.find(row=>row.id===id&&(row.mode==='donation'?'donation':'poll')===kind);
    if(!poll)throw Error('표시를 변경할 투표를 찾을 수 없습니다.');
    if((poll.resultsHidden===true)!==hidden){
      poll.resultsHidden=hidden;
      if(poll===this.audience.donationPoll)this.audience.changed();else this.revision++;
      if(!poll.active)this.archivePollResult(poll);
    }
    return publicPoll(poll);
  }
  endDemo(now=Date.now()) {
    let changed=false;
    if(this.poll?.active&&(this.poll.mode==='demo'||onlyDemo(this.poll.platforms))){this.endPoll(this.roundReceiptTime(this.poll,now));changed=true;}
    if(this.audience.raffle?.active&&onlyDemo(this.audience.raffle.config.platforms)){this.audience.stopRaffle(this.roundReceiptTime(this.audience.raffle,now));changed=true;}
    if(this.audience.donationPoll?.active&&onlyDemo(this.audience.donationPoll.platforms)){this.audience.stopDonation(this.roundReceiptTime(this.audience.donationPoll,now));changed=true;}
    return changed;
  }
  archivePollResult(poll) {
    archivePoll(this,poll);
  }
  listPollResults({ kind = "all", offset = 0, limit = 30, id, sessionId } = {}) {
    if (!["all", "poll", "donation"].includes(kind) || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      id !== undefined && typeof id !== "string" || sessionId !== undefined && typeof sessionId !== "string")
      throw Error("투표 결과 조회 범위를 확인하세요.");
    const rows = this.pollResults.filter(row => (kind === "all" || (row.mode === "donation" ? "donation" : "poll") === kind) &&
      (!id || row.id === id) && (!sessionId || row.recordingId === sessionId))
      .sort((a,b) => (b.closedAt ?? b.openedAt ?? 0) - (a.closedAt ?? a.openedAt ?? 0) || a.id.localeCompare(b.id));
    return { total: rows.length, items: rows.slice(offset, offset + limit).map(row => structuredClone(publicPoll(row))) };
  }
  endPoll(now = this.roundNow(this.poll)) {
    if (this.poll) {
      const snapshot=structuredClone(this.persisted());endPoll(snapshot,now);
      try{this.journal?.commitPollEnd?.(snapshot,this);}
      catch(error){this.poll.closingAt=snapshot.poll.closedAt;this.poll.closingSequence??=this.journal?.pollClosingSequence?.();this.revision++;throw error;}
      endPoll(this,now);
      this.revision++;
    }
  }
  commitArchivedPollFinal(poll,now=Date.now()){
    const next=finalizePoll(structuredClone(poll),now),snapshot=structuredClone(this.persisted());archivePoll(snapshot,next);
    this.journal?.commitPollEnd?.(snapshot,this);archivePoll(this,next);this.revision++;
  }
  hasPendingPollFinals(){return!!this.poll?.pendingYoutubeFinal||this.pollResults.some(poll=>poll.pendingYoutubeFinal);}
  retryPendingPollFinals(now=Date.now()){
    if(this.poll?.pendingYoutubeFinal)this.endPoll(now);
    for(const poll of [...this.pollResults])if(poll.pendingYoutubeFinal&&poll.id!==this.poll?.id)this.commitArchivedPollFinal(poll,now);
  }
  retryPendingPollFinals(now=Date.now()){
    if(this.poll?.pendingYoutubeFinal)this.endPoll(now);
    for(const poll of this.pollResults.slice())if(poll.id!==this.poll?.id&&poll.pendingYoutubeFinal)this.commitArchivedPollFinal(poll,now);
  }
  snapshot() {
    return {
      current: this.current,
      sessions: this.sessions,
      audience: this.audience.snapshot(),
      poll: publicPoll(this.poll),
      chatCount: this.chatCount,
      recentCount: this.recent.count(this.recordingNow()),
    };
  }
  purgeChatPreviews(deletions){
    const targets=new Map();
    for(const target of deletions){const list=targets.get(target.id)||[];list.push({dates:new Set(target.dates),timeZone:target.timeZone});targets.set(target.id,list);}
    const matches=source=>source&&targets.get(source.recordingId)?.some(target=>target.dates.has(dayKey(source.timestamp,target.timeZone)));
    for(const source of this.previewSources.values())if(matches(source))source.deleted=true;
    const removed=row=>{const source=previewSource(row);if(matches(source))source.deleted=true;return source?.deleted===true;};
    const viewer=this.viewerChats.purge(removed),winner=this.audience.purgeChats(removed);
    return viewer||winner;
  }
  purgePlatformPreviews(platform,{sessionIds=[],before=null}={}){
    const ids=new Set(sessionIds),matches=source=>source?.platform===platform&&(before==null||ids.has(source.recordingId)||source.timestamp<=before);
    const retained=new FifoCache();
    for(const [key,source]of this.previewSources){if(matches(source))source.deleted=true;else retained.set(key,source);}
    this.previewSources=retained;
    const removed=row=>{const source=previewSource(row);if(matches(source))source.deleted=true;return source?.deleted===true;};
    this.viewerChats.purge(removed);this.audience.purgeChats(removed);
    for(const [owner,channel]of this.viewerChats.channels)if(channel.participant.platform===platform&&(before==null||!channel.lastMessage&&!channel.messages.length))this.viewerChats.close(owner,channel.id);
    if(this.audience.raffle?.latestDraw?.winner.platform===platform&&(before==null||!this.audience.winnerChat?.lastMessage&&!this.audience.winnerChat?.messages.length)){
      this.audience.winnerChat=null;this.audience.winnerMessageIds.clear();this.audience.changed();
    }
  }
  applyCleanedState(saved){
    const next=new Engine(saved,{journal:this.journal,roundClocks:this.roundClocks});
    if(next.identitySalt!==this.identitySalt)throw Error('다른 설치의 기록 상태를 적용할 수 없습니다.');
    const previous=this.audience,audience=next.audience;
    // Rebind constructor callbacks to the stable engine that owns in-flight
    // viewer/speech requests. Runtime previews never enter persisted metadata.
    audience.recordingId=previous.recordingId;audience.donationComplete=previous.donationComplete;audience.beforeDonationEnd=previous.beforeDonationEnd;
    audience.openingChanged=key=>this.observeChatChange(key);
    audience.changed=()=>{audience.snapshotCache=null;this.revision++;};
    if(audience.raffle?.id===previous.raffle?.id){
      audience.lastChats=new Map([...previous.lastChats].filter(([key])=>audience.candidates.has(key)));
      if(previous.winnerChat&&previous.winnerChat.drawId===audience.raffle?.latestDraw?.id&&previous.raffle?.latestDraw?.winner.key===audience.raffle?.latestDraw?.winner.key){
        audience.winnerChat=previous.winnerChat;audience.winnerMessageIds=previous.winnerMessageIds;
      }
    }
    next.viewerChats=this.viewerChats;next.previewSources=this.previewSources;next.revision=this.revision+1;
    Object.assign(this,next);return this;
  }
  viewerParticipant(target){
    if(typeof target?.userId==='string')return this.audience.candidates.get(target.platform+':'+target.userId);
    if(typeof target?.participantKey==='string')return [...this.audience.candidates.values()].find(person=>person.platform===target.platform&&participantKey(this.identitySalt,person.platform,person.userId)===target.participantKey);
  }
  restoredChat(participant,event){
    const identity=typeof participant.userId==='string'?participantKey(this.identitySalt,participant.platform,participant.userId):participant.participantKey;
    if(!event||event.platform!==participant.platform||event.participantKey!==identity)return null;
    const key=typeof event.sourceMessageId==='string'&&event.sourceMessageId.length<=1024?'chat:'+event.platform+':'+event.sourceMessageId:null;
    const source=key&&this.previewSources.get(key)||{platform:event.platform,recordingId:event.sessionId,timestamp:event.timestamp};
    source.platform??=event.platform;
    if(source.deleted)return null;source.recordingId=event.sessionId;source.timestamp=event.timestamp;
    if(key){this.previewSources.set(key,source);if(this.previewSources.size>25000)this.previewSources.evictOldest();}
    const row=trackPreview({id:event.sourceMessageId?event.platform+':'+event.sourceMessageId:null,text:event.text,timestamp:event.timestamp,receivedAt:event.receivedAt,...(event.raffleId===this.audience.raffle?.id&&Number.isFinite(event.roundReceivedAt)?{roundReceivedAt:event.roundReceivedAt,roundTimestamp:event.roundTimestamp}:{})},source);
    const previous=this.audience.lastChats.get(participant.key);
    if(participant.key&&(!previous||chatOrder(row)>chatOrder(previous))){this.audience.lastChats.set(participant.key,row);this.audience.changed();}
    return row;
  }
  openViewerChat(owner, target, now = Date.now()) {
    const participant=this.viewerParticipant(target);
    return this.viewerChats.open(owner, participant ? { ...target, ...participant } : target, now,
      participant ? this.audience.lastChats.get(participant.key) : null);
  }
  persisted() {
    return {
      identitySalt: this.identitySalt,
      seen: [...this.seen].slice(-3000),
      current: this.current,
      sessions: this.sessions,
      poll: this.poll,
      pollResults: this.pollResults,
      voters: saveVoters(this.voters),
      audience: this.audience.persisted(),
    };
  }
  checkpoint(snapshot=this.persisted()) {
    return{...snapshot,[checkpointContext]:arguments.length?null:{owner:this.checkpointOwner,revision:this.revision-this.observationRevision,acknowledge:()=>this.observationChanges.clear()},[checkpointMarkers]:[this.current,...this.sessions].filter(Boolean).flatMap(session=>(session.markers||[]).filter(marker=>marker.kind==='manual').map(marker=>[session.id,marker.id])),youtubeChatPosition:youtubePosition(Object.hasOwn(snapshot,'youtubeChatPosition')?snapshot.youtubeChatPosition:this.youtubeChatPosition),liveChatOpenings:saveChatOpenings(this.audience,snapshot.audience?.raffle??null),...(this.roundClocks?{roundClocks:this.roundClocks.checkpoint([snapshot.poll,snapshot.audience?.raffle,snapshot.audience?.donationPoll,this.recordingClock(snapshot.current)])}:{})};
  }
  observeChatChange(key){this.revision++;this.observationRevision++;if(typeof key==='string')this.observationChanges.add(key);}
  retryCapture(limit = 256) {
    for(const row of [...this.captureRetries.values()].slice(0,limit)) {
      try { this.capture(row.message,row.now,row.historical,row.roundTimes); } catch { break; }
    }
  }
  summary(session = this.current || this.sessions[0]) {
    if (!session) throw new Error("내보낼 방송 기록이 없습니다.");
    const literal=value=>String(value??'').replace(/&/g,'&amp;').replace(/[\\`*_{}\[\]()#+\-.!|<>~]/g,'\\$&');
    const lines = [
      `# ${literal(session.title)}`,
      "",
      `방송 시작: ${new Date(session.startedAt).toISOString()}`,
      "",
      "채팅 반응 기반 편집 후보입니다. 영상 내용을 직접 판독한 결과가 아닙니다.",
      "",
    ];
    for (const m of session.markers) {
      lines.push(
        `- ${m.timecode} · ${literal(m.label)} (${m.kind === "manual" ? "수동" : "자동"})`,
      );
      if (m.evidence)
        lines.push(
          `  - 10초간 ${m.evidence.messages}개 채팅 / ${m.evidence.unique}명 / 평소 대비 ${m.evidence.ratio}배`,
          `  - 클립 시작 후보: ${timecode(m.at - 15000)}`,
        );
      if (m.evidence?.samples?.length)
        lines.push(`  - 반응 예시: ${m.evidence.samples.map(s => literal(s.replace(/[\r\n]/g, " "))).join(" / ")}`);
    }
    if (!session.markers.length) lines.push("기록된 마커가 없습니다.");
    return lines.join("\n");
  }
}
module.exports = { Engine, timecode };
