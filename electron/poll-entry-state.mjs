// Current participation availability is separate from retained tally origins.
export function pollEntryState(poll, connections, demo) {
  if (!poll) return { platforms: [], chat: false, native: false, notice: "투표를 먼저 시작하세요." };
  if (!poll.active) return { platforms: [], chat: false, native: false, notice: "투표가 종료됐습니다." };
  const targets = poll.platforms || [];
  const platforms = targets.filter(platform => platform === "demo" ? demo : connections[platform] === "연결됨");
  return {
    platforms,
    chat: platforms.some(platform => poll.mode !== "native" || platform !== "youtube"),
    native: poll.mode === "native" && platforms.includes("youtube"),
    notice: platforms.length ? null : targets.length ? "투표 대기" : "선택한 플랫폼 없음",
  };
}
