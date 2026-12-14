import {useEffect,useRef,useState,type Dispatch,type SetStateAction} from "react";
import {usePageActive} from "./activity";
import {Icon,PlatformIcon} from "./icons";
import type {TimelineSession} from "./timeline-types";
import {replayVideo,replaySourceKey,replaySources,replayJobSourceKey,mergeReplayDiscovery,replayLocalTime,replayTime} from "./replay-source";
import "./replay.css";
export type ReplaySource={platform:"youtube"|"twitch"|"chzzk";videoId:string;url:string;startedAt:number;recordedStartedAt?:number;startTimeEdited?:boolean;draftStartEdited?:boolean;selectionOrigin?:'manual'|'discovered';collectionScope?:'video'|'recording';recordingKey?:string;cursor?:number;saved?:number;completed?:boolean;verification?:string;match?:string;title?:string};
export type ReplayJob={sessionId:string;sessionTitle?:string;status:string;sources:ReplaySource[];received:number;saved:number;savedChats?:number;savedDonations?:number;analyze:boolean;requestsPerSecond?:number;hasExcludedDates?:boolean;lastOperation?:"analysis"|"collection";error?:string;discoveryWarnings?:string[];progress?:{message?:string;cursor?:number}};
export type ReplayState={jobs:ReplayJob[];activeSessionId?:string|null;tools:{platform:string;name:string;version:string;installed:boolean;busy:boolean}[];error?:string};
const statuses:Record<string,string>={waiting:"다시보기 준비 대기","analysis-queued":"통계·하이라이트 계산 대기",discovering:"방송 영상 찾는 중",running:"채팅 가져오는 중",paused:"수집 일시 중지",failed:"수집 확인 필요",completed:"가져오기 완료",analyzing:"통계·하이라이트 계산 중",partial:"원본 일부 정리됨",purged:"원본 정리됨"};
export type ReplayDraft={sources:ReplaySource[];sourcesEdited?:boolean;sourceJobKey?:string;url:string;analyze:boolean;speed:string};
export type ReplayDrafts=Partial<Record<string,ReplayDraft>>;
type ReplayDiscovery={sources:ReplaySource[];warnings:string[]};
async function request<T>(action:string,payload?:unknown):Promise<T>{const result=await window.assist?.call(action,payload);if(!result?.ok)throw Error(result?.error||"다시보기 작업을 실행하지 못했습니다.");return result.data as T;}
export function ReplayWorkspace({session,state,onChanged,drafts,setDrafts}:{session?:TimelineSession;state?:ReplayState;onChanged?:()=>void;drafts:ReplayDrafts;setDrafts:Dispatch<SetStateAction<ReplayDrafts>>}){
  const active=usePageActive();const [current,setCurrent]=useState(state);
  const [message,setMessage]=useState("");const [busy,setBusy]=useState(false);const input=useRef<HTMLInputElement>(null);
  const job=current?.jobs.find(j=>j.sessionId===session?.id),running=!!job&&["running","discovering","analyzing"].includes(job.status);
  const sessionId=session?.id||"",activeSession=useRef(sessionId),operation=useRef(0);activeSession.current=sessionId;
  const stored=drafts[sessionId],jobSources=job?.sources.filter(source=>source.platform!=="youtube");
  const sourceJobKey=replayJobSourceKey(jobSources),sourceDraftCurrent=stored?.sourceJobKey===undefined||stored.sourceJobKey===sourceJobKey;
  const draft={url:"",analyze:job?.analyze??false,speed:String(job?.requestsPerSecond??2),...stored,sourcesEdited:!!stored?.sourcesEdited&&sourceDraftCurrent,sources:stored?.sourcesEdited&&sourceDraftCurrent?replaySources(stored.sources,jobSources):jobSources||stored?.sources||[]};
  const otherRunning=!!current?.activeSessionId&&current.activeSessionId!==sessionId;
  const {sources,url,analyze,speed}=draft;
  const latestSources=useRef(sources);latestSources.current=sources;
  const collection={sessionId:session?.id,...(sources.length||draft.sourcesEdited?{sources}:{}),analyze,requestsPerSecond:Number(speed)};
  const edit=(patch:Partial<ReplayDraft>)=>setDrafts(previous=>({...previous,[sessionId]:{...draft,...previous[sessionId],...(!sourceDraftCurrent?{sources:draft.sources,sourcesEdited:false}:{}),sourceJobKey,...patch}}));
  const setSources=(value:ReplaySource[])=>edit({sources:value,sourcesEdited:true}),setUrl=(value:string)=>edit({url:value}),setAnalyze=(value:boolean)=>edit({analyze:value}),setSpeed=(value:string)=>edit({speed:value});
  useEffect(()=>setCurrent(state),[state]);
  useEffect(()=>{if(!active||!sessionId||!job||job.savedChats!=null&&job.savedDonations!=null)return;let live=true,timer:ReturnType<typeof setTimeout>;const load=async()=>{try{const next=await request<ReplayState>('replay-counts',{sessionId});if(live)setCurrent(next);}catch{if(live)timer=setTimeout(()=>void load(),5000);}};void load();return()=>{live=false;clearTimeout(timer);};},[active,sessionId,job?.sessionId,job?.savedChats,job?.savedDonations]);
  useEffect(()=>{if(!active)return;let live=true,pending=false;const update=async()=>{if(pending)return;pending=true;try{const next=await request<ReplayState>("replay-state");if(live)setCurrent(next);}catch{}finally{pending=false;}};void update();const timer=running?setInterval(()=>void update(),1000):undefined;return()=>{live=false;clearInterval(timer);};},[active,running,session?.id]);
  useEffect(()=>{operation.current++;setBusy(false);setMessage("");},[session?.id]);
  useEffect(()=>()=>{operation.current++;},[]);
  const act=async(action:string,payload:unknown)=>{
    const token=++operation.current,id=sessionId;setBusy(true);setMessage("");
    try{
      const data=await request(action,payload);onChanged?.();const next=await request<ReplayState>("replay-state");
      if(activeSession.current===id&&operation.current===token){
        setCurrent(next);
        // A matching old snapshot while typing is not an acknowledgement.
        // Release a local time edit only after submitting that specific value.
        if(action==="replay-start"){
          const accepted=next.jobs.find(job=>job.sessionId===id)?.sources;
          setDrafts(previous=>{const draft=previous[id];if(!draft)return previous;return{...previous,[id]:{...draft,sources:draft.sources.map(source=>source.draftStartEdited&&accepted?.some(saved=>replaySourceKey(saved)===replaySourceKey(source)&&saved.startedAt===source.startedAt)?{...source,draftStartEdited:false}:source)}};});
        }
      }
      return data;
    }catch(e){if(activeSession.current===id&&operation.current===token)setMessage((e as Error).message);}
    finally{if(activeSession.current===id&&operation.current===token)setBusy(false);}
  };
  const findSources=async()=>{
    const id=sessionId,token=operation.current+1,before=sources;
    const data=await act("replay-discover",{sessionId:id}) as ReplayDiscovery|undefined;
    if(activeSession.current!==id||operation.current!==token||!data)return;
    setDrafts(previous=>{const latest=previous[id],selected=latest?.sourcesEdited&&(latest.sourceJobKey===undefined||latest.sourceJobKey===sourceJobKey)?latest.sources:latestSources.current;
      return{...previous,[id]:{...draft,...latest,sources:mergeReplayDiscovery(selected,data.sources,before),sourcesEdited:true,sourceJobKey}};});
    setMessage(data.warnings.length?data.warnings.join(' '):!data.sources.length?"연결된 방송에서 찾은 영상이 없습니다.":'');
  };
  const add=()=>{try{const video={...replayVideo(url,session?.startedAt||Date.now()),selectionOrigin:'manual' as const};if(!sources.some(source=>replaySourceKey(source)===replaySourceKey(video)))setSources([...sources,video]);setUrl("");setMessage("");input.current?.focus();}catch(e){setMessage((e as Error).message);}};
  const tools = !!current?.tools.length && (
    <details className="replay-tool-settings">
      <summary>다운로드 도구 관리</summary>
      <div className="replay-tools">
        {current.tools.map(t => (
          <div key={t.platform}>
            <div>
              <strong>{t.name}</strong>
              <small>{t.version} · {t.installed ? "설치됨" : "필요할 때 다운로드"}</small>
            </div>
            <button className="secondary small" disabled={t.busy || running || otherRunning}
              onClick={() => void act(t.installed ? "replay-tool-remove" : "replay-tool-install", {platform: t.platform})}>
              {t.busy ? "다운로드 중" : t.installed ? "제거" : "다운로드"}
            </button>
          </div>
        ))}
      </div>
      <small>도구는 앱 전용 경로에서 사용하며 영상 파일은 저장하지 않습니다.</small>
    </details>
  );
  const error = message || job?.error || job?.discoveryWarnings?.join(" ") || current?.error;
  const warning = error && <p className="replay-error" role="alert">{error}</p>;
  if (!session) return <div className="replay-setup">{warning}{tools}</div>;
  const statusLabel=job?job.status==="completed"?(job.lastOperation==="analysis"||!job.sources.length?"분석 완료":job.hasExcludedDates?"삭제 날짜 제외":"가져오기 완료"):statuses[job.status]||job.status:session.endedAt?"수집 준비":"방송 종료 후 수집";
  return <div className="replay-workspace">
    <div className="replay-grid"><section className="panel replay-sources"><div className="replay-section-title"><h3>다시보기 영상</h3><button className="secondary small" disabled={busy||running||!session?.endedAt} onClick={()=>void findSources()}>연결된 방송에서 찾기</button></div>
      <p className="config-hint">치지직·Twitch를 지원합니다. YouTube 채팅은 방송 중에만 저장됩니다.</p>
      <form className="replay-add" onSubmit={e=>{e.preventDefault();add();}}><input ref={input} aria-label="다시보기 영상 주소" placeholder="다시보기 URL" value={url} disabled={running} onChange={e=>setUrl(e.target.value)}/><button className="secondary" disabled={running||!url.trim()}>추가</button></form>
      <div className="replay-source-list">{sources.length?sources.map((s,i)=><div className="replay-source" key={replaySourceKey(s)}><PlatformIcon platform={s.platform} size={20}/><div><strong>{s.title||s.url}</strong><label>영상 시작 시각 <input type="datetime-local" step="0.001" aria-label={`영상 ${i+1} 시작 시각`} value={replayLocalTime(s.startedAt)} disabled={running} onChange={e=>{const at=replayTime(e.target.value,s.startedAt);if(Number.isFinite(at))setSources(sources.map((r,n)=>n===i?{...r,startedAt:at,startTimeEdited:true,draftStartEdited:true}:r));}}/></label></div><button className="icon-button" aria-label={`영상 ${i+1} 제거`} disabled={running} onClick={()=>setSources(sources.filter((_,n)=>n!==i))}><Icon name="close" size={16}/></button></div>):<div className="telemetry-empty"><span>영상이 여러 개라면 주소를 하나씩 추가하세요.</span></div>}</div>
      <div className="replay-controls">
        <label>수집 속도 <select value={speed} disabled={running} onChange={e=>setSpeed(e.target.value)}><option value="1">가볍게 · 초당 1회</option><option value="2">기본 · 초당 2회</option><option value="5">빠르게 · 초당 5회</option></select></label>
        <label><input type="checkbox" checked={analyze} disabled={running} onChange={e=>setAnalyze(e.target.checked)}/> 가져온 뒤 통계·하이라이트 계산</label>
        <div>
          <button className="primary" disabled={busy||running||otherRunning||!session?.endedAt} onClick={()=>void act("replay-start",collection)}>채팅 가져오기</button>
          {job?.hasExcludedDates&&<button className="secondary" disabled={busy||running||otherRunning||!session?.endedAt} onClick={()=>void act("replay-start",{...collection,restoreDeleted:true})}>삭제 날짜 재수집</button>}
          {job&&["running","waiting","analysis-queued","discovering","analyzing"].includes(job.status)&&<button className="secondary" onClick={()=>void act("replay-cancel",{sessionId:session?.id})}>일시 중지</button>}
          <button className="secondary" disabled={busy||running||otherRunning||!session?.endedAt} onClick={()=>void act("replay-analyze",{sessionId:session?.id})}>저장한 기록 분석</button>
        </div>
      </div>
    </section><section className="panel replay-status"><div className="replay-heading"><h3>수집 상태</h3><span className="pill">{statusLabel}</span></div>
      {job && <div className="replay-numbers"><span>채팅<strong data-replay-chats>{job?.sources.length?job.savedChats?.toLocaleString()??"—":0}</strong></span><span>후원<strong data-replay-donations>{job?.sources.length?job.savedDonations?.toLocaleString()??"—":0}</strong></span>{job.sources.length > 0 && <span>영상<strong>{job.sources.filter(s=>s.completed).length} / {job.sources.length}</strong></span>}</div>}
      {warning}
      {job?.progress?.message&&running&&<p className="replay-progress">{job.progress.message}</p>}
      <div className="replay-note">
        <p>영상에 남은 채팅과 후원을 방송 타임라인에 연결합니다.</p>
        <details>
          <summary>수집 범위와 제한</summary>
          <p>삭제된 영상·채팅과 플랫폼이 제공하지 않는 내용은 가져올 수 없습니다. 플랫폼 변경으로 일부 메시지가 누락될 수 있습니다.</p>
          <p>시청자 수와 투표·추첨은 방송 중에만 기록합니다.</p>
        </details>
      </div>
      {tools}
    </section></div>
  </div>;
}
