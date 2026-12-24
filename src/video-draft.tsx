import { useEffect, useRef, useState } from "react";
import { aiCall } from "./ai-common";
import { Icon } from "./icons";
import { clock } from "./video-frames";
import type { DraftMedia, EditPlan, EditCut } from "./video-render";
import {cutLength as lengthOf,schedule,divide,type CaptionCue} from "../electron/video-timing.mjs";
import {useDialogueReview} from "./video-dialogue";
import {Directions,type Decision,type Review,type Brief,type Sheet} from "./video-directions";
import "./video-draft.css";

type Props = {auto:boolean;clipId:string;sessionId:string;itemId:string;canAnalyze:boolean;active:boolean;close:()=>void};
type Source = {id:string;cues:number[];name:string;url:string;start:number;end:number;selection:number[];cuts:EditCut[];ideaId?:string};
type SavedPlan = {montageId?:string;sources:Source[];plan:EditPlan;origin:"model"|"cues"|"selection"|"manual"|"assembly"};
type Preview = {id:string;media:DraftMedia;url:string;images:string[]};
async function metadata(url:string,signal:AbortSignal){
  const video=document.createElement("video");
  video.preload="metadata";
  const error=()=>{throw Error("추가한 영상의 길이를 읽을 수 없습니다. 파일을 확인해 주세요.");};
  try {
    return await new Promise<number>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(),15000);
      const fail=()=>{clearTimeout(timer);reject();};
      video.onerror=fail;
      video.onloadedmetadata=()=>{
        clearTimeout(timer);
        if(!Number.isFinite(video.duration) || video.duration<=0)fail();
        else resolve(Math.round(video.duration*1000));
      };
      signal.addEventListener("abort",fail,{once:true});
      video.src=url;
    }).catch(error);
  } finally {video.removeAttribute("src");video.load();}
}
const total=(cuts:EditCut[])=>schedule(cuts).at(-1)?.end??0;
const transitions={dissolve:"디졸브",wipe:"와이프",slide:"밀어내기"};
const looks={punch:"렌즈 확대",freeze:"부분 정지",ripple:"굴절",isolate:"색 분리",light:"조명",lift:"영역 강조",prism:"프리즘",mirror:"반전",pixel:"도트"};
const instruments={keys:"건반",glass:"벨",strings:"현악",pluck:"플럭"};
function describe(c:EditCut){
  return [(c.speed||1)!==1&&c.speed+"×",c.transition&&transitions[c.transition],c.camera?.length?"카메라 이동":c.zoom>1&&"확대 "+(+c.zoom.toFixed(2))+"×",
    c.recall&&(c.recall.layout==="split"?"이전 장면 비교":"다시 보기"),c.detail&&(c.detail.layout==="split"?"분할 화면":"화면 속 화면"),...c.effects?.map(e=>looks[e.kind])||[],c.fade&&"페이드",
    c.captions?.length?c.captions.map(c=>(c.speaker?"["+c.speaker+"] ":"")+c.text).join(" / "):c.caption].filter(Boolean).join(" · ");
}
const stamp=(ms:number)=>clock(ms)+(ms%1000 ? "."+String(ms%1000).padStart(3,"0").replace(/0+$/,"") : "");
const number=(n:number)=>String(n+1).padStart(2,"0");

