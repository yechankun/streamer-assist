import { useLayoutEffect, useRef } from "react";

// Both bars have a fixed layout box. Repeatedly tweening a fraction of a
// percentage point can keep the compositor busy for an entire busy poll.
export function VoteFill({ share }: { share: number | null }) {
  const fill = useRef<HTMLDivElement>(null);
  const previous = useRef<{ share: number; at: number } | null>(null);
  useLayoutEffect(() => {
    const node = fill.current;
    if (!node) return;
    const last = previous.current;
    const at = performance.now();
    const tinyStep = share !== null && last && at - last.at < 400 && Math.abs(share - last.share) < 0.005;
    node.style.transitionDuration = tinyStep ? "0s" : "";
    previous.current = share === null ? null : { share, at };
  }, [share]);

  // Translation retains the rounded end on the bar.
  return <div ref={fill} className="broadcast-fill"
    style={share === null ? { width: "0%" } : {
      transform: "translateX(" + (share * 100 - 100) + "%)",
    }} />;
}
