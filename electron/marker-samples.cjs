const { REACTION_WINDOW_MS } = require("./chat-window.cjs");
const { createHash } = require("node:crypto");
const fs = require('node:fs'),path = require('node:path');
const { reactionSample } = require('./reaction-sample.cjs');

function legacyKey(marker, text) {
  return createHash("sha256").update(String(marker.id ?? marker.at)).update("\0").update(text).digest("base64url");
}

function legacyKeys(marker) {
  return marker.evidence.samples.filter(text => typeof text === "string").map(text => legacyKey(marker, text));
}

// Previous releases copied chat into the session metadata. Retain the marker
// and resolve examples from the surviving archive, including after a restart.
function migrateMarkerSamples(session) {
  for (const marker of session?.markers || []) {
    const evidence = marker.evidence;
    if (!Array.isArray(evidence?.samples)) continue;
    if (evidence.samples.length && !evidence.sampleIds)
      evidence.legacySampleKeys = legacyKeys(marker);
    delete evidence.samples;
  }
}

class MarkerSamples {
  constructor(session, markers = session.markers || []) {
    this.markers = markers;
    this.textById = new Map();
    this.windows = { live: [], replay: [] };
    this.legacy = new Map();
    for (const marker of markers) {
      const evidence = marker.evidence;
      if (Array.isArray(evidence?.sampleIds)) {
        for (const id of evidence.sampleIds) this.textById.set(id, null);
      } else if (evidence?.legacySampleKeys?.length || evidence?.samples?.length) {
        const keys = evidence.legacySampleKeys || legacyKeys(marker);
        const window = { marker, end: marker.kind==='auto'&&Number.isFinite(marker.detectedAt)?marker.detectedAt:session.startedAt + marker.at, texts: new Map(keys.map(key => [key, null])) };
        this.windows[marker.kind === "replay-auto" ? "replay" : "live"].push(window);
        this.legacy.set(marker, window);
      }
    }
    for (const windows of Object.values(this.windows)) windows.sort((a, b) => a.end - b.end);
  }

  accept(event) {
    if (event.type !== "chat" || typeof event.text !== "string") return;
    if (this.textById.has(event.id)) this.textById.set(event.id, reactionSample(event.text));
    if (!this.legacy.size) return;
    if (!event.historical && event.origin !== "vod-replay")
      this.collect(this.windows.live, event.recordingReceivedAt ?? event.receivedAt ?? event.timestamp, event);
    this.collect(this.windows.replay, event.timestamp, event);
  }

  collect(windows, at, event) {
    let low = 0, high = windows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (windows[mid].end < at) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < windows.length && windows[i].end < at + REACTION_WINDOW_MS; i++) {
      const { marker, texts } = windows[i];
      const text = reactionSample(event.text);
      // Older metadata fingerprints used a raw UTF-16 slice, including broken
      // emoji. Match that fingerprint too, but resolve its text from the original.
      for(const excerpt of new Set([text,event.text.slice(0,300)])){
        const key=legacyKey(marker,excerpt);
        if(texts.has(key))texts.set(key,text);
      }
    }
  }

  resolved() {
    return this.markers.map(marker => {
      if (!marker.evidence) return marker;
      const { sampleIds, legacySampleKeys, ...evidence } = marker.evidence;
      const texts = sampleIds ? sampleIds.map(id => this.textById.get(id)) :
        [...(this.legacy.get(marker)?.texts.values() || [])];
      return { ...marker, evidence: { ...evidence, samples: [...new Set(texts.filter(Boolean))] } };
    });
  }
}

async function resolveArchiveMarkers(store,session){
  const samples=new MarkerSamples(session);
  const complete=()=>[...samples.textById.values()].every(value=>value!==null)&&[...samples.legacy.values()].every(window=>[...window.texts.values()].every(value=>value!==null));
  if(complete())return samples.resolved();
  store.recoverDeletion(session.id);
  for(const event of store.states.get(session.id)?.queue||[])samples.accept(event);
  const folder=store.safeFolder(session.id);let unreadable=false;
  if(folder)for(const name of fs.readdirSync(folder).filter(name=>/^\d{12}\.enc$/.test(name)).sort().reverse()){
    if(complete())break;
    await new Promise(setImmediate);
    const file=path.join(folder,name),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink())throw Error('허용되지 않은 기록 파일입니다.');
    let batch;try{batch=store.decode(file);}catch{unreadable=true;continue;}
    for(const event of batch.events||[])samples.accept(event);
  }
  if(unreadable&&!complete())throw Error('마커의 인용 원문을 읽지 못했습니다. 원본 기록을 확인하세요.');
  return samples.resolved();
}

async function resolveSessionMarkers(store, session) {
  if(store.markerSamples)return store.markerSamples(session);
  const samples = new MarkerSamples(session);
  if (samples.textById.size || samples.legacy.size) {
    for await (const event of store.events(session)) samples.accept(event);
  }
  return samples.resolved();
}

module.exports = { MarkerSamples, resolveSessionMarkers, migrateMarkerSamples, resolveArchiveMarkers };
