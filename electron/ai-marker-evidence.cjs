const { REACTION_WINDOW_MS } = require('./chat-window.cjs');
const { highlightReaction, highlightChat } = require('./chat-reactions.cjs');

// Only the markers selected for the bounded AI context retain unique actors.
// Separate live-arrival and replay-event clocks, matching their detectors.
class MarkerEvidence {
  constructor(session, markers) {
    this.rows = new Map(); this.windows = { live: [], replay: [] };
    for (const marker of markers) {
      if (marker.kind === 'manual') continue;
      const end = marker.kind==='auto'&&Number.isFinite(marker.detectedAt)?marker.detectedAt:session.startedAt + Number(marker.at);
      const row = { end, start: end >= session.startedAt ? session.startedAt : -Infinity, messages: 0, baseline: 0, laughs: 0, actors: new Set(), platforms: new Set(), samples: [] };
      this.rows.set(marker, row);
      this.windows[marker.kind === 'replay-auto' ? 'replay' : 'live'].push(row);
    }
    for (const windows of Object.values(this.windows)) windows.sort((a,b) => a.end-b.end);
  }
  accept(event) {
    if (!highlightChat(event)) return;
    this.collect(this.windows.replay, event.timestamp, event);
    if (!event.historical && !event.replay && event.origin !== 'vod-replay')
      this.collect(this.windows.live, event.recordingReceivedAt ?? event.receivedAt ?? event.timestamp, event);
  }
  collect(windows, at, event) {
    if (!Number.isFinite(at)) return;
    let low=0,high=windows.length;
    while(low<high){const mid=(low+high)>>>1;if(windows[mid].end<at)low=mid+1;else high=mid;}
    for(let i=low;i<windows.length&&windows[i].end<at+70000;i++){
      const row=windows[i];
      if(at<row.start)continue;
      if(row.end-at>=REACTION_WINDOW_MS){row.baseline++;continue;}
      row.messages++;
      if(event.platform)row.platforms.add(event.platform);
      row.actors.add((event.platform||'')+':'+(event.participantKey||event.id||event.seq||at));
      if(highlightReaction(event.text||''))row.laughs++;
      if(typeof event.text==='string'){
        row.samples.push({at,id:event.id,sourceAt:event.timestamp,text:event.text.slice(0,1000)});row.samples.sort((a,b)=>a.at-b.at);
        if(row.samples.length>5)row.samples.shift();
      }
    }
  }
  get(marker) {
    const row=this.rows.get(marker);if(!row)return;
    return {messages:row.messages,unique:row.actors.size,laughs:row.laughs,ratio:+(row.messages/Math.max(3,row.baseline/6)).toFixed(1),
      samples:[...new Set(row.samples.slice(-3).map(sample=>sample.text))]};
  }
  references(marker){
    const row=this.rows.get(marker);if(!row)return{};
    return{sampleIds:row.samples.map(sample=>sample.id).filter(id=>typeof id==='string'),
      ...(row.platforms.size===1?{platform:[...row.platforms][0]}:{}),
      ...(Number.isFinite(row.samples.at(-1)?.sourceAt)?{sourceTimestamp:row.samples.at(-1).sourceAt}:{})};
  }
}
module.exports={MarkerEvidence};
