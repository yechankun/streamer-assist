export type RouletteRun = {
  id: string; requestId: string; title: string; phase: "ready" | "running" | "finished";
  result: { index: number; name: string; items: { name: string; weight: number }[]; totalWeight: number; durationMs: number };
  rotationFrom: number; rotationTo: number; startedAt: number; durationMs: number; elapsedMs: number; animate: boolean;
};
