import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Icon } from "./icons";
import { activeJob, aiCall, useAiState } from "./ai-common";
import { usePageActive } from "./activity";
import { clamp, clock, extractShots, readClock, shotTimes, type Shot } from "./video-frames";
import type { TimelineSession } from "./timeline-types";
import "./video-editor.css";
import { useDialogueReview } from "./video-dialogue";
import { DraftStudio } from "./video-draft";
import { FilmStudio } from "./video-studio";

type Props = {session?:TimelineSession; onSettings?:(id?:string)=>void};
type Idea = {id:string; parentId?:string; start:number; end:number; question:string; model:string; createdAt:string; text:string; times:number[]; count:number};
type Clip = {
  id:string; url:string; name:string; duration:number; offset:number; origin:string;
  start:number; end:number; cursor:number; count?:number; excluded?:number[]; notes:{id:string; text:string; at:number}[]; ideas:Idea[];
};
type Project = {clips:{id:string;name:string;ideas:number}[]; current?:Clip; revision:number; canceled?:boolean};
type CutRange = Pick<Clip,"start"|"end">;
type Change = (action:string,payload?:Record<string,unknown>)=>Promise<boolean>;
const presets = [
  ["하이라이트","이 구간에서 눈에 띄는 장면을 골라 컷 순서와 편집 포인트를 제안해 줘."],
  ["쇼츠","30초 이내의 세로 쇼츠로 구성해 줘. 첫 3초 훅과 화면 크롭, 자막을 제안해 줘."],
  ["썸네일","가장 적합한 썸네일 후보와 구도, 짧은 제목을 세 가지 제안해 줘."],
  ["자막","장면별 자막 문구와 등장 타이밍, 강조할 요소를 제안해 줘."],
];
const src = (frame:Shot) => "data:image/jpeg;base64,"+frame.data;
const label = (error:unknown) => (error as Error).message || "영상 작업을 완료하지 못했습니다.";

export default function VideoEditor({session,onSettings,onProjects}:Props & {onProjects:(ids:string[])=>void}) {
  const sessionId = session?.id || "";
  const [project,setProject] = useState<Project>();
  const [error,setError] = useState("");
  const [copiedPlan,setCopiedPlan] = useState(false);
  const [assembly,setAssembly]=useState<"auto"|"settings"|false>(false);
  const [busy,setBusy] = useState(false);
  const active = usePageActive();
  const change:Change = async(action,payload={})=>{
    const modal = ["open","remove","relink"].includes(action);
    if (modal) setBusy(true);
    try {
      const next = await aiCall<Project>("video-"+action,{sessionId,clipId:project?.current?.id,...payload});
      if (next.canceled) return false;
      if (action==="edit" && payload.cursor!=null) return true;
      setError("");
      setProject(prev=>action!=="load" && prev?.current && prev.revision>next.revision ? prev : next);
      return true;
    } catch(e) {setError(label(e));return false;}
    finally {if (modal) setBusy(false);}
  };
  useEffect(()=>{if(active) void change("load");},[active,session?.startedAt]);
  const clip=project?.current;
  useEffect(()=>{
    if(!active || !project)return;
    let canceled=false;
    void aiCall<string[]>("video-index",{sessionId:""}).then(ids=>{if(!canceled)onProjects(ids);}).catch(()=>{});
    return ()=>{canceled=true;};
  },[active,project?.clips.length,onProjects]);
  useEffect(()=>{setCopiedPlan(false);},[clip?.id,clip?.ideas.length,clip?.notes.length]);
  const copyPlan=async()=>{
    try {await aiCall("video-copy",{sessionId,clipId:clip?.id});setCopiedPlan(true);}
    catch(e){setError(label(e));}
  };
  const open=()=>void change("open");
  return <section className="video-work" aria-label="영상 편집">
    {error && <div className="video-warning" role="alert">{error}<button onClick={()=>setError("")}>닫기</button></div>}
    {!project && !error ? <div className="video-empty">불러오는 중…</div> :
      !clip ? <div className="video-empty">
        <div className="video-reel" aria-hidden="true"><span/><span><Icon name="play" size={26}/></span><span/></div>
        {!session && <p>방송 기록 없이도 영상만 분석할 수 있습니다.</p>}
        <button className="v-primary" onClick={open} disabled={busy}><Icon name="plus" size={16}/>{session ? "이 방송에 영상 추가" : "영상 파일 선택"}</button>
        <small>MP4 · MOV · WebM · MKV</small>
      </div> : <>
      {!assembly && <div className="video-source">
        <select aria-label="연결된 영상" value={clip.id} onChange={e=>void change("select",{clipId:e.target.value})}>
          {project.clips.map(row=><option key={row.id} value={row.id}>{row.name}{row.id !== clip.id && row.ideas ? " · 아이디어 "+row.ideas : ""}</option>)}
        </select>
        <button onClick={open} disabled={busy}><Icon name="plus" size={15}/>영상 추가</button>
        <div className="vd-create">
          <button className="v-primary v-auto-edit" title="방송 전체를 보고 컨셉이 있는 영상 만들기" disabled={busy||!clip.duration} onClick={()=>setAssembly("auto")}><Icon name="sparkles" size={15}/>자동 편집</button>
          <button className="v-assemble" aria-label="편집할 영상과 구성 선택" title="편집할 영상과 구성 선택" disabled={busy||!clip.duration} onClick={()=>setAssembly("settings")}><Icon name="chevronDown" size={14}/></button>
        </div>
        <span className="v-spacer"/>
        {(clip.ideas.length>0 || clip.notes.length>0) && <button className="v-quiet" title="메모와 편집 아이디어를 영상 시각 순으로 복사" onClick={()=>void copyPlan()}><Icon name="copy" size={14}/>{copiedPlan?"복사됨":"편집안 복사"}</button>}
        <button onClick={()=>void change("relink")} disabled={busy} className="v-quiet"><Icon name="link" size={14}/>다시 연결</button>
        <button onClick={()=>void change("remove")} disabled={busy} className="v-quiet" title="원본 파일은 PC에 유지됩니다">작업 삭제</button>
      </div>}
      <Cut assembly={assembly} leaveAssembly={()=>setAssembly(false)} key={clip.url} {...{clip,change,session,onSettings,active}}/>
    </>}
  </section>;
}

