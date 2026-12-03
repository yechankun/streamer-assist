import type { ReplaySource } from "./replay";

export function replayVideo(input: string, startedAt: number): ReplaySource {
  const url = new URL(input.trim());
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(url.hostname))
    throw Error("YouTube 다시보기 채팅 수집은 지원하지 않습니다. 방송 중 실시간 저장을 이용하세요.");
  if (url.protocol !== "https:" || url.username || url.password) throw Error("HTTPS 다시보기 주소를 사용하세요.");
  const platform = ["twitch.tv", "www.twitch.tv"].includes(url.hostname) ? "twitch" : url.hostname === "chzzk.naver.com" ? "chzzk" : null;
  const id = url.pathname.match(platform === "twitch" ? /^\/videos\/(\d+)\/?$/ : /^\/video\/(\d+)\/?$/)?.[1];
  if (!platform || !id) throw Error("Twitch·치지직 영상 주소를 입력하세요.");
  return { platform, videoId: id, url: platform === "twitch" ? "https://www.twitch.tv/videos/" + id : "https://chzzk.naver.com/video/" + id, startedAt, startTimeEdited: false, collectionScope:'video' };
}

export function replaySourceKey(source: ReplaySource): string {
  try { const video = replayVideo(source.url, source.startedAt); return video.platform + ":" + video.videoId; }
  catch { return source.platform + ":" + source.videoId; }
}

export function replayJobSourceKey(sources: ReplaySource[] = []): string {
  return JSON.stringify(sources.map(replaySourceKey).sort());
}

export function replaySources(draft: ReplaySource[], saved: ReplaySource[] = []): ReplaySource[] {
  const current = new Map(saved.map(source => [replaySourceKey(source), source]));
  return draft.map(source => {
    const applied = current.get(replaySourceKey(source));
    if (!applied) return source;
    return { ...source, ...applied, draftStartEdited: source.draftStartEdited,
      ...(source.collectionScope==='recording'&&source.recordingKey?{collectionScope:'recording',recordingKey:source.recordingKey,match:source.match}:{}),
      ...(source.draftStartEdited ? { startedAt: source.startedAt, startTimeEdited: true } : {}) };
  });
}

export function mergeReplayDiscovery(current: ReplaySource[], found: ReplaySource[], before: ReplaySource[]): ReplaySource[] {
  const currentByKey = new Map(current.map(source => [replaySourceKey(source), source]));
  const removed = new Set(before.map(replaySourceKey).filter(key => !currentByKey.has(key)));
  const result = new Map(current.filter(source => source.selectionOrigin !== 'discovered' || source.draftStartEdited)
    .map(source => [replaySourceKey(source), source]));
  for (const source of found) {
    const key = replaySourceKey(source); if (removed.has(key)) continue;
    const existing = currentByKey.get(key);
    result.set(key, { ...existing, ...source,
      ...(existing?.collectionScope==='video'?{collectionScope:'video' as const}:{}),
      selectionOrigin: existing && (existing.selectionOrigin !== 'discovered' || existing.draftStartEdited) ? 'manual' : 'discovered',
      ...(existing?.draftStartEdited ? { startedAt: existing.startedAt, startTimeEdited: true, draftStartEdited: true } : {}) });
  }
  return [...result.values()];
}

export function replayLocalTime(timestamp: number): string {
  return new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60000).toISOString().slice(0, 23);
}

export function replayTime(value: string, previous: number): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(value)) return NaN;
  const wallTime = Date.parse(value + "Z");
  if (!Number.isFinite(wallTime)) return NaN;
  // During the repeated autumn hour, keep the original UTC offset when the
  // edited wall clock still exists at that offset.
  const sameOffset = wallTime + new Date(previous).getTimezoneOffset() * 60000;
  return replayLocalTime(sameOffset) === new Date(wallTime).toISOString().slice(0, 23) ? sameOffset : new Date(value).getTime();
}
