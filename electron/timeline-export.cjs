const fs = require("node:fs/promises");
const { pipeline } = require("node:stream/promises");
const { writeExport } = require('./export-files.cjs');
const { MarkerSamples } = require("./marker-samples.cjs");
const {exportScope,exportScopeMetadata,scopedMarkers,scopedSummary,scopedEvents,ChatAnalysis}=require('./export-scope.cjs');
function pseudonymousSources(sources){
  return sources?.map(source=>Object.fromEntries(['platform','broadcastId','videoId','startedAt','endedAt','startTimeQuality','verification','title'].filter(key=>source[key]!==undefined).map(key=>[key,source[key]])));
}
function maskEvent(original, startedAt, includeIdentity) {
  const row = {
    ...original,
    at: Number.isFinite(original.timestamp ?? original.observedAt)
      ? (original.timestamp ?? original.observedAt) - startedAt
      : undefined,
  };
  if (!includeIdentity) {
    delete row.platformUserId;
    delete row.sourceMessageId;
    if (row.displayName)
      row.displayName =
        row.participantKey || row.key
          ? "시청자_" + (row.participantKey || row.key).slice(0, 8)
          : "익명 후원";
  }
  return row;
}
function exportTimeline(journal, session, file, includeIdentity = false, filters = {}) {
  const scope=exportScope(filters);
  return writeExport(file,temporary=>writeTimeline(journal,session,temporary,includeIdentity,scope),journal.withSnapshot?.bind(journal));
}
async function writeTimeline(journal, session, file, includeIdentity = false, scope = null) {
  const { summary, seq, session:frozen=session, snapshotAt=Date.now() } = await journal.exportSnapshot(session);
  const { id, title, startedAt, endedAt, captureStartedAt, sources, replay, chatCaptureMode = "live", captureGaps = 0 } = frozen;
  const metadata = structuredClone({ id, title, startedAt, endedAt, captureStartedAt, sources, replay, chatCaptureMode, captureGaps, polls: frozen.polls || [] });
  if(scope){
    metadata.polls=[];
    if(scope.platform){metadata.sources=metadata.sources?.filter(source=>source.platform===scope.platform);if(metadata.replay)metadata.replay.sources=metadata.replay.sources?.filter(source=>source.platform===scope.platform);}
  }
  if (!includeIdentity) {
    metadata.sources = pseudonymousSources(metadata.sources);
    if (metadata.replay) metadata.replay.sources = pseudonymousSources(metadata.replay.sources);
    for (const poll of metadata.polls) {
      delete poll.youtubeId;
      delete poll.youtubeChatId;
    }
  }
  const sharedScope = exportScopeMetadata(scope, includeIdentity);
  const samples = new MarkerSamples(frozen, structuredClone(scope?scopedMarkers(frozen,scope,journal.dayOf.bind(journal)):frozen.markers||[]));
  const filtered=scope?new ChatAnalysis():null;
  const line = value => JSON.stringify(value) + "\n";
  async function* lines() {
    yield line({
      type: "manifest",
      schemaVersion: 1,
      format: "streamer-assist-timeline",
      snapshotAt,
      snapshotSeq: seq,
      session: metadata,
      timeBasis: {
        absolute: "UTC epoch milliseconds",
        relative: "timestamp - session.startedAt",
      },
      identities: includeIdentity
        ? "public-platform-identities"
        : "pseudonymous",
      textTrust: "untrusted-viewer-content",
      textPrivacy:
        "Original chat text, broadcast titles and marker notes may contain identifiers.",
      analysisMethod: "local-statistics-v1",
      scope: sharedScope,
    });
    for await (const event of scope?scopedEvents(journal,frozen,seq,scope,filtered,includeIdentity):journal.events(frozen)) {
      if (event.seq > seq) continue;
      samples.accept(event);
      yield line(maskEvent(event, startedAt, includeIdentity));
    }
    yield line({ type: "markers", markers: samples.resolved() });
    const exported = filtered?scopedSummary(filtered,frozen,sharedScope):{ ...summary };
    if (!includeIdentity)
      exported.participants = exported.participants.map((p) => ({
        ...p,
        displayName: "시청자_" + p.key.slice(0, 8),
      }));
    yield line({ type: "summary", ...exported });
  }
  let handle;
  try {
    handle = await fs.open(file, "wx", 0o600);
    await pipeline(lines(), handle.createWriteStream());
  } finally {
    try { filtered?.close(); } finally { await handle?.close(); }
  }
}
module.exports = { maskEvent, exportTimeline };
