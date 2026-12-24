import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTabState } from "./workspace-state";
import { Icon, PlatformIcon } from "./icons";
import { HelpTip } from "./help-tip";
import { currentTextScale, textScaleEvent } from "./text-size";
import { platformLabel, type Platform } from "./platforms";
import type {
  TimelineAnalysis,
  TimelineEvent,
  TimelineSession,
  TimelineView,
  ViewerPoint,
} from "./timeline-types";
import "./timeline.css";
import { viewerCount, viewerPlatform as availableViewerPlatform, sampleViewerPoints, orderedViewerPoints, viewerGapStarts, viewerPlatforms, nearestViewerIndex, unavailableViewerText } from "./viewer-chart";
import { visibleChatMinutes } from "./chat-volume";
import { minuteOffset } from "./minute-offset.mjs";
import {sessionLabel,sessionTimeLabel} from '../electron/session-label.mjs';
import type { AiAnalysisDraft, AiResultAnchor, AiSessionSelection } from "./ai-types";
import {TimelineParticipants} from './timeline-participants';
import { HistoryWorkspace, type HistoryTarget } from "./history";
import { lazy, Suspense } from "react";
import { PageActivityContext, usePageActive, useRoundActivityClock } from "./activity";
const VideoEditor = lazy(() => import("./video-editor"));
const AiAnalysisWorkspace = lazy(() => import("./ai-analysis").then(module => ({default: module.AiAnalysisWorkspace})));

