import type { ParticipationPlatform } from "./platforms";

type OutputRound = { kind: "raffle" | "poll" | "donation"; id: string };
type OutputWheel = { id: string; epoch: number; title: string };
export type OutputSource = OutputRound | { kind: "roulette"; id: string; epoch: number };
export type OutputStatus = {
  open: boolean;
  source: OutputSource | { kind: "break" } | null;
  wheels: OutputWheel[];
};
export type OutputName = { name: string; platform: ParticipationPlatform };

type Timed = { seconds: number | null; platforms: ParticipationPlatform[]; title: string };
export type OutputPoll = Timed & {
  kind: "poll" | "donation"; phase: "open" | "paused" | "closed" | "pending" | "closing";
  options: string[]; counts: number[] | null; hidden: boolean;
  native: boolean; prefix: string | null; pending: boolean; unavailable: boolean; stored: boolean;
  price: { amount: number; currency: string; plural: boolean } | null;
};
export type OutputRaffle = Timed & {
  kind: "raffle"; phase: "open" | "paused" | "closed"; count: number; eligibilityRevision: number;
  revision: number; size: number; subscribersOnly: boolean; keyword: string | null;
};
export type OutputDrawing = {
  kind: "drawing"; title: string; turn: string; elapsed: number; duration: number; total: number;
  rows: { index: number; participant: OutputName }[];
};
export type OutputWinner = {
  kind: "winner"; title: string; turn: string; animations: boolean; character: boolean; winner: OutputName;
};
export type OutputRoulette = {
  kind: "roulette"; title: string; items: { name: string; weight: number; colorSlot: number }[];
  running: boolean; winner: number | null; rotation: number; from: number; duration: number; elapsed: number;
};
export type OutputFrame = { sequence: number } & (
  | { kind: "standby" } | { kind: "break"; seconds: number } | OutputPoll
  | OutputRaffle | OutputDrawing | OutputWinner | OutputRoulette
);
