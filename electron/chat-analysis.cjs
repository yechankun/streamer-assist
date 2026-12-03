const { createHmac, randomBytes } = require("node:crypto");
const { rankedCounts } = require("./ranked-counts.cjs");
const { RepeatCounts } = require('./repeat-counts.cjs');
const { reactionFlags } = require('./chat-reactions.cjs');
const ANALYSIS_VERSION = 6;
const STOP_WORDS = new Set([
  "그리고",
  "그런데",
  "그냥",
  "정말",
  "진짜",
  "이거",
  "그거",
  "저거",
  "저는",
  "나는",
  "하는",
  "있어요",
  "없어요",
  "ㅋㅋ",
  "ㅎㅎ",
  "the",
  "and",
  "this",
  "that",
]);
function participantKey(salt, platform, userId) {
  return createHmac("sha256", salt)
    .update(platform + "\0" + userId)
    .digest("base64url");
}
function tokens(text) {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]{2,30}/gu) || []
  )
    .filter((word) => !STOP_WORDS.has(word) && !/^[ㅋㅎᄏᄒ]+$|^\d+$/.test(word))
    .slice(0, 50);
}
function profileOf(message, key, now) {
  return {
    key,
    platform: message.platform,
    platformUserId: String(message.userId).slice(0, 256),
    displayName:
      typeof message.name === "string" ? message.name.slice(0, 120) : "",
    subscriber:
      typeof message.subscriber === "boolean" ? message.subscriber : null,
    roles: Array.isArray(message.roles)
      ? message.roles.filter((v) => typeof v === "string").slice(0, 12)
      : [],
    badges: Array.isArray(message.badges)
      ? message.badges.filter((v) => typeof v === "string").slice(0, 24)
      : [],
    observedAt: now,
  };
}
function observeParticipant(actor, event, at, history) {
  const latest = at >= actor.lastSeenAt;
  const name = event.displayName;
  if (name) actor.nameChanges = (actor.nameChanges ?? Math.max(0, actor.names.length - 1)) + history.observe(actor.key, name, at, event.seq);
  if (name && latest && actor.names.at(-1) !== name) actor.names.push(name);
  if (name && !latest && !actor.names.includes(name)) actor.names.unshift(name);
  if (actor.names.length > 20) actor.names.shift();
  if (latest) {
    if (event.displayName !== undefined) actor.displayName = event.displayName;
    if (event.subscriber !== undefined) actor.subscriber = event.subscriber;
    if (event.roles !== undefined) actor.roles = event.roles;
    if (event.badges !== undefined) actor.badges = event.badges;
    actor.observedAt = at;
  }
  actor.firstSeenAt = Math.min(actor.firstSeenAt, at);
  actor.lastSeenAt = Math.max(actor.lastSeenAt, at);
}
class ChatAnalysis {
  constructor(saved = {}, nameOptions = {}) {
    this.nameOptions = nameOptions;
    this.nameHistorySalt = saved.nameHistorySalt || randomBytes(32).toString('hex');
    this.savedNameObservations = saved.nameObservations;
    this.chats = saved.chats || 0;
    this.donations = saved.donations || 0;
    this.reactions = saved.reactions || {
      laugh: 0,
      question: 0,
      excitement: 0,
      link: 0,
    };
    this.platforms = saved.platforms || {};
    this.money = saved.money || {};
    this.words = new Map(saved.words || []);
    this.phrases = new RepeatCounts(saved.phrases || [],saved.phraseTexts || []);
    this.participants = new Map(saved.participants || []);
    this.bins = new Map(saved.bins || []);
    this.viewers = saved.viewers || [];
    this.limited = saved.limited || false;
  }
  history() {
    if (this.participants.nameHistory) return this.participants.nameHistory;
    if (this.closed) throw Error('닫힌 참여자 분석을 사용할 수 없습니다.');
    if(!this.nameHistory){
      this.nameHistory=new (require('./name-history.cjs').NameHistory)({key:Buffer.from(this.nameHistorySalt,'hex'),file:this.nameOptions.file,through:this.nameOptions.through,seed:this.savedNameObservations});
      this.nameOptions.through=undefined;
    }
    return this.nameHistory;
  }
  close() { this.nameHistory?.close(); this.closed = true; }
  accept(event, startedAt, {statistics = true} = {}) {
    if (event.type === "participant") {
      const actor = this.participants.get(event.key) || {
        ...event, names: [], nameChanges: 0, firstSeenAt: event.observedAt, lastSeenAt: event.observedAt,
        chats: 0, donations: 0, money: {},
      };
      observeParticipant(actor, event, event.observedAt, this.history());
      this.participants.set(event.key, actor);
      return;
    }
    if (event.type === "viewers") {
      this.viewers.push(event);
      return;
    }
    if (!["chat", "donation"].includes(event.type)) return;
    let actor =
      event.participantKey && this.participants.get(event.participantKey);
    if (event.participantKey && !actor) {
      // Older archives can have an original without its preceding profile row.
      // Recover only fields actually present in that original, never a native ID.
      this.accept({type:'participant',seq:event.seq,key:event.participantKey,platform:event.platform,
        displayName:event.displayName,subscriber:event.subscriber,roles:event.roles||[],badges:event.badges||[],observedAt:event.timestamp},startedAt);
      actor = this.participants.get(event.participantKey);
    }
    if (actor) observeParticipant(actor, event, event.timestamp, this.history());
    if (event.type === "donation") {
      this.donations++;
      this.money[event.currency] =
        (this.money[event.currency] || 0) + event.amountMicros;
      if (actor) {
        actor.donations++;
        actor.money[event.currency] =
          (actor.money[event.currency] || 0) + event.amountMicros;
      }
      return;
    }
    this.chats++;
    if (actor) actor.chats++;
    this.platforms[event.platform] = (this.platforms[event.platform] || 0) + 1;
    if(!statistics)return;
    const flags = reactionFlags(event.text);
    const minute = Math.floor((event.timestamp - startedAt) / 60000);
    const bin = this.bins.get(minute) || {
      minute,
      chats: 0,
      laugh: 0,
      question: 0,
      excitement: 0,
      link: 0,
      platforms: {},
    };
    bin.chats++;
    bin.platforms[event.platform] = (bin.platforms[event.platform] || 0) + 1;
    for (const flag of Object.keys(flags))
      if (flags[flag]) {
        this.reactions[flag]++;
        bin[flag]++;
      }
    this.bins.set(minute, bin);
    for (const word of tokens(event.text)) {
      if (this.words.has(word) || this.words.size < 10000)
        this.words.set(word, (this.words.get(word) || 0) + 1);
      else this.limited = true;
    }
    if(!this.phrases.accept(event.text))this.limited=true;
  }
  participantPage(input={}){
    const {offset,limit}=require('./participant-page.cjs').participantRange(input),platform=input.platform||'';
    let rows,total;
    if(this.participants.page)({rows,total}=this.participants.page({offset,limit,platform}));
    else{
      const all=[...this.participants.values()].filter(person=>!platform||person.platform===platform)
        .sort((a,b)=>b.chats-a.chats||(a.key<b.key?-1:a.key>b.key?1:0));
      total=all.length;rows=all.slice(offset,offset+limit);
    }
    return{offset,total,items:rows.map(require('./participant-page.cjs').publicParticipant),hasMore:offset+rows.length<total};
  }
  snapshot({ from = -Infinity, to = Infinity, platform = "" } = {}) {
    if (from == null || from === '') from = -Infinity;
    const bins = [...this.bins.values()]
      .filter((b) => b.minute * 60000 >= from && b.minute * 60000 <= to)
      .sort((a, b) => a.minute - b.minute);
    const participants = (this.participants.top ? this.participants.top(30,platform) : [...this.participants.values()])
      .filter((p) => !platform || p.platform === platform)
      .sort((a, b) => b.chats - a.chats)
      .slice(0, 30)
      .map(require('./participant-page.cjs').publicParticipant);
    return {
      method: "local-statistics-v1",
      chats: this.chats,
      donations: this.donations,
      uniqueParticipants: this.participants.size,
      reactions: this.reactions,
      money: this.money,
      platforms: this.platforms,
      keywords: rankedCounts(this.words, 20),
      repeats: this.phrases.ranked(),
      bins,
      participants,
      viewers: this.viewers.filter(
        (v) => v.timestamp >= from && v.timestamp <= to,
      ),
      limited: this.limited,
    };
  }
  persisted() {
    this.nameHistory?.commit();
    const standalone = !this.participants.nameHistory && (this.nameOptions.file || this.nameHistory || this.savedNameObservations);
    const result = {
      version: ANALYSIS_VERSION,
      chats: this.chats,
      donations: this.donations,
      reactions: this.reactions,
      money: this.money,
      platforms: this.platforms,
      limited: this.limited,
      words: [...this.words],
      phrases: [...this.phrases],
      phraseTexts: [...this.phrases.texts],
      ...(this.participants.descriptor ? {participantIndex:this.participants.descriptor()} : {participants:[...this.participants]}),
      bins: [...this.bins],
      viewers: this.viewers,
      ...(standalone ? {nameHistorySalt:this.nameHistorySalt,
        ...(!this.nameOptions.file ? {nameObservations:this.history().snapshot()} : {})} : {}),
    };
    if(this.nameOptions.file&&this.nameHistory){this.nameHistory.close();this.nameHistory=null;}
    return result;
  }
}
module.exports = {
  ChatAnalysis,
  ANALYSIS_VERSION,
  participantKey,
  profileOf,
  reactionFlags,
  tokens,
};
