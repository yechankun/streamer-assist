// Only advertise reachable chats. The full selection still governs the roster.
export function raffleEntryState(raffle, connections, demo) {
  if (!raffle) return { platforms: [], notice: "참여자 모집을 먼저 시작하세요." };
  if (!raffle.active) {
    return { platforms: [], notice: raffle.candidateCount ? "모집이 종료됐습니다." : "참여자 없이 모집을 종료했습니다." };
  }
  const targets = raffle.config.platforms;
  const platforms = targets.filter(platform => platform === "demo" ? demo : connections[platform] === "연결됨");
  return { platforms, notice: platforms.length ? null : targets.length ? "모집 대기" : "선택한 플랫폼 없음" };
}

export function raffleEntryNotice(raffle, connections, demo) {
  return raffleEntryState(raffle, connections, demo).notice;
}
