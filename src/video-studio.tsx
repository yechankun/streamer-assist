import { useEffect, useRef, useState } from "react";
import { activeJob, aiCall, useAiState } from "./ai-common";
import { Icon } from "./icons";
import { clock } from "./video-frames";
import type { AiFilmWork } from "./ai-types";
import "./video-studio.css";

type Film = {id:string;title:string;about:string;duration:number;model:string;createdAt:string;url:string};
type Shelf = {films:Film[];known?:boolean};
type Props = {sessionId:string;clip:{id:string;url:string;duration:number};model:string;active:boolean;settings:()=>void;close:()=>void};
const lengths:[string,number,number][] = [["30초–1분",30,60],["1–2분",60,120],["3–5분",180,300]];
const stages:Record<string,string> = {
  materials:"글꼴과 악기 소리 준비 중",survey:"방송 전체를 살펴보는 중",concepts:"컨셉 구상 중",films:"영상 만드는 중",
  make:"편집 중",render:"영상 파일 만드는 중",watch:"처음 보는 눈으로 검토 중",revise:"고치는 중",compare:"더 나은 판 고르는 중",
  version:"검토 결과 읽는 중",done:"완성",failed:"만들지 못했습니다",
};
const progressText = ({stage="",progress,round,turn}:AiFilmWork) => {
  const parts=[stages[stage]||"준비 중"];
  if (round && round>1 && ["make","revise","render","watch","version"].includes(stage)) parts.push(round+"판");
  if (progress!=null && ["materials","survey","render","watch"].includes(stage)) parts.push(Math.floor(progress*100)+"%");
  else if (turn && ["make","revise"].includes(stage)) parts.push(turn+"턴");
  return parts.join(" · ");
};
const label = (error:unknown) => (error as Error).message || "영상을 만들지 못했습니다.";

