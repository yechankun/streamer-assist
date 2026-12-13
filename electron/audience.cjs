const { randomInt, randomUUID } = require("node:crypto");
const {trackPreview,chatReceipt,chatOrder}=require('./chat-preview-source.cjs');
const { validateVotePrefix } = require("./vote-input.cjs");
const {normalizeChoiceLabel,validChoiceLabel}=require('./choice-label.mjs');
const {raffleElapsed}=require('./raffle-time.mjs');
const {normalizeDemoAudience}=require('./demo-identity.cjs');
const {donationCurrencies:CURRENCIES,validDonationAmount}=require('./donation-amount.mjs');
const MAX_EVENTS = 50000;
const MAX_WINNER_MESSAGES = 50;
const info = require("./platform-info.json");
const { checkSession, revisedChoices, restoreVoters, saveVoters, remapVoters, recordSingleVote, receivedBeforeClose, dataPlatforms, settingsHistory, revisedBallotRules, ballotRulesAt, ballotIndex, publicPoll, settingsUnchanged } = require("./live-options.cjs");
const PLATFORM_IDS = [...Object.keys(info), "demo"];
function visibleParticipant({profileObservedAt,...participant}){return participant;}
function eligibilityRevision(current,settings){
  const a=current.config,b=settings.config;
  return(current.eligibilityRevision||0)+Number(a.subscribersOnly!==b.subscribersOnly||a.excludeWinners!==b.excludeWinners||a.platforms.length!==b.platforms.length||a.platforms.some(platform=>!b.platforms.includes(platform)));
}
function targets(platforms, allowEmpty = false) {
  if (
    !Array.isArray(platforms) ||
    (!allowEmpty && !platforms.length) ||
    new Set(platforms).size !== platforms.length ||
    platforms.some((p) => !PLATFORM_IDS.includes(p)) ||
    (platforms.includes("demo") && platforms.length !== 1)
  )
    throw new Error("사용할 방송 플랫폼을 선택하세요.");
  return [...platforms];
}
function deadline(seconds, now) {
  if (seconds === null || seconds === undefined) return null;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400)
    throw new Error("타이머는 1~86400초로 설정하세요.");
  return now + seconds * 1000;
}
function choices(question, options) {
  if (
    typeof question !== "string" ||
    !question.trim() ||
    question.length > 100 ||
    !Array.isArray(options) ||
    options.length < 2 ||
    options.length > 4 ||
    options.some((o) => !validChoiceLabel(o)) ||
    new Set(options.map(normalizeChoiceLabel)).size !== options.length
  )
    throw new Error("질문은 100자 이하, 서로 다른 선택지 2~4개를 입력하세요.");
}
function validMessage(message) {
  return (
    message &&
    PLATFORM_IDS.includes(message.platform) &&
    typeof message.userId === "string" &&
    !!message.userId &&
    message.userId.length <= 200 &&
    typeof message.text === "string" &&
    message.text.length <= 10000
  );
}
function fresh(message, openedAt, now, endsAt) {
  return (
    now >= openedAt &&
    (!endsAt || now < endsAt && (!Number.isFinite(message.timestamp) || message.timestamp < endsAt)) &&
    (!Number.isFinite(message.timestamp) || message.timestamp >= openedAt && message.timestamp <= now + 120000)
  );
}
function raffleSettings(input, allowEmpty = false) {
  const platforms = targets(input.platforms, allowEmpty);
  if (!["any", "keyword"].includes(input.entryMode) || typeof input.keyword !== "string" || input.keyword.length > 30 ||
    /[\u0000-\u001f\u007f\u200b\u2060\ufeff]/.test(input.keyword) || (input.entryMode === "keyword" && !input.keyword.trim()) ||
    typeof input.subscribersOnly !== "boolean" || typeof input.excludeWinners !== "boolean" ||
    typeof input.title !== "string" || input.title.length > 100) throw Error("참여 방식과 추첨 조건을 확인하세요.");
  return { title: input.title.trim() || "시청자 추첨", config: { platforms, entryMode: input.entryMode, keyword: input.keyword.trim().normalize("NFC"),
    subscribersOnly: input.subscribersOnly, excludeWinners: input.excludeWinners, timerSeconds: input.timerSeconds ?? null } };
}
class AudienceTools {
  constructor(saved = {}, changed = () => {}, { recordingId = () => null, donationComplete = () => {}, beforeDonationEnd = () => {}, openingChanged = () => {},roundClocks=null } = {}) {
    saved=normalizeDemoAudience(saved);
    this.recordingId = recordingId;
    this.donationComplete = donationComplete;
    this.beforeDonationEnd=beforeDonationEnd;
    this.openingChanged=openingChanged;
    this.roundClocks=roundClocks;
    this.snapshotCache = null;
    this.changed = () => { this.snapshotCache = null; changed(); };
    this.raffle = saved.raffle || null;
    this.candidates = new Map(
      (saved.raffle?.candidates || []).map((p) => [p.key, p]),
    );
    this.drawn = new Set(Array.isArray(saved.raffle?.excludedWinners) ? saved.raffle.excludedWinners : (saved.raffle?.draws || []).map((d) => d.winner.key));
    this.reel = saved.raffleReel?.id === this.raffle?.latestDraw?.id
      ? saved.raffleReel : null;
    this.donationPoll = saved.donationPoll || null;
    this.donationSeen = new Set(saved.donationSeen || []);
    this.donationVoters = restoreVoters(saved.donationVoterRules === 2 || !saved.donationPoll?.donation?.plural ? saved.donationVoters : []);
    this.rosterRows=[...this.candidates.values()]; this.rosterRevision=0;
    // Appends do not invalidate existing names. Filter changes have their
    // own eligibilityRevision and reset public pagination separately.
    this.rosterEditRevision=0;
    this.recentCandidates=this.rosterRows.slice(-100);
    this.eligibleTotal=this.eligible().length;
    // Live dialog streams never enter draw history. Engine separately restores
    // the encrypted latest unrecorded opening for the current raffle.
    this.lastChats = new Map();
    this.winnerChat = null;
    this.winnerMessageIds = new Set();
    this.roundClocks?.register(this.raffle);this.roundClocks?.register(this.donationPoll);
  }
  clockNow(round){return this.roundClocks?.now(round)??Date.now();}
  receiptTime(round,now,stamps){return this.roundClocks?this.roundClocks.at(round,now,stamps):now;}
  startRaffle(input, now = Date.now()) {
    if (this.raffle?.active) throw new Error("참여자 모집을 먼저 종료하세요.");
    if (this.raffle?.latestDraw?.endsAt > (this.roundClocks?this.clockNow(this.raffle):now))
      throw new Error("추첨이 끝난 뒤 다시 모집하세요.");
    // Replacing a completed round clears its winners. A stale window must never
    // replace another round, a new draw, or a roster reopened in the meantime.
    const previous = input.replacing, current = this.raffle;
    if (previous !== undefined && (previous === null ? !!current :
      !current || current.id !== previous.id || (current.settingsRevision || 0) !== previous.revision ||
      current.closedAt !== previous.closedAt || (current.latestDraw?.id ?? null) !== previous.drawId))
      throw Error("이전 모집이 변경됐습니다. 모집 현황을 확인한 뒤 다시 준비하세요.");
    const platforms = targets(input.platforms);
    if (
      !["any", "keyword"].includes(input.entryMode) ||
      typeof input.keyword !== "string" ||
      input.keyword.length > 30 ||
      /[\u0000-\u001f\u007f]/.test(input.keyword) ||
      (input.entryMode === "keyword" && !input.keyword.trim()) ||
      typeof input.subscribersOnly !== "boolean" ||
      typeof input.excludeWinners !== "boolean" ||
      typeof input.title !== "string" ||
      input.title.length > 100
    )
      throw new Error("참여 방식과 추첨 조건을 확인하세요.");
    const endsAt = deadline(input.timerSeconds, now);
    this.raffle = {
      id: randomUUID(),
      title: input.title.trim() || "시청자 추첨",
      active: true,
      openedAt: now,
      elapsedMs: 0,
      eligibilityRevision: 0,
      endsAt,
      config: {
        platforms,
        entryMode: input.entryMode,
        keyword: input.keyword.trim(),
        subscribersOnly: input.subscribersOnly,
        excludeWinners: input.excludeWinners,
        timerSeconds: input.timerSeconds ?? null,
      },
      draws: [],
      latestDraw: null,
    };
    this.clearRaffleRoster();
    this.roundClocks?.register(this.raffle);
    this.changed();
    return this.raffle;
  }
  resetRaffle(id, now = this.clockNow(this.raffle)) {
    if (!this.raffle || this.raffle.id !== id) throw Error("현재 모집 정보를 확인하세요.");
    if (this.raffle.active || this.raffle.latestDraw?.endsAt > now) throw Error("모집과 추첨이 끝난 뒤 초기화하세요.");
    this.raffle = null;
    this.clearRaffleRoster();
    this.changed();
  }
  clearRaffleRoster() {
    this.candidates.clear();
    this.rosterRows=[]; this.rosterRevision++; this.rosterEditRevision++;
    this.recentCandidates=[];this.eligibleTotal=0;
    this.drawn.clear();
    this.reel = null;
    this.lastChats.clear();
    this.winnerChat = null;
    this.winnerMessageIds.clear();
  }
  stopRaffle(now = this.clockNow(this.raffle)) {
    if (this.raffle?.active) {
      this.raffle.closedAt = Math.min(now, this.raffle.closingAt ?? now, this.raffle.endsAt ?? now);
      this.raffle.elapsedMs=raffleElapsed(this.raffle,this.raffle.closedAt);
      this.raffle.active = false;
      delete this.raffle.closingAt;
      delete this.raffle.closingSequence;
      this.changed();
    }
  }
  updateRaffle(input, now = this.clockNow(this.raffle)) {
    this.expire(now);
    checkSession(this.raffle, input, "모집");
    if (this.raffle.latestDraw?.endsAt > now) throw Error("추첨이 끝난 뒤 설정을 변경하세요.");
    const changedTimer = Object.hasOwn(input, "timerSeconds") && input.timerSeconds !== this.raffle.config.timerSeconds;
    const settings = raffleSettings({ ...input, timerSeconds: changedTimer ? input.timerSeconds : this.raffle.config.timerSeconds });
    const endsAt = changedTimer ? deadline(input.timerSeconds, now) : this.raffle.endsAt;
    if (settingsUnchanged(this.raffle, { ...settings, endsAt })) return this.raffle;
    this.raffle = { ...this.raffle, ...settings, eligibilityRevision:eligibilityRevision(this.raffle,settings), dataPlatforms:dataPlatforms(this.raffle,settings.config.platforms), endsAt, settingsRevision: (this.raffle.settingsRevision || 0) + 1, settingsChangedAt: now,settingsHistory:settingsHistory(this.raffle,now) };
    this.eligibleTotal = this.eligible().length;
    this.rosterRevision++;
    this.changed();
    return this.raffle;
  }
  configureRaffle(input, now = this.clockNow(this.raffle)) {
    this.expire(now);
    const current = this.raffle, changes = input?.changes;
    if (!current || input.id !== current.id) throw Error("현재 모집 정보를 확인하세요.");
    if (current.latestDraw?.endsAt > now) throw Error("추첨이 끝난 뒤 설정을 변경하세요.");
    const fields = ["title", "entryMode", "keyword", "subscribersOnly", "excludeWinners", "platforms", "timerSeconds"];
    if (!changes || typeof changes !== "object" || Array.isArray(changes) || !Object.keys(changes).length ||
      Object.keys(changes).some(key => !fields.includes(key))) throw Error("모집 설정을 확인하세요.");
    // Merge partial controls against the current state, so independent clicks
    // and other windows cannot overwrite each other's settings or roster.
    const keyword = changes.entryMode === "keyword" && !Object.hasOwn(changes, "keyword") && !current.config.keyword ? "!참여" : current.config.keyword;
    const settings = raffleSettings({ title: current.title, ...current.config, keyword, ...changes }, true);
    const hasTimer = Object.hasOwn(changes, "timerSeconds");
    if (hasTimer && Object.hasOwn(input, "expectedEndsAt") && input.expectedEndsAt !== current.endsAt)
      throw Error("모집 타이머가 변경됐습니다. 타이머를 다시 열어 주세요.");
    if (hasTimer && input.resume === true && current.active)
      throw Error("모집이 이미 진행 중입니다. 타이머를 다시 열어 주세요.");
    if (hasTimer && changes.timerSeconds !== null && !current.active && input.resume !== true)
      throw Error("모집이 종료됐습니다. 모집 재개 버튼을 눌러 주세요.");
    const resume = !current.active && hasTimer && changes.timerSeconds !== null && input.resume === true;
    const changedTimer = hasTimer && (changes.timerSeconds !== current.config.timerSeconds || resume);
    const endsAt = changedTimer ? deadline(changes.timerSeconds, now) : current.endsAt;
    if (!resume && settingsUnchanged(current, { ...settings, endsAt })) return current;
    this.raffle = { ...current, ...settings, endsAt, eligibilityRevision:eligibilityRevision(current,settings),
      ...(resume ? { active: true, resumedAt: now, elapsedMs:raffleElapsed(current,now), closedAt: undefined, reason: undefined } : {}),
      dataPlatforms: dataPlatforms(current, settings.config.platforms),
      settingsRevision: (current.settingsRevision || 0) + 1, settingsChangedAt: now, settingsHistory: settingsHistory(current, now) };
    this.eligibleTotal = this.eligible().length;
    this.rosterRevision++;
    this.changed();
    return this.raffle;
  }
  toggleRaffle(input, now = this.clockNow(this.raffle)) {
    if (!this.raffle || input?.id !== this.raffle.id) throw Error("현재 모집 정보를 확인하세요.");
    if(Object.hasOwn(input,'enabled')&&typeof input.enabled!=='boolean')throw Error('모집 조건을 확인하세요.');
    const config = this.raffle.config;
    let changes;
    if (input.field === "platforms" && PLATFORM_IDS.includes(input.platform)) {
      // Only the displayed targets participate in an explicit platform edit.
      // Keep the roster itself so reconnecting can select those viewers again.
      const visible=Object.hasOwn(input,'visiblePlatforms')?targets(input.visiblePlatforms,true):null;
      if(visible&&!visible.includes(input.platform))throw Error('모집 조건을 확인하세요.');
      const selected=visible?config.platforms.filter(platform=>visible.includes(platform)):config.platforms;
      const enabled=Object.hasOwn(input,'enabled')?input.enabled:!selected.includes(input.platform);
      changes = { platforms: enabled ? selected.includes(input.platform)?selected:[...selected,input.platform] : selected.filter(p => p !== input.platform) };
    }
    else if (["subscribersOnly", "excludeWinners"].includes(input.field)) changes = { [input.field]: Object.hasOwn(input,'enabled')?input.enabled:!config[input.field] };
    else throw Error("모집 조건을 확인하세요.");
    return this.configureRaffle({ id: input.id, changes }, now);
  }
  resumeRaffle(id, now = this.clockNow(this.raffle)) {
    if (!this.raffle || id !== this.raffle.id) throw Error("현재 모집 정보를 확인하세요.");
    if (this.raffle.latestDraw?.endsAt > now) throw Error("추첨이 끝난 뒤 다시 모집하세요.");
    if (this.raffle.active) return this.raffle;
    this.raffle = { ...this.raffle, active: true, resumedAt: now, elapsedMs:raffleElapsed(this.raffle,now), closedAt: undefined, reason: undefined,
      endsAt: deadline(this.raffle.config.timerSeconds, now) };
    this.changed();
    return this.raffle;
  }
  eligible() {
    if (!this.raffle) return [];
    return [...this.candidates.values()].filter(
      (p) =>
        this.raffle.config.platforms.includes(p.platform) &&
        (!this.raffle.config.subscribersOnly || p.subscriber) &&
        (!this.raffle.config.excludeWinners || !this.drawn.has(p.key)),
    );
  }
  isEligible(p){return!!this.raffle&&this.raffle.config.platforms.includes(p.platform)&&(!this.raffle.config.subscribersOnly||p.subscriber)&&(!this.raffle.config.excludeWinners||!this.drawn.has(p.key));}
  drawRaffle(reducedMotion = false, now = this.clockNow(this.raffle), draw = randomInt) {
    this.expire(now);
    if (typeof reducedMotion !== "boolean")
      throw new Error("추첨 표시 설정을 확인하세요.");
    if (this.raffle?.latestDraw?.endsAt > now)
      throw new Error("추첨이 진행 중입니다.");
    const eligible = this.eligible();
    if (!eligible.length) throw new Error("추첨 가능한 참여자가 없습니다.");
    const index = draw(eligible.length);
    if (!Number.isInteger(index) || index < 0 || index >= eligible.length)
      throw new Error("추첨 값을 생성하지 못했습니다.");
    // Only a successful draw closes recruitment, in the same state change as
    // freezing the eligible roster. Winner chat remains live after closing.
    if (this.raffle.active) this.stopRaffle(now);
    delete this.raffle.closingAt;
    delete this.raffle.closingSequence;
    const result = {
      id: randomUUID(),
      winner: { ...eligible[index] },
      participantCount: eligible.length,
      startedAt: now,
      endsAt: now + (reducedMotion ? 0 : 3000),
    };
    // One frozen roster for the latest draw, in playback order with the winner last.
    // Keep it out of draw history and frequent state broadcasts.
    this.reel = {
      id: result.id,
      participants: [...eligible.slice(index + 1), ...eligible.slice(0, index + 1)]
        .map((participant) => ({ ...participant })),
    };
    this.raffle.draws.push(result);
    this.raffle.latestDraw = result;
    this.raffle.pendingDrawId = result.id;
    this.openWinnerChat(result);
    this.drawn.add(result.winner.key);
    if (this.raffle.config.excludeWinners) {
      this.eligibleTotal--;
      this.rosterRevision++;
      this.raffle.eligibilityRevision=(this.raffle.eligibilityRevision||0)+1;
    }
    this.changed();
    return result;
  }
  getRaffleParticipants({ id, offset = 0, limit = 60 } = {}) {
    if (!this.raffle || id !== this.raffle.id) throw Error("현재 모집 명단을 확인하세요.");
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 120)
      throw Error("참여자 명단 범위를 확인하세요.");
    return { id, revision: this.rosterRevision, eligibilityRevision:this.raffle.eligibilityRevision||0, total: this.rosterRows.length, offset, participants: this.rosterRows.slice(offset, offset + limit).map(p => ({...visibleParticipant(p), eligible:this.isEligible(p)})) };
  }
  getRaffleReel(id) {
    if (typeof id !== "string" || id !== this.raffle?.latestDraw?.id)
      throw new Error("현재 추첨 정보를 확인하세요.");
    // Older saved results have no playback roster.
    return this.reel?.id === id ? this.reel.participants : [this.raffle.latestDraw.winner];
  }
  getRaffleReelWindow(id,{start,limit}={}) {
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(start+limit)||!Number.isInteger(limit)||limit<1||limit>1024)
      throw Error("추첨 표시 범위를 확인하세요.");
    const reel=this.getRaffleReel(id),total=reel.length;
    const rows=Array.from({length:Math.min(total,limit)},(_,offset)=>{
      const index=((start+offset)%total+total)%total;
      return{index,participant:{...reel[total-1-index]}};
    }).sort((a,b)=>a.index-b.index);
    return{total,rows};
  }
  releaseRaffleReel(now = this.clockNow(this.raffle)) {
    if (!this.reel || this.raffle?.latestDraw?.endsAt > now) return false;
    this.reel = null; this.changed(); return true;
  }
  openWinnerChat(draw,lastMessage=this.lastChats.get(draw.winner.key)||null) {
    this.winnerChat={drawId:draw.id,lastMessage,messages:[],messageCount:0};
    this.winnerMessageIds=new Set(lastMessage?.id?[lastMessage.id]:[]);
  }
  restoreWinnerChat(opening=null) {
    const draw=this.raffle?.latestDraw;
    if(!draw||this.raffle.pendingDrawId!==draw.id||this.winnerChat)return false;
    const recent=this.lastChats.get(draw.winner.key);
    this.openWinnerChat(draw,opening||(recent&&chatReceipt(recent)<=draw.startedAt?recent:null));this.changed();return true;
  }
  closeWinnerChat(id) {
    if (typeof id !== "string" || id !== this.raffle?.latestDraw?.id)
      throw new Error("현재 당첨 결과를 확인하세요.");
    if (this.winnerChat?.drawId !== id) return;
    if(this.raffle?.pendingDrawId===id)this.raffle.pendingDrawId=null;
    this.winnerChat = null;
    this.winnerMessageIds.clear();
    this.changed();
  }
  purgeChats(matches){
    let changed=false;
    for(const [key,row]of this.lastChats)if(matches(row)){this.lastChats.delete(key);changed=true;}
    const chat=this.winnerChat;
    if(chat){
      const lastMessage=chat.lastMessage&&matches(chat.lastMessage)?null:chat.lastMessage,messages=chat.messages.filter(row=>!matches(row));
      if(lastMessage!==chat.lastMessage||messages.length!==chat.messages.length){this.winnerChat={...chat,lastMessage,messages};changed=true;}
    }
    if(changed)this.changed();return changed;
  }
  winnerOpening(id,loading,message=null){
    const chat=this.winnerChat;if(chat?.drawId!==id)return false;
    const duplicate=message?.id&&chat.messages.some(row=>row.id===message.id),lastMessage=chat.lastMessage||(!duplicate?message:null);
    if(lastMessage?.id)this.winnerMessageIds.add(lastMessage.id);
    this.winnerChat={...chat,loading,lastMessage};this.changed();return true;
  }
  trackRaffleChat(message, identity, now, source=null,receivedAt=now,admission=message) {
    const r = this.raffle;
    if (!r || !fresh(admission, r.openedAt, now) || message.historical || message.replay || !message.text.trim()) return;
    const row = trackPreview({
      id: typeof message.id === "string" && message.id ? message.platform + ":" + message.id : null,
      text: message.text,
      timestamp: Number.isFinite(message.timestamp) && Math.abs(message.timestamp) <= 8640000000000000 ? message.timestamp : now,
      receivedAt,
      ...(this.roundClocks?{roundReceivedAt:now,roundTimestamp:Number.isFinite(admission.timestamp)?admission.timestamp:now}:{}),
    },source);
    if (this.candidates.has(identity)) {
      const previous = this.lastChats.get(identity);
      // A sender clock ahead of this PC must not outrank every later message.
      // Preserve the original display time and bound only the ordering key.
      if (!previous || chatOrder(row) >= chatOrder(previous)) {
        this.lastChats.set(identity, row);
        this.openingChanged(identity);
      }
    }
    const draw = r.latestDraw, detail = this.winnerChat;
    if (!draw || detail?.drawId !== draw.id || draw.winner.key !== identity
      || row.timestamp < draw.startedAt-300000 || (row.id && this.winnerMessageIds.has(row.id))) return;
    if (row.id) {
      this.winnerMessageIds.add(row.id);
      if (this.winnerMessageIds.size > 500) this.winnerMessageIds.delete(this.winnerMessageIds.values().next().value);
    }
    this.winnerChat = { ...detail, messages: [...detail.messages, row].slice(-MAX_WINNER_MESSAGES), messageCount: detail.messageCount + 1 };
    this.changed();
  }
  startDonation(input, now = Date.now()) {
    if (this.donationPoll?.active)
      throw new Error("진행 중인 도네 투표를 종료하세요.");
    const { resultsHidden = false } = input;
    if (typeof resultsHidden !== "boolean") throw Error("투표 표시 설정을 확인하세요.");
    choices(input.question, input.options);
    const platforms = targets(input.platforms);
    if (platforms.some((platform) => platform !== "demo" && !info[platform].donation))
      throw new Error("선택한 플랫폼의 도네 투표는 아직 지원하지 않습니다.");
    validateVotePrefix(input.chatPrefix);
    if (
      !CURRENCIES.includes(input.currency) ||
      !validDonationAmount(input.currency,input.minimumMicros) ||
      typeof input.plural !== "boolean" ||
      (platforms.includes("chzzk") && input.currency !== "KRW")
    )
      throw new Error(
        "투표 통화와 1표당 금액을 확인하세요. 치지직 치즈는 KRW로 집계합니다.",
      );
    const endsAt = deadline(input.timerSeconds, now);
    if (this.donationPoll?.active === false) this.donationComplete(this.donationPoll);
    this.donationPoll = {
      id: randomUUID(),
      recordingId: this.recordingId(),
      question: input.question.trim(),
      options: input.options.map(normalizeChoiceLabel),
      counts: input.options.map(() => 0),
      resultsHidden,
      active: true,
      mode: "donation",
      platforms,
      chatPrefix: input.chatPrefix,
      openedAt: now,
      endsAt,
      donation: {
        currency: input.currency,
        minimumMicros: input.minimumMicros,
        plural: input.plural,
      },
      acceptedEvents: 0,
      ignoredCurrency: 0,
    };
    this.donationSeen.clear();
    this.donationVoters.clear();
    this.roundClocks?.register(this.donationPoll);
    this.changed();
    return this.donationPoll;
  }
  stopDonation(now = this.clockNow(this.donationPoll)) {
    if (this.donationPoll?.active) {
      const candidate={...this.donationPoll,active:false,closedAt:Math.min(now,this.donationPoll.closingAt??now,this.donationPoll.endsAt??now)};
      delete candidate.closingAt;delete candidate.closingSequence;
      try{this.beforeDonationEnd(candidate);}catch(error){this.donationPoll.closingAt=candidate.closedAt;this.changed();throw error;}
      this.donationPoll.active = false;
      this.donationPoll.closedAt = Math.min(now, this.donationPoll.closingAt ?? now, this.donationPoll.endsAt ?? now);
      delete this.donationPoll.closingAt;
      delete this.donationPoll.closingSequence;
      this.donationComplete(this.donationPoll);
      this.changed();
    }
  }
  updateDonation(input, now = this.clockNow(this.donationPoll)) {
    this.expire(now);
    checkSession(this.donationPoll, input, "도네 투표");
    const p = this.donationPoll, next = revisedChoices(p, input);
    const platforms = targets(input.platforms);
    if (platforms.some(platform => platform !== "demo" && !info[platform].donation) || !CURRENCIES.includes(input.currency) ||
      !validDonationAmount(input.currency,input.minimumMicros) ||
      typeof input.plural !== "boolean" || (platforms.includes("chzzk") && input.currency !== "KRW"))
      throw Error("투표 통화와 후원 금액을 확인하세요. 치지직 치즈는 KRW로 집계합니다.");
    const endsAt = Object.hasOwn(input,"timerSeconds") ? deadline(input.timerSeconds,now) : p.endsAt;
    const donation = { currency: input.currency, minimumMicros: input.minimumMicros, plural: input.plural };
    if (input.optionIndices.every((index, i) => index === i) &&
      settingsUnchanged(p, { question: next.question, options: next.options, platforms, chatPrefix: input.chatPrefix, donation, endsAt })) return p;
    const voters = remapVoters(this.donationVoters, next.mapping);
    this.donationPoll = { ...p, question:next.question, options:next.options, counts:next.counts, platforms, chatPrefix:input.chatPrefix,
      ...revisedBallotRules(p,input,now),
      donation, endsAt,
      dataPlatforms:dataPlatforms(p,platforms),settingsRevision:(p.settingsRevision || 0)+1,settingsChangedAt:now,settingsHistory:settingsHistory(p,now),...(Object.hasOwn(input,"timerSeconds")?{timerDurationSeconds:input.timerSeconds}:{}) };
    this.donationVoters = voters;
    this.changed();
    return this.donationPoll;
  }
  expire(now = Date.now(),roundTimes) {
    const raffleNow=this.roundClocks?(roundTimes?this.receiptTime(this.raffle,now,roundTimes):this.clockNow(this.raffle)):now;
    const donationNow=this.roundClocks?(roundTimes?this.receiptTime(this.donationPoll,now,roundTimes):this.clockNow(this.donationPoll)):now;
    if (this.raffle?.active && this.raffle.endsAt && raffleNow >= this.raffle.endsAt)
      this.stopRaffle(this.raffle.endsAt);
    if (
      this.donationPoll?.active &&
      this.donationPoll.endsAt &&
      donationNow >= this.donationPoll.endsAt
    )
      this.stopDonation(this.donationPoll.endsAt);
  }
  observeRaffleIdentity(message, identity, now) {
    const old = this.candidates.get(identity), r = this.raffle;
    if (!old || !r || !fresh(message, r.openedAt, now) || message.historical || message.replay) return;
    const observedAt = Number.isFinite(message.timestamp) ? Math.min(message.timestamp, now) : now;
    if (observedAt < Math.min(old.profileObservedAt ?? -Infinity, now)) return;
    const name = (typeof message.name === "string" && message.name.trim() ? message.name.trim() : old.name || "시청자 " + message.userId.slice(0, 6)).slice(0, 120);
    const eligible = this.isEligible(old), subscriber = typeof message.subscriber === "boolean" ? message.subscriber : old.subscriber;
    const newer = observedAt !== old.profileObservedAt;
    old.profileObservedAt = observedAt;
    if (old.name !== name || old.subscriber !== subscriber) {
      old.name = name;
      old.subscriber = subscriber;
      this.rosterRevision++;
      this.rosterEditRevision++;
      const change=Number(this.isEligible(old))-Number(eligible);
      this.eligibleTotal += change;
      if(change)this.raffle.eligibilityRevision=(this.raffle.eligibilityRevision||0)+1;
      this.changed();
    // Persist identity ordering without rebuilding the unchanged visible roster.
    } else if (newer) this.openingChanged(identity);
  }
  ingest(message, receivedAt = Date.now(), { receiptSequence,source,roundTimes } = {}) {
    roundTimes??=this.roundClocks?.stamp([this.raffle,this.donationPoll],receivedAt);
    this.expire(receivedAt,roundTimes);
    if (!validMessage(message)) return;
    const original=message,tool=message.kind==='donation'?this.donationPoll:this.raffle,now=this.receiptTime(tool,receivedAt,roundTimes);
    const timestamp=this.roundClocks?.sourceTime(message.timestamp,receivedAt,now,tool)??message.timestamp;
    if(timestamp!==message.timestamp)message={...message,timestamp};
    const identity = message.platform + ":" + message.userId;
    if (message.kind === "donation") {
      const raffleNow = this.receiptTime(this.raffle, receivedAt, roundTimes);
      const raffleTimestamp = this.roundClocks?.sourceTime(original.timestamp, receivedAt, raffleNow, this.raffle) ?? original.timestamp;
      // A paid message can refresh an existing profile, but cannot recruit an entrant
      // or replace the entrant's last ordinary chat.
      this.observeRaffleIdentity({ ...original, timestamp: raffleTimestamp }, identity, raffleNow);
    }
    if (message.kind !== "donation") {
      this.trackRaffleChat(original, identity, now,source,receivedAt,message);
      const r = this.raffle;
      if (
        !r || !fresh(message, r.openedAt, now) || message.historical || message.replay ||
        !message.text.trim()
      )
        return;
      const old = this.candidates.get(identity);
      // Closing recruitment or changing its target platforms blocks new entries,
      // while current identity/subscriber observations still update the roster.
      if (!old && (!r.active || !receivedBeforeClose(r, now, receiptSequence) ||
        !r.config.platforms.includes(message.platform) || !fresh(message, r.resumedAt ?? r.openedAt, now, r.endsAt))) return;
      const keyword = r.config.keyword.normalize("NFC"), text = message.text.normalize("NFC");
      if (
        !old && r.config.entryMode === "keyword" &&
        text !== keyword &&
        !(text.startsWith(keyword) && /^\s/u.test(text.slice(keyword.length)))
      )
        return;
      if (r.config.subscribersOnly && message.subscriber !== true && !old) return;
      if (old) {
        this.observeRaffleIdentity(message, identity, now);
        return;
      }
      const observedAt = Number.isFinite(message.timestamp) ? Math.min(message.timestamp, now) : now;
      const name = (
        typeof message.name === "string" && message.name.trim()
          ? message.name.trim()
          : old?.name || "시청자 " + message.userId.slice(0, 6)
      ).slice(0, 120);
      const candidate={
        key: identity,
        profileObservedAt: observedAt,
        platform: message.platform,
        userId: message.userId,
        name,
        subscriber: message.subscriber === true,
      };this.candidates.set(identity,candidate);this.rosterRows.push(candidate);this.rosterRevision++;this.recentCandidates.push(candidate);if(this.recentCandidates.length>100)this.recentCandidates.shift();if(this.isEligible(candidate))this.eligibleTotal++;
      this.trackRaffleChat(original, identity, now,source,receivedAt,message);
      this.changed();
      return;
    }
    const p = this.donationPoll;
    if (
      !p?.active ||
      !receivedBeforeClose(p, now, receiptSequence) ||
      !fresh(message, p.openedAt, now, p.endsAt) ||
      typeof message.id !== "string" ||
      !message.id ||
      message.id.length > 1000 ||
      !Number.isSafeInteger(message.amountMicros) ||
      message.amountMicros <= 0
    )
      return;
    const sentAt = Number.isFinite(message.timestamp) ? message.timestamp : now;
    const rules = ballotRulesAt(p, now, message.platform);
    if (!rules) return;
    const eventKey = message.platform + ":" + message.id;
    if (this.donationSeen.has(eventKey)) return;
    this.donationSeen.add(eventKey);
    this.changed();
    const { currency, minimumMicros, plural } = rules.donation;
    const index = ballotIndex(p, rules, message.text);
    if (index < 0) return;
    if (message.currency !== currency) {
      p.ignoredCurrency++;
      return;
    }
    if (message.amountMicros < minimumMicros) return;
    const votes = plural
      ? Number(BigInt(message.amountMicros) / BigInt(minimumMicros))
      : 1;
    const previous = plural ? undefined : this.donationVoters.get(identity);
    const addsVotes = !previous || (previous.index !== index && sentAt >= (previous.sentAt ?? -Infinity));
    if (addsVotes && p.counts[index] + votes > 1e9) {
      p.reason = "선택지의 집계 한도에 도달하여 투표를 종료했습니다.";
      this.stopDonation(now);
      return;
    }
    if (plural) p.counts[index] += votes;
    else recordSingleVote(p.counts, this.donationVoters, identity, index, sentAt);
    p.acceptedEvents++;
    this.changed();
  }
  snapshot() {
    if (this.snapshotCache) return this.snapshotCache;
    return this.snapshotCache = {
      raffle: this.raffle
        ? {
            ...publicPoll(this.raffle),
            candidates: this.recentCandidates.map(p => ({...visibleParticipant(p), eligible:this.isEligible(p)})),
            candidateCount: this.candidates.size,
            rosterRevision: this.rosterRevision,
            rosterEditRevision: this.rosterEditRevision,
            eligibleCount: this.eligibleTotal,
            draws: this.raffle.draws.slice(-30),
            winnerChat: this.winnerChat,
          }
        : null,
      donationPoll: publicPoll(this.donationPoll),
    };
  }
  persisted() {
    return {
      raffle: this.raffle
        ? { ...this.raffle, candidates: [...this.candidates.values()], excludedWinners:[...this.drawn] }
        : null,
      raffleReel: this.reel,
      donationPoll: this.donationPoll,
      donationSeen: [...this.donationSeen],
      donationVoters: saveVoters(this.donationVoters),
      donationVoterRules: 2,
    };
  }
}
module.exports = { AudienceTools, CURRENCIES, deadline };
