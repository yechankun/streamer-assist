import { useTabState, TabDraftContext, rouletteStorageKey } from "./workspace-state";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./icons";
import { HelpTip } from "./help-tip";
import { useTextScale } from "./text-size";
import { changeScreen } from "./presentation";
import { useDrawAnimations, usePageActive } from "./activity";
import { wheelColors as colors, wheelTextColor, rouletteChance } from "./roulette-display";
import {normalizeChoiceLabel,validChoiceLabel} from '../electron/choice-label.mjs';
import {rouletteColorSlot,normalizeRouletteColors} from '../electron/roulette-color-slots.mjs';
import {keyboardFocusToken,canRestoreKeyboardFocus,type KeyboardFocusToken} from './keyboard-focus';

export type RouletteItem = { name: string; weight: number; colorSlot?:number };
export type RouletteImport = {
  id: string;
  title: string;
  items: RouletteItem[];
  focus?:KeyboardFocusToken|null;
};
type Entry = RouletteItem & { id: number; weightDraft?: string };
type WheelItem = RouletteItem & { id?: number };
const maxWeight = 1000000000;
const blankItems = (): Entry[] => [{ id: 1, name: "", weight: 1 }, { id: 2, name: "", weight: 1 }];
function loadItems(id = "roulette"): Entry[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(rouletteStorageKey("items", id)) ?? "[]",
    );
    if (!Array.isArray(saved) || saved.length > 12 || !saved.length) return blankItems();
    return normalizeRouletteColors(saved.map((item, id) => ({
      id,
      name: typeof item?.name === "string" ? item.name.slice(0, 50) : "",
      weight:
        typeof item?.weight === "number" && Number.isFinite(item.weight)
          ? item.weight
          : 1,
      ...(typeof item?.weightDraft === "string" ? { weightDraft: item.weightDraft.slice(0, 100) } : {}),
      ...(Number.isInteger(item?.colorSlot)?{colorSlot:item.colorSlot}:{}),
    })));
  } catch {
    return blankItems();
  }
}
function segments(items: WheelItem[]) {
  const safeItems = items.map((item) => ({
    ...item,
    weight:
      Number.isFinite(item.weight) && item.weight > 0
        ? Math.min(maxWeight, item.weight)
        : 0,
  }));
  const total = safeItems.reduce((sum, item) => sum + item.weight, 0);
  let start = 0;
  return safeItems.map((item, index) => {
    const end = start + (total ? (item.weight / total) * 360 : 0);
    const segment = { ...item, index, start, end, middle: (start + end) / 2 };
    start = end;
    return segment;
  });
}
type WheelSegment = ReturnType<typeof segments>[number]&{retiring?:boolean};
type PreviewArc = { key: number; degrees: number };
const segmentKey = (item: WheelSegment) => item.id ?? item.index;
const labelRadius = 120;
const labelCharacters = new Intl.Segmenter("ko", { granularity: "grapheme" });
// A horizontal label must fit between the two dividers and inside the rim,
// including when the disc comes to rest at a different angle.
function wheelLabel(item: WheelSegment, scale: number) {
  const halfAngle = Math.min(180, item.end - item.start) * Math.PI / 360;
  const room = Math.min(184 - labelRadius, labelRadius * Math.sin(halfAngle)) - 3;
  const size = 13 * scale;
  if (room <= size / 2) return;
  const width = 2 * Math.sqrt(room ** 2 - (size / 2) ** 2);
  const units = (text: string) => Array.from(text).reduce((n, c) => n + (c === " " ? 0.4 : 1), 0);
  const length = units(item.name);
  if (length * size <= width) return [item.name];

  // A broad segment can hold two lines. Prefer a word break near the centre.
  const lineWidth = Math.sqrt(Math.max(0, (room * 2 / size) ** 2 - 2.4 ** 2));
  // Keep the existing text budget so dense choices still use their legend number.
  if (lineWidth >= 4 && length <= Math.min(11 / scale, lineWidth * 2)) {
    let best: string[] | undefined;
    let score = Infinity;
    let left = 0;
    for (const { index, segment } of labelCharacters.segment(item.name)) {
      const right = length - left;
      if (left > lineWidth) break;
      if (right <= lineWidth && segment !== " ") {
        const cost = Math.abs(left - right) + (item.name[index - 1] === " " ? 0 : lineWidth);
        if (cost < score) {
          best = [item.name.slice(0, index), item.name.slice(index)];
          score = cost;
        }
      }
      left += units(segment);
    }
    if (best) return best;
  }
  const number = String(item.index + 1);
  if (number.length * size * 0.7 <= width) return [number];
}
function point(angle: number, radius = 184) {
  const radians = ((angle - 90) * Math.PI) / 180;
  return [200 + radius * Math.cos(radians), 200 + radius * Math.sin(radians)];
}
function wedge(start: number, end: number) {
  // Near a full circle, endpoints can collapse to the same renderer pixel.
  // Split long arcs so the broad slice remains filled without erasing a small
  // neighbour or changing either slice's actual probability.
  const count = Math.ceil((end - start) / 180);
  const arcs = Array.from({ length: count }, (_, index) =>
    "A184 184 0 0 1 " + point(start + (end - start) * (index + 1) / count).join(" "));
  return "M200 200L" + point(start).join(" ") + arcs.join(" ") + "Z";
}
export function Wheel({
  items,
  rotation = 0,
  spinning = false,
  winner = null,
  durationMs = 4000,
  fromRotation,
  elapsedMs,
  slices,
  morphing = false,
}: {
  items: RouletteItem[];
  rotation?: number;
  spinning?: boolean;
  winner?: number | null;
  durationMs?: number;
  fromRotation?: number;
  elapsedMs?: number;
  slices?: WheelSegment[];
  morphing?: boolean;
}) {
  const discRef = useRef<SVGSVGElement>(null);
  const textScale = useTextScale();
  const displayed:WheelSegment[] = (slices ?? segments(items)).filter(item => item.end > item.start);
  const selected = winner === null ? undefined : displayed.find(item => item.index === winner);
  const previousRotation = useRef(rotation);
  useLayoutEffect(() => {
    // A transferred renderer mounts with the final angle already in its style.
    // Resume from the canonical starting angle rather than that initial style.
    const from = fromRotation ?? previousRotation.current;
    previousRotation.current = rotation;
    if (
      !spinning ||
      from === rotation ||
      durationMs <= 0
    )
      return;
    // Resume the same spin clock after transferring this tool to another renderer.
    const animation = discRef.current?.animate(
      [
        { transform: "rotate(" + from + "deg)" },
        { transform: "rotate(" + rotation + "deg)" },
      ],
      { duration: durationMs, easing: "cubic-bezier(.1,.7,.12,1)" },
    );
    if (animation && elapsedMs !== undefined) animation.currentTime = Math.min(durationMs, Math.max(0, elapsedMs));
    return () => animation?.cancel();
  }, [rotation, spinning, durationMs, fromRotation]);
  return (
    <div className={"wheel-frame" + (spinning ? " spinning" : "")} data-morphing={morphing}>
      <div className="wheel-pointer" aria-hidden="true" />
      <svg
        ref={discRef}
        className="roulette-disc"
        viewBox="0 0 400 400"
        role="img"
        aria-label="가중치에 따른 룰렛"
        style={{
          transform: "rotate(" + rotation + "deg)",
        }}
        data-wheel-angle={rotation}
      >
        <circle cx="200" cy="200" r="192" className="wheel-rim" />
        <circle cx="200" cy="200" r="184" className="wheel-empty" />
        {displayed.map((item) => {
            const color=item.retiring?'var(--surface-raised)':colors[rouletteColorSlot(item,item.index)];
            const label = point(item.middle, labelRadius);
            const caption = item.retiring ? undefined : wheelLabel(item, textScale);
            return (
              <g
                key={segmentKey(item)}
                data-segment={item.retiring?undefined:item.index}
                data-retiring={item.retiring||undefined}
                aria-hidden={item.retiring||undefined}
                data-segment-key={segmentKey(item)}
                data-start-angle={item.start}
                data-end-angle={item.end}
                data-middle-angle={item.middle}
              >
                {item.end - item.start >= 360 ? (
                  <circle cx="200" cy="200" r="184" fill={color} />
                ) : (
                  <path
                    d={wedge(item.start, item.end)}
                    fill={color}
                  />
                )}
                {caption && (
                  <text
                    x={label[0]}
                    y={label[1]}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    style={{
                      fill: wheelTextColor(color),
                      transformOrigin: label[0] + "px " + label[1] + "px",
                      transform: "rotate(" + (-rotation % 360) + "deg)",
                    }}
                  >
                    {caption.map((line, index) => (
                      <tspan key={index} x={label[0]} y={label[1] + (index - (caption.length - 1) / 2) * 16 * textScale}>{line}</tspan>
                    ))}
                  </text>
                )}
                {!item.retiring&&<title>{item.name + " · 가중치 " + item.weight}</title>}
              </g>
            );
          })}
        {/* Draw separators only when both adjacent slices have room for them.
            A radial stroke must never paint over a small positive slice. */}
        {displayed.length > 1 && displayed.map((item, index) => {
          const previous = displayed[(index + displayed.length - 1) % displayed.length];
          if (item.end - item.start < 2 || previous.end - previous.start < 2) return null;
          const edge = point(item.start);
          return <line key={segmentKey(item)} x1="200" y1="200" x2={edge[0]} y2={edge[1]} stroke="var(--bg)" strokeWidth="1.5" pointerEvents="none" />;
        })}
        {/* Subpixel probabilities retain their true angle. A separate winner
            marker identifies their colour without inflating their chance. */}
        {selected && selected.end - selected.start < 2 && (() => {
          const position = point(selected.middle, 154);
          return <circle data-winner-segment={selected.index} cx={position[0]} cy={position[1]} r="6" fill={colors[rouletteColorSlot(selected,selected.index)]} stroke="var(--text)" strokeWidth="1.5" pointerEvents="none" />;
        })()}
        <circle
          cx="200"
          cy="200"
          r="184"
          fill="none"
          stroke="var(--border-hover)"
          strokeWidth="1"
        />
      </svg>
      <div className={"wheel-center" + (winner !== null ? " selected" : "")}>
        <Icon
          name={spinning ? "refresh" : winner !== null ? "check" : "roulette"}
          size={27}
        />
      </div>
    </div>
  );
}
function PreviewWheel({ items }: { items: WheelItem[] }) {
  const active = usePageActive();
  const [arcs, setArcs] = useState<PreviewArc[]>([]);
  const [morphing, setMorphing] = useState(false);
  const current = useRef<PreviewArc[]>([]);
  // Retarget from the frame React has actually committed to the wheel.
  useLayoutEffect(() => { current.current = arcs; }, [arcs]);
  const metadata = useRef(new Map<number, WheelSegment>());
  const targets = segments(items);
  const targetArcs = targets.map(item => ({ key: segmentKey(item), degrees: item.end - item.start }));
  const signature = targetArcs.map(item => `${item.key}:${item.degrees}`).join("|");
  useLayoutEffect(() => {
    for (const item of targets) metadata.current.set(segmentKey(item), item);
  }, [items]);
  useLayoutEffect(() => {
    let frame = 0;
    const finish = () => {
      setArcs(targetArcs);
      setMorphing(false);
      metadata.current = new Map(targetArcs.map(item => [item.key, metadata.current.get(item.key)!]));
    };
    if (!active) { finish(); return; }
    const from = new Map(current.current.map(item => [item.key, item.degrees]));
    const to = new Map(targetArcs.map(item => [item.key, item.degrees]));
    // Keep retiring slices until they shrink away; new slices start at zero.
    const order = current.current.map(item => item.key);
    for (const [index, item] of targetArcs.entries()) {
      if (order.includes(item.key)) continue;
      const next = targetArcs.slice(index + 1).find(candidate => order.includes(candidate.key));
      order.splice(next ? order.indexOf(next.key) : order.length, 0, item.key);
    }
    const changes = order.map(key => ({ key, from: from.get(key) ?? 0, to: to.get(key) ?? 0 }));
    if (changes.every(item => Math.abs(item.from - item.to) < 0.0001)) { finish(); return; }
    const startedAt = performance.now();
    setMorphing(true);
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - startedAt) / 420));
      if (progress === 1) { flushSync(finish); return; }
      const eased = 1 - (1 - progress) ** 3;
      const next = changes.map(item => ({ key: item.key, degrees: item.from + (item.to - item.from) * eased }));
      flushSync(() => setArcs(next));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [signature, active]);
  const latest = new Map(targets.map(item => [segmentKey(item), item]));
  let angle = 0;
  const displayed = arcs.flatMap(arc => {
    const item = latest.get(arc.key) ?? metadata.current.get(arc.key);
    const start = angle;
    angle += arc.degrees;
    return item ? [{ ...item, retiring:!latest.has(arc.key), start, end: angle, middle: (start + angle) / 2 }] : [];
  });
  return <Wheel items={items} slices={displayed} morphing={morphing && active} />;
}
export type RouletteImportOption={id:string;kind:'poll'|'donation';title:string;total:number;hidden?:boolean};
function PollImportPicker({options,disabled,onImport}:{options:RouletteImportOption[];disabled:boolean;onImport:(id?:string)=>void}){
  const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
  useEffect(()=>{
    if(!open)return;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);};
  },[open]);
  return <div ref={root} className="roulette-import-picker">
    <button ref={trigger} className="secondary roulette-import" disabled={disabled}
      title={disabled?'득표수가 있는 투표를 종료한 후 가져올 수 있습니다.':'종료된 투표의 득표수를 가중치로 가져옵니다.'}
      aria-haspopup={options.length>1?'menu':undefined} aria-expanded={options.length>1?open:undefined}
      onClick={()=>options.length>1?setOpen(!open):onImport(options[0]?.id)}><Icon name="poll" size={16}/> 투표 결과 가져오기</button>
    {open&&<div className="roulette-import-menu" role="menu" aria-label="가져올 투표 선택" onKeyDown={event=>{
      const controls=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')],at=controls.indexOf(document.activeElement as HTMLButtonElement);
      if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?controls.length-1:(at+(event.key==='ArrowDown'?1:-1)+controls.length)%controls.length;controls[next]?.focus();}
    }}>{options.map(source=><button type="button" role="menuitem" key={source.id} data-poll-kind={source.kind} onClick={()=>{setOpen(false);onImport(source.id);}}>
      <span><small>{source.kind==='donation'?'도네 투표':'숫자 투표'}</small><strong title={source.title}>{source.title}</strong></span><b>{source.hidden?'결과 가림':source.total.toLocaleString()+'표'}</b>
    </button>)}</div>}
  </div>;
}
export function RoulettePage({
  active,
  imported,
  canImport,
  importOptions=[],
  onImport,
  onSpinningChange,
}: {
  active: boolean;
  imported: RouletteImport | null;
  canImport: boolean;
  importOptions?:RouletteImportOption[];
  onImport: (id?:string) => void;
  onSpinningChange: (spinning: boolean) => void;
}) {
  const context = useContext(TabDraftContext);
  const drawAnimations = useDrawAnimations();
  const run = context.rouletteRun;
  const pageActive = usePageActive();
  const textScale = useTextScale();
  const legend = useRef<HTMLOListElement>(null);
  const seedId = typeof context.draft.__seedFrom === "string" ? context.draft.__seedFrom : context.id;
  const [items, setItems] = useTabState<Entry[]>("roulette.items", () => run ? run.result.items.map((item,index)=>({...item,id:index+1})) : loadItems(seedId));
  const nextId = useRef(Math.max(99, ...items.map(item => item.id)) + 1);
  const [title, setTitle] = useTabState("roulette.title", () => {
    if (run) return run.title;
    try {
      return (
        localStorage.getItem(rouletteStorageKey("title", seedId)) ?? ""
      ).slice(0, 100);
    } catch {
      return "";
    }
  });
  const itemInputs = useRef<(HTMLInputElement | null)[]>([]);
  const titleInput=useRef<HTMLInputElement>(null),heading=useRef<HTMLHeadingElement>(null),spinButton=useRef<HTMLButtonElement>(null);
  const navigationFocus=useRef<{token:KeyboardFocusToken;view:'setup'|'stage'}|null>(null),importFocusSeen=useRef<string|null>(null);
  const returnFocus=useRef<{token:KeyboardFocusToken;requestId:string;done:boolean}|null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const titleId = useId();
  const [view, setView] = useTabState<"setup" | "stage">("roulette.view", run ? "stage" : "setup");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null), pendingRequest = useRef<string | null>(null), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [dismissedRun, setDismissedRun] = useTabState<string | null>("roulette.dismissedRun", null);
  const spinning = run?.phase === "ready" || run?.phase === "running" || !!submitted && run?.requestId !== submitted;
  useLayoutEffect(()=>{
    const request=navigationFocus.current;
    if(!active){navigationFocus.current=null;return;}
    if(!request||request.view!==view)return;
    navigationFocus.current=null;const target=view==='stage'?heading.current:titleInput.current;
    if(target&&canRestoreKeyboardFocus(request.token))target.focus({preventScroll:true});
  },[view,active]);
  useLayoutEffect(()=>{
    if(!imported?.focus||importFocusSeen.current===imported.id||active&&view!=='stage')return;
    importFocusSeen.current=imported.id;
    if(active&&heading.current&&canRestoreKeyboardFocus(imported.focus))heading.current.focus({preventScroll:true});
    void window.assist?.workspace('roulette-focus-consumed',{id:context.id,importId:imported.id}).catch(()=>{});
  },[imported?.id,active,view,context.id]);
  useLayoutEffect(()=>{
    const request=returnFocus.current;
    if(!active){returnFocus.current=null;return;}
    if(!request||!request.done||spinning)return;
    const frame=requestAnimationFrame(()=>{
      if(returnFocus.current!==request)return;
      returnFocus.current=null;
      if(spinButton.current&&canRestoreKeyboardFocus(request.token,spinButton.current))spinButton.current.focus({preventScroll:true});
    });
    return()=>cancelAnimationFrame(frame);
  },[spinning,submitted,active]);
  const winner = run?.phase === "finished" && run.id !== dismissedRun ? run.result.index : null;
  useLayoutEffect(()=>{
    const node=legend.current,row=node?.querySelector<HTMLElement>('li.chosen');
    if(winner===null||!pageActive||view!=='stage'||!node||!row)return;
    const reveal=()=>{
      if(!node.clientHeight)return;
      const viewport=node.getBoundingClientRect(),chosen=row.getBoundingClientRect(),style=getComputedStyle(node);
      const top=viewport.top+parseFloat(style.paddingTop),bottom=viewport.bottom-parseFloat(style.paddingBottom);
      // Scroll this list only; result presentation must not move the window or focus.
      if(chosen.bottom>bottom)node.scrollTop+=chosen.bottom-bottom;
      else if(chosen.top<top)node.scrollTop+=chosen.top-top;
    };
    reveal();const observer=new ResizeObserver(reveal);observer.observe(node);observer.observe(row);
    return()=>observer.disconnect();
  },[winner,run?.id,pageActive,view,textScale]);
  const rotation = !run || run.id === dismissedRun ? 0 : run.phase === "ready" ? run.rotationFrom : run.rotationTo;
  const spinLocked = useRef(spinning);
  useLayoutEffect(() => { spinLocked.current = spinning; }, [spinning]);
  useEffect(() => onSpinningChange(spinning), [spinning, onSpinningChange]);
  useEffect(() => {
    if (run?.phase !== "ready" || pendingRequest.current === run.requestId) return;
    // A moved/cloned tool can acknowledge the same draw even if the renderer
    // that requested it disappeared before receiving its IPC reply.
    void window.assist?.workspace("roulette-start", { id: context.id, runId: run.id }).then(reply => {
      if (!reply.ok && mounted.current) setError(reply.error || "룰렛을 시작하지 못했습니다.");
    }).catch(() => {});
  }, [run?.id, run?.phase, context.id, submitted]);
  const clock = useRef({ id: "", started: 0 });
  if (run?.phase === "running" && clock.current.id !== run.id) clock.current = { id: run.id, started: performance.now() - run.elapsedMs };
  const elapsedMs = run?.phase === "running" ? Math.max(0, performance.now() - clock.current.started) : 0;
  function clearResult() {
    if (!run) return;
    setDismissedRun(run.id);
    void window.assist?.workspace("roulette-dismiss", { id: context.id, runId: run.id }).catch(() => {});
  }
  const outcome = useRef<HTMLDivElement>(null);
  // A restored result has already been presented. Only a new completed draw
  // gets a reveal; showing a hidden tab must not restart a CSS entrance.
  const revealedResult = useRef(winner === null ? null : run?.id);
  useLayoutEffect(() => {
    if (winner === null || revealedResult.current === run?.id) return;
    revealedResult.current = run?.id;
    if (!drawAnimations || !run?.animate || !pageActive) return;
    const animation = outcome.current?.animate([{ opacity: 0, transform: "scale(.92)" }, { opacity: 1, transform: "scale(1)" }],
      { duration: 550, easing: "cubic-bezier(.18,.8,.25,1)", fill: "both" });
    const highlight = outcome.current?.closest(".roulette-stage")?.querySelector(".roulette-legend li.chosen")?.animate(
      [{ boxShadow: "0 0 0 8px var(--accent-soft)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 700, easing: "ease" });
    return () => { animation?.cancel(); highlight?.cancel(); };
  }, [winner, run?.id, run?.animate, drawAnimations, pageActive]);
  useEffect(() => {
    if(window.assist)return; // Desktop caches are saved atomically with host field requests.
    try {
      localStorage.setItem(
        rouletteStorageKey("items", context.id),
        JSON.stringify(items.map(({ name, weight, weightDraft, colorSlot }) => ({ name, weight, weightDraft, colorSlot }))),
      );
      localStorage.setItem(rouletteStorageKey("title", context.id), title);
    } catch {}
  }, [items, title, context.id]);
  const [lastImport, setLastImport] = useTabState<string | null>("roulette.lastImport", null);
  useEffect(() => {
    if (!imported || imported.id === lastImport || spinLocked.current)
      return;
    setLastImport(imported.id);
    setItems(imported.items.map((item) => ({ ...item, id: nextId.current++ })));
    setTitle(imported.title);
    clearResult();
    setError("");
    setView("stage");
  }, [imported]);
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
  const previewItems = items.map(item => ({
    id: item.id,
    colorSlot:item.colorSlot,
    name: normalizeChoiceLabel(item.name),
    weight: validChoiceLabel(item.name) && Number.isSafeInteger(item.weight) && item.weight > 0 && item.weight <= maxWeight ? item.weight : 0,
  }));
  const previewTotalWeight = previewItems.reduce((sum, item) => sum + item.weight, 0);
  const valid =
    items.length >= 2 &&
    items.length <= 12 &&
    totalWeight > 0 &&
    items.every(
      (item) =>
        validChoiceLabel(item.name) &&
        (item.weightDraft === undefined || item.weightDraft.trim() !== "") &&
        Number.isSafeInteger(item.weight) &&
        item.weight >= 0 &&
        item.weight <= maxWeight,
    ) &&
    new Set(items.map((item) => normalizeChoiceLabel(item.name))).size === items.length;
  function addItem() {
    if (items.length >= 12) return;
    const used=new Set(items.map(rouletteColorSlot)),colorSlot=colors.findIndex((_,index)=>!used.has(index));
    setItems([...items, { id: nextId.current++, name: "", weight: 1, colorSlot }]);
    clearResult();
    setError("");
    requestAnimationFrame(() => {
      itemInputs.current[items.length]?.focus();
      listRef.current?.scrollTo({
        top: listRef.current.scrollHeight,
        behavior: "smooth",
      });
    });
  }
  async function spin() {
    if (spinLocked.current || !valid) return;
    spinLocked.current = true;
    const requestId = crypto.randomUUID(),token=keyboardFocusToken();
    returnFocus.current=token?{token,requestId,done:false}:null;
    pendingRequest.current = requestId;setSubmitted(requestId);
    setError("");
    try {
      const reply = await window.assist?.call("roulette-spin", {
        instanceId: context.id, requestId, rotation, title,epoch:context.epoch,
        items: items.map(({ name, weight }) => ({ name, weight })),
      });
      if (!reply?.ok)
        throw new Error(reply?.error || "데스크톱 앱에서 룰렛을 실행하세요.");
      if (!mounted.current || pendingRequest.current !== requestId) return;
      const result = reply.data as { index: number; name: string; durationMs: number; runId: string };
      if (
        !result ||
        !Number.isInteger(result.index) ||
        !items[result.index] ||
        items[result.index].weight <= 0 ||
        result.name !== normalizeChoiceLabel(items[result.index].name) || !Number.isSafeInteger(result.durationMs) ||
        result.durationMs < 4000 || result.durationMs > 7000 || typeof result.runId !== "string"
      )
        throw new Error("룰렛 결과를 확인하지 못했습니다.");
      const started = await window.assist?.workspace("roulette-start", { id: context.id, runId: result.runId });
      if (!started?.ok) throw new Error(started?.error || "룰렛을 시작하지 못했습니다.");
    } catch (error) {
      if (!mounted.current || pendingRequest.current !== requestId) return;
      setError(
        error instanceof Error ? error.message : "룰렛을 돌리지 못했습니다.",
      );
    } finally { if (mounted.current && pendingRequest.current === requestId) {if(returnFocus.current?.requestId===requestId)returnFocus.current.done=true;pendingRequest.current=null;setSubmitted(null);} }
  }
  function changeView(view:'setup'|'stage'){
    const token=keyboardFocusToken();navigationFocus.current=token?{token,view}:null;setView(view);
  }
  function showStage(){
    setItems(items.map(item=>({...item,name:normalizeChoiceLabel(item.name)})));
    clearResult();setError('');changeView('stage');
  }
  return (
    <div hidden={!active} className="roulette-page page-body" aria-label="룰렛">
      {view === "setup" ? (
        <div className="roulette-setup tool-setup screen-enter">
          <section className="roulette-editor tool-composer">
            <h1 className="tool-title workspace-title">룰렛</h1>
            <div className="tool-heading">
              <label htmlFor={titleId}>룰렛 제목</label>
              <PollImportPicker options={importOptions} disabled={!canImport||spinning} onImport={onImport}/>
            </div>
            <input
              ref={titleInput}
              id={titleId}
              aria-label="룰렛 제목"
              value={title}
              placeholder="예: 다음 게임을 골라볼까요?"
              maxLength={100}
              onChange={(event) => setTitle(event.target.value)}
            />
            <div className="roulette-list-heading">
              <span>항목</span>
              <span>가중치 <HelpTip label="룰렛 가중치 안내">가중치에 비례해 당첨 확률이 정해집니다. 가중치가 0인 항목은 추첨에서 제외됩니다.</HelpTip></span>
              <span>확률</span>
            </div>
            <ol className="roulette-item-list" ref={listRef}>
              {items.map((item, index) => (
                <li key={item.id}>
                  <div className="tool-option-field">
                    <i className="roulette-item-color" style={{ background: colors[rouletteColorSlot(item,index)] }} />
                    <input
                      ref={element => { itemInputs.current[index] = element; }}
                      aria-label={"룰렛 항목 " + (index + 1)}
                      value={item.name}
                      placeholder={"항목 " + (index + 1)}
                      maxLength={50}
                      onChange={(event) => {
                        setItems(
                          items.map((entry) =>
                            entry.id === item.id
                              ? { ...entry, name: event.target.value }
                              : entry,
                          ),
                        );
                        clearResult();
                        setError("");
                      }}
                      onKeyDown={event => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                          event.preventDefault();
                          itemInputs.current[index + 1]?.focus();
                        }
                      }}
                    />
                  </div>
                  <input
                    aria-label={"룰렛 가중치 " + (index + 1)}
                    type="number"
                    min={0}
                    max={maxWeight}
                    step={1}
                    value={item.weightDraft ?? item.weight}
                    onChange={(event) => {
                      setItems(
                        items.map((entry) =>
                          entry.id === item.id
                            ? { ...entry, weight: Number(event.target.value), weightDraft: event.target.value }
                            : entry,
                        ),
                      );
                      clearResult();
                    }}
                  />
                  <span className="roulette-item-chance" aria-label={"룰렛 확률 " + (index + 1)}>{validChoiceLabel(item.name) && Number.isSafeInteger(item.weight) && item.weight >= 0 && item.weight <= maxWeight && previewTotalWeight > 0 ? rouletteChance(previewItems[index].weight, previewTotalWeight) : "—"}</span>
                  {items.length > 2 && <button
                    className="icon-button"
                    aria-label={"룰렛 항목 " + (index + 1) + " 삭제"}
                    onClick={() => {
                      setItems(items.map((entry,index)=>({...entry,colorSlot:rouletteColorSlot(entry,index)})).filter((entry) => entry.id !== item.id));
                      clearResult();
                      requestAnimationFrame(() => itemInputs.current[Math.min(index, items.length - 2)]?.focus());
                    }}
                  >
                    <Icon name="close" size={15} />
                  </button>}
                </li>
              ))}
            </ol>
            {items.length < 12 &&
              <button
                className="secondary tool-add-option"
                aria-label="룰렛 항목 추가"
                onClick={addItem}
              >
                <Icon name="plus" size={15} /> 항목 추가
              </button>}
            <div className="roulette-form-bottom">
              {(error || (items.length >= 2 && items.every(item => item.name.trim()) && !valid)) && <p className="roulette-form-error" role="status">
                {error || "서로 다른 이름과 유효한 가중치를 입력하세요."}
              </p>}
              <button
                className="primary"
                disabled={!valid}
                onClick={() =>
                  changeScreen(showStage)
                }
              >
                <Icon name="play" size={17} /> 시작
              </button>
            </div>
          </section>
          <aside className="roulette-setup-preview" aria-label="룰렛 미리보기">
            <div className="roulette-wheel-space">
              <PreviewWheel items={previewItems} />
            </div>
          </aside>
        </div>
      ) : (
        <section
          className="roulette-stage"
          aria-label="방송용 룰렛"
        >
          <div className="roulette-stage-heading">
            <div>
              <h2 ref={heading} tabIndex={-1} className={Array.from(title).length>40?'long-title':undefined} title={title}>{title || "어떤 항목이 선택될까요?"}</h2>
            </div>
            <button
              className="text-button"
              disabled={spinning}
              onClick={() => changeScreen(() => changeView("setup"))}
            >
              <Icon name="settings" size={16} /> 항목 수정
            </button>
          </div>
          <div className="roulette-stage-main">
            <div className="roulette-wheel-space">
              <Wheel
                items={items}
                rotation={rotation}
                spinning={run?.phase === "running"}
                winner={winner}
                durationMs={run?.durationMs ?? 0}
                elapsedMs={elapsedMs}
                fromRotation={run?.rotationFrom}
              />
            </div>
            <ol ref={legend} className="roulette-legend">
              {items.map((item, index) => (
                <li
                  key={item.id}
                  className={
                    (winner === index ? "chosen" : "") +
                    (item.weight === 0 ? " excluded" : "")
                  }
                  data-item-index={index}
                >
                  <i className="legend-number" style={{ borderColor: colors[rouletteColorSlot(item,index)] }}>{index + 1}</i>
                  <span title={item.name}>{item.name}</span>
                  <b>
                    {rouletteChance(item.weight, totalWeight)}
                  </b>
                </li>
              ))}
            </ol>
          </div>
          <div
            ref={outcome}
            className={
              "roulette-outcome" + (winner !== null ? " revealed" : "")
            }
            role="status"
            aria-live="polite"
            data-winner-index={winner ?? ""}
          >
            {winner !== null ? (
              <>
                <Icon name="sparkles" size={24} />
                <span>선택된 항목</span>
                <strong title={items[winner].name}>{items[winner].name}</strong>
              </>
            ) : (
              error && <span>{error}</span>
            )}
          </div>
          <div className="roulette-stage-controls">
            <button
              className="secondary"
              disabled={spinning}
              onClick={() => changeScreen(() => changeView("setup"))}
            >
              돌아가기
            </button>
            <button
              ref={spinButton}
              className="primary stage-primary roulette-spin"
              disabled={spinning || !valid}
              onClick={() => void spin()}
              onKeyDown={event=>{if(event.repeat&&(event.key==='Enter'||event.key===' '))event.preventDefault();}}
            >
              <Icon name="refresh" size={20} />
              {spinning
                ? "돌아가는 중…"
                : winner !== null
                  ? "다시 돌려!"
                  : "돌려!"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
