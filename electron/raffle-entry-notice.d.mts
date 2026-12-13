import type { RaffleState } from "../src/audience-types";
import type { Platform, ParticipationPlatform } from "../src/platforms";

export function raffleEntryState(
  raffle: Pick<RaffleState, "active" | "candidateCount" | "config"> | null | undefined,
  connections: Partial<Record<Platform, string>>, demo: boolean
): { platforms: ParticipationPlatform[]; notice: string | null };

export function raffleEntryNotice(
  raffle: RaffleState, connections: Record<Platform, string>, demo: boolean
): string | null;
