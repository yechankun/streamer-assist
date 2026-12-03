// Accumulate only recruitment intervals; closed time is never added on resume.
export function raffleElapsed(raffle,now){
  if(!raffle)return 0;
  const end=raffle.active?Math.min(now,raffle.endsAt??Infinity,raffle.closingAt??Infinity):(raffle.closedAt??now);
  if(!Number.isFinite(raffle.elapsedMs))return Math.max(0,end-raffle.openedAt);
  return Math.max(0,raffle.elapsedMs)+(raffle.active?Math.max(0,end-(raffle.resumedAt??raffle.openedAt)):0);
}
