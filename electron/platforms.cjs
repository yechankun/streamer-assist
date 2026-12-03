const { PublicChat } = require("./chzzk.cjs");
const { voteCommand } = require("./vote-input.cjs");
const info = require("./platform-info.json");
const { platformNames } = require('./participation-platforms.cjs');
const {fitChatGuide}=require('./chat-guide.cjs');
const {retryAfterDelay}=require('./retry-after.cjs');
const {youtubePosition,boundYoutubePosition}=require('./youtube-position.cjs');
const { TwitchChat } = require("./twitch.cjs");
const { PlatformWorker } = require("./platform-worker.cjs");
const PLATFORM_IDS = Object.keys(info);
const disconnected = () => Object.fromEntries(PLATFORM_IDS.map((p) => [p, "미연결"]));
function pollAnnouncement(poll) {
  const youtubeOnly =
    poll.mode === "native" &&
    !poll.platforms?.some((platform) => platform !== "youtube") &&
    poll.platforms?.includes("youtube");
  const prefix = poll.chatPrefix ?? "";
  const targets = platformNames((poll.platforms || []).filter(platform => poll.mode !== 'native' || platform !== 'youtube'));
  const choices = poll.options.map(
    (option, index) =>
      (youtubeOnly ? String(index + 1) : voteCommand(prefix, index + 1)) +
      ": " +
      option,
  );
  const full = (
    "[투표] " +
    poll.question +
    " | " +
    choices.join(" / ") +
    (youtubeOnly
      ? " | YouTube 실시간 투표에서 선택하세요 · 1인 1표 · 선택 변경 불가"
      : " | " +
        (targets ? targets + " 채팅에서 " : "") +
        poll.options
          .map((_, index) => voteCommand(prefix, index + 1))
          .join(" / ") +
        (prefix===""?" 중 번호만 입력 · 1인 1표":"를 메시지 앞에 입력 · 1인 1표") +
        (poll.votePolicy === "latest" ? " · 다시 입력하면 선택 변경" : "") +
        (poll.mode === "native" && poll.platforms?.includes("youtube") ? " · YouTube 실시간 투표에서 선택 · 선택 변경 불가" : ""))
  );
  const commands=poll.options.map((_,index)=>youtubeOnly?String(index+1):voteCommand(prefix,index+1));
  const tail=youtubeOnly?'YouTube 실시간 투표에서 선택 · 1인 1표 · 선택 변경 불가':
    (targets?targets+' ':'')+'채팅'+(prefix===''?'에 번호만 입력':' 앞에 명령 입력')+' · 1인 1표'+
    (poll.votePolicy==='latest'?' · 재입력 시 선택 변경':'')+
    (poll.mode==='native'&&poll.platforms?.includes('youtube')?' · YouTube 실시간 투표에서 선택 · 선택 변경 불가':'');
  return fitChatGuide(poll,full,{label:'투표',commands,tail});
}
async function request(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const error = new Error(
      `플랫폼 API 오류 (${response.status}). 계정 권한·방송 상태를 확인하거나 다시 연결하세요.`,
    );
    error.status = response.status;
    error.retryAfterMs = retryAfterDelay(response.headers);
    let body;try { body = await response.json?.(); } catch {}
    const reason = (Array.isArray(body?.error?.errors) ? body.error.errors : []).find(row => ["liveChatEnded","liveChatDisabled"].includes(row?.reason))?.reason;
    if (reason) error.reason = reason;
    throw error;
  }
  return response.status === 204 ? {} : response.json();
}
function youtubeMessage(message) {
  const snippet = message.snippet;
  const author = message.authorDetails;
  if (!author?.channelId || !snippet || !message.id) return null;
  const base = {
    platform: "youtube",
    id: message.id,
    userId: author.channelId,
    name:
      typeof author.displayName === "string"
        ? author.displayName.slice(0, 120)
        : undefined,
    subscriber: author.isChatSponsor === true,
    roles: [author.isChatOwner && "broadcaster", author.isChatModerator && "moderator", author.isVerified && "verified"].filter(Boolean),
    timestamp: Date.parse(snippet.publishedAt),
  };
  if (!Number.isFinite(base.timestamp)) return null;
  if (snippet.type === "textMessageEvent") {
    const text = snippet.textMessageDetails?.messageText;
    return typeof text === "string" ? { ...base, text } : null;
  }
  if (snippet.type === "memberMilestoneChatEvent") {
    const text = snippet.memberMilestoneChatDetails?.userComment;
    // Only the member's authored comment is chat. Generated membership notices
    // and milestones without a comment must not become votes or raffle entries.
    return typeof text === "string" && text.trim() ? { ...base, text } : null;
  }
  if (!["superChatEvent","superStickerEvent"].includes(snippet.type)) return null;
  const sticker = snippet.type === "superStickerEvent";
  const details = sticker ? snippet.superStickerDetails : snippet.superChatDetails;
  const amountMicros = /^\d+$/.test(String(details?.amountMicros))
    ? Number(details.amountMicros)
    : NaN;
  if (
    !Number.isSafeInteger(amountMicros) ||
    amountMicros <= 0 ||
    !/^[A-Z]{3}$/.test(details.currency) ||
    (!sticker && details.userComment != null && typeof details.userComment !== "string")
  )
    return null;
  return {
    ...base,
    kind: "donation",
    text: sticker ? (details.superStickerMetadata?.altText || "Super Sticker") : (details.userComment ?? ""),
    providerType: sticker ? "super-sticker" : "super-chat",
    currency: details.currency,
    amountMicros,
  };
}
class Platforms {
  receive(message, options) {
    if(this.ingress)this.ingress.push(message,Date.now(),options);else this.engine.ingest(message, Date.now(), options);
    // Wake app-owned persistence even with no timeline and no visible windows.
    this.notify();
  }
  constructor(engine, notify, auth = null, {youtubeStreamFactory,commitPage,ingress,onBroadcast} = {}) {
    this.engine = engine;
    this.notify = notify;
    this.status = disconnected();
    this.live = Object.fromEntries(PLATFORM_IDS.map((p) => [p, false]));
    this.generation = 0;
    this.auth = auth;
    this.ingress=ingress;
    this.onBroadcast=onBroadcast;
    this.youtubeStreamFactory=youtubeStreamFactory;this.commitPage=commitPage;this.youtubePageToken=null;this.youtubeFailures=0;this.youtubeOpenedAt=null;this.youtubeSuspendedPosition=null;
    this.workers = Object.fromEntries(PLATFORM_IDS.map(platform => [platform, new PlatformWorker(platform)]));
    this.checkYoutubePositionOwner();
  }
  clearYoutubePosition(){if(this.engine.youtubeChatPosition){this.engine.youtubeChatPosition=null;this.engine.revision++;}}
  checkYoutubePositionOwner(){
    if(!this.auth?.vault)return;
    const account=this.auth.vault.accounts.youtube;
    if(!account||account.paused||this.auth.hasYoutubeConsent?.()===false||this.engine.youtubeChatPosition?.channelId!==account.channelId)this.clearYoutubePosition();
  }
  committedYoutubePosition(data,liveChatId,openedAt){return data.offlineAt?null:youtubePosition({version:1,channelId:this.auth?.vault?.accounts?.youtube?.channelId,liveChatId,pageToken:data.nextPageToken||this.youtubePageToken||null,openedAt,committedAt:Date.now()});}
  resetYoutubePageToken(){
    this.youtubePageToken=null;
    if(this.engine.youtubeChatPosition?.pageToken){this.engine.youtubeChatPosition={...this.engine.youtubeChatPosition,pageToken:null};this.engine.revision++;}
  }
  async drain(){await this.ingress?.drain();}
  async updateYoutubePoll(message, current = () => true) {
    const details = message?.snippet?.pollDetails;
    if (!details) return;
    if ((details.status ?? details.metadata?.status) === "closed") await this.drain();
    if (current()) this.engine.updateYoutubePoll(message);
  }
  get chat() { return this.workers.chzzk.transport; }
  set chat(value) { this.workers.chzzk.transport = value; }
  get twitchChat() { return this.workers.twitch.transport; }
  set twitchChat(value) { this.workers.twitch.transport = value; }
  get timer() { return this.workers.youtube.timer; }
  set timer(value) { this.workers.youtube.timer = value; }
  setBroadcastReader(reader) { this.broadcastReader = reader; }
  readBroadcast(channel, now = Date.now(), maxAgeMs = 0) {
    const worker = this.workers[channel.platform];
    if (!worker || !this.broadcastReader) throw new Error("방송 수집기가 준비되지 않았습니다.");
    return worker.readBroadcast(channel, now, this.broadcastReader, maxAgeMs);
  }
  connectionKey(config) {
    return JSON.stringify([config?.chzzkChannelId || "", config?.youtube ? config.liveChatId || "" : "", config?.twitch ? config.twitchUserId || "" : "",config?.youtubeChatSuspended===true]);
  }
  async ensureConnected(config) {
    const key = this.connectionKey(config);
    if (this.connectionTask?.key === key) return this.connectionTask.promise;
    const targets = [config.chzzkChannelId && "chzzk", config.youtube && config.liveChatId && "youtube", config.twitch && config.twitchUserId && "twitch"].filter(Boolean);
    const chzzkAvailable = !config.chzzkChannelId || (this.chat && !this.chat.closed);
    if (this.config&&this.connectionKey(this.config) === key && chzzkAvailable && (targets.length||config.youtubeChatSuspended) && targets.every(platform => this.status[platform] === "연결됨")) return;
    return this.connect(config, false);
  }
  async api(platform, url, options = {}) {
    const token = await this.auth.getAccess(platform);
    try {
      return await request(url, token, options);
    } catch (error) {
      if (error.status !== 401 || !this.auth) throw error;
      return request(url, await this.auth.getAccess(platform, true), options);
    }
  }
  disconnect({preserveYoutubePosition=false}={}) {
    if(!preserveYoutubePosition)this.clearYoutubePosition();
    this.generation++;
    for (const worker of Object.values(this.workers)) worker.disconnectChat();
    this.connectionTask = null;
    this.youtubePageToken = null;
    this.youtubeOpenedAt = null;
    this.youtubeSuspendedPosition=null;
    this.youtubeFailures = 0;
    this.config = null;
    this.status = disconnected();
    this.live = Object.fromEntries(PLATFORM_IDS.map((p) => [p, false]));
    this.notify();
  }
  disconnectPlatform(platform, {preserveYoutubePosition=false}={}) {
    const worker = this.workers[platform];
    if (!worker) throw new Error("지원하지 않는 플랫폼입니다.");
    this.generation++;
    this.connectionTask = null;
    worker.disconnectChat();
    worker.broadcastRevision++;
    worker.broadcast = null;
    if (this.config) {
      this.config = { ...this.config };
      if (platform === "chzzk") this.config.chzzkChannelId = "";
      else if (platform === "youtube") Object.assign(this.config, { youtube: false, liveChatId: "" });
      else Object.assign(this.config, { twitch: false, twitchUserId: "" });
    }
    if (platform === "youtube") { this.youtubePageToken = null; this.youtubeFailures = 0; this.youtubeOpenedAt = null;this.youtubeSuspendedPosition=null;if(!preserveYoutubePosition)this.clearYoutubePosition(); }
    this.status[platform] = "미연결";
    this.live[platform] = false;
    this.notify();
  }
  targetKey(platform, config) {
    if (platform === "chzzk") return config?.chzzkChannelId || "";
    if (platform === "youtube") return config?.youtube ? config.liveChatId || "" : "";
    return config?.twitch ? config.twitchUserId || "" : "";
  }
  healthyChat(platform) {
    const worker = this.workers[platform];
    if (platform === "chzzk") return !!this.chat && !this.chat.closed;
    if (platform === "twitch") return this.twitchChat?.active === true || this.status.twitch === "연결됨";
    return this.status.youtube === "연결됨" || !!worker.timer;
  }
  async connect(config, force = true) {
    this.checkYoutubePositionOwner();
    const key = this.connectionKey(config);
    if (this.connectionTask?.key === key) return this.connectionTask.promise;
    const previous = this.config;
    if(config.youtubeChatSuspended&&previous?.youtube&&previous.liveChatId)
      this.youtubeSuspendedPosition={liveChatId:previous.liveChatId,pageToken:this.youtubePageToken,openedAt:this.youtubeOpenedAt};
    this.config = { ...config };
    const generation = ++this.generation;
    const tasks = [];
    for (const platform of PLATFORM_IDS) {
      const worker = this.workers[platform], target = this.targetKey(platform, config);
      if (!force && target && worker.chatKey === target && (worker.chatTask || this.healthyChat(platform))) {
        if (worker.chatTask) tasks.push(worker.chatTask.promise);
        continue;
      }
      const sameYoutube=platform==='youtube'&&target&&this.targetKey(platform,previous)===target;
      const durable=platform==='youtube'&&target?boundYoutubePosition(this.engine.youtubeChatPosition,this.auth?.vault?.accounts?.youtube?.channelId,target):null;
      if(platform==='youtube'&&target&&this.engine.youtubeChatPosition&&!durable)this.clearYoutubePosition();
      const suspended=platform==='youtube'&&target&&this.youtubeSuspendedPosition?.liveChatId===target?this.youtubeSuspendedPosition:durable;
      const resume = sameYoutube?this.youtubePageToken:suspended?.pageToken??null;
      const openedAt=sameYoutube?this.youtubeOpenedAt:suspended?.openedAt;
      worker.disconnectChat();
      worker.chatKey = target;
      this.live[platform] = false;
      if (platform === "youtube") {
        this.youtubePageToken = resume; this.youtubeFailures = 0;
        this.youtubeOpenedAt = target ? openedAt??Date.now() : null;
        if(!config.youtubeChatSuspended)this.youtubeSuspendedPosition=null;
      }
      if (!target) {
        this.status[platform] = config[platform + "Status"] || "미연결";
        continue;
      }
      this.status[platform] = "연결 중";
      const chatGeneration = worker.chatGeneration;
      let ready;
      try {
        ready = platform === "chzzk" ? this.chzzkConnect(chatGeneration) : platform === "twitch" ? this.twitchConnect(chatGeneration) :
          this.youtubeStreamFactory ? new Promise((resolve, reject) => this.youtubeStreamLoop(chatGeneration, resume, resolve).then(resolve, reject)) : this.youtubeLoop(chatGeneration, resume);
      } catch (error) { ready = Promise.reject(error); }
      const task = { key: target, promise: null };
      task.promise = Promise.resolve(ready).catch(error => {
        if (chatGeneration === worker.chatGeneration) this.status[platform] = error.message;
      }).finally(() => { if (worker.chatTask === task) worker.chatTask = null; });
      worker.chatTask = task;
      tasks.push(task.promise);
    }
    if (!PLATFORM_IDS.some(platform => this.targetKey(platform, config))&&!config.youtubeChatSuspended)
      throw new Error("계정을 먼저 연결하고 방송을 시작하세요.");
    const connection = { key, promise: null };
    connection.promise = Promise.allSettled(tasks).then(() => {
      if (generation !== this.generation) return;
      this.notify();
    }).finally(() => { if (this.connectionTask === connection) this.connectionTask = null; });
    this.connectionTask = connection;
    await connection.promise;
  }
  async youtubeLoop(generation, pageToken) {
    if (generation !== this.workers.youtube.chatGeneration || !this.config) return;
    const openedAt = this.youtubeOpenedAt ??= Date.now();
    const liveChatId=this.config.liveChatId,current=()=>generation===this.workers.youtube.chatGeneration;
    try {
      const query = new URLSearchParams({
        liveChatId: this.config.liveChatId,
        part: "snippet,authorDetails",
        maxResults: "2000",
      });
      if (pageToken) query.set("pageToken", pageToken);
      const data = await this.api(
        "youtube",
        `https://www.googleapis.com/youtube/v3/liveChat/messages?${query}`,
      );
      if (generation !== this.workers.youtube.chatGeneration) return;
      this.status.youtube = "연결됨";
      this.live.youtube = true;
      clearTimeout(this.timer); this.timer = null;
      // The initial page includes older chat: do not treat it as a live burst or vote.
      for (const m of data.items || []) {
        await this.updateYoutubePoll(m, () => generation === this.workers.youtube.chatGeneration);
        if (generation !== this.workers.youtube.chatGeneration) return;
        const message = youtubeMessage(m);
        if (message) this.receive(message, { historical: message.timestamp < openedAt });
      }
      if (data.activePollItem)
        await this.updateYoutubePoll(data.activePollItem, () => generation === this.workers.youtube.chatGeneration);
      await this.commitPage?.(this.committedYoutubePosition(data,liveChatId,openedAt),current);
      if (generation !== this.workers.youtube.chatGeneration) return;
      this.youtubePageToken = data.nextPageToken || this.youtubePageToken;
      this.youtubeFailures = 0;
      this.notify();
      if (data.offlineAt) {
        this.clearYoutubePosition();
        this.status.youtube = "방송 종료";
        this.live.youtube = false;
        this.notify();
        return;
      }
      this.timer = setTimeout(
        () => this.youtubeLoop(generation, this.youtubePageToken),
        Math.max(1000, data.pollingIntervalMillis || 5000),
      );
    } catch (error) {
      if (generation === this.workers.youtube.chatGeneration) {
        this.live.youtube = false;
        const terminal = error.reason === "liveChatEnded" ? "방송 종료" : error.reason === "liveChatDisabled" ? "채팅 사용 중지" : "";
        this.status.youtube = terminal || error.message;
        if (terminal) { if(error.reason==='liveChatEnded')this.clearYoutubePosition();clearTimeout(this.timer); this.timer = null; this.notify(); return; }
        if (pageToken && error.status === 400) this.resetYoutubePageToken();
        this.notify();
        const backoff=Math.min(60000,1000*2**Math.min(6,++this.youtubeFailures));
        this.retryYoutube(generation,Math.max(backoff,error.retryAfterMs??0));
      }
    }
  }
  retryYoutube(generation,delay){
    // setTimeout overflows beyond ~24 days. Keep the full server wait in
    // bounded monotonic timer chunks; disconnecting still cancels the timer.
    const wait=Math.min(delay,0x7fffffff);
    this.timer=setTimeout(()=>{
      if(generation!==this.workers.youtube.chatGeneration)return;
      if(delay>wait)this.retryYoutube(generation,delay-wait);
      else void this.youtubeLoop(generation,this.youtubePageToken);
    },wait);
  }
  async youtubeStreamLoop(generation, pageToken, onReady) {
    if (generation !== this.workers.youtube.chatGeneration || !this.config) return;
    const openedAt = this.youtubeOpenedAt ??= Date.now();
    const liveChatId=this.config.liveChatId;
    let listening = true, ended = false;
    const current = () => listening && generation === this.workers.youtube.chatGeneration;
    try {
      const token = await this.auth.getAccess("youtube", this.youtubeFailures === 1);
      if (!current()) return;
      const transport = this.youtubeStreamFactory({
        token, liveChatId: this.config.liveChatId, pageToken,
        onReady: () => {
          if (!current()) return;
          this.status.youtube = "연결됨";
          this.live.youtube = true;
          clearTimeout(this.timer); this.timer = null;
          this.notify();
          onReady?.();
        },
        onPage: async data => {
          if (!current()) return;
          for (const raw of data.items || []) {
            await this.updateYoutubePoll(raw, current);
            if (!current()) return;
            const message = youtubeMessage(raw);
            if (message) this.receive(message, { historical: message.timestamp < openedAt });
          }
          if (data.activePollItem) await this.updateYoutubePoll(data.activePollItem, current);
          await this.commitPage?.(this.committedYoutubePosition(data,liveChatId,openedAt),current);
          if (!current()) return;
          this.youtubePageToken = data.nextPageToken || this.youtubePageToken;
          this.youtubeFailures = 0;
          if (data.offlineAt) {
            this.clearYoutubePosition();
            ended = true;
            clearTimeout(this.timer); this.timer = null;
            this.live.youtube = false;
            this.status.youtube = "방송 종료";
            transport.disconnect();
          }
          this.notify();
        },
      });
      this.workers.youtube.transport = transport;
      await transport.start();
      if (current() && !ended) {
        this.live.youtube = false;
        this.status.youtube = "채팅 재연결 중";
        this.notify();
        this.timer = setTimeout(() => this.youtubeStreamLoop(generation, this.youtubePageToken), 1000);
      }
    } catch (error) {
      if (!current() || ended) return;
      this.live.youtube = false;
      this.status.youtube = "채팅 재연결 중";
      this.notify();
      if (error.grpcStatus === 12 || error.status === 404) {
        this.workers.youtube.transport = null;
        return this.youtubeLoop(generation, this.youtubePageToken);
      }
      if (error.grpcStatus === 9) {
        clearTimeout(this.timer); this.timer = null;
        this.status.youtube = "채팅 종료";
        this.live.youtube = false;
        this.notify();
        return;
      }
      if (pageToken && (error.grpcStatus === 3 || error.status === 400)) this.resetYoutubePageToken();
      const delay = Math.min(60000, 1000 * 2 ** Math.min(6, ++this.youtubeFailures));
      this.timer = setTimeout(() => this.youtubeStreamLoop(generation, this.youtubePageToken), delay);
    } finally {
      listening = false;
    }
  }
  async chzzkConnect(generation) {
    const channelId = this.config.chzzkChannelId;
    const chat = new PublicChat({
      channelId,
      readBroadcast: this.broadcastReader ? () => this.readBroadcast({ platform: "chzzk", channelId }, Date.now(), 30000) : undefined,
      onStatus: (status) => {
        if (generation === this.workers.chzzk.chatGeneration) {
          this.status.chzzk = status;
          this.live.chzzk = status === "연결됨";
          this.notify();
        }
      },
      onMessage: (message) => {
        if (generation === this.workers.chzzk.chatGeneration) this.receive(message);
      },
    });
    this.chat = chat;
    await chat.connect();
  }
  pollConfiguration(
    targets,
    { demo = false, accounts = {}, youtubeMethod = "chat", feature = "chat", livePlatforms = this.live } = {},
  ) {
    if (!["chat", "native"].includes(youtubeMethod))
      throw new Error("YouTube 투표 방식을 선택하세요.");
    const allowed = demo ? ["demo"] : PLATFORM_IDS;
    if (
      !Array.isArray(targets) ||
      !targets.length ||
      new Set(targets).size !== targets.length ||
      targets.some((platform) => !allowed.includes(platform))
    )
      throw new Error(
        demo
          ? "테스트 채팅 투표를 선택하세요."
          : "투표에 사용할 플랫폼을 켜세요.",
      );
    if (demo) return { mode: "demo", platforms: ["demo"] };
    for (const platform of targets) {
      const label = info[platform].label;
      if (feature === "donation" && !info[platform].donation)
        throw new Error(label + " 도네 투표는 아직 지원하지 않습니다.");
      if (!accounts[platform]?.connected)
        throw new Error(label + " 계정을 설정에서 먼저 연결하세요.");
      if (livePlatforms[platform] !== true) throw new Error(label + " 방송이 켜져 있지 않습니다.");
      const configured =
        platform === "chzzk"
          ? this.config?.chzzkChannelId
          : platform === "twitch"
            ? this.config?.twitch && this.config?.twitchUserId
            : this.config?.youtube && this.config?.liveChatId;
      if (!configured || this.status[platform] !== "연결됨")
        throw new Error(
          label +
            " 방송 채팅이 준비되지 않았습니다. 방송을 켠 뒤 다시 연결하세요.",
        );
    }
    return {
      mode:
        targets.includes("youtube") && youtubeMethod === "native"
          ? "native"
          : "chat",
      platforms: allowed.filter((platform) => targets.includes(platform)),
    };
  }
  async twitchConnect(generation) {
    const userId = this.config.twitchUserId;
    const chat = new TwitchChat({
      auth: this.auth,
      userId,
      readBroadcast: this.broadcastReader ? () => this.readBroadcast({ platform: "twitch", channelId: userId }, Date.now(), 30000) : undefined,
      onStatus: (status) => {
        if (generation === this.workers.twitch.chatGeneration) { this.status.twitch = status; this.notify(); }
      },
      onMessage: (message) => { if (generation === this.workers.twitch.chatGeneration) this.receive(message); },
      onLive: (live, observation) => {
        if (generation !== this.workers.twitch.chatGeneration) return;
        this.live.twitch = live;
        if (observation?.source === "event") {
          this.workers.twitch.invalidateBroadcast();
          this.onBroadcast?.({ platform: "twitch", channelId: userId, live,
            ...(observation.broadcastId ? { broadcastId: observation.broadcastId } : {}),
            ...(observation.startedAt ? { startedAt: observation.startedAt } : {}),
          });
        }
        this.notify();
      },
    });
    this.twitchChat = chat;
    await chat.connect();
  }
  async publishPoll(poll) {
    if (!poll.platforms.includes("youtube") || poll.mode !== "native") return;
    const config = this.config;
    if (
      !config?.youtube ||
      !config.liveChatId ||
      this.status.youtube !== "연결됨"
    )
      throw new Error("유튜브 방송 채팅에 먼저 연결하세요.");
    const result = await this.api(
      "youtube",
      "https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet",
      {
        method: "POST",
        body: JSON.stringify({
          snippet: {
            liveChatId: config.liveChatId,
            type: "pollEvent",
            pollDetails: {
              metadata: {
                questionText: poll.question,
                options: poll.options.map((optionText) => ({ optionText })),
              },
            },
          },
        }),
      },
    );
    if (!result.id) throw new Error("유튜브 투표 ID를 받지 못했습니다.");
    poll.youtubeId = result.id;
    poll.youtubeChatId=config.liveChatId;
    if (this.engine.poll === poll) {
      this.engine.updateYoutubePoll(result);
      this.engine.revision++;
      this.notify();
    }
    return result;
  }
  async closePoll(poll) {
    if (!poll?.youtubeId || !poll.active) return;
    if(poll.pendingYoutubeFinal||poll.youtubeClosed||poll.youtubeTallyFinal)return;
    if (!this.config?.youtube&&!this.auth?.vault?.accounts?.youtube)
      throw new Error("유튜브 투표 종료를 위해 계정을 다시 연결하세요.");
    const query = new URLSearchParams({
      id: poll.youtubeId,
      status: "closed",
      part: "snippet",
    });
    let result;
    try{result = await this.api(
      "youtube",
      `https://www.googleapis.com/youtube/v3/liveChat/messages/transition?${query}`,
      { method: "POST" },
    );}catch(error){if(await this.refreshPoll(poll).catch(()=>false))return;throw error;}
    await this.updateYoutubePoll(result);
  }
  async refreshPoll(poll){
    const chatId=poll.youtubeChatId||this.config?.liveChatId;if(!chatId||!poll.youtubeId)return false;
    const query=new URLSearchParams({liveChatId:chatId,part:'snippet',maxResults:'2000'}),data=await this.api('youtube','https://www.googleapis.com/youtube/v3/liveChat/messages?'+query);
    if(!data||(!Array.isArray(data.items)&&!data.activePollItem&&data.kind!=='youtube#liveChatMessageListResponse'))return false;
    const message=[data.activePollItem,...(data.items||[])].find(item=>item?.id===poll.youtubeId&&item.snippet?.pollDetails);
    if(message){await this.updateYoutubePoll(message);return(message.snippet.pollDetails.status??message.snippet.pollDetails.metadata?.status)==='closed';}
    // list supplies only recent history. A different/no active poll in the
    // original chat proves inactivity, but cannot supply a missing final tally.
    if(poll.youtubeChatId&&data.activePollItem?.id!==poll.youtubeId){await this.updateYoutubePoll({id:poll.youtubeId,finalTallyUnavailable:true,snippet:{pollDetails:{status:'closed'}}});return true;}
    return false;
  }
}
module.exports = { Platforms, request, pollAnnouncement, youtubeMessage };
