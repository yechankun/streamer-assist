import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Participant, RaffleDraw } from "./audience-types";
import { ParticipantName } from "./participant-name";
import { usePageActive } from "./activity";
import {roundNow} from './round-clock.mjs';
import {raffleReelLayout} from '../electron/raffle-reel-layout.mjs';
const textScaleEvent = "assist:text-scale";
type ReelWindow={total:number;rows:{index:number;participant:Participant}[]};

export function RaffleReel({ draw, active,clockId }: { draw: RaffleDraw; active: boolean;clockId?:string }) {
  const visible = usePageActive(), shown = active && visible;
  const viewport = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null);
  const request = useRef<{key:string;promise:Promise<ReelWindow>} | null>(null);
  const total=useRef(Math.max(1,draw.participantCount??1));
  const [reel, setReel] = useState<ReelWindow|null>(null);
  useEffect(() => {
    const element=viewport.current;
    if (!shown||!element) return;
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
  }, [draw.id, shown]);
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
    let frame = 0, height = 0, radius = 0, bend = 1, visible = new Set<number>();
    const paint = () => {
      const progress = duration <= 0 ? 1 : Math.min(1, Math.max(0, (roundNow(clockId??draw.id) - draw.startedAt) / duration));
      const angle = start + (end - start) * (1 - (1 - progress) ** 3);
      strip.dataset.rotation = String(angle); strip.dataset.animating = String(progress < 1);
      // Keep the draw's N-slot ring, but bend its visible arc into a screen-sized
      // drum. Large rosters must not turn into an almost-flat, enormous cylinder.
      // Only front-facing names receive 3D transforms and browser texture layers.
      const next = new Set<number>(), front = -angle / step;
      const reach = Math.min(count, Math.ceil(90 / (step * bend)) + 1);
      for (let offset = -reach; offset <= reach; offset++) {
        const index = ((Math.floor(front) + offset) % count + count) % count;
        if (next.has(index)) continue;
        const relative = ((angle + index * step + 180) % 360 + 360) % 360 - 180;
        const radians = count === 1
          ? Math.sin(relative * Math.PI / 180) * Math.PI * 0.4
          : relative * bend * Math.PI / 180;
        if (Math.abs(radians) >= Math.PI / 2) continue;
        const cosine = Math.cos(radians), y = -radius * Math.sin(radians);
        if (Math.abs(y) > window.clientHeight / 2 + height / 2) continue;
        const depth = radius * (cosine - 1);
        const face = faces.get(index);if(!face)continue;next.add(index);
        face.style.display = "flex";
        // Each face shares the same camera and origin at the slot center. Depth
        // narrows distant text while rotateX foreshortens it into the curved rim.
        face.style.transform = `perspective(var(--reel-perspective)) translate3d(0, ${y}px, ${depth}px) rotateX(${radians}rad)`;
        face.style.opacity = String(0.35 + cosine * 0.65);
      }
      for (const index of visible) if (!next.has(index)) faces.get(index)!.style.display = "none";
      visible = next;
      return progress < 1;
    };
    const measure = () => {
      height = Math.ceil(Math.max(48, parseFloat(getComputedStyle(window).fontSize) * 1.2 + 12));
      window.style.setProperty("--reel-row-height", height + "px");
      ({radius,bend}=raffleReelLayout(count,height,window.clientHeight));
      window.style.setProperty("--reel-perspective", Math.max(220, radius * 2.2) + "px");
      paint();
    };
    const tick = () => { if (paint()) frame = requestAnimationFrame(tick); };
    measure(); tick(); const observer = new ResizeObserver(measure); observer.observe(window);
    globalThis.window.addEventListener(textScaleEvent, measure);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); globalThis.window.removeEventListener(textScaleEvent, measure); };
  }, [draw.id, shown, reel,clockId]);
  return <div ref={viewport} className="raffle-reel" aria-hidden="true"><div ref={track} className="raffle-reel-track" data-total={reel?.total}>{shown && reel?.rows.map(({participant,index}) => <div className="raffle-reel-row" key={participant.key} data-index={index} data-participant-key={participant.key} data-angle={index * 360 / reel.total} style={{ display: "none" }}><ParticipantName participant={participant} /></div>)}</div></div>;
}
