import type { Platform, ParticipationPlatform } from "../src/platforms";
export type PollEntryState = { platforms: ParticipationPlatform[]; chat: boolean; native: boolean; notice: string | null };
export function pollEntryState(
  poll: { active: boolean; mode: string; platforms?: ParticipationPlatform[] } | null | undefined,
  connections: Partial<Record<Platform, string>>, demo: boolean
): PollEntryState;