function CutFields({cut,update,vertical,index,count,move,remove,idea,split,active,player}:{
  cut:EditCut;update:(patch:Partial<EditCut>)=>void;vertical:boolean;index:number;count:number;
  move:(direction:number)=>void;remove:()=>void;idea:Source;split:()=>void;
  active:boolean;player:React.RefObject<HTMLVideoElement|null>;
}){
  const audition=useRef<AbortController|null>(null);
  const [side,listen]=useState<"start"|"end"|null>(null);
  const [problem,warn]=useState("");
  useEffect(()=>{
    const monitor=player.current;
    const stop=()=>audition.current?.abort();
    monitor?.addEventListener("play",stop);
    return ()=>{monitor?.removeEventListener("play",stop);stop();};
  },[active,cut.start,cut.end,idea.url,player]);
  async function hear(key:"start"|"end"){
    audition.current?.abort();
    if(side===key)return;
    player.current?.pause();
    const task=audition.current=new AbortController();
    const {signal}=task;
    listen(key);warn("");
    let context:AudioContext|undefined;
    signal.addEventListener("abort",()=>{
      void context?.close().catch(()=>{});
      audition.current=null;listen(null);
    },{once:true});
    try{
      context=new AudioContext();
      await context.resume();
      const {edgeSound}=await import("./video-render");
      const buffer=await edgeSound(idea.url,cut.start,cut.end,key,signal);
      if(signal.aborted)return;
      if(!buffer)throw Error();
      const audio=context.createBufferSource();
      audio.buffer=buffer;audio.connect(context.destination);
      audio.onended=()=>task.abort();
      audio.start();
    }catch{
      if(!signal.aborted){warn("원본 소리를 재생할 수 없습니다.");task.abort();}
    }
  }
  const positions=["왼쪽 위","위","오른쪽 위","왼쪽","가운데","오른쪽","왼쪽 아래","아래","오른쪽 아래"];
  const focus=Math.round(cut.y*2)*3+Math.round(cut.x*2);
  const patchLine=(at:number,patch:Partial<CaptionCue>)=>update({captions:cut.captions!.map((c,i)=>i===at?{...c,...patch}:c)});
  return <div className="vd-fields">
    {cut.why&&<small className="vd-method">{cut.why}</small>}
    {cut.direction&&<small className="vd-method">{cut.direction}</small>}
    <div className="vd-pair">{(["start","end"] as const).map(key=><div key={key}>
      <label>{key==="start"?"시작":"끝"} (초)
      <input type="number" value={cut[key]/1000} step={0.1} min={idea.start/1000} max={idea.end/1000}
        onChange={e=>update({[key]:Math.round(Number(e.target.value)*1000)})}/>
      </label>
      <button className="v-jump" title={key==="start"?"시작 부분 원음 듣기":"끝 부분 원음 듣기"}
        aria-label={key==="start"?"시작 부분 원음 듣기":"끝 부분 원음 듣기"} aria-pressed={side===key}
        disabled={!active||cut.start<idea.start||cut.end>idea.end||cut.end<=cut.start}
        onClick={()=>void hear(key)}><Icon name={side===key?"pause":"play"} size={12}/></button>
    </div>)}</div>
    {problem&&<small role="status">{problem}</small>}
    {cut.captions?.length ? cut.captions.map((cue,j)=><div key={j} className="vd-line">
      {cue.style==="speech"&&<input className="vd-speaker" aria-label={j+1+"번 화자"} placeholder="이름" value={cue.speaker??""}
        list="vd-speaker-names" title="화자 이름" maxLength={16} onChange={e=>patchLine(j,{speaker:e.target.value.replace(/[^\p{L}\p{N}\p{M} _·.'-]/gu,"")})}/>}
      <input aria-label={j+1+"번 자막"} value={cue.text} maxLength={80} onChange={e=>patchLine(j,{text:e.target.value.replace(/[<>]/g,"")})}/>
      {cue.style==="speech"&&<button title="대사 강조" aria-label={j+1+"번 대사 강조"} aria-pressed={!!cue.punch}
        onClick={()=>patchLine(j,{punch:!cue.punch})}><Icon name="sparkles" size={13}/></button>}
      <button onClick={()=>update({captions:cut.captions!.filter((_,i)=>i!==j)})}>삭제</button></div>):
    <input aria-label="컷 자막" placeholder="자막 추가" value={cut.caption} maxLength={80}
      onChange={e=>update({caption:e.target.value.replace(/[<>]/g,"")})}/>}
    {cut.camera?.length?<button onClick={()=>update({camera:undefined,motion:undefined})}>카메라 이동 해제</button>:<div className="vd-effects">
      <label>확대 {+cut.zoom.toFixed(2)}×
        <input aria-label="확대 배율" type="range" min="1" max="2.5" step=".05" value={cut.zoom} onChange={e=>update({zoom:Number(e.target.value)})}/>
      </label>
      {(vertical || cut.zoom>1) && <div className="vd-focus" role="group" aria-label="확대 위치">{positions.map((name,i)=>
        <button key={name} aria-label={name} title={name} aria-pressed={i===focus} onClick={()=>update({x:(i%3)/2,y:Math.floor(i/3)/2})}/>)}</div>}
    </div>}
    <details className="vd-grading">
      <summary>속도·전환·소리</summary>
      <div className="vd-pair">
        <label>속도 {cut.speed??1}×<input type="range" min=".5" max="3" step=".05" value={cut.speed??1} onChange={e=>update({speed:Number(e.target.value)})}/></label>
        <label>화면 전환<select aria-label="화면 전환" value={cut.transition||""} disabled={!index}
          onChange={e=>update({transition:e.target.value as EditCut["transition"] || undefined})}>
          <option value="">바로 연결</option>
          {Object.entries(transitions).map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </select></label>
        <label>원음 {cut.gainDb??0} dB<input type="range" min="-48" max="6" value={cut.gainDb??0} onChange={e=>update({gainDb:Number(e.target.value)})}/></label>
        <label>음악 {Math.round((cut.music??1)*100)}%<input type="range" min="0" max="1" step=".05" value={cut.music??1} onChange={e=>update({music:Number(e.target.value)})}/></label>
      </div>
      <div className="v-actions">
        <button aria-pressed={!!cut.mute} onClick={()=>update({mute:!cut.mute})}>음소거</button>
        {!!cut.sounds?.length&&<button onClick={()=>update({sounds:undefined})}>효과음 해제</button>}
        {!!(cut.effects?.length||cut.detail||cut.grade||cut.recall)&&<button onClick={()=>update({effects:undefined,detail:undefined,grade:undefined,recall:undefined})}>화면 효과 해제</button>}
      </div>
    </details>
    <div className="v-actions">
      <button aria-pressed={cut.fade} onClick={()=>update({fade:!cut.fade})}>페이드</button>
      <button disabled={lengthOf(cut)<200 || count>=120} onClick={split}>나누기</button>
      <span className="v-spacer"/>
      <button title="앞으로" aria-label="앞으로" disabled={!index} onClick={()=>move(-1)}><Icon name="arrow" size={14}/></button>
      <button title="뒤로" aria-label="뒤로" disabled={index===count-1} onClick={()=>move(1)}><Icon name="arrow" size={14}/></button>
      <button disabled={count===1} onClick={remove}>제외</button>
    </div>
  </div>;
}

export function DraftStudio({clipId,sessionId,itemId,active,close,canAnalyze,auto}:Props){
  const approval=useDialogueReview(active);
  const identity={sessionId,clipId,itemId};
  const [review,setReview]=useState<Review>();
  const [saved,setSaved]=useState<SavedPlan>();
  const [edit,setEdit]=useState<EditPlan>();
  const [preview,setPreview]=useState<Preview>();
  const [phase,setPhase]=useState("영상 확인 중"),[scanCount,setScanCount]=useState(0);
  const [localReason,setLocalReason]=useState("");
  const [request,setRequest]=useState(""),[analyzing,setAnalyzing]=useState(false);
  const [progress,setProgress]=useState<number|null>(0);
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false), [notice,setNotice]=useState("");
  const [expanded,expand]=useState(-1), [at,setAt]=useState(0);
  const player=useRef<HTMLVideoElement>(null);
  const controller=useRef<AbortController|null>(null);
  const assembly=!itemId;
  const dirty=JSON.stringify(saved?.plan)!==JSON.stringify(edit);
  const duration=total(edit?.cuts||[]);
  const sources=saved?.sources||[];
  const getSource=(c:EditCut)=>sources.find(s=>s.id===c.source)!;
  const exceedsOutputLimit=!!edit && (edit.cuts.length>120 || duration>7200000);
  const invalidRange=edit && (!edit.cuts.length ||
    edit.cuts.some(c=>c.start<getSource(c).start || c.end>getSource(c).end || c.end<=c.start));
  const working=progress!==null;
  const canEdit=!working && !saving;

  async function build(plan?:EditPlan,ai=false,automatic=false,finishOnly=false){
    controller.current?.abort();
    const task=controller.current=new AbortController();
    const {signal}=task;
    setReview(undefined);setPhase("영상 확인 중");setAnalyzing(ai||finishOnly);setProgress(0);setNotice("");setError("");setAt(0);expand(-1);setPreview(undefined);
    let id="",local=false;
    const dispose=()=>{
      if(id)void aiCall("video-draft-close",{...identity,id}).catch(()=>{});
      id="";
    };
    signal.addEventListener("abort",dispose,{once:true});
    try {
      let current=saved;
      if(!current){
        current=await aiCall<SavedPlan>("video-plan",identity);
        const pending=current.sources.filter(s=>!s.end);
        for(const source of pending){
          signal.throwIfAborted();
          const duration=await metadata(source.url,signal);
          await aiCall("video-metadata",{sessionId,clipId:source.id,duration});
        }
        if(pending.length)current=await aiCall<SavedPlan>("video-plan",identity);
        signal.throwIfAborted();
        if(!current.plan && assembly){
          setEdit({title:"",ending:"",format:"source",cuts:current.sources.flatMap(s=>s.cuts)});
        }else setEdit(current.plan);
        setSaved(current);
        if(assembly && !automatic)return;
        if(automatic){
          const cuts=current.sources.map(s=>({source:s.id,start:0,end:s.end,zoom:1,x:.5,y:.5,fade:false,caption:""}));
          plan={format:"source",title:"",ending:"",cuts};
          setEdit(plan);
        }
      }
      async function ask(payload:object,ranges:{name:string;url:string}[]){
        const job=await approval.send({...identity,...payload},ranges,signal);
        if(!job.id)return;
        const id=job.id;
        const cancel=()=>{void aiCall("ai-cancel",{id}).catch(()=>{});};
        if(signal.aborted){cancel();signal.throwIfAborted();}
        signal.addEventListener("abort",cancel,{once:true});
        try{
          for(;;){
            signal.throwIfAborted();
            const result=await aiCall<{status:string;error?:string}>("ai-job-status",{id});
            if(result.status==="completed")return id;
            if(result.status==="failed")throw Error(result.error||"편집 구성을 만들 수 없습니다.");
            if(result.status==="canceled")return;
            await new Promise(resolve=>window.setTimeout(resolve,400));
          }
        }finally{signal.removeEventListener("abort",cancel);}
      }
      let finish=finishOnly;
      if((automatic||ai) && plan){
        if(plan.cuts.length>16)throw Error("자동 편집에는 최대 16개 영상 구간을 사용할 수 있습니다.");
        const highlights=await import("./video-highlights");
        setPhase("장면 변화와 소리 분석 중");
        const ranges=plan.cuts.map(c=>{
          const {url,cues,name}=current!.sources.find(s=>s.id===c.source)!;
          return {source:c.source,start:c.start,end:c.end,url,cues,name};
        });
        const speech=canAnalyze?new (await import("./video-speech")).SpeechSession(sessionId,signal,(label,p)=>{
          if(!signal.aborted){setPhase(label);setProgress(p);}
        }):undefined;
        const scan=await highlights.discover(ranges,signal,p=>{
          if(!signal.aborted){setPhase("장면 변화와 소리 분석 중");setProgress(p);}
        },speech).finally(()=>speech?.close());
        signal.throwIfAborted();
        setScanCount(scan.count);
        const sequence:Sheet[]=[];
        function choose(brief:Brief,briefId:string,reason?:string){
          return new Promise<Decision>((resolve,reject)=>{
            signal.throwIfAborted();
            const timer=briefId?window.setTimeout(()=>{
              setReview(undefined);
              signal.removeEventListener("abort",abort);
              reject(Error("기획 선택 시간이 지났습니다. 다시 분석해 주세요."));
            },30*60*1000):undefined;
            const abort=()=>{window.clearTimeout(timer);reject(signal.reason);};
            signal.addEventListener("abort",abort,{once:true});
            setReview({brief,ranges,sheets:sequence,local:reason,
              choose:d=>{window.clearTimeout(timer);signal.removeEventListener("abort",abort);setReview(undefined);resolve(d);},
              open:ref=>aiCall("video-reference-open",{...identity,briefId,referenceId:ref}),
            });
          });
        }
        setLocalReason("");
        let reason=canAnalyze?"":"영상 분석 AI 미연결";
        let briefId="",brief:Brief|undefined;
        if(canAnalyze){
          setPhase("주요 장면 비교 중");setProgress(0);
          const sheets=highlights.sheetCounts(ranges);
          for(const [i,row] of scan.rows.entries()){
            sequence.push(await highlights.storyboard(row,sheets[i],signal));
            signal.throwIfAborted();
            setProgress(Math.round((i+1)*100/scan.rows.length));
          }
          const prompt=request.trim()||"모든 영상을 함께 보고 서로 다른 관점과 결말을 가진 한 편의 이야기 기획들을 제안해 줘.";
          setPhase("AI가 전체 이야기와 최근 사례를 비교하는 중");
          try{
            const id=await ask({prompt,sequence,explore:true,format:automatic?"auto":plan.format},ranges);
            if(!id)return;
            briefId=id;
            brief=await aiCall<Brief>("video-directions-read",{...identity,briefId});
          }catch(e){
            signal.throwIfAborted();
            reason=(e as Error).message;
          }
        }
        if(brief){
          const decision=await choose(brief,briefId).finally(()=>{
            if(signal.aborted)void aiCall("video-directions-close",{...identity,briefId}).catch(()=>{});
          });
          signal.throwIfAborted();
          setPhase("AI가 선택한 방향으로 편집점을 잡는 중");
          const jobId=await ask({briefId,...decision},ranges).finally(()=>{
            void aiCall("video-directions-close",{...identity,briefId}).catch(()=>{});
          });
          if(!jobId)return;
          current=await aiCall<SavedPlan>("video-plan",identity);
          signal.throwIfAborted();
          if(current.montageId!==jobId)throw Error("영상 구성이 변경되었습니다. 다시 열어 주세요.");
          finish=decision.finish;
          plan=highlights.alignCuts({...current.plan,title:plan.title||current.plan.title,ending:plan.ending||current.plan.ending},scan.rows);
          setSaved(current);
        }else{
          const localPlan=highlights.localBrief(scan,plan.format);
          const decision=await choose(localPlan.brief,"",reason);
          signal.throwIfAborted();
          local=true;
          setLocalReason(reason);
          plan={title:plan.title,ending:plan.ending,format:plan.format,cuts:localPlan.variants[decision.option]};
        }
        setEdit(plan);
      }
      if(finish && current.montageId && plan){
        setPhase("연출할 장면 확인 중");setProgress(0);
        const {finishSheets}=await import("./video-highlights");
        try{
          const frames=await finishSheets(plan,current.sources,signal);
          signal.throwIfAborted();
          setPhase("AI가 장면별 구도와 소리를 연출하는 중");
          const jobId=await ask({finishId:current.montageId,frames,automatic:!finishOnly,note:request},current.sources);
          if(!jobId)return;
          const next=await aiCall<SavedPlan>("video-plan",identity);
          signal.throwIfAborted();
          if(next.montageId!==jobId)throw Error("영상 구성이 변경되었습니다. 다시 열어 주세요.");
          current=next;
          plan={...current.plan,title:plan.title,ending:plan.ending};
          setSaved(current);setEdit(plan);
        }catch(e){
          signal.throwIfAborted();
          if(finishOnly)throw e;
          setNotice("컷 편집 유지 · "+(e as Error).message);
        }
      }
      setPhase("영상 편집 중");setAnalyzing(false);setProgress(0);
      const next=plan??current.plan;
      if(!next)throw Error("사용할 컷을 선택하세요.");
      const {renderDraft,checkFilm}=await import("./video-render");
      const media=await renderDraft(current.sources,next,signal,p=>{if(!signal.aborted)setProgress(p);},{
        async begin(extension,audio,fps){
          id=(await aiCall<{id:string}>("video-draft-begin",{...identity,extension,audio,fps,local,plan:next,expected:current!.plan})).id;
          if(signal.aborted){dispose();signal.throwIfAborted();}
        },
        async write(name,position,data){
          signal.throwIfAborted();
          await aiCall("video-draft-write",{...identity,id,name,position,data});
        },
      });
      signal.throwIfAborted();
      const result=await aiCall<{url:string;plan:EditPlan}>("video-draft-finish",{...identity,id});
      signal.throwIfAborted();
      setSaved({...current,plan:result.plan,origin:dirty?"manual":current.origin});
      setEdit(result.plan);
      setPhase("재생과 소리 확인 중");setProgress(99);
      await checkFilm(result.url,media,result.plan,signal);
      signal.throwIfAborted();
      setPreview({id,media,url:result.url,images:media.stills.map(c=>URL.createObjectURL(c))});
    } catch(e) {
      dispose();
      if(!signal.aborted && (e as Error).name!=="AbortError")setError((e as Error).message);
    } finally {if(!signal.aborted){setProgress(null);setAnalyzing(false);}}
  }

  useEffect(()=>{
    void build(undefined,auto,auto);
    return ()=>controller.current?.abort();
  },[]);
  useEffect(()=>()=>{preview?.images.forEach(u=>URL.revokeObjectURL(u));},[preview]);
  useEffect(()=>{if(!active)player.current?.pause();},[active]);

  async function download(bundle:boolean){
    if(!preview || dirty || saving) return;
    player.current?.pause();
    setSaving(true);setNotice("");setError("");
    try {
      const result=await aiCall<{saved?:boolean}>("video-draft-export",{...identity,bundle,id:preview.id});
      if(result.saved)setNotice(bundle?"에셋 ZIP 저장됨":"영상 저장됨");
    } catch(e){setError((e as Error).message);}
    finally {setSaving(false);}
  }

  function jump(i:number){
    if(!player.current || !saved?.plan)return;
    const time=schedule(saved.plan.cuts)[i].start;
    player.current.currentTime=time/1000;
    setAt(time);
  }
  function update(cuts:EditCut[]){
    if(edit){setEdit({...edit,cuts});setNotice("");}
  }
  const cuts=edit?.cuts||[];
  const media=preview?.media;
  const timing=schedule(saved?.plan?.cuts||[]),nextTiming=schedule(cuts);
  const segment=timing.findIndex(t=>at<t.end);
  const playing=segment<0?cuts.length-1:segment;
  const mode=saved?.origin==="selection"?"시각이 없어 선택 구간 사용":saved?.origin==="cues"?"답변 시각 기준":"";
  function replace(source:Source,which:string){
    const item={source:source.id};
    const next=which==="idea"?source.cuts:which==="off"?[]:[{...item,caption:"",fade:false,zoom:1,x:.5,y:.5,
      start:which==="all"?0:source.selection[0],end:which==="all"?source.end:source.selection[1]}];
    const remaining=cuts.filter(c=>c.source!==source.id);
    const index=cuts.findIndex(c=>c.source===source.id);
    remaining.splice(index<0?remaining.length:index,0,...next);
    expand(-1);update(remaining);
  }
  const choosing=assembly && !preview && !working && !!edit;
  const ideas=edit?.ideas;
  const bookends=edit && <div className="vd-bookends">
    <label>오프닝<input maxLength={40} value={edit.title} onChange={e=>setEdit({...edit,title:e.target.value})} placeholder="첫 장면에 띄울 제목"/></label>
    <label>엔딩<input maxLength={40} value={edit.ending} onChange={e=>setEdit({...edit,ending:e.target.value})} placeholder="마지막 장면에 띄울 문구"/></label>
  </div>;
  if(review)return <Directions data={review} close={close} active={active}/>;
  return <div className="video-grid vd-studio" aria-label="완성 영상">
    {expanded>=0&&<datalist id="vd-speaker-names">{[...new Set(cuts.flatMap(c=>c.captions?.map(q=>q.speaker)||[]))]
      .filter(Boolean).map(name=><option key={name} value={name}/>)}</datalist>}
    {approval.dialog}
    <section className="video-left">
      <div className="vd-header">
        <button className="v-quiet vd-back" onClick={close} disabled={saving}><Icon name="arrow" size={15}/>{assembly?"영상 편집":"아이디어"}</button>
        <span className="v-spacer"/>
        <b>{preview&&dirty?"수정 전":preview?"완성 영상":"영상 편집"}</b>
        <span className="v-stamp">{media && !dirty && (media.width+"×"+media.height+" · "+media.fps+"fps · ")}{cuts.length}컷 · {stamp(Math.max(0,duration))}</span>
      </div>
      {choosing?<div className="v-scroll vd-choose">
        <h3>사용할 영상</h3>
        {sources.map(s=>{
          const included=cuts.filter(c=>c.source===s.id);
          const mode=!included.length?"off":s.ideaId && JSON.stringify(included)===JSON.stringify(s.cuts)?"idea":
            included.length===1 && included[0].start===0 && included[0].end===s.end?"all":"custom";
          return <div className="vd-source" key={s.id}>
            <input type="checkbox" aria-label={s.name+" 사용"} checked={!!included.length} onChange={e=>replace(s,e.target.checked?"idea":"off")}/>
            <span title={s.name}>{s.name}<small>{included.length?included.length+"컷 · "+stamp(total(included)):stamp(s.end)}</small></span>
            <select aria-label={s.name+" 구간"} value={mode} onChange={e=>replace(s,e.target.value)}>
              {s.ideaId && <option value="idea">최근 아이디어</option>}
              {mode==="custom"&&<option value="custom" disabled>편집 구간</option>}
              <option value="range">선택 구간</option><option value="all">영상 전체</option><option value="off">제외</option>
            </select>
          </div>;
        })}
        <details className="vd-titles"><summary>연출 설정</summary>
          {bookends}
          {canAnalyze && <input className="vd-brief" value={request} maxLength={1200} aria-label="편집 요청" onChange={e=>setRequest(e.target.value)} placeholder="원하는 연출이 있다면 입력하세요"/>}
        </details>
        <button className="vd-ai" onClick={()=>void build(edit,true)} disabled={!!invalidRange}><Icon name="sparkles" size={15}/>선택한 구간 자동 편집</button>
        {canAnalyze&&saved?.montageId&&!dirty&&<button className="vd-ai vd-finish" onClick={()=>void build(edit,false,false,true)}>
          <Icon name="sparkles" size={15}/>현재 컷 그대로 AI 연출</button>}
      </div>:<div className="vd-monitor">
        {preview && <video src={preview.url} controls playsInline ref={player} preload="auto" aria-label="완성 영상 재생"
          onTimeUpdate={e=>setAt(Math.round(e.currentTarget.currentTime*1000))}
          onError={()=>setError("영상을 재생할 수 없습니다. 다시 만들어 주세요.")}/>}
        {working && <div className="vd-progress" role="status">
          <strong>{phase}{phase.startsWith("AI")?"":" · "+progress+"%"}</strong>
          <progress max="100" value={analyzing&&phase.startsWith("AI")?undefined:progress!}/>
          <button onClick={()=>{controller.current?.abort();setAnalyzing(false);setProgress(null);}}>취소</button>
        </div>}
        {!working && !preview && <span>{error?"영상을 만들 수 없습니다":"영상 제작을 취소했습니다"}</span>}
      </div>}
      {preview && saved && <div className="vd-timeline" role="group" aria-label="완성 영상 컷 이동">
        {saved.plan.cuts.map((cut,i)=><button key={i} style={{flex:timing[i].span+" 1 0"}}
          aria-label={number(i)+"번 컷 재생 위치"} aria-pressed={playing===i} title={stamp(cut.start)+" – "+stamp(cut.end)} onClick={()=>jump(i)}>
          <img src={preview.images[i]} alt=""/><b>{number(i)}</b>
        </button>)}
      </div>}
    </section>
    <aside className="video-right">
      <div className="vd-header">
        <b>컷 편집</b><span className="v-spacer"/>
        {edit && <select value={edit.format} aria-label="완성 영상 화면 비율" disabled={!canEdit} onChange={e=>{setEdit({...edit,format:e.target.value as EditPlan["format"]});setNotice("");}}>
          <option value="source">원본 비율</option><option value="vertical">세로 9:16</option><option value="square">정사각형 1:1</option>
        </select>}
      </div>
      <div className="v-scroll">
        {ideas?.length ? <div className="vd-concept">
          <strong>{ideas[0].title}</strong><p>{ideas[0].reason}</p>
          {edit?.story?.length&&<details><summary>전체 이야기</summary>{edit.story.map((part,i)=><div key={i}><b>{part.heading}</b><p>{part.story}</p></div>)}</details>}
          {edit?.restored&&<small>빠진 대목은 선택한 기획의 원본 장면으로 채웠습니다.</small>}
          {ideas.length>1&&<details><summary>다른 아이디어 {ideas.length-1}개</summary>
            {ideas.slice(1).map((item,i)=><div key={i}><b>{item.title}</b><p>{item.reason}</p></div>)}
          </details>}
        </div>:scanCount>0&&<div className="vd-method">{localReason?<span title={localReason}>PC 자동 편집 · 장면</span>:"장면"} {scanCount.toLocaleString("ko-KR")}개 분석</div>}
        {mode && <div className="vd-method">{mode}</div>}
        {edit?.score && <details className="vd-grading vd-music">
          <summary>배경음악 · {instruments[edit.score.instrument]} · {edit.score.bpm} BPM</summary>
          {edit.musicReason && <p className="vd-method">{edit.musicReason}</p>}
          <label>음량 {edit.score.db} dB<input type="range" disabled={!canEdit} min="-30" max="-9" value={edit.score.db}
            onChange={e=>setEdit({...edit,score:{...edit.score!,db:Number(e.target.value)}})}/></label>
          <button disabled={!canEdit} onClick={()=>setEdit({...edit,score:undefined,musicReason:undefined})}>음악 빼기</button>
        </details>}
        {cuts.map((cut,i)=><div className="vd-cut" key={i}>
          <button aria-expanded={expanded===i} disabled={!canEdit} onClick={()=>{
            if(expanded!==i && !dirty)jump(i);
            expand(expanded===i?-1:i);
          }}>
            <b>{number(i)}</b>
            <span>{assembly&&<small>{getSource(cut).name}</small>}<strong>{stamp(cut.start)} – {stamp(cut.end)}</strong>
              <small>{describe(cut)}</small>
            </span>
            <Icon name="chevronDown" size={14}/>
          </button>
          {expanded===i && <CutFields cut={cut} idea={getSource(cut)} active={active&&canEdit} player={player} index={i} count={cuts.length} vertical={edit?.format==="vertical"}
            update={patch=>update(cuts.map((c,j)=>j===i?{...c,...patch}:c))}
            move={direction=>{const copy=[...cuts];copy.splice(i,1);copy.splice(i+direction,0,cut);update(copy);expand(i+direction);}}
            split={()=>{
              const {start,span,duration,tail}=nextTiming[i];
              const offset=at-start;
              const ratio=!dirty && offset>=100 && offset<=span-100?offset/duration:.5;
              const split=cut.start+Math.round((cut.end-cut.start)*ratio);
              update([...cuts.slice(0,i),...divide(cut,split,tail),...cuts.slice(i+1)]);
              expand(i+1);
            }}
            remove={()=>{update(cuts.filter((_,j)=>i!==j));expand(-1);}}/>}
        </div>)}
        {!assembly && canEdit && edit && <details className="vd-titles"><summary>오프닝·엔딩</summary>{bookends}</details>}
        {assembly && preview && <button className="v-quiet vd-reselect" disabled={saving} onClick={()=>{controller.current?.abort();setPreview(undefined);setNotice("");}}>영상·제목 편집</button>}
      </div>
      <div className="v-composer vd-save">
        {error&&<div role="alert" className="video-warning">{error}</div>}
        {!working&&invalidRange&&<div role="alert" className="video-warning">{!cuts.length?"사용할 영상을 선택하세요.":"컷 시작과 끝을 원본 구간 안에서 지정하세요."}</div>}
        {!working&&exceedsOutputLimit&&!invalidRange&&(choosing&&cuts.length<=16
          ? <small>2시간을 넘는 원본은 자동 편집으로 줄일 수 있습니다.</small>
          : <div role="alert" className="video-warning">완성본은 최대 120컷 · 2시간입니다.</div>)}
        {working ? null : dirty || !media ? <div className="vd-buttons">
          {dirty && saved?.plan && <button onClick={()=>{setEdit(saved.plan);expand(-1);setError("");}}>되돌리기</button>}
          <button className="v-primary vd-rebuild" disabled={!!invalidRange||exceedsOutputLimit} onClick={()=>void build(edit)}>{choosing?"이 구성으로 완성":dirty?"수정 반영":"다시 만들기"}</button>
        </div> : <>
          <small role="status">{notice || ["영상","개별 컷","스틸",media.audio&&"WAV",(cuts.some(c=>c.caption||c.captions?.length)||edit?.title||edit?.ending)&&"SRT","OTIO"].filter(Boolean).join(" · ")}</small>
          <div className="vd-buttons">
            <button className="vd-video" onClick={()=>void download(false)} disabled={saving}>{media.extension.toUpperCase()} 저장</button>
            <button className="v-primary vd-assets" onClick={()=>void download(true)} disabled={saving}><Icon name="export" size={15}/>에셋 ZIP 저장</button>
          </div>
        </>}
      </div>
    </aside>
  </div>;
}
