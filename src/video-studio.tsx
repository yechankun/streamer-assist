import { useEffect, useState } from "react";
import { activeJob, aiCall, useAiState } from "./ai-common";
import { Icon } from "./icons";
import { clock } from "./video-frames";
import { TrendShelf, type Trend } from "./video-trends";
import type { AiFilmWork } from "./ai-types";
import "./video-studio.css";

type Film = {id:string;title:string;about:string;duration:number;model:string;createdAt:string;url:string;draft:boolean;handed:boolean};
type Concept = {
  id:string;title:string;pitch:string;style:string;fit:string;strip:string;at:number[];seconds:[number,number];
  trends:{title:string;source:string;date:string}[];missed:boolean;made:boolean;createdAt:string;
};
export type View = {title:string;url:string};
type Shelf = {films:Film[];concepts:Concept[];trends:Trend[];trouble:string;most:number};
export type Tab = "films"|"trends"|"notes";
type Props = {sessionId:string;clip:{id:string;url:string;duration:number};model:string;ready:boolean;active:boolean;tab:Tab;open:(tab:Tab)=>void;settings:()=>void;
  view?:View;show:(view?:View)=>void;seek:(at:number)=>void};
const lengths:[string,number,number][] = [["30초–1분",30,60],["1–2분",60,120],["3–5분",180,300]];
const stages:Record<string,string> = {
  materials:"필요한 도구 준비 중",survey:"방송 전체를 살펴보는 중",trends:"유튜브에서 편집 트렌드 조사 중",concepts:"이 방송에 맞는 컨셉 구상 중",films:"영상 만드는 중",
  make:"편집 중",render:"영상 파일 만드는 중",watch:"처음 보는 눈으로 검토 중",revise:"고치는 중",compare:"더 나은 판 고르는 중",
  version:"검토 결과 읽는 중",parts:"편집 재료 정리 중",done:"완성",failed:"만들지 못했습니다",
};
const progressText = ({stage="",progress,round,turn}:AiFilmWork) => {
  const parts=[stages[stage]||"준비 중"];
  if (round && round>1 && ["make","revise","render","watch","version"].includes(stage)) parts.push(round+"판");
  if (progress!=null && ["materials","survey","render","watch","parts"].includes(stage)) parts.push(Math.floor(progress*100)+"%");
  else if (turn && ["make","revise"].includes(stage)) parts.push(turn+"턴");
  return parts.join(" · ");
};
const lengthText = ([from,to]:[number,number]) => lengths.find(row=>row[1]===from&&row[2]===to)?.[0] || from+"–"+to+"초";
const label = (error:unknown) => (error as Error).message || "영상을 만들지 못했습니다.";

