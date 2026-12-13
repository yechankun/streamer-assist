import { useLayoutEffect, useRef } from "react";

export type PixelPoses = readonly (readonly [at: number, transform: string])[];

// A held pixel pose only needs one SVG update. Use a monotonic clock so
// late timers skip to the right pose instead of stretching the entire cycle.
export function usePixelPoses(poses: PixelPoses, cycleMs: number, playing: boolean) {
  const group = useRef<SVGGElement>(null);
  const pausedAt = useRef(0);
  useLayoutEffect(() => {
    const node = group.current;
    if (!playing || !node) return;
    const origin = performance.now() - pausedAt.current;
    let timer: number;
    const advance = () => {
      const phase = Math.max(0, performance.now() - origin) % cycleMs;
      const next = poses.findIndex(([at]) => at > phase);
      const pose = poses[(next === -1 ? poses.length : next) - 1];
      if (node.getAttribute("transform") !== pose[1]) node.setAttribute("transform", pose[1]);
      const end = next === -1 ? cycleMs : poses[next][0];
      timer = window.setTimeout(advance, Math.max(1, Math.ceil(end - phase)));
    };
    advance();
    return () => {
      window.clearTimeout(timer);
      pausedAt.current = Math.max(0, performance.now() - origin) % cycleMs;
    };
  }, [poses, cycleMs, playing]);
  return group;
}
