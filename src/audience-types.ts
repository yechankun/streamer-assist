import type { ParticipationPlatform } from "./platforms";
export type AudiencePlatform = ParticipationPlatform;
export type Participant = {
  key: string;
  platform: AudiencePlatform;
  userId: string;
  name: string;
  subscriber: boolean;
  eligible?: boolean;
};
export type RaffleDraw = {
  id: string;
  winner: Participant;
  participantCount?: number;
  startedAt: number;
  endsAt: number;
};
export type WinnerChatMessage = {
  position?: number;
  token?: string;
  id: string | null;
  text: string;
  timestamp: number;
  receivedAt: number;
};
export type WinnerChat = {
  visibility?: { hidden: boolean; revision: number };
  loading?:boolean;
  drawId: string;
  lastMessage: WinnerChatMessage | null;
  messages: WinnerChatMessage[];
  messageCount: number;
};
export type RaffleState = {
  id: string;
  settingsRevision?: number;
  dataPlatforms?: AudiencePlatform[];
  title: string;
  active: boolean;
  openedAt: number;
  resumedAt?: number;
  elapsedMs?: number;
  endsAt: number | null;
  closedAt?: number;
  reason?: string;
  config: {
    platforms: AudiencePlatform[];
    entryMode: "any" | "keyword";
    keyword: string;
    subscribersOnly: boolean;
    excludeWinners: boolean;
    timerSeconds: number | null;
  };
  hasDemoCandidates: boolean;
  candidateCount: number;
  rosterRevision?: number;
  rosterEditRevision?: number;
  eligibilityRevision?: number;
  eligibleCount: number;
  draws: RaffleDraw[];
  latestDraw: RaffleDraw | null;
  winnerChat?: WinnerChat | null;
};
export type DonationPoll = {
  id: string;
  dataPlatforms?: AudiencePlatform[];
  resultsHidden?: boolean;
  settingsRevision?: number;
  timerDurationSeconds?: number|null;
  question: string;
  options: string[];
  counts: number[];
  platforms: AudiencePlatform[];
  active: boolean;
  mode: "donation";
  chatPrefix: string;
  openedAt: number;
  closedAt?: number;
  endsAt: number | null;
  donation: { currency: string; minimumMicros: number; plural: boolean };
  acceptedEvents: number;
  ignoredCurrency: number;
  reason?: string;
};
export type AudienceState = {
  raffle: RaffleState | null;
  donationPoll: DonationPoll | null;
};
