import {useEffect,useRef,useState} from "react";
import {Icon} from "./icons";
import {clock} from "./video-frames";
import type {EditPlan} from "./video-render";

type Moment={source:string;at:number;label:string;line?:[number,number,string,number?]};
type Reference={id:string;category:"youtube"|"meme"|"editing";publisher:string;date:string;title:string};
type Chapter={heading:string;story:string;beats:number[]};
type Option={title:string;logline:string;question:string;arc:Chapter[];format:EditPlan["format"];seconds:number;refs:string[];influence:string};
export type Brief={summary:string;structure:Moment[];options:Option[];references:Reference[]};
export type Decision={option:number;note:string;finish:boolean};
export type Sheet={frames:{data:string;times:number[]}[]};
export type Review={brief:Brief;sheets:Sheet[];ranges:{url:string;start:number;end:number;name:string}[];local?:string;
  choose:(d:Decision)=>void;open:(ref:string)=>Promise<void>};

const ratio={source:"원본 비율",vertical:"세로 9:16",square:"정사각형"};
const categories={youtube:"유튜브",meme:"밈",editing:"편집"};
export function Directions({data,close,active}:{data:Review;close:()=>void;active:boolean}){
  const {summary,structure,options,references}=data.brief;
  const [choice,select]=useState(0),[moment,focus]=useState<number|null>(null);
  const [note,write]=useState(""),[error,warn]=useState("");
  const chosen=options[choice],shot=structure[moment??0];
  const [sourcesOpen,showSources]=useState(false);
  const [finish,setFinish]=useState(!data.local);
  function thumbnail(part:Chapter){
    const index=part.beats[Math.floor(part.beats.length/2)]-1;
    const frame=structure[index];
    if(!frame)return;
    const sheets=data.sheets[Number(frame.source.slice(1))-1]?.frames;
    if(!sheets?.length)return;
    const target=frame.line?(frame.line[0]+frame.line[1])/2:frame.at;
    const at=sheets.flatMap(s=>s.times).reduce((a,b)=>Math.abs(a-target)<=Math.abs(b-target)?a:b);
    const sheet=sheets.find(f=>f.times.includes(at))!;
    const slot=sheet.times.indexOf(at);
    return <button title={"원본 보기 · "+frame.label} aria-label={part.heading+" 원본 보기"} onClick={()=>focus(index)} className="vd-thumbnail">
      <img alt="" src={"data:image/jpeg;base64,"+sheet.data} onLoad={e=>{
        const img=e.currentTarget;
        img.parentElement?.classList.toggle("is-portrait",img.naturalHeight>img.naturalWidth);
      }} style={{left:slot%2?"-112%":"-4%",top:slot>1?"-123%":"-11%"}}/>
      <Icon name="play" size={15}/>
    </button>;
  }
  const player=useRef<HTMLVideoElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const range=data.ranges[Number(shot.source.slice(1))-1];
  useEffect(()=>{
    const el=player.current;
    if(!el)return;
    el.pause();
    const seek=()=>{el.currentTime=shot.at/1000;};
    if(el.readyState)seek();else el.addEventListener("loadedmetadata",seek,{once:true});
    return ()=>el.removeEventListener("loadedmetadata",seek);
  },[shot,range,moment]);
  useEffect(()=>{if(!active)player.current?.pause();},[active]);
  const reference=(r:Reference)=><button key={r.id} title={r.title} className="v-quiet vd-reference"
    onClick={()=>void data.open(r.id).catch(()=>warn("참고 글을 열 수 없습니다."))}>
    <small>{categories[r.category]} · {r.publisher} · {r.date}</small>
    <span>{r.title} ↗</span>
  </button>;
  return <div className="video-grid vd-studio vd-directions">
    <section className="video-left vd-overview">
      <div className="vd-header">
        <button className="v-quiet vd-back" onClick={close}><Icon name="arrow" size={15}/>영상 편집</button>
        <span className="v-spacer"/>
        {moment!==null&&<small title={range.name} className="vd-current-file">{range.name}</small>}
        {moment!==null?<button className="v-quiet" onClick={()=>focus(null)}>전체 이야기로 돌아가기</button>:
          <button className="v-quiet" onClick={()=>focus(0)}>원본 확인 <Icon name="play" size={14}/></button>}
      </div>
      {moment===null?<div className="v-scroll vd-narrative" key={choice}>
        {data.local&&<p className="vd-offline">AI 기획을 사용할 수 없어 화면과 소리의 변화로 구성했습니다.</p>}
        <h2>{chosen.title}</h2>
        <p>{chosen.question}</p>
        <ol>
          {chosen.arc.map((part,i)=><li key={i}>
            {thumbnail(part)}
            <div><span>{!i?"시작":i===chosen.arc.length-1?"결말":i===chosen.arc.length-2&&i>1?"전환":"전개"}</span>
              <strong>{part.heading}</strong><p>{part.story}</p>
            </div>
          </li>)}
        </ol>
        {chosen.influence&&<div className="vd-inspiration">
          <p>{chosen.influence}</p>{references.filter(r=>chosen.refs.includes(r.id)).map(reference)}
        </div>}
      </div>:<>
      <div className="vd-monitor">
        <video key={range.url} ref={player} controls playsInline preload="auto" src={range.url} aria-label="원본 장면 보기"
          onError={()=>warn("장면을 재생할 수 없습니다. 원본을 확인하세요.")}
          onTimeUpdate={e=>{if(e.currentTarget.currentTime*1000>=range.end)e.currentTarget.pause();}}/>
      </div>
      <div className="vd-story">
        <p>{shot.line?<span title="자동 인식 대사">“{shot.line[2]}”</span>:summary}</p>
        <div className="vd-beats" role="group" aria-label="주요 장면">
          {structure.map((s,i)=><button key={i} aria-pressed={moment===i} data-used={chosen.arc.some(p=>p.beats.includes(i+1))} title={s.line?.[2]??s.label}
            onClick={()=>{focus(i);if(i===moment&&player.current)player.current.currentTime=s.at/1000;}}>
            <small>{data.ranges.length>1&&s.source.slice(1)+"번 · "}{clock(s.at)}</small>
            <span>{s.label}</span>
          </button>)}
        </div>
      </div></>}
    </section>
    <aside className="video-right">
      <div className="vd-header"><b>{sourcesOpen?"참고 글":"전체 기획 선택"}</b><span className="v-spacer"/>
        {data.local?<small title={data.local}>PC 분석</small>:
          references.length?<button className="v-quiet vd-show-posts" onClick={()=>{
            showSources(!sourcesOpen);list.current?.scrollTo(0,0);
          }}>{sourcesOpen?"기획 보기":"참고 글 "+references.length+"개"} <Icon name="chevronDown" size={13}/></button>:<small>최근 참고 글 없음</small>}
      </div>
      <div className="v-scroll" ref={list}>
        {sourcesOpen?<div className="vd-sources">{references.map(reference)}</div>:
        <div className="vd-options" role="group" aria-label="편집 방향 선택">
          {options.map((o,i)=><button key={i} aria-pressed={choice===i}
            onClick={()=>{select(i);focus(null);}}>
            <span><strong>{o.title}</strong>{!i&&!data.local&&<em>추천</em>}</span>
            <small>{ratio[o.format]}{o.seconds>0&&" · 약 "+(o.seconds<60?o.seconds+"초":clock(o.seconds*1000))}</small>
            <span>{o.logline}</span>
          </button>)}
        </div>}
      </div>
      <div className="v-composer">
        {!data.local&&<input value={note} onChange={e=>write(e.target.value)} maxLength={400} aria-label="방향 조정" placeholder="이야기에서 더 살릴 부분 (선택)"/>}
        {!data.local&&<label className="vd-finish-choice" title="선택한 컷의 장면과 대사 자막으로 화면 구도와 소리를 연출합니다">
          <input type="checkbox" checked={finish} onChange={e=>setFinish(e.target.checked)}/>장면별 AI 연출<small>추가 요청 1회</small>
        </label>}
        {error&&<small role="alert">{error}</small>}
        <button className="v-primary vd-direct" onClick={()=>{player.current?.pause();data.choose({option:choice,note,finish});}}>
          <Icon name="sparkles" size={15}/>이 기획으로 편집</button>
      </div>
    </aside>
  </div>;
}
