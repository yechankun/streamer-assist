import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Participant, RaffleState } from "./audience-types";
import { Icon } from "./icons";
import { ParticipantName } from "./participant-name";
import { platformLabel } from "./platforms";
import { openViewerChat } from "./viewer-chat";
import { useTabState } from "./workspace-state";
import {nameGap,fittingNames,rosterWindow,previousNameStart,rosterPageRows} from './roster-layout.mjs';

type RosterPage = {
  key: string; edit: number; offset: number; people: Participant[]; widths: number[]; overflow: boolean;
};

export function RaffleRoster({ raffle, active, drawing, nameSize, onReady }: { raffle: RaffleState; active: boolean; drawing: boolean; nameSize: number; onReady?:(scope:{id:string;revision:number})=>void }) {
  const area = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement | null>(null);
  const panel=useRef<HTMLElement>(null),reportedScope=useRef("");
  const pendingFocus=useRef<string|null>(null);
  const previousPages = useRef(new Map<number, number>());
  const loadedLayout=useRef("");
  const [geometry, setGeometry] = useState({ width: 900, height: 600, scale: 1, controls:36 });
  const [cursor, setCursor] = useTabState("raffle.rosterCursor",{ offset: 0, before: false }), [automatic, setAutomatic] = useTabState("raffle.rosterAutomatic",true), [retry, setRetry] = useState(0);
  const [rosterSource,setRosterSource]=useTabState("raffle.rosterSource","");
  const [result, setResult] = useState<RosterPage | null>(null);
  const loadedPage = useRef<RosterPage | null>(null);
  const [error, setError] = useState("");
  const fontSize = nameSize * geometry.scale;
  const {rowHeight,rows:visibleRows,badge,capacity}=rosterWindow(geometry.width,geometry.height,fontSize);
  const offset = cursor.before ? Math.max(0, cursor.offset - capacity) : cursor.offset;
  const scopeKey=raffle.id+":"+(raffle.eligibilityRevision||0);
  const requestKey = scopeKey+":"+cursor.offset+":"+cursor.before+":"+geometry.width+":"+geometry.height+":"+fontSize;
  const layoutKey=raffle.id+":"+geometry.width+":"+geometry.height+":"+geometry.scale+":"+geometry.controls+":"+nameSize;
  const edit = raffle.rosterEditRevision ?? raffle.rosterRevision ?? 0;
  // One extra row tells us whether the paging controls are needed. No later
  // addition can affect this page until a name, filter or geometry changes.
  const layoutTotal = Math.min(raffle.candidateCount, offset + capacity + 1);
  useLayoutEffect(()=>{if(result?.key===requestKey&&reportedScope.current!==scopeKey){reportedScope.current=scopeKey;onReady?.({id:raffle.id,revision:raffle.eligibilityRevision||0});}},[result?.key,requestKey,scopeKey,raffle.id,raffle.eligibilityRevision,onReady]);
  const measureWidths=useCallback((candidates:Participant[])=>{
    canvas.current??=document.createElement('canvas');const context=canvas.current.getContext('2d');
    if(context)context.font=`650 ${fontSize}px `+getComputedStyle(area.current||document.body).fontFamily;
    return candidates.map(person=>Math.min(geometry.width,Math.ceil((context?.measureText(person.name).width??person.name.length*fontSize)+badge+18+(person.subscriber?21:0))));
  },[fontSize,geometry.width,badge]);
  useLayoutEffect(() => {
    const element = panel.current; if (!element) return;
    const measure = () => {
      const scale = Number(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")) || 1;
      if (!element.clientWidth || !element.clientHeight) return;
      const style=getComputedStyle(element),controls=(parseFloat(style.getPropertyValue('--roster-controls-height'))||28)+(parseFloat(style.rowGap)||0);
      const next = { width: element.clientWidth, height: element.clientHeight, scale,controls };
      setGeometry(previous => previous.width === next.width && previous.height === next.height && previous.scale === next.scale && previous.controls===next.controls ? previous : next);
    };
    const observer = new ResizeObserver(measure); observer.observe(element); measure();
    window.addEventListener("assist:text-scale", measure);
    return () => { observer.disconnect(); window.removeEventListener("assist:text-scale", measure); };
  }, [active]);
  useEffect(() => {
    if(rosterSource===raffle.id)return;
    pendingFocus.current=null;
    setCursor({ offset: 0, before: false }); setAutomatic(true); setResult(null);setRosterSource(raffle.id);
  }, [raffle.id]);
  useLayoutEffect(() => { previousPages.current.clear(); }, [layoutKey]);
  useEffect(() => {
    if (cursor.offset > raffle.candidateCount || (!cursor.before && cursor.offset > 0 && cursor.offset === raffle.candidateCount))
      setCursor({ offset: cursor.before && raffle.candidateCount ? raffle.candidateCount : 0, before: cursor.before && raffle.candidateCount > 0 });
  }, [cursor, raffle.candidateCount]);
  useEffect(() => {
    if (!active) return;
    const previous = loadedPage.current;
    const reuse = previous?.key === requestKey && previous.edit === edit && previous.offset === offset
      && loadedLayout.current === layoutKey ? previous : null;
    const until = cursor.before ? cursor.offset : Math.min(layoutTotal, offset + capacity);
    if (reuse && (reuse.overflow || reuse.people.length === until - offset)) return;
    let disposed = false;
    setError("");
    async function load(start: number, end: number, prefix: RosterPage | null): Promise<RosterPage> {
      const people = prefix?.people.slice() ?? [];
      const widths = prefix?.widths.slice() ?? [];
      let overflow = false;
      while (start + people.length < end && !disposed) {
        const next = start + people.length;
        const reply = await window.assist?.call("raffle-participants", { id: raffle.id, offset: next, limit: Math.min(120, end - next) });
        if (disposed) break;
        if (!reply?.ok) throw Error(reply?.error || "명단을 불러오지 못했습니다.");
        const data = reply.data as { id: string; offset: number; total: number; participants: Participant[]; eligibilityRevision?: number };
        if (data.id !== raffle.id || data.offset !== next || (data.eligibilityRevision || 0) !== (raffle.eligibilityRevision || 0))
          throw Error("모집 명단이 바뀌었습니다. 다시 불러오세요.");
        people.push(...data.participants);
        widths.push(...measureWidths(data.participants));
        overflow = !cursor.before && fittingNames(widths, geometry.width, visibleRows) < people.length;
        if (overflow || !data.participants.length || start + people.length >= data.total) break;
      }
      return { key: requestKey, edit, offset: start, people, widths, overflow };
    }
    void (async () => {
      // A smaller font/larger panel can collapse the entire roster into one
      // page even while the current cursor still points at a later page.
      if (loadedLayout.current !== layoutKey && cursor.offset > 0 && layoutTotal <= capacity) {
        const first = await load(0, layoutTotal, null);
        if (disposed) return;
        if (first.people.length === layoutTotal && fittingNames(first.widths, geometry.width, visibleRows) === layoutTotal) {
          setCursor({ offset: 0, before: false });
          return;
        }
      }
      const next = await load(offset, until, reuse);
      if (!disposed) {
        loadedLayout.current = layoutKey;
        loadedPage.current = next;
        setResult(next);
      }
    })().catch(cause => { if (!disposed) setError(cause instanceof Error ? cause.message : "명단을 불러오지 못했습니다."); });
    return () => { disposed = true; };
  }, [raffle.id, raffle.eligibilityRevision, edit, layoutTotal, active, offset, requestKey, retry, capacity, cursor.before, cursor.offset, measureWidths, geometry.width, visibleRows, layoutKey, setCursor]);
  const { people, widths, start, end } = useMemo(() => {
    if (!result || result.key !== requestKey) return { people: [] as Participant[], widths: [] as number[], start: cursor.offset, end: cursor.offset };
    const { people: candidates, widths } = result;
    const rows = rosterPageRows(widths, geometry.width, geometry.height, fontSize, layoutTotal, result.offset, geometry.controls);
    let from = 0, count = fittingNames(widths, geometry.width, rows);
    // Previous pages pack a suffix ending immediately before the current page.
    // Forward packing keeps every name intact and provides exact next offsets.
    if (cursor.before) {
      from=previousNameStart(widths,geometry.width,rows);
      count = candidates.length - from;
    }
    const start = result.offset + from;
    return { people: candidates.slice(from, from + count), widths: widths.slice(from, from + count), start, end: start + count };
  }, [result, requestKey, cursor, geometry, fontSize, layoutTotal]);
  const multiple = start > 0 || end < raffle.candidateCount;
  const ready = result?.key === requestKey && people.length > 0;
  useEffect(()=>{
    const node=panel.current;if(!node)return;
    const restore=(event:Event)=>{
      const target=(event as CustomEvent<{key:string;offset:number;raffleId:string}>).detail;
      if(!active||drawing||target.raffleId!==raffle.id)return;
      pendingFocus.current=null;
      setAutomatic(false);
      const button=node.querySelector<HTMLButtonElement>('[data-viewer-key="'+CSS.escape(target.key)+'"]');
      if(button){button.focus({preventScroll:true});return;}
      pendingFocus.current=target.key;setCursor({offset:Math.max(0,Math.min(target.offset,raffle.candidateCount-1)),before:false});
    };
    node.addEventListener('assist:restore-viewer-opener',restore);return()=>node.removeEventListener('assist:restore-viewer-opener',restore);
  },[active,drawing,raffle.id,raffle.candidateCount,setAutomatic,setCursor]);
  useLayoutEffect(()=>{
    if(!pendingFocus.current||!ready||!active||document.querySelector('dialog[open]'))return;
    if(document.activeElement!==document.body&&document.activeElement!==panel.current){pendingFocus.current=null;return;}
    const target=panel.current?.querySelector<HTMLButtonElement>('[data-viewer-key="'+CSS.escape(pendingFocus.current)+'"]');
    (target||panel.current)?.focus({preventScroll:true});pendingFocus.current=null;
  },[ready,people,active]);
  const page = useRef({ready,start,end,total:raffle.candidateCount});
  // Fresh arrivals update the next offset without restarting the page's clock.
  useLayoutEffect(()=>{page.current={ready,start,end,total:raffle.candidateCount};});
  useEffect(() => {
    if (!automatic || !active || drawing || !multiple) return;
    const timer = setInterval(() => {
      const current=page.current;
      if (current.ready && !document.hidden && !document.querySelector("dialog[open]")) {
        const next = current.end < current.total ? current.end : 0;
        previousPages.current.set(next, current.start);
        setCursor({ offset: next, before: false });
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [automatic, active, drawing, multiple, cursor, raffle.id]);
  const advance = (direction: number) => {
    if (!ready) return;
    setAutomatic(false);
    if (direction > 0) {
      const next = end < raffle.candidateCount ? end : 0;
      previousPages.current.set(next, start);
      setCursor({ offset: next, before: false });
    } else {
      const previous = previousPages.current.get(start);
      setCursor(previous !== undefined ? { offset: previous, before: false } : { offset: start || raffle.candidateCount, before: true });
    }
  };
  const entries = useMemo(() => people.map((person, index) => <li key={person.key} style={{ width: widths[index] }}>
          <button data-viewer-key={person.key} data-participant-offset={start+index} className={"raffle-participant-button"+(person.eligible===false?" ineligible":"")} aria-label={(person.platform === "demo" ? "테스트" : platformLabel(person.platform)) + " · " + person.name + " 채팅 열기"} title={person.name+(person.eligible===false?" · 현재 추첨 조건에서 제외":"")} onClick={() => { setAutomatic(false); openViewerChat(person); }}><ParticipantName participant={person} /></button>
        </li>), [people, widths, start, setAutomatic]);
  return <section ref={panel} className="raffle-participants" inert={drawing} aria-label="참여자 명단" data-raffle-id={raffle.id} tabIndex={-1}>
    <div ref={area} className="raffle-roster-area">
      <ul style={{ "--roster-name-gap": nameGap + "px", "--roster-row-height": rowHeight + "px", "--roster-font-size": fontSize + "px" } as CSSProperties} aria-label="참여자 이름" onFocus={() => setAutomatic(false)} onKeyDown={() => setAutomatic(false)}>
        {entries}
      </ul>
      {!people.length && <div className="raffle-roster-empty" role="status">{error ? <><p>{error}</p><button className="text-button" onClick={() => setRetry(value => value + 1)}>다시 불러오기</button></> : raffle.candidateCount ? "명단을 불러오고 있어요" : <><Icon name="viewers" size={36} /><p>등록된 참여자가 없습니다.</p></>}</div>}
    </div>
    {multiple && <div className="raffle-roster-controls" role="group" aria-label="참여자 명단 넘기기">
      <button type="button" className="icon-button" aria-label="이전 참여자 명단" title="이전 명단" aria-disabled={!ready} onFocus={()=>setAutomatic(false)} onClick={() => advance(-1)}><Icon name="arrow" className="roster-previous" size={18} /></button>
      <button type="button" className="icon-button" aria-label={automatic ? "명단 자동 넘김 끄기" : "명단 자동 넘김 켜기"} title={automatic ? "자동 넘김 켜짐" : "자동 넘김 꺼짐"} aria-pressed={automatic} onClick={() => setAutomatic(value => !value)}><Icon name={automatic ? "pause" : "play"} size={16} /></button>
      <button type="button" className="icon-button" aria-label="다음 참여자 명단" title="다음 명단" aria-disabled={!ready} onFocus={()=>setAutomatic(false)} onClick={() => advance(1)}><Icon name="arrow" size={18} /></button>
    </div>}
  </section>;
}
