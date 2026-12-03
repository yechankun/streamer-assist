const { randomUUID } = require("node:crypto");
const { participantKey } = require("./chat-analysis.cjs");
const {trackPreview}=require('./chat-preview-source.cjs');
const platforms = [...Object.keys(require("./platform-info.json")), "demo"];
const orderAt = message => Math.min(message.timestamp, message.receivedAt ?? message.timestamp);

// Only live previews, never persisted or included in shared window snapshots.
class ViewerChats {
  constructor(salt, changed = () => {}) {
    this.salt = salt; this.changed = changed; this.channels = new Map(); this.recent = new Map(); this.seen = new Map();
  }
  open(owner, target, now = Date.now(), lastRaffleMessage = null) {
    if (!target || !platforms.includes(target.platform) || typeof target.name !== "string" || target.name.length > 120)
      throw Error("채팅을 볼 시청자를 선택하세요.");
    const userId = typeof target.userId === "string" && target.userId.length <= 200 ? target.userId : "";
    const key = userId ? participantKey(this.salt, target.platform, userId) : target.participantKey;
    if (typeof key !== "string" || !/^[\w-]{43}$/.test(key)) throw Error("시청자 계정을 확인할 수 없습니다.");
    const recent = this.recent.get(key);
    const liveMessage = recent && now - recent.receivedAt < 300000 ? recent : null;
    const raffleMessage = userId ? lastRaffleMessage : null;
    const lastMessage = liveMessage && orderAt(liveMessage) >= (raffleMessage ? orderAt(raffleMessage) : -Infinity)
      ? liveMessage : raffleMessage;
    const channel = { id: randomUUID(), participant: { key, platform: target.platform, name: liveMessage?.name || target.name || "시청자", subscriber: liveMessage?.subscriber ?? (target.subscriber === true) },
      openedAt: now, lastMessage, messages: [], messageCount: 0 };
    this.channels.set(owner, channel); this.seen.set(owner, new Set(channel.lastMessage?.id ? [channel.lastMessage.id] : [])); this.changed(); return channel;
  }
  snapshot(owner) { return this.channels.get(owner) || null; }
  openingState(owner,id,loading,message=null){
    const channel=this.channels.get(owner);if(channel?.id!==id)return false;
    const duplicate=message?.id&&channel.messages.some(row=>row.id===message.id);
    const lastMessage=channel.lastMessage||(!duplicate?message:null);
    if(lastMessage?.id)this.seen.get(owner).add(lastMessage.id);
    this.channels.set(owner,{...channel,loading,lastMessage});this.changed();return true;
  }
  close(owner, id) {
    const channel = this.channels.get(owner);
    if (channel && (!id || channel.id === id)) { this.channels.delete(owner); this.seen.delete(owner); this.changed(); }
  }
  purge(matches){
    let changed=false;
    for(const [key,row]of this.recent)if(matches(row)){this.recent.delete(key);changed=true;}
    for(const [owner,channel]of this.channels){
      const lastMessage=channel.lastMessage&&matches(channel.lastMessage)?null:channel.lastMessage,messages=channel.messages.filter(row=>!matches(row));
      if(lastMessage!==channel.lastMessage||messages.length!==channel.messages.length){this.channels.set(owner,{...channel,lastMessage,messages});changed=true;}
    }
    if(changed)this.changed();return changed;
  }
  ingest(message, now = Date.now(), source=null) {
    if (!message || message.historical || message.replay || message.kind === "donation" || !platforms.includes(message.platform)
      || typeof message.userId !== "string" || !message.userId || message.userId === "anonymous" || message.userId.length > 200
      || typeof message.text !== "string" || !message.text.trim() || message.text.length > 10000) return;
    const timestamp = Number.isFinite(message.timestamp) ? message.timestamp : now;
    if (timestamp < now - 300000 || timestamp > now + 120000 || Math.abs(timestamp) > 8640000000000000) return;
    const key = participantKey(this.salt, message.platform, message.userId);
    const previous = this.recent.get(key);
    const name = typeof message.name === "string" && message.name.trim() ? message.name.trim().slice(0, 120) : previous?.name;
    const subscriber = typeof message.subscriber === "boolean" ? message.subscriber : previous?.subscriber;
    const row = trackPreview({ id: typeof message.id === "string" && message.id ? message.platform + ":" + message.id : null, text: message.text, timestamp, receivedAt: now, name, subscriber },source);
    if (previous && row.id && previous.id === row.id) return;
    const latest = !previous || orderAt(row) >= orderAt(previous);
    if (latest) {
      this.recent.delete(key); this.recent.set(key, row);
      if (this.recent.size > 500) this.recent.delete(this.recent.keys().next().value);
    }
    for (const [owner, channel] of this.channels) {
      // Delivery may be delayed in the network or ingress queue. A channel
      // already open at dispatch receives every fresh, unseen live message.
      if (channel.participant.key !== key || channel.participant.platform !== message.platform
        || (row.id && this.seen.get(owner).has(row.id))) continue;
      if (row.id) { const ids = this.seen.get(owner); ids.add(row.id); if (ids.size > 500) ids.delete(ids.values().next().value); }
      const participant = latest ? { ...channel.participant,
        name: name || channel.participant.name, subscriber: subscriber ?? channel.participant.subscriber } : channel.participant;
      this.channels.set(owner, { ...channel, participant, messages: [...channel.messages, row].slice(-50), messageCount: channel.messageCount + 1 });
      this.changed();
    }
  }
}
module.exports = { ViewerChats };
