// Exact 10s/70s message counts without copying/scanning the recent transcript.
// Only timestamps/reaction bits are retained; unique viewers use lazy expiry.
const REACTION_WINDOW_MS = 10000;
const { highlightReaction } = require('./chat-reactions.cjs');
const { reactionSample } = require('./reaction-sample.cjs');
class ChatWindow {
  constructor() { this.reset(); }
  reset() {
    this.times = new Float64Array(1024); this.flags = new Uint8Array(1024);
    this.head = 0; this.ten = 0; this.tail = 0; this.laughs = 0;
    this.users = new Map(); this.heap = []; this.samples = []; this.platformTimes = new Map(); this.now = 0;
  }
  get length() { return this.tail - this.head; }
  resize(size) {
    const times = new Float64Array(size), flags = new Uint8Array(size), length = this.length;
    for (let i = 0; i < length; i++) {
      const previous = (this.head + i) % this.times.length;
      times[i] = this.times[previous]; flags[i] = this.flags[previous];
    }
    this.ten -= this.head; this.tail = length; this.head = 0; this.times = times; this.flags = flags;
  }
  heapPush(item) {
    const h = this.heap; let i = h.length; h.push(item);
    while (i && h[(i-1)>>1][0] > item[0]) { h[i] = h[(i-1)>>1]; i = (i-1)>>1; }
    h[i] = item;
  }
  heapPop() {
    const h = this.heap, first = h[0], last = h.pop();
    if (h.length) { let i = 0; while (i*2+1 < h.length) { let c = i*2+1; if(c+1<h.length&&h[c+1][0]<h[c][0])c++;if(h[c][0]>=last[0])break;h[i]=h[c];i=c; } h[i]=last; }
    return first;
  }
  expire(now) {
    now = this.now = Math.max(this.now, now);
    while (this.ten < this.tail && now - this.times[this.ten % this.times.length] >= REACTION_WINDOW_MS) { this.laughs -= this.flags[this.ten % this.times.length]; this.ten++; }
    while (this.head < this.tail && now - this.times[this.head % this.times.length] >= 70000) this.head++;
    while (this.heap.length && this.heap[0][0] <= now) {
      const [, user] = this.heapPop(), last = this.users.get(user);
      if (last === undefined) continue;
      if (last + REACTION_WINDOW_MS <= now) this.users.delete(user); else this.heapPush([last+REACTION_WINDOW_MS,user]);
    }
    if (this.times.length > 1024 && this.length <= this.times.length / 4) {
      let size = 1024; while (size < this.length * 2) size *= 2;
      this.resize(size);
    }
    return now;
  }
  push(user, text, now, platform, eventId) {
    now = this.expire(now);
    if (this.length === this.times.length) {
      this.resize(this.times.length * 2);
    }
    const laugh = highlightReaction(text) ? 1 : 0, index = this.tail++ % this.times.length;
    this.times[index]=now;this.flags[index]=laugh;this.laughs+=laugh;
    if(!this.users.has(user))this.heapPush([now+REACTION_WINDOW_MS,user]);this.users.set(user,now);
    if (platform) this.platformTimes.set(platform, now);
    this.samples.push({at:now,text:reactionSample(text),eventId});if(this.samples.length>5)this.samples.shift();
  }
  count(now) { this.expire(now); return this.tail - this.ten; }
  sampleTexts(now) { return [...new Set(this.samples.filter(row => now - row.at < REACTION_WINDOW_MS).map(row => row.text))]; }
  sampleReferences(now) {
    const platforms = [...this.platformTimes].filter(([, at]) => now - at < REACTION_WINDOW_MS);
    const sampleIds = this.samples.filter(row => row.eventId && now - row.at < REACTION_WINDOW_MS).map(row => row.eventId);
    return { sampleIds, ...(platforms.length === 1 ? { platform: platforms[0][0] } : {}) };
  }
  stats(now, includeSamples = true) {
    this.expire(now); const messages=this.tail-this.ten, baseline=(this.ten-this.head)/6;
    const stats = {messages,unique:this.users.size,ratio:messages/Math.max(3,baseline),laughs:this.laughs};
    if (includeSamples) stats.samples = this.sampleTexts(now);
    return stats;
  }
}
// Detection uses arrival time; the editing position uses the original message
// time. Preserve the detection clock when repairing older live-marker positions.
function mergeHighlightMarkers(markers, replay = markers.filter(marker => marker.kind === "replay-auto"), startedAt) {
  const {timecode}=require('./timecode.cjs');
  const merged = markers.filter(marker => marker.kind !== "replay-auto").map(marker=>{
    const at=marker.evidence?.sourceAt;
    if(marker.kind!=='auto'||!Number.isFinite(at)||at<0||at===marker.at)return marker;
    return{...marker,...(!Number.isFinite(marker.detectedAt)&&Number.isFinite(startedAt)?{detectedAt:startedAt+marker.at}:{}),at,timecode:timecode(at)};
  });
  const liveTimes = merged.filter(marker => marker.kind === "auto")
    .map(marker => marker.evidence?.sourceAt ?? marker.at).sort((a, b) => a - b);
  let nextLive = 0;
  for (const marker of [...replay].sort((a, b) => a.at - b.at)) {
    while (nextLive < liveTimes.length && liveTimes[nextLive] <= marker.at - REACTION_WINDOW_MS) nextLive++;
    if (nextLive === liveTimes.length || liveTimes[nextLive] >= marker.at + REACTION_WINDOW_MS) merged.push(marker);
  }
  return merged.sort((a, b) => a.at - b.at);
}
function withoutDeletedHighlights(session, dates, dayOf) {
  const removed = new Set(dates);
  return (session.markers || []).filter(marker => {
    if (!['auto', 'replay-auto'].includes(marker.kind)) return true;
    const at = marker.kind === 'auto' && Number.isFinite(marker.evidence?.sourceAt) ? marker.evidence.sourceAt : marker.at;
    return !Number.isFinite(at) || !removed.has(dayOf({ timestamp: session.startedAt + at }));
  });
}
module.exports={ChatWindow,mergeHighlightMarkers,withoutDeletedHighlights,REACTION_WINDOW_MS};