export function FilmStudio({sessionId,clip,model,ready,active,tab,open,settings,view,show,seek}:Props) {
  const {state,refresh} = useAiState();
  const [shelf,setShelf] = useState<Shelf>();
  const [brief,setBrief] = useState(""), [length,setLength] = useState(1);
  const [picks,setPicks] = useState<string[]>([]);
  const [marked,setMarked] = useState<string[]>([]), [source,setSource] = useState("");
  const [pending,setPending] = useState(false);
  const [error,setError] = useState(""), [job,setJob] = useState("");
  const [fixing,setFixing] = useState(""), [wish,setWish] = useState("");
  const [saved,setSaved] = useState("");
  const args = {sessionId,clipId:clip.id};
  const current = state.job?.videoId===clip.id && state.job.work ? state.job : null;
  const running = activeJob(state.job?.status);
  const rows = current && running ? current.work!.films || [] : [];
  const done = rows.filter(row=>row.id).length;
  useEffect(()=>{
    if (!active) return;
    let canceled=false;
    void aiCall<Shelf>("video-films",args).then(value=>{if(!canceled){setShelf(value);if(value.trouble)setError(value.trouble);}}).catch(e=>{if(!canceled)setError(label(e));});
    return ()=>{canceled=true;};
  },[active,clip.id,state.job?.id,state.job?.status,done]);
  useEffect(()=>{
    if (current?.id!==job) return;
    if (current.status==="failed") setError(current.error || "영상을 만들지 못했습니다.");
    else if (current.status==="completed") {
      const failed=(current.work?.films||[]).filter(row=>row.stage==="failed");
      if (failed.length) setError(failed.map(row=>row.title+": "+(row.error||"만들지 못했습니다.")).join(" / "));
    }
  },[current?.id,current?.status,job]);

  const start = async(wanted:Record<string,unknown>,after:()=>void) => {
    if (pending || running || !shelf) return;
    setError("");setPending(true);
    try {
      const asked=await aiCall<{ticket?:string}>("video-films-ask",{...args,...wanted});
      if (!asked.ticket) return;
      const started=await aiCall<{id:string}>("video-films-run",{...args,ticket:asked.ticket});
      setJob(started.id);after();
      await refresh();
    } catch(e) {setError(label(e));}
    finally {setPending(false);}
  };
  const act = async(name:string,film:Film) => {
    setError("");
    try {
      const result=await aiCall<{films?:Film[];saved?:boolean;id?:string}>("video-films-"+name,{...args,filmId:film.id});
      if (result.films) setShelf(value=>value && {...value,films:result.films!});
      if (name==="remove" && view?.url===film.url) show();
      if (result.saved) setSaved(film.id);
      if (result.id) {setJob(result.id);await refresh();}
    } catch(e) {
      setError(label(e));
      if (name==="folder") setShelf(value=>value && {...value,films:value.films.map(row=>row.id===film.id ? {...row,handed:false} : row)});
    }
  };
  const forget = async(trend:Trend) => {
    setError("");
    try {
      const {removed}=await aiCall<{removed?:boolean}>("video-films-forget",{...args,trendId:trend.id});
      if (removed) setShelf(value=>value && {...value,trends:value.trends.filter(row=>row.id!==trend.id)});
    } catch(e) {setError(label(e));}
  };
  const cancel = () => void aiCall("ai-cancel",{id:state.job!.id}).catch(e=>setError(label(e)));
  const read = (from:{conceptId?:string;trendId?:string},index:number) => void aiCall("video-films-source",{...args,...from,index}).catch(e=>setError(label(e)));
  const pick = (id:string) => setPicks(value=>value.includes(id) ? value.filter(row=>row!==id) : [...value,id]);
  const busy = pending || running;
  const wait = running ? "다른 AI 작업 진행 중" : pending ? "확인 중" : "";
  const concepts = shelf?.concepts || [], trends = shelf?.trends || [];
  const chosen = marked.filter(id=>trends.some(row=>row.id===id));
  // Looking things up again is a choice once something is kept.
  const origins = [["search","새로 조사하기"],...(trends.length ? [["library","모아 둔 "+trends.length+"개 참고"]] : []),
    ...(chosen.length ? [["chosen","내가 고른 "+chosen.length+"개 참고"]] : []),["none","참고 안 함"]];
  const origin = origins.some(([id])=>id===source) ? source : chosen.length ? "chosen" : trends.length ? "library" : "search";
  // Whatever arrived last is what the user came back to see.
  const filmsFirst = !!shelf?.films.length && (!concepts.length || shelf.films[0].createdAt>concepts[0].createdAt);
  const latest = concepts.filter(row=>row.createdAt===concepts[0].createdAt), earlier = concepts.slice(latest.length);
  const card = (concept:Concept) => <li key={concept.id} data-picked={picks.includes(concept.id)||undefined}>
    <div className="vs-strip">
      <img src={"data:image/jpeg;base64,"+concept.strip} alt="이 컨셉이 쓰려는 장면"/>
      {concept.at.map((at,i)=><button type="button" key={i} title="이 장면 보기" aria-label={clock(at*1000)+" 장면 보기"} onClick={()=>seek(at*1000)}/>)}
    </div>
    <label>
      <span className="vs-name">
        <input type="checkbox" checked={picks.includes(concept.id)} disabled={busy||!ready||!picks.includes(concept.id)&&picks.length>=(shelf?.most||1)} onChange={()=>pick(concept.id)}/>
        <strong>{concept.title}</strong>{concept.made && <em>만듦</em>}
      </span>
      <span className="vs-pitch">{concept.pitch}</span>
    </label>
    <dl>
      <dt>편집</dt><dd>{concept.style}</dd>
      <dt>이 방송인 이유</dt><dd>{concept.fit}</dd>
      <dt>길이</dt><dd>{lengthText(concept.seconds)}</dd>
      {!!concept.trends.length && <><dt>참고한 트렌드</dt><dd className="vs-trends">{concept.trends.map((trend,i)=>
        <button type="button" className="v-link" key={i} title={[trend.source,trend.date].filter(Boolean).join(" · ")+" 열기"} onClick={()=>read({conceptId:concept.id},i)}>{trend.title}</button>)}</dd></>}
    </dl>
  </li>;

  const watch = (title:string,url:string) => <button type="button" className="vs-watch" title="왼쪽 화면에서 보기" aria-label={title+" 보기"} aria-pressed={view?.url===url} onClick={()=>show({title,url})}>
    <video preload="metadata" muted tabIndex={-1} src={url}/><Icon name="play" size={18}/>
  </button>;

  return <section className="vs-studio" aria-label={tab==="trends" ? "트렌드" : "영상 만들기"} hidden={tab==="notes"}>
    {error && <div className="video-warning" role="alert">{error}<button onClick={()=>setError("")}>닫기</button></div>}
    {current && running ? <div className="vs-work" role="status">
      <div className="vs-line">
        <strong>{progressText(current.work!)}</strong><span className="v-spacer"/>
        <button onClick={cancel}>취소</button>
      </div>
      {rows.length ? <ul>{rows.map((row,i)=><li key={i}>
        <div className="vs-work-row">
          {row.url && row.stage!=="done" && row.stage!=="failed" && watch(row.title+" 초안",row.url)}
          <div><strong>{row.title}</strong><span>{progressText(row)}</span><small>{row.stage==="failed" ? row.error : row.about}</small></div>
        </div>
      </li>)}</ul> : <progress aria-label="진행" value={["materials","survey","parts"].includes(current.work!.stage||"") ? current.work!.progress||0 : undefined}/>}
      <small>다른 작업을 하셔도 됩니다. 앱을 켜 두면 계속 만듭니다.</small>
    </div> : ready ? tab!=="trends" && <form className="vs-ask" onSubmit={e=>{e.preventDefault();const [,from,to]=lengths[length];void start({seconds:[from,to],brief,trends:origin==="chosen" ? chosen : origin},()=>setPicks([]));}}>
      {!concepts.length && <p>AI가 방송 전체를 보고 이 방송에 맞는 컨셉을 제안합니다. 고르면 그대로 영상을 만듭니다. 요즘 통하는 편집은 유튜브에서 새로 조사하거나, 트렌드 탭에 모아 둔 것을 참고합니다.</p>}
      <textarea aria-label="원하는 영상" rows={2} maxLength={2000} disabled={busy} value={brief} onChange={e=>setBrief(e.target.value)}
        placeholder="바라는 점이 있으면 적어 주세요 (선택)"/>
      <div className="vs-line">
        <label>길이 <select value={length} disabled={busy} onChange={e=>setLength(Number(e.target.value))}>{lengths.map(([name],i)=><option key={name} value={i}>{name}</option>)}</select></label>
        <label>트렌드 <select value={origin} disabled={busy} onChange={e=>setSource(e.target.value)}>{origins.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <button type="button" className="v-quiet v-model" title={model+" · 영상 편집 AI 설정"} aria-label={"영상 편집 AI 설정 · "+model} onClick={settings}><Icon name="settings" size={13}/>{model}</button>
        <button className={concepts.length ? "vs-offer" : "vs-offer v-primary"} disabled={busy||!shelf||!clip.duration}><Icon name="sparkles" size={15}/>{wait || (concepts.length ? "다른 컨셉 제안받기" : "컨셉 제안받기")}</button>
      </div>
    </form> : <div className="vs-connect">
      <p>영상을 만들려면 Claude 또는 Codex 로그인이 필요합니다. API 키 연결로는 만들 수 없습니다.</p>
      <button className="v-primary" onClick={settings}>AI 연결</button>
    </div>}
    {tab==="trends" ? <TrendShelf {...{trends,chosen,busy,ready,wait,forget}} choose={setMarked} idle={!(current && running)}
      study={(study,after)=>void start({study},after)} read={(trend,index)=>read({trendId:trend.id},index)} use={()=>{setSource("chosen");open("films");}}/> : <>
    {!!concepts.length && <section className="vs-choices" aria-label="컨셉" style={filmsFirst ? {order:2} : undefined}>
      {latest[0].missed && <p className="vs-note">웹에서 새 트렌드를 찾지 못한 채 제안한 컨셉입니다.</p>}
      <ul className="vs-concepts">{latest.map(card)}</ul>
      {!!earlier.length && <details><summary>전에 제안받은 컨셉 {earlier.length}개</summary><ul className="vs-concepts">{earlier.map(card)}</ul></details>}
      {!!picks.length && !running && <div className="vs-line vs-go">
        <span>{concepts.filter(row=>picks.includes(row.id)).map(row=>row.title).join(", ")}</span><span className="v-spacer"/>
        <button className="v-primary" disabled={busy||!ready} onClick={()=>void start({picks},()=>setPicks([]))}><Icon name="sparkles" size={15}/>{picks.length}편 만들기</button>
      </div>}
    </section>}
    {!!shelf?.films.length && <ul className="vs-films" aria-label="완성한 영상" style={filmsFirst ? {order:1} : undefined}>{shelf.films.map(film=><li key={film.id}>
      <div className="vs-film">
        {watch(film.title,film.url)}
        <div><strong>{film.title}{film.draft && <em title="작업이 중간에 멈춰, 그때까지 완성된 판을 저장했습니다.">중간 저장</em>}</strong><small>{clock(film.duration*1000)} · {new Date(film.createdAt).toLocaleString("ko-KR",{dateStyle:"short",timeStyle:"short"})}<br/>{film.model}</small></div>
      </div>
      <p>{film.about}</p>
      {fixing===film.id ? <form onSubmit={e=>{e.preventDefault();void start({filmId:film.id,brief:wish},()=>{setFixing("");setWish("");});}}>
        <textarea autoFocus aria-label="고칠 점" rows={2} maxLength={2000} disabled={busy} value={wish} onChange={e=>setWish(e.target.value)} placeholder="어떻게 고칠까요?"/>
        <div className="v-actions"><button className="v-primary" disabled={busy||!wish.trim()}>고치기</button><button type="button" onClick={()=>setFixing("")}>닫기</button></div>
      </form> : <div className="v-actions">
        <button onClick={()=>void act("export",film)}>{saved===film.id ? "저장됨" : "파일로 저장"}</button>
        {film.handed ? <button onClick={()=>void act("folder",film)}>재료 폴더 열기</button>
          : <button disabled={busy} title="원본 클립, 자막, 음악, 효과음과 프리미어 프로·다빈치 리졸브용 타임라인을 폴더에 담습니다." onClick={()=>void act("parts",film)}>{running && current?.work!.filmId===film.id ? "재료 정리 중 "+Math.floor((current.work!.progress||0)*100)+"%" : "편집 재료 저장"}</button>}
        {ready && <button disabled={busy} onClick={()=>{setFixing(film.id);setWish("");}}>고치기</button>}
        <button className="v-quiet" disabled={busy} onClick={()=>void act("remove",film)}>삭제</button>
      </div>}
    </li>)}</ul>}
    </>}
  </section>;
}