function MarkerNote({text}:{text:string}) {
  const element=useRef<HTMLElement>(null),[expandable,setExpandable]=useState(false),[expanded,setExpanded]=useState(false);
  useLayoutEffect(()=>{if(expanded)element.current?.closest('.telemetry-markers')?.scrollIntoView({block:'nearest'});},[expanded]);
  useLayoutEffect(()=>{
    const node=element.current;if(!node)return;
    const measure=()=>{if(node.scrollWidth>node.clientWidth)setExpandable(true);};
    measure();const observer=new ResizeObserver(measure);observer.observe(node);
    window.addEventListener(textScaleEvent,measure);
    return()=>{observer.disconnect();window.removeEventListener(textScaleEvent,measure);};
  },[text,expandable]);
  const label=<strong ref={element} title={text}>{text}</strong>;
  return expandable?<button className="marker-note" aria-expanded={expanded} aria-label={(expanded?'마커 메모 접기: ':'마커 메모 펼치기: ')+text} onClick={()=>setExpanded(value=>!value)}>{label}</button>:label;
}
const ReplayWorkspace = lazy(() => import("./replay").then(module => ({default: module.ReplayWorkspace})));
import type {ReplayState,ReplayDrafts} from "./replay";
const timecode = (ms: number, signed = false) => {
  const s = Math.floor(Math.max(0, signed ? Math.abs(ms) : ms) / 1000);
  return (signed && ms < 0 ? "-" : "") + [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
};
const label = (platform: string) =>
  platform === "demo" ? "테스트" : platformLabel(platform as Platform);
const blank: TimelineAnalysis = {
  method: "local-statistics-v1",
  chats: 0,
  donations: 0,
  uniqueParticipants: 0,
  money: {},
  reactions: {},
  keywords: [],
  repeats: [],
  bins: [],
  participants: [],
  viewers: [],
  limited: false,
};
function useRows(ref: React.RefObject<HTMLDivElement | null>, rowHeight: number, maximum = 10, screen = "") {
  const [rows,setRows] = useState(1);
  useLayoutEffect(()=>{
    const element=ref.current;
    if(!element)return;
    const measure=(height=element.clientHeight)=>{const scale=Math.max(1,currentTextScale());setRows(Math.max(1,Math.min(maximum,Math.floor((height-48*scale)/(rowHeight*scale)))));};
    measure(element.clientHeight);
    const observer=new ResizeObserver(([entry])=>measure(entry.contentRect.height));
    observer.observe(element);
    const resize=()=>measure(); window.addEventListener(textScaleEvent,resize);
    return()=>{observer.disconnect();window.removeEventListener(textScaleEvent,resize);};
  },[ref,rowHeight,maximum,screen]);
  return rows;
}
function ViewerChart({
  points: originalPoints,
  duration,
  platform,
  onPlatform,
}: {
  points: ViewerPoint[];
  duration: number;
  platform: string;
  onPlatform: (s: string) => void;
}) {
  const points=useMemo(()=>orderedViewerPoints(originalPoints),[originalPoints]);
  const selected = availableViewerPlatform(points, platform);
  const value = (point: ViewerPoint) => viewerCount(point, selected);
  const known = points.map(value).filter((v): v is number => v !== null);
  const peak = known.length ? known.reduce((highest, count) => Math.max(highest, count), 0) : null;
  const latest = points.length ? value(points.at(-1)!) : null;
  const mean = known.length
    ? Math.round(known.reduce((a, b) => a + b, 0) / known.length)
    : null;
  const max = Math.max(10, Math.ceil((peak || 0) / 2) * 2),
    end = Math.max(1, duration, points.at(-1)?.at || 0);
  const visible = useMemo(()=>sampleViewerPoints(points, selected),[points,selected]);
  const gapStarts=useMemo(()=>viewerGapStarts(points),[points]);
  const [inspected, setInspected] = useState<{timestamp:number;seq?:number}|null>(null);
  const index = inspected?nearestViewerIndex(points,inspected.timestamp,inspected.seq):0;
  const sample = inspected === null ? undefined : points[index];
  const sampleCount = sample && value(sample);
  const sampleText = sample ? timecode(sample.at) + " · " + (sampleCount == null ? unavailableViewerText(sample,selected) : sampleCount.toLocaleString() + "명") : "";
  let path = "",
    gap = true;
  const isolated: {x:number;y:number}[] = [];
  for (const [i, point] of visible.entries()) {
    const count = value(point);
    if(gapStarts.has(point))gap=true;
    if (count === null) {
      gap = true;
      continue;
    }
    const x = 38 + (point.at / end) * 510,
      y = 148 - (count / max) * 120;
    if (gap && (i === visible.length - 1 || value(visible[i + 1]) === null||gapStarts.has(visible[i+1]))) isolated.push({x,y});
    path += (gap ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1) + " ";
    gap = false;
  }
  const choices = viewerPlatforms(points);
  return (
    <section className="panel viewer-panel">
      <div className="panel-heading">
        <h2>
          <Icon name="activity" size={17} /> 동시 시청자 수
          <HelpTip label="시청자 수 집계 안내">플랫폼이 제공한 동시 시청자 수입니다. 조회 실패·방송 대기·90초 넘게 표본이 없는 구간은 선을 끊어 표시합니다. 플랫폼 평균은 방송 중 조회된 값으로 계산하며 실제 0명은 포함합니다.</HelpTip>
        </h2>
        <select
          aria-label="시청자 그래프 플랫폼"
          value={selected}
          onChange={(e) => onPlatform(e.target.value)}
        >
          <option value="">전체 합계</option>
          {choices.map((p) => (
            <option key={p} value={p}>
              {label(p)}
            </option>
          ))}
        </select>
      </div>
      {known.length > 0 && <div className="viewer-kpis">
        {[
          ["현재", latest],
          ["평균", mean],
          ["최고", peak],
        ].map(([name, count]) => (
          <div key={String(name)}>
            <span>{name}</span>
            <strong>
              {count === null ? "—" : Number(count).toLocaleString()}
              <small>명</small>
            </strong>
          </div>
        ))}
      </div>}
      <div className="viewer-chart">
        {known.length ? (
          <div className="viewer-graph">
            <div className="viewer-y-axis" data-max={max.toLocaleString()} aria-hidden="true">
              {[1, 0.5, 0].map(f => <span key={f} style={{ top: `${(1 - f) * 100}%` }}>{Math.round(max * f).toLocaleString()}</span>)}
            </div>
          <svg
            viewBox="38 28 510 120"
            preserveAspectRatio="none"
            role="slider" tabIndex={0}
            aria-label="동시 시청자 수 · 시점 탐색" aria-valuemin={0} aria-valuemax={points.length - 1}
            aria-valuenow={index} aria-valuetext={sampleText || timecode(points[index]?.at ?? 0)}
            onFocus={() => setInspected(previous => previous ?? points[0])} onBlur={() => setInspected(null)}
            onPointerMove={event => {
              const box = event.currentTarget.getBoundingClientRect();
              const at = (event.clientX - box.left) / box.width * end;
              setInspected(points[nearestViewerIndex(points,points[0].timestamp+at-points[0].at)]);
            }}
            onPointerLeave={event => { if (!event.currentTarget.matches(":focus-visible")) setInspected(null); }}
            onKeyDown={event => {
              const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: points.length - 1 }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              setInspected(points[Math.max(0, Math.min(points.length - 1, next))]);
            }}
          >
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line
                  x1="38"
                  x2="548"
                  y1={148 - f * 120}
                  y2={148 - f * 120}
                  className="chart-grid"
                />
              </g>
            ))}
            <path d={path} className={"viewer-line " + selected} />
            {isolated.map((point,i) => <line key={i} className={"viewer-line viewer-sample " + selected} x1={point.x} x2={point.x} y1={point.y} y2={point.y} />)}
            {sample && <line className="chart-cursor" x1={38 + sample.at / end * 510} x2={38 + sample.at / end * 510} y1="28" y2="148" />}
          </svg>
            {sample && <output className="chart-readout" aria-hidden="true">{sampleText}</output>}
            <div className="viewer-x-axis" aria-hidden="true">
              <span>{timecode(0)}</span><span>{timecode(end)}</span>
            </div>
          </div>
        ) : (
          <div className="telemetry-empty">
            <Icon name="activity" size={27} />
            <strong>시청자 수 데이터가 없습니다</strong>
          </div>
        )}
      </div>
      {known.length > 0 && points.some(point => value(point) === null) && <small>조회 불가 구간은 그래프가 끊겨 표시됩니다.</small>}
    </section>
  );
}
export function TimelineWorkspace({
  current,
  session,
  sessions,
  chatCount,
  recentCount,
  autoRecord,
  monitoring,
  recordStorage,
  replayState,
  busy,
  shortcut,
  selected,
  onSelect,
  view, setView, historyScope, setHistoryScope,
  onAction,
  demo,
  onAiSettings,
  exportControls,
}: {
  current: TimelineSession | null;
  session?: TimelineSession;
  sessions: TimelineSession[];
  chatCount: number;
  recentCount: number;
  autoRecord: boolean;
  monitoring?: {
    active: boolean;
    error?: string;
    platforms: Record<string, { live: boolean | null; error?: string }>;
  };
  recordStorage?: { pending: number; error: string; encrypted: boolean; contentRevision?: number };
  replayState?: ReplayState;
  busy: boolean;
  shortcut: string;
  selected: string;
  onSelect: (id: string) => void;
  view: TimelineView;
  setView: (view: TimelineView) => void;
  historyScope: string;
  setHistoryScope: (id: string) => void;
  onAction: (action: string, payload?: unknown) => Promise<boolean>;
  demo: boolean;
  onAiSettings?: (functionId?: string) => void;
  exportControls?: ReactNode;
}) {
  const [title, setTitle] = useTabState("timeline.title", ""),
    [offset, setOffset] = useTabState("timeline.offset", 0),
    [marker, setMarker] = useTabState("timeline.marker", "");
  const [markerSession, setMarkerSession] = useTabState("timeline.markerSession", session?.id ?? "");
  const [videos,setVideos] = useState<string[]>([]);
  const savedLabel=(id:string)=>view==="video" && videos.includes(id) ? "▶ " : "";
  const videoLabel=(s:TimelineSession)=>savedLabel(s.id)+(s.title || "방송 기록")+" · "+sessionTimeLabel(s);
  const [standalone, setStandalone] = useTabState("timeline.videoStandalone", false);
  const viewedSession = useRef(session?.id);
  viewedSession.current = session?.id;
  useLayoutEffect(() => {
    const id = session?.id ?? "";
    if (markerSession !== id) { setMarker(""); setMarkerSession(id); setMarkerPage(0); }
  }, [session?.id, markerSession]);
  const [historyTarget, setHistoryTarget] = useState<HistoryTarget | null>(null);
  const [aiChosenId,setAiChosenId]=useTabState('analysis.resultId','');
  const [aiSelection,setAiSelection]=useTabState<AiSessionSelection>("analysis.scopeMode", "session");
  const [aiResultAnchor,setAiResultAnchor]=useTabState<AiResultAnchor>('analysis.resultAnchor',{id:'',offset:0});
  // The AI pane unmounts when another timeline view opens. Its form belongs
  // to this tab, just like the selected broadcasts and reading position.
  const [aiDraft,setAiDraft]=useTabState<AiAnalysisDraft>("analysis.draft", {
    functionId:"chat.custom", prompt:"", includeIdentity:false,
    platform:"", dateFrom:"", dateTo:"", from:"", to:"",
  });
  const historyVisited=useRef(false);
  if(view==="records")historyVisited.current=true;
  const [analysis, setAnalysis] = useState<TimelineAnalysis>(blank),
    [events, setEvents] = useState<TimelineEvent[]>([]);
  const [analysisScope,setAnalysisScope]=useState(""),[errorScope,setErrorScope]=useState("");
  const [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [kind, setKind] = useTabState("timeline.kind", "all"),
    [platform, setPlatform] = useTabState("timeline.platform", ""),
    [query, setQuery] = useTabState("timeline.query", "");
  const [from, setFrom] = useTabState("timeline.from", ""),
    [to, setTo] = useTabState("timeline.to", ""),
    [participant, setParticipant] = useTabState("timeline.participant", "");
  const [page, setPage] = useTabState("timeline.page", 0),
    [hasMore, setHasMore] = useState(false),
    [markerPage, setMarkerPage] = useTabState("timeline.markerPage", 0);
  const [participantCursor,setParticipantCursor]=useTabState('timeline.participantCursor',{scope:'',offset:0});
  const [replayDrafts,setReplayDrafts]=useTabState<ReplayDrafts>('replay.drafts',{});
  const [viewerPlatform, setViewerPlatform] = useTabState("timeline.viewerPlatform", ""),
    [includeIdentity, setIncludeIdentity] = useTabState("timeline.includeIdentity", false);
  const clock = useRoundActivityClock(current?.id,!!current && current.id === session?.id), pageActive = usePageActive();
  const [refresh, setRefresh] = useState(0);
  const recordArea = useRef<HTMLDivElement>(null),
    markerArea = useRef<HTMLDivElement>(null);
  const preparing = view === "overview" && !current && (!selected || !session);
  const recordRows = useRows(recordArea, 51, 10, view),
    markerRows = useRows(markerArea, 64, 8, preparing ? "prepare" : view);
  const request = useRef(0);
  const requestedScope=JSON.stringify([session?.id,session?.startedAt,view,kind,platform,query,from,to,participant,recordStorage?.contentRevision]);
  const analysisReady=analysisScope===requestedScope;
  const active = !!current && current.id === session?.id;
  const statisticsPending=analysisReady ? analysis.analysisDeferred===true : active&&(session?.chatCaptureMode==="deferred"||session?.chatCaptureMode==="replay");
  function saveMarker() {
    if (!active || busy || !session) return;
    const id = session.id, label = marker;
    void onAction("mark", { sessionId: id, label: label || "하이라이트" }).then(success => {
      if (success && viewedSession.current === id) setMarker(previous => previous === label ? "" : previous);
    });
  }
  function openHistory(participantKey: string, search: string, keyword = "",participantName="") {
    if (!session || !analysisReady) return;
    setHistoryScope(session.id);
    setHistoryTarget({ participant: participantKey,participantName, query: search, platform, from, to, kind: keyword ? "chat" : kind, keyword });
    setView("records");
  }
  useEffect(() => {
    setPage(0);
  }, [kind, platform, query, from, to, participant, session?.id, recordRows]);
  useEffect(() => {
    setAnalysis(blank);
    setEvents([]);
  }, [session?.id]);
  useEffect(() => {
    if (!pageActive || preparing || !session || !window.assist || (view === "records" || view === "ai" || view === "video" || view === "replay")) return;
    let disposed = false, running = false;
    const update = async () => {
      if (disposed || running) return;
      running = true;
      const generation = ++request.current;
      setLoading(true);
      const filters = view === "overview" ? { sessionId: session.id } : {
        sessionId: session.id,
        from: minuteOffset(from),
        to: minuteOffset(to),
        platform,
        participantKey: participant || undefined,
        text: query,
        kind,
        page,
        limit: recordRows,
      };
      try {
        const summary = await window.assist!.call(view==="overview"?"timeline-viewers":"timeline-analysis", filters);
        if (disposed || generation !== request.current) return;
        if (!summary.ok) throw new Error(summary.error);
        setAnalysis(summary.data as TimelineAnalysis);
        setAnalysisScope(requestedScope);
        setError("");
      } catch (err) {
        if (!disposed){
          setError(err instanceof Error ? err.message : "기록 조회 실패");
          setErrorScope(requestedScope);
        }
      } finally {
        running = false;
        if (!disposed) setLoading(false);
      }
    };
    void update();
    const timer = active ? setInterval(() => void update(), 5000) : undefined;
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [
    pageActive,
    preparing,
    session?.id,
    session?.startedAt,
    recordStorage?.contentRevision,
    active,
    view,
    kind,
    platform,
    query,
    from,
    to,
    participant,
    page,
    recordRows,
    refresh,
  ]);
  const duration = session ? (session.endedAt || clock) - session.startedAt : 0;
  const chatMinutes = analysisReady?visibleChatMinutes(analysis.bins, duration, from ? Number(from) : undefined, to ? Number(to) : undefined):[];
  const markers = [...(session?.markers || [])].reverse();
  const markerPages = Math.max(1, Math.ceil(markers.length / markerRows));
  const markerIndex = Math.min(markerPage, markerPages - 1);
  useEffect(()=>{if(markerPage!==markerIndex)setMarkerPage(markerIndex);},[markerPage,markerIndex,setMarkerPage]);
  const totals = session?.telemetry;
  const shortcutLabel = shortcut.replace("CommandOrControl", "Ctrl");
  const status = !autoRecord
    ? "자동 감지 꺼짐"
    : current
      ? "자동 감지 켜짐"
      : monitoring?.active
        ? "방송 시작 감지 중"
        : "연결된 채널 대기";
  const filters = (
    <div className="telemetry-filters">
      <select
        aria-label="기록 플랫폼"
        value={platform}
        onChange={(e) => setPlatform(e.target.value)}
      >
        <option value="">모든 플랫폼</option>
        {["chzzk", "youtube", "twitch", "demo"].map((p) => (
          <option key={p} value={p}>
            {label(p)}
          </option>
        ))}
      </select>
      <label className="time-range">
        <input
          aria-label="분석 시작 분"
          type="number"
          step="any"
          min="0"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          placeholder="시작"
        />
        <span>~</span>
        <input
          aria-label="분석 종료 분"
          type="number"
          step="any"
          min="0"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder="종료"
        />
        <span>분</span>
      </label>
      <input
        aria-label="채팅 검색"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="내용·닉네임 검색"
      />
      {participant && (
        <button className="secondary" onClick={() => setParticipant("")}>
          시청자 필터 해제
        </button>
      )}
      <button
        className="text-button"
        aria-label="분석 새로고침"
        onClick={() => setRefresh((n) => n + 1)}
      >
        {loading ? "조회 중" : "새로고침"}
      </button>
    </div>
  );
  const startFields = <>
    <label className="title-field">
      방송 제목
      <input
        aria-label="방송 제목"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="자동 감지 또는 직접 입력"
        maxLength={120}
      />
    </label>
    <label className="offset-field">
      경과 시간
      <span className="input-unit">
        <input
          aria-label="방송 경과 초"
          type="number"
          min="0"
          max="86400"
          value={offset}
          onChange={(e) => setOffset(+e.target.value)}
        />
        <span>초</span>
      </span>
    </label>
  </>;
  const hasRecording = !!session || !!current || sessions.length > 0;
  const emptyMessage = view === "analysis" ? "채팅 통계를 볼 방송 기록이 없습니다"
    : view === "records" ? "저장된 채팅이나 후원이 없습니다"
    : view === "replay" ? "다시보기를 연결할 방송 기록이 없습니다" : "";
  const emptyRecording = !hasRecording && emptyMessage && (
    <div className="telemetry-empty recording-empty">
      <Icon name={view === "records" ? "message" : "timeline"} size={30} />
      <strong>{emptyMessage}</strong>
      <button className="secondary" onClick={() => { onSelect(""); setView("overview"); }}>
        방송 기록 준비
      </button>
    </div>
  );
  const timelineError = (!preparing && errorScope===requestedScope && error) || monitoring?.error || ((preparing || view !== "overview") && recordStorage?.error);
  return (
    <div className="timeline-workspace page-body">
      <div className="telemetry-toolbar">
        <div
          className="telemetry-tabs"
          role="tablist"
          aria-label="타임라인 화면"
        >
          {[
            ["overview", "개요"],
            ["records", "채팅·후원"],
            ["analysis", "채팅 통계"],
            ["ai", "AI 분석"],
            ["video", "영상 편집"],
            ["replay", "다시보기 수집"],
          ].map(([id, name]) => (
            <button
              key={id}
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id as typeof view)}
            >
              {name}
            </button>
          ))}
        </div>
        <select
          aria-label="방송 기록 선택"
          title={view==="video" && standalone ? "방송 기록 없이 열기" : !preparing && session ? sessionLabel(session) : undefined}
          style={{ visibility: view === "records" || (!sessions.length && !current) ? "hidden" : undefined }}
          disabled={view === "records" || !hasRecording}
          value={view === "video" ? standalone ? "@video" : session?.id ?? "" : selected}
          onChange={(e) => {
            const value = e.target.value;
            if (view === "ai") setAiSelection("session");
            setStandalone(value === "@video");
            if (value !== "@video") onSelect(value);
          }}
        >
          {view === "video" ? current && <option value={current.id}>{videoLabel(current)}</option>
            : <option value="">{view === "overview" && !current ? "방송 준비" : current ? "현재 방송" : "최근 방송"}</option>}
          {view === "video" && <option value="@video">{savedLabel("@video")}방송 기록 없이 열기</option>}
          {sessions.map((s) => (
            <option key={s.id} value={s.id} title={sessionLabel(s)}>
              {view === "video" ? videoLabel(s) : sessionLabel(s)}
            </option>
          ))}
        </select>
        {exportControls}
      </div>
      {view === "overview" && <section className={"session-card telemetry-session" + (preparing ? " timeline-preparation" : "")}>
        <div className="session-top">
          <div>
            {preparing ? <span className="recording-symbol"><Icon name="timeline" size={24}/></span> : <span className="session-label">
              <i className={active ? "dot green" : "dot"} />
              {active ? current.recordingMode === "automatic" ? "자동 기록" : "수동 기록" : "지난 방송"}
              {demo && " · 테스트"}
              {session && <> · <time dateTime={new Date(session.startedAt).toISOString()}>{sessionTimeLabel(session)}</time></>}
            </span>}
            <h2 title={preparing ? undefined : session?.title}>
              {preparing ? "방송 기록 준비" : session?.title || "방송 기록"}
            </h2>
          </div>
          <div className="telemetry-session-actions">
            {current && !active ? (
              <button className="text-button" onClick={() => onSelect(current.id)}>현재 기록으로 이동</button>
            ) : <button
              className="auto-detection-control"
              role="switch"
              aria-label="자동 방송 감지"
              aria-checked={autoRecord}
              disabled={busy}
              onClick={() =>
                void onAction("auto-record-set", { enabled: !autoRecord })
              }
            >
              <i className={autoRecord ? "dot green" : "dot"} />
              {preparing && autoRecord ? "자동 감지 · " : ""}{status}
            </button>}
            {!preparing && <div className="clock">{timecode(duration)}</div>}
            {active && <div className="telemetry-live-row">
              <button className="secondary" disabled={busy} onClick={() => void onAction("stop", { sessionId: current.id })}>
                <Icon name="stop" size={15} /> 기록 종료
              </button>
            </div>}
          </div>
        </div>
        {!current ? (
          <div className="start-form">
            {preparing ? <details className="recording-options">
              <summary aria-label="방송 제목·경과 시간 설정">
                <span>{[title.trim(), offset > 0 && timecode(offset * 1000)].filter(Boolean).join(" · ") || "방송 제목·경과 시간 설정"}</span>
              </summary>
              <div className="recording-fields">{startFields}</div>
            </details> : startFields}
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                onSelect("");
                void onAction("start", { title, offset });
              }}
            >
              <Icon name="play" size={15} /> 방송 기록 시작
            </button>
          </div>
        ) : null}
        {preparing && session && <button className="recent-record" onClick={() => onSelect(session.id)}>
          <span>최근 방송</span><strong>{session.title}</strong><span aria-hidden="true">→</span>
        </button>}
      </section>}
      {view === "overview" && !preparing && <div className="telemetry-stat-strip">
        {[
          ["채팅", totals?.chats ?? (active ? chatCount : 0)],
          ["후원", totals?.donations || 0],
          ["참여 시청자", totals?.participants || analysis.uniqueParticipants],
        ].map(([name, value]) => (
          <div key={String(name)}>
            <span>{name}</span>
            <strong>{Number(value).toLocaleString()}</strong>
            {name === "채팅" && active && recentCount > 0 && <span>최근 10초 {recentCount.toLocaleString()}건</span>}
          </div>
        ))}
        {(recordStorage?.error || (recordStorage?.pending ?? 0) > 0) && <span
          className={
            "record-save-state " + (recordStorage?.error ? "error" : "")
          }
          title={
            recordStorage?.error ||
            "채팅·후원·시청자 기록은 Windows 암호화로 이 PC에 저장합니다."
          }
        >
          {recordStorage?.error
            ? "저장 확인 필요"
            : "기록 저장 중"}
        </span>}
      </div>}
      {timelineError && (
        <div
          className="telemetry-error"
          role="alert"
          title={timelineError}
        >
          {timelineError}
        </div>
      )}
      {view === "overview" && !preparing && (
        <div className="telemetry-overview">
          <ViewerChart
            key={session?.id}
            points={analysis.viewers}
            duration={duration}
            platform={viewerPlatform}
            onPlatform={setViewerPlatform}
          />
          <section className="panel telemetry-markers">
            <div className="panel-heading">
              <h2>
                <Icon name="bookmark" size={16} /> 기억할 순간{" "}
                <span className="count">{markers.length}</span>
              </h2>
              {active && <kbd className="marker-shortcut" title="마커 단축키">{shortcutLabel}</kbd>}
              {session && markers.length > 0 && (
                <button
                  className="text-button"
                  disabled={busy}
                  title="제목·메모·채팅 없이 모든 마커 시점과 클립 시작 후보, 반응 수치만 저장합니다 (Markdown)"
                  onClick={() => void onAction("export", { sessionId: session.id, format: "editor-timeline" })}
                >
                  시간표만 저장
                </button>
              )}
            </div>
            {active && <div className="marker-form">
              <input
                aria-label="마커 메모"
                value={marker}
                onChange={(e) => setMarker(e.target.value)}
                placeholder="이 순간의 메모"
                maxLength={300}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.repeat && active && !busy) {
                    e.preventDefault();
                    saveMarker();
                  }
                }}
              />
              <button
                className="primary"
                disabled={busy || !active}
                onClick={saveMarker}
              >
                <Icon name="plus" size={15} /> 마커
              </button>
            </div>}
            <div className="telemetry-marker-area" ref={markerArea}>
              {markers.length ? (
                markers
                  .slice(
                    markerIndex * markerRows,
                    (markerIndex + 1) * markerRows,
                  )
                  .map((m) => (
                    <article className="telemetry-marker" key={m.id}>
                      <time>{m.timecode}</time>
                      <div>
                        <MarkerNote text={m.label}/>
                        <span>
                          {m.kind === "auto" || m.kind === "replay-auto" ? "반응 자동 감지" : "직접 기록"}
                          {m.evidence &&
                            ` · ${m.evidence.messages}개 / ${m.evidence.unique}명`}
                        </span>
                      </div>
                    </article>
                  ))
              ) : (
                <div className="telemetry-empty">
                  <Icon name="timeline" size={28} />
                  <strong>저장된 마커가 없습니다</strong>
                </div>
              )}
              <div className="telemetry-pagination" hidden={markerPages <= 1}>
                <button
                  disabled={markerIndex === 0}
                  onClick={() => setMarkerPage(markerIndex - 1)}
                >
                  이전
                </button>
                <span>
                  {markerIndex + 1} / {markerPages}
                </span>
                <button
                  disabled={markerIndex + 1 >= markerPages}
                  onClick={() => setMarkerPage(markerIndex + 1)}
                >
                  다음
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      {emptyRecording}
      {hasRecording && historyVisited.current && <PageActivityContext.Provider value={pageActive&&view==="records"}><div style={{display:view==="records"?"contents":"none"}}>
        <HistoryWorkspace sessions={sessions} current={current} scope={historyScope} setScope={setHistoryScope} contentRevision={recordStorage?.contentRevision||0}
          target={historyTarget} onTargetApplied={()=>setHistoryTarget(null)} onDeleted={()=>setRefresh(n=>n+1)}/>
      </div></PageActivityContext.Provider>}
      {view === "replay" && <Suspense fallback={<div className="empty-state" role="status">다시보기 화면을 준비하고 있습니다.</div>}><ReplayWorkspace session={session} state={replayState} drafts={replayDrafts} setDrafts={setReplayDrafts} onChanged={()=>setRefresh(n=>n+1)}/></Suspense>}
      {view === "video" && <Suspense fallback={<div className="empty-state">영상을 준비하고 있습니다.</div>}>
        <VideoEditor onProjects={setVideos} key={standalone ? "" : session?.id || ""} session={standalone ? undefined : session} onSettings={onAiSettings} />
      </Suspense>}
      {view === "ai" && <Suspense fallback={<div className="empty-state" role="status">AI 분석 화면을 준비하고 있습니다.</div>}>
        <AiAnalysisWorkspace session={session} sessions={current ? [current, ...sessions] : sessions}
          selection={aiSelection} onSelectionChange={setAiSelection} draft={aiDraft} onDraftChange={setAiDraft}
          recordsRevision={recordStorage?.contentRevision || 0} onSettings={onAiSettings}
          chosenId={aiChosenId} onChosenIdChange={setAiChosenId} resultAnchor={aiResultAnchor} onResultAnchorChange={setAiResultAnchor} />
      </Suspense>}
      {view === "analysis" && hasRecording && (
        <div className="telemetry-analysis">
          {filters}
          <div className="analysis-columns">
            <section className="panel chat-insights">
              <div className="panel-heading">
                <h2>
                  <Icon name="activity" size={17} /> 채팅 반응 분석
                </h2>
                <span className="tag">{!analysisReady?"조회 중":statisticsPending ? "분석 대기" : "문구 기반 통계"}</span>
              </div>
              <div className="reaction-grid">
                {[
                  ["웃음", "laugh"],
                  ["질문", "question"],
                  ["감탄", "excitement"],
                  ["링크", "link"],
                ].map(([name, key]) => (
                  <div key={key}>
                    <span>{name}</span>
                    <strong>
                      {!analysisReady||statisticsPending ? "—" : (analysis.reactions[key] || 0).toLocaleString()}
                    </strong>
                  </div>
                ))}
              </div>
              <div
                className="chat-volume-chart"
                role="img"
                aria-label="분 단위 채팅량"
              >
                <div>
                  {chatMinutes.map((bin) => (
                    <i
                      key={bin.minute}
                      title={`${timecode(bin.minute * 60000, true)} · ${bin.chats}개`}
                      style={{
                        height: bin.height + "%",
                      }}
                    />
                  ))}
                </div>
                <small>
                  {analysisReady?<>분 단위 채팅량 · {analysis.chats.toLocaleString()}개 {statisticsPending ? "저장" : "분석"}</>:"조회 중"}
                </small>
              </div>
              {analysisReady&&!statisticsPending && <><h3>자주 등장한 표현</h3>
              <div className="keyword-cloud">
                {analysis.keywords.slice(0, 10).map((word) => (
                  <button
                    key={word.text}
                    title={word.text + " · " + word.count + "회"}
                    disabled={!analysisReady}
                    onClick={() => openHistory(participant, query, word.text)}
                  >
                    <span>{word.text}</span>
                    <b>{word.count}</b>
                  </button>
                ))}
                {!analysis.keywords.length && (
                  <small>기록이 쌓이면 키워드가 표시됩니다.</small>
                )}
              </div></>}
              {analysis.limited && <p className="analysis-caption">일부 통계의 표시 범위가 제한됩니다. 원본 기록은 유지됩니다.</p>}
            </section>
            <div className="analysis-right">
              <TimelineParticipants sessionId={session?.id} startedAt={session?.startedAt}
                filters={{from:minuteOffset(from),to:minuteOffset(to),platform,text:query,kind,participantKey:participant||undefined}}
                total={analysis.uniqueParticipants} ready={analysisReady} active={active} revision={recordStorage?.contentRevision||0}
                cursor={participantCursor} setCursor={setParticipantCursor}
                onSelect={(key,name)=>openHistory(key,query,'',name)}/>
              <section className="panel ai-data-panel">
                <h2>
                  AI 분석용 JSONL
                </h2>
                <small className="export-scope">{[from||to?`${from||0}~${to||"끝"}분`:"전체 시간",platform?label(platform):"모든 플랫폼",participant?"선택한 시청자":"",query?`검색: ${query}`:"",kind!=="all"?kind==="chat"?"채팅":"후원":""].filter(Boolean).join(" · ")}</small>
                <p>채팅·후원·제목·메모 원문이 그대로 저장됩니다. <HelpTip label="분석 데이터 구성">시점·통계·화자 키·역할·시청자 수·마커를 포함합니다. 가명 파일에는 검색어를 따로 저장하지 않습니다. 본문에 적힌 개인정보는 그대로 남습니다.</HelpTip></p>
                <label className="identity-option">
                  <input
                    type="checkbox"
                    checked={includeIdentity}
                    onChange={(e) => setIncludeIdentity(e.target.checked)}
                  />{" "}
                  공개 닉네임·플랫폼 ID 포함
                </label>
                <small>
                  {includeIdentity
                    ? "검색어도 파일에 포함됩니다."
                    : "닉네임은 가명으로 저장하고 계정 ID는 뺍니다."}
                </small>
                <button
                  className="primary"
                  disabled={busy || !session}
                  onClick={() =>
                    void onAction("timeline-export", {
                      sessionId: session?.id,
                      includeIdentity,
                      from:minuteOffset(from),to:minuteOffset(to),platform,participantKey:participant||undefined,text:query,kind,
                    })
                  }
                >
                  <Icon name="export" size={15} /> 분석 데이터 내보내기
                </button>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
