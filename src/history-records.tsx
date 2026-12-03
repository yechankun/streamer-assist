import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { PlatformBadge } from "./platform-badge";
import { openViewerChat } from "./viewer-chat";
import { useTextScale } from "./text-size";
import { usePageActive } from "./activity";
import { useTabState } from './workspace-state';
import {HistoryMessage,HistoryRecordDetail} from './history-record-text';
import type { HistoryCursor, HistoryRecordsResult, HistoryWatermark, HistoryEvent, HistoryUnavailableSession } from "./timeline-types";

export type HistoryFilters = {
  sessionId?: string; dates: string[]; emptyDates?: boolean; platform: string; kind: string; text: string;
  from?: number; to?: number; participantKey?: string; keyword?: string;
};
const batchSize = 100;
const youtubeDonationKinds: Record<string, string> = { "super-chat": "슈퍼챗", "super-sticker": "슈퍼 스티커" };
const identity = (event: Pick<HistoryEvent,'sessionId'|'seq'>) => event.sessionId + ":" + event.seq;
const readingRow = (node:HTMLElement|null) => !!node?.contains(document.activeElement) && !!document.activeElement?.closest('.history-chat-row');
const order = (a:HistoryCursor,b:HistoryCursor) => b.timestamp-a.timestamp || b.sessionId.localeCompare(a.sessionId) || b.seq-a.seq;
type ReadingCheckpoint = {filterKey:string;anchor:HistoryCursor;end:HistoryCursor;fraction:number};
const cursorOf=(event:HistoryEvent):HistoryCursor=>({timestamp:event.timestamp,sessionId:event.sessionId,seq:event.seq});
function readingCheckpoint(value:ReadingCheckpoint|null,filterKey:string) {
  const cursor=(item:HistoryCursor)=>item&&Number.isFinite(item.timestamp)&&Number.isSafeInteger(item.seq)&&item.seq>0&&typeof item.sessionId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.sessionId);
  return value&&value.filterKey===filterKey&&cursor(value.anchor)&&cursor(value.end)&&order(value.anchor,value.end)<=0&&Number.isFinite(value.fraction)&&value.fraction>=0&&value.fraction<1?value:null;
}
const clockLabel = (timestamp: number) => {
  const date = new Date(timestamp);
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(value => String(value).padStart(2, "0")).join(":");
};

export function HistoryPartialNotice({sessions,disabled,onRetry}:{sessions:HistoryUnavailableSession[];disabled:boolean;onRetry:()=>void}) {
  if(!sessions.length)return null;
  return <div className="history-record-error history-record-partial" role="status"><span title={sessions.map(s=>s.title).join('\n')}>{sessions.length}개 방송의 일부 기록을 불러오지 못했습니다.</span><button className="text-button" disabled={disabled} onClick={onRetry}>다시 시도</button></div>;
}