export function FilmStudio({sessionId,clip,model,active,settings,close}:Props) {
  const {state,refresh} = useAiState();
  const [shelf,setShelf] = useState<Shelf>();
  const [brief,setBrief] = useState("");
  const [count,setCount] = useState(3), [length,setLength] = useState(1);
  const [status,setStatus] = useState(""), [pending,setPending] = useState(false);
  const [error,setError] = useState(""), [job,setJob] = useState("");
  const [fixing,setFixing] = useState(""), [wish,setWish] = useState("");
  const [saved,setSaved] = useState("");
  const listening = useRef<AbortController|null>(null);
  const args = {sessionId,clipId:clip.id};
  const current = state.job?.videoId===clip.id && state.job.work ? state.job : null;
  const running = activeJob(state.job?.status);
  const rows = current && running ? current.work!.films || [] : [];
  const done = rows.filter(row=>row.id).length;
  useEffect(()=>()=>listening.current?.abort(),[clip.id]);
  useEffect(()=>{
    if (!active) return;
    let canceled=false;
    void aiCall<Shelf>("video-films",args).then(value=>{if(!canceled)setShelf(value);}).catch(e=>{if(!canceled)setError(label(e));});
    return ()=>{canceled=true;};
  },[active,clip.id,current?.id,current?.status,done]);
  useEffect(()=>{
    if (current?.id!==job) return;
    if (current.status==="failed") setError(current.error || "영상을 만들지 못했습니다.");
    else if (current.status==="completed") {
      const failed=(current.work?.films||[]).filter(row=>row.stage==="failed");
      if (failed.length) setError(failed.map(row=>row.title+": "+(row.error||"만들지 못했습니다.")).join(" / "));
    }
  },[current?.id,current?.status,job]);

  const make = async(film?:Film) => {
    if (pending || running || !shelf) return;
    setError("");setPending(true);
    const controller=listening.current=new AbortController(), {signal}=controller;
    try {
      const [,from,to]=lengths[length];
      const asked=await aiCall<{ticket?:string}>("video-films-ask",film ? {...args,filmId:film.id,count:1,brief:wish} : {...args,count,seconds:[from,to],brief});
      if (!asked.ticket) return;
      // Everything already heard in this recording is kept, so listen only once.
      const dialogue=shelf.known ? undefined : await (await import("./video-speech")).listen(sessionId,
        {source:clip.id,url:clip.url,start:0,end:clip.duration},signal,(text,percent)=>setStatus(text+" · "+percent+"%"));
      signal.throwIfAborted();
      const started=await aiCall<{id:string}>("video-films-run",{...args,ticket:asked.ticket,dialogue});
      setJob(started.id);
      if (film) {setFixing("");setWish("");}
      await refresh();
    } catch(e) {
      if (!signal.aborted && (e as Error).name!=="AbortError") setError(label(e));
    } finally {listening.current=null;setStatus("");setPending(false);}
  };
  const act = async(name:string,film:Film) => {
    setError("");
    try {
      const result=await aiCall<{films?:Film[];saved?:boolean}>("video-films-"+name,{...args,filmId:film.id});
      if (result.films) setShelf(value=>({...value,films:result.films!}));
      if (result.saved) setSaved(film.id);
    } catch(e) {setError(label(e));}
  };
  const cancel = () => void aiCall("ai-cancel",{id:state.job!.id}).catch(e=>setError(label(e)));
  const busy = pending || running;

  return <section className="vs-studio" aria-label="영상 만들기">
    <header className="vd-header">
      <button className="v-quiet vd-back" aria-label="영상으로 돌아가기" onClick={close}><Icon name="chevronDown" size={16}/>돌아가기</button>
      <strong>영상 만들기</strong>
      <span className="v-spacer"/>
      <button className="v-quiet v-model" title={model+" · 영상 편집 AI 설정"} aria-label={"영상 편집 AI 설정 · "+model} onClick={settings}><Icon name="settings" size={13}/>{model}</button>
    </header>
    <div className="vs-body">
      {error && <div className="video-warning" role="alert">{error}<button onClick={()=>setError("")}>닫기</button></div>}
      {current && running ? <div className="vs-work" role="status">
        <div className="vs-line">
          <span>{progressText(current.work!)}</span><span className="v-spacer"/>
          <button onClick={cancel}>취소</button>
        </div>
        {rows.length ? <ul>{rows.map((row,i)=><li key={i}>
          <div className="vs-work-row">
            <div><strong>{row.title}</strong><small>{row.stage==="failed" ? row.error : row.about}</small></div>
            <span>{progressText(row)}</span>
          </div>
          {row.url && row.stage!=="done" && row.stage!=="failed" && <video className="vs-draft" controls preload="metadata" src={row.url} aria-label={row.title+" 초안"}/>}
        </li>)}</ul> : <progress aria-label="진행" value={["materials","survey"].includes(current.work!.stage||"") ? current.work!.progress||0 : undefined}/>}
        <small>다른 작업을 하셔도 됩니다. 앱을 켜 두면 계속 만듭니다.</small>
      </div> : <form className="vs-ask" onSubmit={e=>{e.preventDefault();void make();}}>
        <textarea aria-label="원하는 영상" rows={3} maxLength={2000} disabled={busy} value={brief} onChange={e=>setBrief(e.target.value)}
          placeholder="원하는 영상이 있으면 적어 주세요. 비워 두면 AI가 방송을 보고 컨셉을 정합니다."/>
        <div className="vs-line">
          <label>편수 <select value={count} disabled={busy} onChange={e=>setCount(Number(e.target.value))}>{[1,2,3].map(n=><option key={n} value={n}>{n}편</option>)}</select></label>
          <label>길이 <select value={length} disabled={busy} onChange={e=>setLength(Number(e.target.value))}>{lengths.map(([name],i)=><option key={name} value={i}>{name}</option>)}</select></label>
          <span className="v-spacer"/>
          {status ? <button type="button" onClick={()=>listening.current?.abort()}>{status} · 취소</button>
            : <button className="v-primary" disabled={busy||!shelf}><Icon name="sparkles" size={15}/>{running ? "다른 AI 작업 진행 중" : pending ? "확인 중" : "만들기"}</button>}
        </div>
      </form>}
      {!!shelf?.films.length && <ul className="vs-films">{shelf.films.map(film=><li key={film.id}>
        <video controls preload="metadata" src={film.url} aria-label={film.title}/>
        <strong>{film.title}</strong>
        <p>{film.about}</p>
        <small>{clock(film.duration*1000)} · {film.model} · {new Date(film.createdAt).toLocaleString("ko-KR")}</small>
        {fixing===film.id ? <form onSubmit={e=>{e.preventDefault();void make(film);}}>
          <textarea autoFocus aria-label="고칠 점" rows={2} maxLength={2000} disabled={busy} value={wish} onChange={e=>setWish(e.target.value)} placeholder="어떻게 고칠까요?"/>
          <div className="v-actions"><button className="v-primary" disabled={busy||!wish.trim()}>고치기</button><button type="button" onClick={()=>setFixing("")}>닫기</button></div>
        </form> : <div className="v-actions">
          <button onClick={()=>void act("export",film)}>{saved===film.id ? "저장됨" : "파일로 저장"}</button>
          <button disabled={busy} onClick={()=>{setFixing(film.id);setWish("");}}>고치기</button>
          <button className="v-quiet" disabled={busy} onClick={()=>void act("remove",film)}>삭제</button>
        </div>}
      </li>)}</ul>}
    </div>
  </section>;
}
