import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {roundNow} from './round-clock.mjs';
export const PageActivityContext = createContext(true);
// Deliberate broadcast draws have their own saved control, separate from UI motion.
export const DrawAnimationsContext = createContext(true);
export const useDrawAnimations = () => useContext(DrawAnimationsContext);
const visible = () => document.visibilityState !== "hidden";
const subscribe = (notify: () => void) => { document.addEventListener("visibilitychange", notify); return () => document.removeEventListener("visibilitychange", notify); };
export const useDocumentVisible = () => useSyncExternalStore(subscribe, visible, () => true);
export const usePageActive = () => { const page = useContext(PageActivityContext), documentVisible = useDocumentVisible(); return page && documentVisible; };
// Background completion is a single wake-up; elapsed UI clocks pause while hidden.
export function useActivityClock(running: boolean, deadline?: number, fast = false,clock=Date.now) {
  const active = usePageActive();
  const [sample, setSample] = useState(() => ({ time: clock(), deadline, running, active,clock }));
  // A new deadline must render against a fresh sample before effects run.
  const now = sample.deadline === deadline && sample.running === running && sample.active === active && sample.clock===clock ? sample.time : clock();
  const pending = Number.isFinite(deadline) && now < deadline!;
  const milliseconds = fast && pending ? 80 : 1000;
  useEffect(() => {
    const read = () => ({ time: clock(), deadline, running, active,clock });
    setSample(read());
    if (!active) {
      if (Number.isFinite(deadline) && deadline! > clock()) {
        const timer = setTimeout(() => setSample(read()), Math.min(0x7fffffff, deadline! - clock() + 1));
        return () => clearTimeout(timer);
      }
      return;
    }
    if (!running && !pending) return;
    // Independently mounted windows update at the same deadline boundaries.
    const delay = () => milliseconds - ((clock() - (deadline ?? 0)) % milliseconds + milliseconds) % milliseconds;
    let timer: ReturnType<typeof setTimeout>, stopped = false;
    const tick = () => { if (stopped) return; setSample(read()); timer = setTimeout(tick, Math.max(1, delay())); };
    timer = setTimeout(tick, Math.max(1, delay()));
    return () => { stopped = true; clearTimeout(timer); };
  }, [active, running, deadline, pending, milliseconds,clock]);
  return now;
}
export function useRoundActivityClock(id:string|undefined,running:boolean,deadline?:number,fast=false){const clock=useMemo(()=>()=>roundNow(id),[id]);return useActivityClock(running,deadline,fast,clock);}