export function HistoryRecords({ filters, refresh, live, liveSessionId, disabled, visible=true, onParticipant,onParticipantName }: {
  filters: HistoryFilters; refresh: number; live: boolean; liveSessionId?:string; disabled: boolean; visible?:boolean; onParticipant: (key: string,name:string) => void;onParticipantName?:(name:string)=>void;
}) {
  const pageActive = usePageActive()&&visible, activityRef = useRef(pageActive);
  activityRef.current = pageActive;
  const resume = useRef<(() => void) | null>(null);
  const retry = useRef<(() => void) | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const viewport = useRef<HTMLDivElement>(null), more = useRef<(() => void) | null>(null);
  const liveRef = useRef(live); liveRef.current = live;
  const tracking = useRef(liveSessionId); if(liveSessionId)tracking.current=liveSessionId;
  const restoreAnchor = useRef<{key:string;offset:number}|null>(null);
  const previousLive = useRef(live), finalRead = useRef(false);
  const filterKey=JSON.stringify(filters);
  const [savedReading,setSavedReading]=useTabState<ReadingCheckpoint|null>('history.reading',null);
  const reading=useRef(savedReading),rememberReading=useRef<(()=>void)|null>(null);
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [unavailable,setUnavailable]=useState<HistoryUnavailableSession[]>([]);
  const [detail,setDetail]=useState<{event:HistoryEvent;anchor:HTMLButtonElement}|null>(null);
  useEffect(()=>{if(filters.participantKey&&events[0]?.participantKey===filters.participantKey)onParticipantName?.(events[0].displayName||'시청자');},[filters.participantKey,events[0]?.participantKey,events[0]?.displayName,onParticipantName]);
  const [loading, setLoading] = useState(false), [hasMore, setHasMore] = useState(true), [error, setError] = useState("");
  const [position, setPosition] = useState({ top: 0, height: 0 });
  const rowHeight = Math.round(50 * Math.max(1, useTextScale()) * 100) / 100;
  const heightRef=useRef(rowHeight);heightRef.current=rowHeight;
  const previousRowHeight = useRef(rowHeight);
  useLayoutEffect(()=>{
    const anchor=restoreAnchor.current,node=viewport.current;if(!anchor||!node)return;
    restoreAnchor.current=null;const index=events.findIndex(event=>identity(event)===anchor.key);if(index<0)return;
    node.scrollTop=index*rowHeight+anchor.offset;previousRowHeight.current=rowHeight;setPosition({top:node.scrollTop,height:node.clientHeight});rememberReading.current?.();
  },[events,rowHeight]);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (node && node.clientHeight>0 && previousRowHeight.current !== rowHeight) {
      // The browser may already have clamped scrollTop to the shorter list.
      // Use the last rendered reading position, before that layout clamp.
      node.scrollTop = position.top / previousRowHeight.current * rowHeight;
      setPosition({ top: node.scrollTop, height: node.clientHeight });
      previousRowHeight.current = rowHeight;
    }
  }, [rowHeight,visible]);
  useLayoutEffect(() => {
    const node = viewport.current; if (!node) return;
    const measure = () => {if(node.clientHeight>0)setPosition({ top: node.scrollTop, height: node.clientHeight });};
    measure(); const observer = new ResizeObserver(measure); observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let disposed = false, busy = false, records: HistoryEvent[] = [], seen = new Set<string>(), cursor: HistoryCursor | null = null, remaining = true;
    const missing=new Map<string,HistoryUnavailableSession>();
    const plan=readingCheckpoint(reading.current,filterKey);let restoring=!!plan;
    if(reading.current&&!plan){reading.current=null;setSavedReading(null);}
    const remember=()=>{
      const node=viewport.current;if(disposed||restoring||restoreAnchor.current||!node?.clientHeight||!records.length)return;
      const at=Math.min(records.length-1,Math.floor(node.scrollTop/heightRef.current));
      const checkpoint:ReadingCheckpoint={filterKey,anchor:cursorOf(records[at]),end:cursorOf(records.at(-1)!),fraction:Math.max(0,Math.min(.999999,node.scrollTop/heightRef.current-at))};
      if(JSON.stringify(checkpoint)===JSON.stringify(reading.current))return;
      reading.current=checkpoint;setSavedReading(checkpoint);
    };
    rememberReading.current=remember;
    setDetail(null);
    let watermark:HistoryWatermark|undefined;
    const readerId=crypto.randomUUID();let revision=0,resumePending=false;
    const cancelRead=()=>{revision++;resumePending=busy;void window.assist?.call('timeline-history-cancel',{readerId});};
    const query=async(payload:Record<string,unknown>)=>{
      const started=revision,reply=await window.assist?.call('timeline-history',{...payload,readerId});
      return started!==revision||!activityRef.current||(reply?.data as {canceled?:boolean}|undefined)?.canceled?null:reply;
    };
    cancel.current=cancelRead;
    let failedRequest:{append:boolean;headRefresh:boolean;updates?:boolean}|null=null;
    tracking.current=liveSessionId;restoreAnchor.current=null;
    setEvents([]); setUnavailable([]); setError(""); setHasMore(true); setLoading(!disabled);
    if (viewport.current) viewport.current.scrollTop = 0;
    setPosition(previous => ({ ...previous, top: 0 }));
    if (disabled) return;
    if (filters.emptyDates) { setHasMore(false); setLoading(false); return; }
    const load = async (append: boolean, headRefresh = false) => {
      if (!activityRef.current || disposed || busy || (append && (!remaining || !cursor))) return;
      const finishing = !append && finalRead.current;
      const restorePlan=!append&&restoring?plan:null;
      busy = true; setLoading(true); setError("");
      try {
        let continuation=append;
        for(;;){
          const beforeCursor=continuation?cursor:null;
          const reply = await query({ ...filters, limit: batchSize, before: beforeCursor||undefined, trackSessionId:continuation?undefined:tracking.current });
          if (disposed || !reply) return;
          if (!reply.ok) throw Error(reply.error || "기록을 불러오지 못했습니다.");
          // A reader who moved down while the latest batch was loading keeps their place.
          if (headRefresh && viewport.current && viewport.current.scrollTop > 0) return;
          if (headRefresh && records.length && readingRow(viewport.current)) { resumePending=true;return; }
          const data = reply.data as HistoryRecordsResult;
          if(!continuation){watermark=data.watermark;seen=new Set();records=[];missing.clear();}
          for(const item of data.unavailableSessions||[])missing.set(item.id,item);
          const next=data.events.filter(event=>{const key=identity(event);if(seen.has(key))return false;seen.add(key);return true;});
          records=continuation?[...records,...next]:next;cursor=data.nextCursor;remaining=data.hasMore;
          const last=records.at(-1);
          if(!restorePlan||!remaining||last&&order(last,restorePlan.end)>=0&&order(last,restorePlan.anchor)>=0)break;
          if(!cursor||beforeCursor&&order(cursor,beforeCursor)<=0)throw Error('기록 조회 위치를 확인할 수 없습니다.');
          continuation=true;
        }
        failedRequest=null;
        if(restorePlan){
          restoring=false;
          const exact=records.findIndex(event=>identity(event)===identity(restorePlan.anchor));
          const nearest=exact>=0?exact:records.findIndex(event=>order(event,restorePlan.anchor)>=0);
          const anchor=records[nearest>=0?nearest:records.length-1];
          if(anchor)restoreAnchor.current={key:identity(anchor),offset:restorePlan.fraction*heightRef.current};
        }
        if (finishing) finalRead.current = false;
        if(!records.length&&!missing.size){reading.current=null;setSavedReading(null);}
        setUnavailable([...missing.values()]);setEvents(records);setHasMore(remaining);remember();
      } catch (cause) { if (!disposed) {failedRequest={append,headRefresh};setError(cause instanceof Error ? cause.message : "기록 조회 실패");} }
      finally {
        busy = false;
        if (!disposed) {
          setLoading(false);
          if(resumePending){resumePending=false;if(activityRef.current)refreshVisible();return;}
          // A pre-stop read may finish after the stop snapshot. Follow it once
          // with a final head read, while keeping a scrolled reader in place.
          if (finalRead.current && !failedRequest) refreshVisible();
        }
      }
    };
    const reconcile=async()=>{
      const target=tracking.current;
      if(!target || !activityRef.current || disposed || busy)return;
      const finishing=finalRead.current,after=watermark?.sessionId===target?watermark.seq:0;
      busy=true;setLoading(true);setError("");
      try{
        const incoming=new Map<string,HistoryEvent>(),oldest=records.at(-1);let before:HistoryCursor|null=null,through:number|undefined;
        for(;;){
          const reply=await query({...filters,limit:batchSize,before:before||undefined,updates:{sessionId:target,after,through}});
          if(disposed||!reply)return;if(!reply.ok)throw Error(reply.error||'기록을 갱신하지 못했습니다.');
          const data=reply.data as HistoryRecordsResult;
          if(!data.watermark || data.watermark.sessionId!==target || (through!=null && through!==data.watermark.seq))throw Error('기록 갱신 위치를 확인할 수 없습니다.');
          through=data.watermark.seq;
          for(const event of data.events){const key=identity(event);if(!seen.has(key) && (!remaining || !oldest || order(event,oldest)<=0))incoming.set(key,event);}
          if(!data.hasMore)break;
          if(!data.nextCursor || before && order(data.nextCursor,before)<=0)throw Error('기록 갱신 위치를 확인할 수 없습니다.');
          before=data.nextCursor;
        }
        if(incoming.size){
          const node=viewport.current,height=heightRef.current,index=node?Math.min(records.length-1,Math.floor(node.scrollTop/height)):-1;
          if(node && (node.scrollTop>0||readingRow(node)) && index>=0)restoreAnchor.current={key:identity(records[index]),offset:node.scrollTop-index*height};
          for(const key of incoming.keys())seen.add(key);
          records=[...records,...incoming.values()].sort(order);setEvents(records);
        }
        watermark={sessionId:target,seq:through!};failedRequest=null;if(finishing)finalRead.current=false;
      }catch(cause){if(!disposed){failedRequest={append:false,headRefresh:false,updates:true};setError(cause instanceof Error?cause.message:'기록 갱신 실패');}}
      finally{busy=false;if(!disposed){setLoading(false);if(resumePending){resumePending=false;if(activityRef.current)refreshVisible();}else if(finalRead.current&&!failedRequest)refreshVisible();}}
    };
    const loadMore = () => { void load(records.length > 0); };
    const retryLoad=()=>{if(failedRequest?.updates)void reconcile();else if(failedRequest)void load(failedRequest.append,failedRequest.headRefresh);else void load(false);};
    more.current = loadMore;
    retry.current=retryLoad;
    const debounce = setTimeout(() => void load(false), 120);
    function refreshVisible() {
      const node = viewport.current;
      if(!records.length&&watermark&&watermark.sessionId===tracking.current&&(liveRef.current||finalRead.current)&&node&&node.clientHeight>0){clearTimeout(debounce);void reconcile();return;}
      if (!records.length || ((liveRef.current || finalRead.current) && node && node.clientHeight > 0 && node.scrollTop === 0 && !readingRow(node))) {
        // A visibility-triggered first read replaces the pending debounce. It
        // must not later reset pages the reader has already loaded.
        clearTimeout(debounce);void load(false, true);
      }else if((liveRef.current||finalRead.current) && node && node.clientHeight>0)void reconcile();
    }
    resume.current = refreshVisible;
    return () => { disposed = true;cancelRead();if(rememberReading.current===remember)rememberReading.current=null;if(cancel.current===cancelRead)cancel.current=null; clearTimeout(debounce); if (more.current === loadMore) more.current = null; if (retry.current === retryLoad) retry.current = null; if (resume.current === refreshVisible) resume.current = null; };
  }, [filters, refresh, disabled, filterKey, setSavedReading]);
  useEffect(() => {
    if (previousLive.current && !live) finalRead.current = true;
    previousLive.current = live;
    if (!pageActive || disabled) {setDetail(null);cancel.current?.();return;}
    resume.current?.();
    if (!live) return;
    const timer = setInterval(() => resume.current?.(), 5000);
    return () => clearInterval(timer);
  }, [pageActive, live, disabled]);
  const nearEnd = () => {
    const node = viewport.current;
    if (pageActive && node && node.clientHeight>0 && events.length && hasMore && !loading && !error && node.scrollHeight - node.scrollTop - node.clientHeight < rowHeight * 3) more.current?.();
  };
  useEffect(nearEnd, [pageActive,events.length, position.height, rowHeight, hasMore, loading, error]);
  // Render the pending anchor's window on the same commit as the new records.
  // Waiting for the layout scroll first would unmount its focused button.
  const anchor=restoreAnchor.current,anchorIndex=anchor?events.findIndex(event=>identity(event)===anchor.key):-1;
  const top=anchor&&anchorIndex>=0?anchorIndex*rowHeight+anchor.offset:position.top;
  const start = Math.max(0, Math.min(events.length, Math.floor(top / rowHeight) - 3));
  const end = Math.min(events.length, Math.ceil((top + position.height) / rowHeight) + 3);
  return <>
    {error && <div className="history-record-error" role="alert"><span>{error}</span><button className="text-button" disabled={loading || disabled} onClick={() => retry.current?.()}>다시 시도</button></div>}
    {!error&&<HistoryPartialNotice sessions={unavailable} disabled={loading||disabled} onRetry={()=>retry.current?.()}/>}
    <div ref={viewport} className="history-records" role="feed" aria-label="채팅 기록 목록" aria-busy={loading || disabled} tabIndex={0}
      data-loaded-count={events.length} data-has-more={hasMore}
      onKeyDown={event => {
        // Scrolling can virtualize away the focused row. Keep native navigation
        // on the feed so the following key still reaches the same scroll area.
        if (["PageDown","PageUp","Home","End"].includes(event.key) && !event.ctrlKey && !event.altKey && !event.metaKey)
          event.currentTarget.focus({preventScroll:true});
      }}
      onScroll={event => { if(!event.currentTarget.clientHeight)return;setPosition({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight });rememberReading.current?.(); nearEnd(); if (event.currentTarget.scrollTop === 0) resume.current?.(); }}>
      <div aria-hidden="true" style={{ height: start * rowHeight, flex: "none" }} />
      {events.slice(start, end).map((event, index) => <article key={identity(event)} className={"telemetry-chat-row history-chat-row " + event.type}
        style={{ height: rowHeight }} aria-posinset={start + index + 1} aria-setsize={hasMore||unavailable.length ? -1 : events.length} data-record-id={event.id}>
        <time title={event.sessionTitle + " · 방송 경과 " + Math.floor(event.at / 1000) + "초"}><span>{event.date?.slice(2)}</span>{clockLabel(event.timestamp)}</time>
        <PlatformBadge platform={event.platform} compact />
        <div className="chat-author">{event.participantKey?<button title={event.displayName||'시청자'} onClick={() => onParticipant(event.participantKey!,event.displayName||'시청자')}>{event.displayName || "시청자"}</button>:<span title={event.displayName||'시청자'}>{event.displayName||'시청자'}</span>}{event.subscriber && <small>구독/멤버</small>}</div>
        <div className="chat-body"><HistoryMessage event={event} onOpen={anchor=>setDetail({event,anchor})}/>{event.type === "donation" && <strong>{event.platform === "youtube" && event.providerType && youtubeDonationKinds[event.providerType] ? youtubeDonationKinds[event.providerType] + " · " : ""}{((event.amountMicros || 0) / 1000000).toLocaleString()} {event.currency}</strong>}</div>
        {event.participantKey && <button className="icon-button history-viewer-chat" aria-label={(event.displayName || "시청자") + " 채팅 열기"} title="이 시청자의 실시간 채팅 보기" onClick={() => openViewerChat({ platform: event.platform, name: event.displayName || "시청자", participantKey: event.participantKey!, subscriber: event.subscriber === true })}><Icon name="volume" size={17} /></button>}
      </article>)}
      <div aria-hidden="true" style={{ height: (events.length - end) * rowHeight, flex: "none" }} />
      {!events.length && <div className="telemetry-empty"><Icon name="message" size={24} /><strong>{loading ? "기록 불러오는 중" : error||unavailable.length ? "기록을 불러오지 못했습니다" : "조건에 맞는 기록이 없습니다"}</strong>{!loading && !error && !unavailable.length && <span>{filters.emptyDates ? "조회할 날짜가 선택되지 않았습니다." : filters.dates.length ? "선택한 날짜에서 조회합니다." : "전체 날짜에서 조회합니다."}</span>}</div>}
      {!!events.length && <div className="history-load-status" role="status">{loading ? "기록 불러오는 중…" : !error && !unavailable.length && !hasMore ? "모든 기록을 불러왔습니다." : null}</div>}
    </div>
    {detail&&<HistoryRecordDetail {...detail} fallback={viewport.current} onClose={()=>setDetail(null)}/>}
  </>;
}
