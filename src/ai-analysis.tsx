import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTabState } from "./workspace-state";
import { usePageActive } from "./activity";
import { Icon } from "./icons";
import { HelpTip } from "./help-tip";
import { textScaleEvent } from "./text-size";
import { aiCall, activeJob, byteSize, jobCostLabel, effortLabels, QuotaDisplay, UsageDisplay, useAiState } from "./ai-common";
import type { AiJob, AiPreview, AiScope } from "./ai-types";
import type { TimelineSession } from "./timeline-types";
import { paginateResult, pageAtOffset } from "./ai-result";
import { minuteOffset } from "./minute-offset.mjs";
import {AI_REQUEST_UNITS,analysisRequestLimit,clipUtf8,utf8Length} from '../electron/ai-text.mjs';
import functionCatalog from "../electron/ai-functions.json";
import "./ai.css";
import "./ai-assignments.css";
const jobLabel: Record<string, string> = { preparing: "기록 준비 중", running: "분석 중", completed: "분석 완료", canceled: "취소됨", failed: "분석 실패" };
const platformNames: Record<string, string> = { chzzk: "치지직", youtube: "YouTube", twitch: "Twitch", demo: "테스트" };
const elapsed = (ms: number) => [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60].map(value => String(value).padStart(2, "0")).join(":");
function scopeLabel(scope: AiScope | undefined, sessions: TimelineSession[]) {
  if (!scope) return "범위 정보 없음";
  const ids = scope.sessionId ? [scope.sessionId] : scope.sessionIds || [];
  const names = ids.map(id => sessions.find(row => row.id === id)?.title || "삭제된 방송");
  return [names.length ? names.join(", ") : "전체 방송", platformNames[scope.platform || ""] || "전체 플랫폼",
    scope.dateFrom || scope.dateTo ? `${scope.dateFrom || "처음"} ~ ${scope.dateTo || "최근"}` : "전체 날짜",
    scope.from != null || scope.to != null ? `${elapsed(scope.from ?? 0)} ~ ${scope.to == null ? "끝" : elapsed(scope.to)}` : "전체 시간"].join(" · ");
}
export function AiAnalysisWorkspace({ session, sessions, recordsRevision = 0, onSettings, chosenId, onChosenIdChange:setChosenId, resultAnchor, onResultAnchorChange:setResultAnchor }: {
  session?: TimelineSession; sessions: TimelineSession[]; recordsRevision?: number; onSettings?: (functionId?: string) => void;
  chosenId:string;onChosenIdChange:Dispatch<SetStateAction<string>>;
  resultAnchor:{id:string;offset:number};onResultAnchorChange:Dispatch<SetStateAction<{id:string;offset:number}>>;
}) {
  const pageActive = usePageActive();
  const { state, error, refresh } = useAiState();
  const [functionId, setFunctionId] = useTabState("analysis.functionId", "chat.custom");
  const [scopeMode, setScopeMode] = useTabState("analysis.scopeMode", "session"), [platform, setPlatform] = useTabState("analysis.platform", ""), [scopeOpen, setScopeOpen] = useState(false);
  const scopeDialog = useRef<HTMLDialogElement>(null);
  const [dateFrom, setDateFrom] = useTabState("analysis.dateFrom", ""), [dateTo, setDateTo] = useTabState("analysis.dateTo", "");
  const [from, setFrom] = useTabState("analysis.from", ""), [to, setTo] = useTabState("analysis.to", "");
  const [scopeDraft, setScopeDraft] = useState({ mode: scopeMode, platform, dateFrom, dateTo, from, to });
  const editScope = () => { setScopeDraft({ mode: scopeMode, platform, dateFrom, dateTo, from, to }); setScopeOpen(true); };
  const applyScope = () => {
    setScopeMode(scopeDraft.mode); setPlatform(scopeDraft.platform); setDateFrom(scopeDraft.dateFrom); setDateTo(scopeDraft.dateTo); setFrom(scopeDraft.from); setTo(scopeDraft.to); setScopeOpen(false);
  };
  const [prompt, setPrompt] = useTabState("analysis.prompt", ""), [includeIdentity, setIncludeIdentity] = useTabState("analysis.includeIdentity", false);
  const [composing,setComposing]=useState(false),[promptClipped,setPromptClipped]=useState(false),promptLimitId=useId();
  const composingPrompt=useRef(false);
  const [preview, setPreview] = useState<AiPreview | null>(null), [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const [detail, setDetail] = useState<AiJob | null>(null);
  const latest = state.job && (!state.job.mode || ["api", "cli"].includes(state.job.mode)) ? state.job : null;
  const running = activeJob(state.job?.status);
  const activeAnalysis = latest && activeJob(latest.status) ? latest : null;
  const saved = state.results.find(row => row.id === chosenId);
  const summary = (latest?.id === chosenId ? latest : saved) ?? latest ?? state.results[0];
  const selectedId = summary?.id;
  const selectedRef = useRef(selectedId); selectedRef.current = selectedId;
  const selectedStatus = summary?.status;
  const job = detail && detail.id === selectedId ? detail : summary;
  const readingActive = activeJob(job?.status);
  const generation = useRef(0);
  const reader = useRef<HTMLDivElement>(null);
  const [readerSize, setReaderSize] = useState({ width: 300, rows: 8, font: '12px "Segoe UI", "Malgun Gothic", sans-serif' });
  useLayoutEffect(() => {
    if (!pageActive) return;
    const element = reader.current; if (!element) return;
    const measure = () => { const style = getComputedStyle(element), fontSize = parseFloat(style.fontSize); setReaderSize({ width: Math.max(40, element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 8), rows: Math.max(1, Math.floor((element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 5) / (fontSize * 1.8))), font: `${fontSize}px ${style.fontFamily}` }); };
    measure(); const observer = new ResizeObserver(measure); observer.observe(element); window.addEventListener(textScaleEvent,measure);
    return () => { observer.disconnect();window.removeEventListener(textScaleEvent,measure); };
  }, [pageActive]);
  const resolved = state.resolvedFunctions?.[functionId];
  const binding = resolved?.binding;
  const provider = state.providers.find(row => row.id === binding?.providerId);
  const promptLimit=analysisRequestLimit(binding?.mode),promptBytes=utf8Length(prompt.trim()),promptAllowed=promptBytes<=promptLimit&&prompt.length<=AI_REQUEST_UNITS;
  const showPromptLimit=promptClipped||!promptAllowed||promptBytes>promptLimit*.85||prompt.length>AI_REQUEST_UNITS*.9;
  const changePrompt=(value:string)=>{const next=clipUtf8(value,promptLimit,AI_REQUEST_UNITS);setPrompt(next);setPromptClipped(next!==value);};
  const available = !!resolved?.available;
  const sourceLabel = { function: "개별 기능 설정", group: "그룹 설정", default: "전체 기본 설정", none: "지정되지 않음" }[resolved?.source || "none"];
  const openSettings = () => onSettings?.(functionId);

  const scope: AiScope = useMemo(() => ({ sessionId: scopeMode === "session" ? session?.id : undefined, platform: platform || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, from: minuteOffset(from), to: minuteOffset(to) }), [scopeMode, session?.id, platform, dateFrom, dateTo, from, to]);
  useEffect(() => { if (scopeOpen && scopeDialog.current && !scopeDialog.current.open) scopeDialog.current.showModal(); }, [scopeOpen]);
  const request = useMemo(() => ({ functionId, scope, includeIdentity, prompt }), [functionId, scope, includeIdentity, prompt]);
  const sourceStamp = useRef("");
  sourceStamp.current = JSON.stringify([recordsRevision, (scopeMode === "session" ? session ? [session] : [] : sessions)
    .map(row => [row.id, row.startedAt, row.telemetry, row.markers])]);
  useEffect(() => {
    setPreview(null); setMessage(""); const current = ++generation.current;
    if (!pageActive || !available || !promptAllowed || composing || (scopeMode === "session" && !session)) return;
    let active = true, consumed = "";
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      const stamp = sourceStamp.current;
      if (stamp !== consumed) {
        try {
          const value = await aiCall<AiPreview>("ai-preview", { ...request, prompt: prompt.trim() || "분석 범위 미리보기" });
          if (active && current === generation.current) { setPreview(value); setMessage(""); consumed = stamp; }
        } catch (e) { if (active) setMessage((e as Error).message); }
      }
      // Only changed source data triggers another scan, with one request at a
      // time and bounded frequency even during continuous chat arrival.
      if (active) timer = setTimeout(() => void read(), 1200);
    };
    timer = setTimeout(() => void read(), 220);
    return () => { active = false; clearTimeout(timer); };
  }, [pageActive, available, functionId, binding?.providerId, binding?.mode, binding?.model, binding?.effort, scope, includeIdentity, prompt, promptAllowed, composing, scopeMode, session?.id]);
  useEffect(() => {
    // Remember an initially automatic selection too. A request started here
    // owns its new ID while refresh is still loading that job's summary.
    if (selectedId && !pending && chosenId !== selectedId) setChosenId(current=>current===chosenId?selectedId:current);
  }, [selectedId, pending, chosenId, setChosenId]);
  useEffect(() => {
    // A new renderer can receive its draft before the result catalog loads.
    // Retain the source offset until a real selected result is available.
    if (selectedId && resultAnchor.id !== selectedId) setResultAnchor(current=>current.id===resultAnchor.id?{id:selectedId,offset:0}:current);
  }, [selectedId, resultAnchor.id, setResultAnchor]);
  useEffect(() => {
    if (!pageActive || !selectedId) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const next = await aiCall<AiJob>("ai-job-status", { id: selectedId });
        if (disposed) return;
        setDetail(next);
        if (activeJob(next.status)) timer = setTimeout(read, 700);
        else if (activeJob(selectedStatus)) void refresh();
      } catch (e) {
        if (!disposed) { setMessage((e as Error).message); timer = setTimeout(read, 700); }
      }
    };
    void read();
    return () => { disposed = true; clearTimeout(timer); };
  }, [pageActive, selectedId, selectedStatus, refresh]);
  const run = async () => {
    if (!available) { openSettings(); return; }
    if(!promptAllowed||composing)return;
    setPending(true); setMessage("");
    try { const value = await aiCall<{ id?: string; canceled?: boolean }>("ai-run", request); if (value.canceled || !value.id) return; setChosenId(value.id); await refresh(); }
    catch (e) { setMessage((e as Error).message); } finally { setPending(false); }
  };
  const resultTexts = useMemo(() => {
    const text = job?.text || "", context = document.createElement("canvas").getContext("2d");
    if (!context) return [{ start: 0, text }];
    context.font = readerSize.font;
    return paginateResult(text, readerSize.width, readerSize.rows, value => context.measureText(value).width);
  }, [job?.text, readerSize.width, readerSize.rows, readerSize.font]);
  const resultPages = resultTexts.length;
  const page = pageAtOffset(resultTexts, resultAnchor.id === selectedId ? resultAnchor.offset : 0);
  const resultText = resultTexts[page].text;
  const resultLabels = state.results.map(row => `${new Date(row.createdAt || 0).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${functionCatalog.functions.find(item => item.id === row.functionId)?.name || "분석"} · ${row.providerName || row.providerId}`);
  return <div className="ai-analysis-workspace">
    <section className="panel ai-request-panel">
      <div className="panel-heading"><h2><Icon name="activity" size={17} /> 분석 요청</h2>{onSettings && available && <button className="text-button" onClick={openSettings}>기능별 AI 설정</button>}</div>
        <div className="ai-analysis-source compact"><label>분석 기능<select aria-label="AI 분석 기능" value={functionId} disabled={running} onChange={e => { const selected = functionCatalog.functions.find(row => row.id === e.target.value); if (selected) { setFunctionId(selected.id); setPrompt(selected.prompt); } }}>{functionCatalog.groups.map(group => <optgroup key={group.id} label={group.name}>{functionCatalog.functions.filter(row => row.groupId === group.id).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</optgroup>)}</select></label>{binding && <span className="ai-config-summary" title={`${binding.model} · ${effortLabels[binding.effort] || binding.effort} · ${sourceLabel}`}><strong className="ai-function-binding" data-function-id={functionId} data-provider-id={binding.providerId} data-mode={binding.mode} data-model={binding.model} data-effort={binding.effort}>{`${provider?.name || binding.providerId} · ${binding.mode.toUpperCase()}`}</strong><span>{binding.model}</span></span>}</div>
        {!available && <div className="ai-route-unavailable" role="status"><Icon name="link" size={16} /><span>{resolved?.reason || "설정에서 이 기능에 사용할 AI와 모델을 지정하세요."}</span>{onSettings && <button className="secondary" onClick={openSettings}>AI 지정하기</button>}</div>}
        <label className="ai-question">분석 질문
          <textarea aria-label="AI 분석 요청" aria-describedby={showPromptLimit?promptLimitId:undefined} className="ai-prompt" placeholder="궁금한 내용을 입력하세요. 예: 30분 이후 시청자가 가장 많이 질문한 주제와 시점을 정리해줘." value={prompt} maxLength={AI_REQUEST_UNITS} disabled={running} onCompositionStart={()=>{composingPrompt.current=true;setComposing(true);}} onCompositionEnd={e=>{composingPrompt.current=false;setComposing(false);changePrompt(e.currentTarget.value);}} onChange={e => composingPrompt.current?setPrompt(e.target.value):changePrompt(e.target.value)} />
          {showPromptLimit&&<small id={promptLimitId} className="ai-prompt-limit" role={promptClipped||!promptAllowed?'status':undefined}>{!promptAllowed?'입력 한도 초과 · ':promptClipped?'입력 한도 · ':''}{promptBytes.toLocaleString()} / {promptLimit.toLocaleString()}B · {prompt.length.toLocaleString()} / {AI_REQUEST_UNITS.toLocaleString()}자</small>}
        </label>
        <button className="ai-scope-summary" aria-label="AI 분석 범위 변경" disabled={running} onClick={editScope}><Icon name="timeline" size={14} /><span>{scopeMode === "session" ? "선택한 방송" : "전체 방송"} · {platform ? ({ chzzk: "치지직", youtube: "YouTube", twitch: "Twitch", demo: "테스트" }[platform]) : "전체 플랫폼"} · {dateFrom || dateTo ? (dateFrom || "처음") + " ~ " + (dateTo || "최근") : "전체 날짜"}{from || to ? " · 시간 지정" : ""}</span><strong>범위 선택</strong></button>
        {scopeOpen && <dialog ref={scopeDialog} className="panel ai-scope-dialog" aria-label="AI 분석 범위 설정" onCancel={() => setScopeOpen(false)}><div className="panel-heading"><h2>분석할 기록 범위</h2><button className="text-button" aria-label="AI 분석 범위 닫기" onClick={() => setScopeOpen(false)}>닫기</button></div>
        <div className="ai-scope-grid"><label>기록 범위<select aria-label="AI 분석 기록 범위" value={scopeDraft.mode} onChange={e => setScopeDraft({ ...scopeDraft, mode: e.target.value })} disabled={running}><option value="session">선택한 방송</option><option value="all">전체 방송</option></select></label><label>플랫폼<select aria-label="AI 분석 플랫폼" value={scopeDraft.platform} onChange={e => setScopeDraft({ ...scopeDraft, platform: e.target.value })} disabled={running}><option value="">전체 플랫폼</option><option value="chzzk">치지직</option><option value="youtube">YouTube</option><option value="twitch">Twitch</option><option value="demo">테스트</option></select></label><label>시작 일자<input aria-label="AI 분석 시작 일자" type="date" value={scopeDraft.dateFrom} onChange={e => setScopeDraft({ ...scopeDraft, dateFrom: e.target.value })} disabled={running} /></label><label>종료 일자<input aria-label="AI 분석 종료 일자" type="date" value={scopeDraft.dateTo} onChange={e => setScopeDraft({ ...scopeDraft, dateTo: e.target.value })} disabled={running} /></label><label>시작 시점 · 분<input aria-label="AI 분석 시작 시점" type="number" min="0" step="any" max="10080" value={scopeDraft.from} placeholder="제한 없음" disabled={running} onChange={e => setScopeDraft({ ...scopeDraft, from: e.target.value })} /></label><label>종료 시점 · 분<input aria-label="AI 분석 종료 시점" type="number" min="0" step="any" max="10080" value={scopeDraft.to} placeholder="제한 없음" disabled={running} onChange={e => setScopeDraft({ ...scopeDraft, to: e.target.value })} /></label></div>
          <p>날짜: PC 시간대 · 시점: 방송 시작 후 경과 분</p><button className="primary" onClick={applyScope}>범위 적용</button></dialog>}

        <label className="ai-identity-control"><input type="checkbox" checked={includeIdentity} disabled={running} onChange={e => setIncludeIdentity(e.target.checked)} /> 공개 닉네임·플랫폼 ID 포함</label>
        {available && <div className="ai-preview" aria-live="polite">{preview ? <><strong>{preview.sampledEvents.toLocaleString()} / {preview.totalEvents.toLocaleString()}건</strong>{!!preview.totalMarkers && <span>마커 {(preview.sampledMarkers ?? preview.totalMarkers).toLocaleString()} / {preview.totalMarkers.toLocaleString()}개</span>}<span>{byteSize(preview.bytes)} · 약 {preview.estimatedTokens.toLocaleString()}토큰</span>{preview.truncated && <small>전체 집계 + 채팅 샘플 · 일부 원문 제외</small>}</> : <small>{scopeMode === "session" && !session ? "선택한 방송 기록 없음" : message ? "기록 미리보기 실패" : "전송할 기록 확인 중"}</small>}</div>}
        <div className="ai-submit-row"><small>지정된 AI에 기록 원문 전송 · {includeIdentity ? "공개 닉네임·ID 포함" : "닉네임 가명화·공개 ID 제외"}</small>{activeAnalysis ? <button className="secondary" disabled={pending} onClick={async () => {
          setPending(true);
          try { await aiCall("ai-cancel", { id: activeAnalysis.id }); await refresh(); }
          catch (e) { setMessage((e as Error).message); } finally { setPending(false); }
        }}><Icon name="stop" size={14} /> 분석 중지</button> : <button className="primary" disabled={pending || running || !available || !promptAllowed || composing || !prompt.trim() || !preview || (preview.totalEvents === 0 && !preview.totalMarkers)} onClick={() => void run()}><Icon name="play" size={14} /> {running ? "AI 연결 작업 중" : "분석 실행"}</button>}</div>
      {(message || error) && <div className="ai-inline-message" role="status" title={message || error}>{message || error}</div>}
    </section>
    <section className="panel ai-result-panel">
      <div className="panel-heading"><h2>분석 결과 <HelpTip label="AI 분석 결과 안내">AI의 해석이므로 원문·시점을 함께 확인하세요. 결과는 이 PC에 암호화해 보관하며, 요청 없이 기록을 자동 전송하지 않습니다.</HelpTip></h2><span className={readingActive ? "ai-job-status running" : "ai-job-status"}>{job ? jobLabel[job.status] : "요청 대기"}</span></div>
      {!!state.results.length && <div className="ai-result-picker"><select aria-label="저장된 AI 분석" value={selectedId ?? ""} onChange={e => setChosenId(e.target.value)}>{latest && !state.results.some(row => row.id === latest.id) && <option value={latest.id}>{jobLabel[latest.status]}</option>}{state.results.map((row, index) => <option key={row.id} value={row.id}>{resultLabels[index]}{resultLabels.filter(label => label === resultLabels[index]).length > 1 ? ` · 결과 ${index + 1}` : ""}</option>)}</select><button className="text-button" disabled={!job || readingActive || pending || !state.results.some(row => row.id === selectedId)} onClick={() => { if (!job) return; const id = job.id; void aiCall("ai-result-delete", { id }).then(() => { if (selectedRef.current === id) { setChosenId(""); setDetail(null); } void refresh(); }).catch(e => setMessage((e as Error).message)); }}>삭제</button></div>}
      <div ref={reader} className="ai-result-reader" tabIndex={0} onCopy={event => {
        const selection = window.getSelection(); if (!selection || selection.rangeCount !== 1) return;
        const range = selection.getRangeAt(0);
        if (!event.currentTarget.contains(range.startContainer) || !event.currentTarget.contains(range.endContainer)) return;
        event.clipboardData.setData("text/plain", range.toString()); event.preventDefault();
      }} aria-label="AI 분석 결과 본문" aria-live="off">{resultText ? <pre>{resultText}</pre> : <div className="ai-result-empty"><Icon name={readingActive ? "activity" : "message"} size={32} /><strong>{readingActive ? "분석 중" : job ? jobLabel[job.status] : "분석 결과 없음"}</strong>{job?.error && <p role="alert">{job.error}</p>}{readingActive && <span className="ai-working"><i /><i /><i /></span>}</div>}</div>
      {job && <details className="ai-result-details" key={job.id}>
        <summary>{job.model || "CLI 기본 모델"} · {job.cost?.estimated ? "추정 비용 " : ""}{jobCostLabel(job)}</summary>
        <div className="ai-result-meta">
          {job.functionId && <span>{functionCatalog.functions.find(row => row.id === job.functionId)?.name || job.functionId}</span>}
          <span>{job.providerName || job.providerId}</span>
          {job.effort && <span>{effortLabels[job.effort] || job.effort}</span>}
        </div>
        <div className="ai-result-scope">{scopeLabel(job.preview?.scope || job.scope, sessions)}</div>
        <UsageDisplay job={job}/>
        {job.mode === "cli" && <QuotaDisplay quota={job.quotaAfter || job.quotaBefore}/>}
      </details>}
      {job?.resultTruncated && <div className="ai-inline-message" role="status">긴 결과는 보관 한도까지 표시합니다. 전체 응답이 아닐 수 있습니다.</div>}
      {job?.error && resultText && <div className="ai-inline-message" role="alert">{job.error}</div>}
      {resultPages > 1 && <div className="ai-result-footer"><div className="ai-page-controls"><button aria-label="이전 AI 결과 페이지" disabled={page === 0} onClick={() => setResultAnchor({ id: selectedId || "", offset: resultTexts[page - 1].start })}>‹</button><span>{page + 1} / {resultPages}</span><button aria-label="다음 AI 결과 페이지" disabled={page >= resultPages - 1} onClick={() => setResultAnchor({ id: selectedId || "", offset: resultTexts[page + 1].start })}>›</button></div></div>}
    </section>
  </div>;
}
