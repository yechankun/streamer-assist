import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Participant, RaffleDraw } from "./audience-types";
import { ParticipantName } from "./participant-name";
import { usePageActive } from "./activity";
import {roundNow} from './round-clock.mjs';
import {raffleReelLayout} from '../electron/raffle-reel-layout.mjs';
const textScaleEvent = "assist:text-scale";
type ReelWindow={total:number;rows:{index:number;participant:Pick<Participant, "name" | "platform"> & {key?:string;subscriber?:boolean}}[]};

export function RaffleReel({ draw, active,clockId, playback }: {
  draw: Pick<RaffleDraw, "id" | "participantCount" | "startedAt" | "endsAt">;
  active: boolean; clockId?:string; playback?: ReelWindow;
}) {
  const visible = usePageActive(), shown = active && visible;
  const viewport = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null);
  const request = useRef<{key:string;promise:Promise<ReelWindow>} | null>(null);
  const total=useRef(Math.max(1,draw.participantCount??1));
  const [loadedReel, setReel] = useState<ReelWindow|null>(null);
  const reel = playback ?? loadedReel;
  useEffect(() => {
    const element=viewport.current;
    if (playback || !shown||!element) return;
    let disposed = false;
    const load=()=>{
      if(disposed||!element.isConnected)return;
      const height=Math.ceil(Math.max(48,parseFloat(getComputedStyle(element).fontSize)*1.2+12));
      const {range}=raffleReelLayout(total.current,height,element.clientHeight),key=draw.id+':'+total.current+':'+range.start+':'+range.limit;
      if(request.current?.key!==key)request.current={key,promise:(async()=>{
        const reply=await window.assist?.call('raffle-reel',{id:draw.id,window:true,...range});
        if(!reply?.ok)throw Error(reply?.error||'추첨 명단을 불러오지 못했습니다.');
        return reply.data as ReelWindow;
      })()};
      const pending=request.current;
      void pending.promise.then(value=>{
        if(disposed||request.current!==pending)return;
        const changed=total.current!==value.total;total.current=value.total;setReel(value);
        if(changed)load();
      }).catch(error=>{if(!disposed)console.error(error);});
    };
    load();const observer=new ResizeObserver(load);observer.observe(element);
    globalThis.window.addEventListener(textScaleEvent,load);
    return () => { disposed = true;observer.disconnect();globalThis.window.removeEventListener(textScaleEvent,load); };
  }, [draw.id, shown, playback]);
  useLayoutEffect(() => {
    const window = viewport.current, strip = track.current;
    if (!window || !strip || !shown || !reel?.rows.length) return;
    const faces = new Map([...strip.children].map(face=>[Number((face as HTMLElement).dataset.index),face as HTMLDivElement]));
    const count=reel.total,step = 360 / count;
    // A reel travels a readable number of slots, rather than skipping hundreds of
    // names each second in a large roster. The winner is always face zero at rest.
    const travel = Math.min(count * 6, 36), start = (travel + 0.5) * step, end = 0;
    const duration = draw.endsAt - draw.startedAt;
    strip.dataset.startAngle = String(start); strip.dataset.endAngle = String(end);
    strip.dataset.startedAt = String(draw.startedAt);
    let frame = 0, radius = 0, bend = 1, reach = 0, edge = 0, previousAngle = NaN, lastSample = -1;
    let visible = new Set<number>(), next = new Set<number>();
    const paint = () => {
      const progress = duration <= 0 ? 1 : Math.min(1, Math.max(0, (roundNow(clockId??draw.id) - draw.startedAt) / duration));
      // Keep both windows on the same timeline on high-refresh displays.
      // A resize and the exact last pose always bypass the 120 Hz limit.
      const sample = Math.floor(progress * duration * 0.12);
      if (sample === lastSample && progress < 1) return true;
      lastSample = sample;
      const angle = start + (end - start) * (1 - (1 - progress) ** 3);
      // Skip subpixel changes near rest, but always land on the exact winner.
      if (progress < 1 && Math.abs(angle - previousAngle) * Math.PI / 180 * bend * radius < 0.1) return true;
      previousAngle = angle;
      strip.dataset.rotation = String(angle); strip.dataset.animating = String(progress < 1);
      // Keep the draw's N-slot ring, but bend its visible arc into a screen-sized
      // drum. Large rosters must not turn into an almost-flat, enormous cylinder.
      // Only front-facing names receive 3D transforms and browser texture layers.
      next.clear();
      const front = Math.floor(-angle / step);
      for (let offset = -reach; offset <= reach; offset++) {
        const index = ((front + offset) % count + count) % count;
        if (next.has(index)) continue;
        const relative = ((angle + index * step + 180) % 360 + 360) % 360 - 180;
        const radians = count === 1
          ? Math.sin(relative * Math.PI / 180) * Math.PI * 0.2
          : relative * bend * Math.PI / 180;
        if (Math.abs(radians) >= Math.PI / 2) continue;
        const cosine = Math.cos(radians), y = -radius * Math.sin(radians);
        if (Math.abs(y) > edge) continue;
        const depth = radius * (cosine - 1);
        const face = faces.get(index);if(!face)continue;next.add(index);
        if (!visible.has(index)) face.style.display = "flex";
        // Each face shares the same camera and origin at the slot center. Depth
        // narrows distant text while rotateX foreshortens it into the curved rim.
        // Keep sparse labels upright through the middle of the arc. Their
        // centers follow the same path and they still turn away at the rim.
        const tilt = count <= 3 ? radians * (radians / (Math.PI / 2)) ** 2 : radians;
        face.style.transform = `perspective(var(--reel-perspective)) translate3d(0, ${y}px, ${depth}px) rotateX(${tilt}rad)`;
        face.style.opacity = String(0.35 + cosine * 0.65);
      }
      for (const index of visible) if (!next.has(index)) faces.get(index)!.style.display = "none";
      const old = visible;
      visible = next;
      next = old;
      return progress < 1;
    };
    const measure = () => {
      // Reading clientHeight after each face's style writes forces a separate
      // style pass per name. Read once on resize, before any writes.
      const height = Math.ceil(Math.max(48, parseFloat(getComputedStyle(window).fontSize) * 1.2 + 12));
      const available = window.clientHeight;
      edge = (available + height) / 2;
      ({radius, bend, reach} = raffleReelLayout(count, height, available));
      previousAngle = NaN;
      lastSample = -1;
      window.style.setProperty("--reel-row-height", height + "px");
      window.style.setProperty("--reel-perspective", Math.max(220, radius * 2.2) + "px");
      return paint();
    };
    const tick = () => { if (paint()) frame = requestAnimationFrame(tick); };
    if (measure()) frame = requestAnimationFrame(tick);
    const observer = new ResizeObserver(measure); observer.observe(window);
    globalThis.window.addEventListener(textScaleEvent, measure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      globalThis.window.removeEventListener(textScaleEvent, measure);
      for (const index of visible) faces.get(index)!.style.display = "none";
    };
  }, [draw.id, shown, reel,clockId]);
  return <div ref={viewport} className="raffle-reel" aria-hidden="true"><div ref={track} className="raffle-reel-track" data-total={reel?.total}>{shown && reel?.rows.map(({participant,index}) => <div className="raffle-reel-row" key={participant.key ?? index} data-index={index} data-participant-key={participant.key} data-angle={index * 360 / reel.total} style={{ display: "none" }}><ParticipantName participant={participant} /></div>)}</div></div>;
}