function Cut({clip,session,change,onSettings,active,assembly,leaveAssembly}:Props & {assembly:"auto"|"settings"|false;leaveAssembly:()=>void;clip:Clip;change:Change;active:boolean}) {
  const {state,refresh} = useAiState();
  const player=useRef<HTMLVideoElement>(null);
  const [cursor,setCursor]=useState(clip.cursor);
  const [playing,setPlaying]=useState(false), [muted,setMuted]=useState(true);
  const [mediaError,setMediaError]=useState("");
  const [pendingCut,setPendingCut]=useState<CutRange>();
  const [previewCut,setPreviewCut]=useState<CutRange>();
  const committedCut=pendingCut ?? clip;
  const {start,end}=previewCut ?? committedCut;
  const [count,setCount]=useState(clip.count || 12);
  const [film,setFilm]=useState<Shot[]>([]), [frames,setFrames]=useState<Shot[]>([]);
  const [excluded,setExcluded]=useState<number[]>(clip.excluded || []);
  const [frameError,setFrameError]=useState(""), [retry,setRetry]=useState(0);
  const [sync,setSync]=useState(""), [syncOpen,setSyncOpen]=useState(false);
  const [note,setNote]=useState(""), [preset,setPreset]=useState(0);
  const [picked,setPicked]=useState(""), [parent,setParent]=useState("");
  // Unsent prompts belong only to this open clip. A follow-up belongs to its answer.
  const [drafts,setDrafts]=useState<Record<string,string>>({});
  const draftKey=parent || "preset-"+preset;
  const draft=drafts[draftKey] ?? "";
  const setDraft=(text:string,key=draftKey)=>setDrafts(previous=>({...previous,[key]:text}));
  const [error,setError]=useState(""), [pending,setPending]=useState(false);
  const approval=useDialogueReview(active);
  const listening=useRef<AbortController|null>(null);
  const [speechStatus,speechProgress]=useState("");
  useEffect(()=>()=>listening.current?.abort(),[clip.url,start,end,active]);
  const [copied,setCopied]=useState(false);
  const [compose,setCompose]=useState(false);
  const [draftId,setDraftId]=useState("");
  const [exported,setExported]=useState(false);
  useEffect(()=>{setExported(false);},[frames,excluded,draft,preset,parent]);
  const question=useRef<HTMLTextAreaElement>(null);
  const [tab,setTab]=useState<"ideas"|"notes">("ideas");
  const [zoom,setZoom]=useState(false);
  const selected = clip.ideas.find(row=>row.id===picked) || clip.ideas[0];
  const [inFlight,setInFlight]=useState<{id:string;draftKey:string}>();
  const current = state.job?.videoId===clip.id ? state.job : null;
  const running = activeJob(state.job?.status);
  const binding = state.resolvedFunctions?.["broadcast.video"];
  const provider = state.providers.find(row=>row.id===binding?.binding?.providerId);
  const canSend = binding?.available && binding.binding && provider?.imageModes?.includes(binding.binding.mode);
  const films = assembly==="auto" && binding?.available && binding.binding && provider?.studioModes?.includes(binding.binding.mode);
  const hasVision=state.providers.some(p=>p.added && p.imageModes?.length);
  const settings = ()=>onSettings?.(hasVision ? "broadcast.video" : undefined);
  const duration=clip.duration;
  const saveCursor = useRef(clip.cursor), lastTime=useRef(clip.cursor);
  const previewEnd = useRef<number|null>(null);
  const sent = frames.filter(f=>!excluded.includes(f.at));
  const seek = (value:number) => {
    const next=clamp(Math.round(value),0,duration);
    previewEnd.current=null;
    if (player.current) player.current.currentTime=next/1000;
    setCursor(next); lastTime.current=next;
  };
  const savePosition=()=>{
    if (saveCursor.current===lastTime.current) return;
    saveCursor.current=lastTime.current;
    void change("edit",{cursor:lastTime.current});
  };
  useEffect(()=>()=>{savePosition();},[]);
  useEffect(()=>{if(compose)question.current?.focus();},[compose]);
  useEffect(()=>{if(assembly){player.current?.pause();setDraftId("");}},[assembly]);
  useEffect(()=>{ if (!active) {player.current?.pause(); savePosition();} },[active]);
  useEffect(()=>{
    if (!active || !duration || mediaError || draftId || assembly) return;
    const controller=new AbortController();
    const signal=controller.signal;
    setFrameError(""); setFrames([]);
    const timer=window.setTimeout(async()=>{
      try {
        let full = film;
        if (!full.length) {
          full=await extractShots(clip.url,0,duration,12,signal);
          if(signal.aborted)return;
          setFilm(full);
        }
        const shots = !start && end===duration && count===12 ? full : await extractShots(clip.url,start,end,count,signal);
        if (!signal.aborted) setFrames(shots);
      } catch(e){if(!signal.aborted)setFrameError(label(e));}
    },220);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[duration,clip.url,start,end,count,active,mediaError,retry,draftId,assembly]);
  useEffect(()=>{
    if (!current || !active) return;
    if (current.status==="completed" && !clip.ideas.some(row=>row.id===current.id) && (current.id===inFlight?.id || !inFlight)) {
      void change("load",{clipId:clip.id});
      if (inFlight) {setPicked(current.id);setDraft("",inFlight.draftKey);setParent("");setTab("ideas");setInFlight(undefined);setCompose(false);setCopied(false);}
    }
    if(current.status==="failed" && current.id===inFlight?.id) setError(current.error || "분석에 실패했습니다.");
  },[current?.id,current?.status,active,inFlight]);
  const submit = async(local=false)=>{
    if(!sent.length || pending || (!local && (running || !canSend))) return;
    setError("");setPending(true);
    try {
      player.current?.pause();
      const controller=listening.current=new AbortController();
      const dialogue=local?undefined:await (await import("./video-speech")).listen(session?.id||"",
        {source:clip.id,url:clip.url,start,end},controller.signal,(label,p)=>speechProgress(label+" · "+p+"%"));
      controller.signal.throwIfAborted();
      speechProgress("");
      const args={
        sessionId:session?.id || "",clipId:clip.id,start,end,offset:clip.offset,
        frames:sent,dialogue,prompt:draft.trim() || presets[preset][1],parentId:parent || undefined,
      };
      const result:{id?:string;saved?:boolean}=local?await aiCall("video-export",args):await approval.send(args,[clip],controller.signal);
      if(result.saved)setExported(true);
      if(result.id){setInFlight({id:result.id,draftKey});await refresh();}
    } catch(e){
      if(!listening.current?.signal.aborted && (e as Error).name!=="AbortError")setError(label(e));
    } finally{listening.current=null;speechProgress("");setPending(false);}
  };
  const play = () => {
    const video=player.current;
    if (!video) return;
    if (video.paused) void video.play().catch(()=>setMediaError("이 영상을 재생할 수 없습니다."));
    else video.pause();
  };
  const saveCut = (next:CutRange, samples?:{count:number;excluded:number[]})=>{
    // A slower reply to the previous trim must not undo a newer selection.
    setPendingCut(next);
    void change("edit",{...next,...samples}).then(()=>{
      setPendingCut(current=>current===next ? undefined : current);
    });
  };
  const setCut = (a:number,b:number,save=true)=>{
    if(a<0||b>duration||a>=b)return;
    if(!save) return setPreviewCut({start:a,end:b});
    setPreviewCut(undefined);
    if (committedCut.start===a && committedCut.end===b) return;
    setExcluded([]);
    saveCut({start:a,end:b});
  };
  function metadata(video:HTMLVideoElement) {
    if (!Number.isFinite(video.duration) || !video.duration) {
      setMediaError("영상 길이를 읽을 수 없습니다. 녹화를 마친 파일을 선택해 주세요.");return;
    }
    setMediaError("");
    if(clip.cursor)video.currentTime=clip.cursor/1000;
    if(!duration || Math.abs(duration-video.duration*1000)>1000)void change("metadata",{duration:Math.round(video.duration*1000)});
  }
  const addNote = async()=>{
    if (note.trim() && await change("note",{at:cursor,text:note})) setNote("");
  };
  const showRange = (a:number,b:number)=>{
    seek(a);setCut(a,b);
  };
  function restoreIdea(idea:Idea) {
    // Return to the actual sample set used for this answer, including exclusions.
    const count=idea.count || 12;
    const hidden=shotTimes(idea.start,idea.end,count).filter(at=>!idea.times.includes(at));
    seek(idea.start);
    setPreviewCut(undefined);
    setCount(count);
    setExcluded(hidden);
    saveCut({start:idea.start,end:idea.end},{count,excluded:hidden});
  }
  const marks = (session?.markers||[]).map(m=>({...m,at:m.at-clip.offset})).filter(m=>m.at>=0 && m.at<=duration);
  const align = (value:number)=>{
    setError("");
    void change("edit",{offset:value}).then(ok=>{if(ok)setSyncOpen(false);});
  };
  const readingIdea = selected && !compose && !activeJob(current?.status);
  const bindingName = binding?.binding && provider ? provider.name+" · "+binding.binding.model : "AI 연결";
  const idea=clip.ideas.find(row=>row.id===draftId);
  return <>
    {approval.dialog}
    {films && <FilmStudio key={clip.id} {...{clip,active,settings}} sessionId={session?.id||""} model={bindingName} close={leaveAssembly}/>}
    {!films && (assembly || idea) && <DraftStudio key={assembly?"all":draftId} clipId={clip.id} sessionId={session?.id||""} itemId={assembly?"":draftId} auto={assembly==="auto"} canAnalyze={!!canSend} active={active} close={assembly?leaveAssembly:()=>setDraftId("")}/>}
    <div className="video-grid" hidden={!!assembly||!!idea}>
    <div className="video-left">
      <div className="video-monitor">
        <video tabIndex={0} aria-label="영상 미리보기" title="스페이스바로 재생 또는 일시 정지 · 방향키로 이동 · I와 O로 구간 선택"
          onKeyDown={e=>{
            if(e.altKey || e.ctrlKey || e.metaKey || !duration)return;
            if(e.code==="Space" && !e.repeat)play();
            else if(e.code==="ArrowLeft"||e.code==="ArrowRight")seek(cursor+(e.code==="ArrowLeft"?-1:1)*(e.shiftKey?10000:1000));
            else if(e.code==="KeyI")setCut(cursor,end);
            else if(e.code==="KeyO")setCut(start,cursor);
            else return;
            e.preventDefault();
          }} ref={player} crossOrigin="anonymous" muted={muted} preload="auto" src={clip.url} playsInline
          onClick={play} onLoadedMetadata={e=>metadata(e.currentTarget)}
          onError={()=>setMediaError("파일을 찾을 수 없거나 코덱을 지원하지 않습니다. 파일을 다시 연결하거나 MP4(H.264)를 사용하세요.")}
          onTimeUpdate={e=>{
            const video=e.currentTarget, at=Math.round(video.currentTime*1000);
            if (previewEnd.current!=null && at>=previewEnd.current){video.pause();seek(previewEnd.current);return;}
            setCursor(at);lastTime.current=at;
          }} onPlay={()=>setPlaying(true)} onPause={()=>{setPlaying(false);savePosition();}}/>
        {mediaError && <div role="alert" className="v-media-error">{mediaError}</div>}
      </div>
      <div className="video-controls">
        <button title={playing?"일시 정지":"재생"} aria-label={playing?"일시 정지":"재생"} onClick={play} disabled={!duration||!!mediaError}><Icon name={playing?"pause":"play"} size={17}/></button>
        <button title={muted?"소리 켜기":"소리 끄기"} aria-label="영상 소리" aria-pressed={!muted} onClick={()=>setMuted(!muted)}><Icon name={muted?"volumeOff":"volume"} size={16}/></button>
        <span className="v-stamp"><b>{clock(cursor)}</b> / {clock(duration)}</span>
        <span className="v-spacer"/>
        {session && <button className="v-align" aria-expanded={syncOpen} onClick={()=>{setSync(clock(clip.offset));setSyncOpen(!syncOpen);}}>
          {clip.origin==="unknown"?"시작 맞추기":clip.origin==="manual"?"방송":"방송 추정"} <b>{clock(cursor+clip.offset)}</b><Icon name="edit" size={14}/>
        </button>}
      </div>
      {session && syncOpen && <form className="video-sync" onSubmit={e=>{e.preventDefault();const value=readClock(sync);if(value!=null)align(value);}}>
        <label>영상 시작 위치 <input aria-label="영상 시작 위치" value={sync} placeholder="00:00:00" onChange={e=>setSync(e.target.value)}/></label>
        <button className="v-primary" disabled={readClock(sync)==null}>적용</button>
        <button type="button" onClick={()=>align(-cursor)}>여기가 방송 시작</button>
        {session.markers.length>0 && <select aria-label="현재 장면을 마커에 맞추기" value="" onChange={e=>{const m=session.markers.find(m=>m.id===e.target.value); if(m)align(Math.round(m.at-cursor));}}>
          <option value="">마커에 맞추기</option>{session.markers.map(m=><option key={m.id} value={m.id}>{m.timecode} {m.label}</option>)}
        </select>}
      </form>}

      {duration>0 && <>
        {session && <BroadcastTrack {...{session,clip,cursor,seek}}/>}
        <div className="video-cuts">
          <button title="현재 위치를 시작점으로 지정 (I)" onClick={()=>setCut(cursor,end)} disabled={cursor>=end}>시작점</button>
          <span className="v-stamp">{clock(start)} – {clock(end)}</span>
          <button title="현재 위치를 끝점으로 지정 (O)" onClick={()=>setCut(start,cursor)} disabled={cursor<=start}>끝점</button>
          <span className="v-spacer"/>
          <button onClick={()=>{seek(start);previewEnd.current=end;void player.current?.play().catch(()=>setError("구간을 재생할 수 없습니다."));}}>구간 재생</button>
          <button onClick={()=>showRange(Math.max(0,cursor-15000),Math.min(duration,cursor+15000))}>±15초</button>
          <button onClick={()=>{setZoom(false);setCut(0,duration);}}>전체</button>
          <button aria-pressed={zoom} title="현재 위치 확대" aria-label="현재 위치 확대" onClick={()=>setZoom(!zoom)}><Icon name="search" size={14}/></button>
        </div>
        <FilmTrack cancelCut={()=>setPreviewCut(undefined)} {...{url:clip.url,active,duration,film,cursor,seek,start,end,setCut,zoom,marks:marks.concat(clip.notes.map(n=>({id:n.id,at:n.at,label:n.text,kind:"note",timecode:clock(n.at)})))}}/>
      </>}
    </div>
    <aside className="video-right">
      <div className="video-tabs">
        <button aria-pressed={tab==="ideas"} onClick={()=>setTab("ideas")}><Icon name="sparkles" size={15}/>편집 아이디어 {clip.ideas.length || ""}</button>
        <button aria-pressed={tab==="notes"} onClick={()=>setTab("notes")}>메모 {clip.notes.length || ""}</button>
        {tab === "ideas" && readingIdea && <>
          <span className="v-spacer"/>
          <button className="v-quiet" title="영상 편집 AI 설정" aria-label="영상 편집 AI 설정" onClick={settings}><Icon name="settings" size={16}/></button>
        </>}
      </div>
      {tab==="notes" ? <div className="v-scroll">
        <form className="v-note" onSubmit={e=>{e.preventDefault();void addNote();}}>
          <span>{clock(cursor)}</span>
          <input aria-label="현재 장면 메모" placeholder="현재 장면 메모" maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/>
          <button aria-label="메모 추가" disabled={!note.trim()||!duration}><Icon name="plus" size={16}/></button>
        </form>
        {[...clip.notes,...marks.map(m=>({at:m.at,text:m.label,id:m.id,marker:true}))].sort((a,b)=>a.at-b.at).map(row=>
          <div className="v-note-line" key={row.id}>
            <button className="v-jump" onClick={()=>seek(row.at)}>{clock(row.at)}</button>
            <span>{"marker" in row && <Icon name="bookmark" size={13}/>}{row.text}</span>
            {!("marker" in row) && <button className="v-quiet" aria-label="메모 삭제" onClick={()=>void change("delete",{itemId:row.id})}><Icon name="close" size={13}/></button>}
          </div>)}
      </div> : <>
        {selected && <div className="v-scroll">
          <article className="v-answer">
            <select aria-label="저장된 아이디어" value={selected.id} onChange={e=>{setPicked(e.target.value);setParent("");setCopied(false);setCompose(false);}}>
              {clip.ideas.map(row=><option key={row.id} value={row.id}>{row.parentId?"↳ ":""}{clock(row.start)} · {row.question.slice(0,60)}</option>)}
            </select>
            <div className="v-answer-by">{selected.model} · {new Date(selected.createdAt).toLocaleString("ko-KR")} · {selected.times.length}장</div>
            <button className="v-jump" onClick={()=>restoreIdea(selected)}>{clock(selected.start)} – {clock(selected.end)} 구간 열기</button>
            <div className="v-answer-text" key={selected.id}>{selected.text.split(/(\d{1,3}:\d{2}:\d{2})/g).map((part,index)=>{
              const at=readClock(part);
              return at!=null && at>=0 && at<=duration?<button className="v-jump" key={index} onClick={()=>seek(at)}>{part}</button>:part;
            })}</div>
            <div className="v-actions">
              <button onClick={()=>{setParent(selected.id);restoreIdea(selected);setCompose(true);}}>이어 묻기</button>
              <button onClick={()=>void aiCall("video-copy",{sessionId:session?.id||"",clipId:clip.id,itemId:selected.id}).then(()=>setCopied(true)).catch(()=>setError("복사할 수 없습니다."))}>{copied?"복사됨":"복사"}</button>
              <button className="v-quiet" disabled={pending||running} onClick={()=>{if(window.confirm("이 아이디어를 삭제할까요?")){setParent("");setPicked("");void change("delete",{itemId:selected.id});}}}>삭제</button>
            </div>
          </article>
        </div>}
        {readingIdea ?
          <div className="v-composer v-idea-options">
            <button onClick={()=>{setParent("");setCompose(true);}}><Icon name="plus" size={15}/>새 아이디어</button>
            <button className="v-primary v-make-draft" disabled={!duration||!!mediaError} onClick={()=>{player.current?.pause();setDraftId(selected.id);}}><Icon name="play" size={15}/>이대로 편집</button>
          </div> :
        <div className={selected ? "v-composer" : "v-composer v-initial"}>
          <div className="v-row">
            {canSend ? <button className="v-quiet v-model" aria-label={"영상 편집 AI 설정 · " + bindingName} onClick={settings} title={bindingName+" · 영상 편집 AI 설정"}><Icon name="settings" size={13}/>{bindingName}</button>
              : provider && <span className="v-model" title={bindingName}>{bindingName}</span>}
            <span className="v-spacer"/>
            <button className="v-quiet v-export" title="다른 AI에서도 쓸 수 있도록 선택한 장면과 요청문을 새 폴더에 저장" disabled={!sent.length||pending||!!mediaError||!!(parent&&!draft.trim())} onClick={()=>void submit(true)}>{exported?"저장됨":"장면 저장"}</button>
            <select aria-label="장면 수" value={count} onChange={e=>{
              const next=Number(e.target.value);
              setCount(next);setExcluded([]);
              void change("edit",{count:next,excluded:[]});
            }}>{[4,8,12,16].map(n=><option key={n} value={n}>{n}장</option>)}</select>
            {selected && !running && <button aria-label="요청 접기" className="v-quiet" onClick={()=>{setCompose(false);setParent("");}}><Icon name="close" size={14}/></button>}
          </div>
          {frameError ? <button onClick={()=>setRetry(v=>v+1)}>{frameError} 다시 시도</button> :
            frames.length ? <div className="v-shots" role="group" aria-label="분석에 사용할 장면"
              style={selected ? {gridTemplateColumns:"repeat("+(frames.length>8 ? Math.ceil(frames.length/2) : frames.length)+",minmax(0,1fr))"} : undefined}>
            {frames.map(f=><button key={f.at} aria-pressed={!excluded.includes(f.at)} title={clock(f.at)+" · 전송 "+(excluded.includes(f.at)?"포함":"제외")}
              onClick={()=>{
                seek(f.at);
                const next=excluded.includes(f.at)?excluded.filter(t=>t!==f.at):[...excluded,f.at];
                setExcluded(next);void change("edit",{count,excluded:next});
              }}>
              <img src={src(f)} alt={clock(f.at)}/></button>)}</div> : !mediaError && <small role="status">장면 미리보기 준비 중…</small>}
          {parent && <button className="v-link" onClick={()=>setParent("")}>이전 답변 포함 <Icon name="close" size={14}/></button>}
          {!parent && <div className="v-actions v-presets">{presets.map(([name,prompt],i)=><button key={name} title={prompt} aria-pressed={i===preset} disabled={pending||running} onClick={()=>setPreset(i)}>{name}</button>)}</div>}
          <textarea ref={question} aria-label="영상 편집 요청" maxLength={1200} rows={2} placeholder={parent?"이어서 질문하세요":presets[preset][1]} value={draft} disabled={pending||running} onChange={e=>setDraft(e.target.value)}/>
          {error && <div className="video-warning" role="alert">{error}</div>}
          {pending && speechStatus ? <button onClick={()=>listening.current?.abort()}>{speechStatus} · 취소</button>
            : running ? <button onClick={()=>void aiCall("ai-cancel",{id:state.job!.id}).catch(e=>setError(label(e)))} disabled={!current}>{current?"분석 중 · 취소":"다른 AI 작업 진행 중"}</button>
            : canSend ? <button className="v-primary" onClick={()=>void submit()} disabled={!sent.length||pending||!!mediaError||!!(parent&&!draft.trim())}>
              <Icon name="sparkles" size={16}/>{pending?"전송 확인 중":sent.length+"장으로 "+(parent?"이어 묻기":"분석하기")}</button>
            : <button className="v-primary" onClick={settings}>{binding?.available ? hasVision ? "이미지 지원 AI 설정" : "AI 연결 모듈 업데이트" : "영상 분석 AI 연결"}</button>}
        </div>}
      </>}
    </aside>
  </div></>;
}

function BroadcastTrack({session,clip,cursor,seek}:{session:TimelineSession;clip:Clip;cursor:number;seek:(n:number)=>void}) {
  const total=Math.max(1,(session.endedAt||Date.now())-session.startedAt);
  const min=Math.min(0,clip.offset),max=Math.max(total,clip.offset+clip.duration);
  const pos=(n:number)=>(n-min)*100/(max-min)+"%";
  const width=(n:number)=>n*100/(max-min)+"%";
  return <div className="v-broadcast">
    <span>방송 {clip.origin==="unknown" ? "위치 미확정" : <strong>{clock(clip.offset)} – {clock(clip.offset+clip.duration)}</strong>}</span>
    <button title={"방송 "+clock(0)+" – "+clock(total)+" · 영상 "+clock(clip.offset)+" – "+clock(clip.offset+clip.duration)}
      aria-label="방송에서 영상 위치" onClick={e=>{
        const box=e.currentTarget.getBoundingClientRect();
        seek(min+(e.clientX-box.left)*(max-min)/box.width-clip.offset);
      }}>
      <i style={{left:pos(0),width:width(total)}}/>
      <em style={{left:pos(clip.offset),width:width(clip.duration)}}/>
      <b style={{left:pos(clip.offset+cursor)}}/>
    </button>
    <span>{clock(total)}</span>
  </div>;
}

type TrackProps={
  url:string;active:boolean;duration:number;film:Shot[];cursor:number;start:number;end:number;zoom:boolean;
  marks: TimelineSession["markers"];seek:(at:number)=>void;setCut:(a:number,b:number,save?:boolean)=>void;cancelCut:()=>void;
};
function FilmTrack({url,active,duration,film,cursor,start,end,zoom,marks,seek,setCut,cancelCut}:TrackProps) {
  const drag=useRef<{id:number; handle:"start"|"end"|"head"; x:number; start:number; end:number; msPerPixel:number} | null>(null);
  const [center,setCenter]=useState(cursor);
  const [detail,setDetail]=useState<Shot[]>([]);
  const span=zoom?Math.min(120000,Math.ceil(duration/3)):duration;
  const left=clamp(center-span/2,0,duration-span);
  useEffect(()=>{
    if(zoom && !drag.current && (cursor<left || cursor>left+span)) setCenter(cursor);
  },[zoom,cursor,left,span]);
  useEffect(()=>{if(zoom)setCenter(cursor);},[zoom]);
  useEffect(()=>{
    setDetail([]);
    if(!active || !zoom)return;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>{
      void extractShots(url,left,left+span,12,controller.signal).then(shots=>{
        if(!controller.signal.aborted)setDetail(shots);
      }).catch(()=>{ /* The full strip still permits seeking. */ });
    },180);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[left,span,zoom,url,active]);
  const position=(ms:number)=>100*(ms-left)/span;
  const visible=(ms:number)=>ms>=left&&ms<=left+span;
  const a=clamp(position(start),0,100), b=clamp(position(end),0,100);
  function move(e:PointerEvent<HTMLDivElement>,save=false) {
    const d=drag.current;
    if (!d || d.id!==e.pointerId) return;
    if (d.handle==="head") {
      const box=e.currentTarget.getBoundingClientRect();
      seek(clamp(Math.round(left+span*(e.clientX-box.left)/box.width),0,duration));
      return;
    }
    // A handle has width. Only how far it moved matters, not where it was grabbed.
    const delta=Math.round((e.clientX-d.x)*d.msPerPixel);
    if (d.handle==="start") setCut(clamp(d.start+delta,0,d.end-1),d.end,save);
    else setCut(d.start,clamp(d.end+delta,d.start+1,duration),save);
  }
  function cancelDrag(e:PointerEvent<HTMLDivElement>) {
    const d=drag.current;
    if (!d || d.id!==e.pointerId) return;
    drag.current=null;
    if (d.handle!=="head") cancelCut();
  }
  return <div className="v-track">
    <div className="v-ruler">{[0,1,2,3,4].map(i=><span key={i}>{clock(left+span*i/4)}</span>)}</div>
    <div className="v-film" role="slider" aria-label="영상 탐색" tabIndex={0} aria-valuemin={0} aria-valuemax={duration} aria-valuenow={cursor} aria-valuetext={clock(cursor)}
      onKeyDown={e=>{if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();seek(cursor+(e.key==="ArrowRight"?1:-1)*(e.shiftKey?10000:1000));}}}
      onPointerDown={e=>{
        if(e.button!==0 || drag.current)return;
        const handle=(e.target as HTMLElement).dataset.handle;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,x:e.clientX,start,end,msPerPixel:span/e.currentTarget.getBoundingClientRect().width,
          handle:handle==="start"||handle==="end"?handle:"head"};
        if(drag.current.handle==="head")move(e);
      }}
      onPointerMove={e=>move(e)}
      onPointerUp={e=>{if(drag.current?.id===e.pointerId){move(e,true);drag.current=null;}}}
      onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
      <div className="v-strip" style={zoom && !detail.length ? {left:position(0)+"%",width:duration/span*100+"%"} : {left:0,width:"100%"}}>
        {(zoom && detail.length ? detail : film).map(f=><img alt="" draggable="false" key={f.at} src={src(f)}/>)}
      </div>
      <div className="v-selection" style={{left:a+"%",width:(b-a)+"%"}}/>
      {visible(start)&&<i data-handle="start" style={{left:a+"%"}}/>}
      {visible(end)&&<i data-handle="end" style={{right:100-b+"%"}}/>}
      {visible(cursor)&&<div className="v-head" style={{left:position(cursor)+"%"}}/>}
    </div>
    <div className="v-pins">{marks.filter(m=>visible(m.at)).slice(0,300).map(m=><button title={clock(m.at)+" · "+m.label} key={m.id} style={{left:clamp(position(m.at),1,99)+"%"}} onClick={()=>seek(m.at)}><Icon name="bookmark" size={13}/></button>)}</div>
  </div>;
}
