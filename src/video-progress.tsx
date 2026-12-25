import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import type { AiFilmWork, AiJob, WorkBasis } from "./ai-types";

// What is being made, from what, and what came of it.
const stages:Record<string,string> = {
  materials:"필요한 도구 준비 중",reference:"참고 영상 보는 중",survey:"방송 전체를 살펴보는 중",trends:"유튜브에서 편집 트렌드 조사 중",concepts:"이 방송에 맞는 컨셉 구상 중",films:"영상 만드는 중",
  make:"편집 중",render:"영상 파일 만드는 중",watch:"처음 보는 눈으로 검토 중",revise:"고치는 중",compare:"더 나은 판 고르는 중",
  version:"검토 결과 읽는 중",parts:"편집 재료 정리 중",done:"완성",failed:"만들지 못했습니다",
};
const measured = ["materials","survey","reference","render","watch","parts"];
const progressText = ({stage="",progress,round}:AiFilmWork) => {
  const parts=[stages[stage]||"준비 중"];
  if (round && round>1 && ["make","revise","render","watch","version"].includes(stage)) parts.push(round+"판");
  if (progress!=null && measured.includes(stage)) parts.push(Math.floor(progress*100)+"%");
  return parts.join(" · ");
};
export const lengths:[string,number,number][] = [["30초–1분",30,60],["1–2분",60,120],["3–5분",180,300]];
export const lengthText = ([from,to]:[number,number]) => lengths.find(row=>row[1]===from&&row[2]===to)?.[0] || from+"–"+to+"초";
export const basisText = ({from,titles=[],count,seconds,brief,study,reference}:WorkBasis) => study!==undefined ? study ? "조사할 내용: "+study : "인터넷 방송 편집 전반을 조사합니다" : [
  reference && "참고 영상: "+reference,
  from==="chosen" ? "참고 트렌드: "+titles.join(", ") : from==="search" ? "트렌드를 새로 조사해 참고" : from==="library" && count ? "모아 둔 트렌드 "+count+"개 참고" : "트렌드 참고 안 함",
  seconds && "길이 "+lengthText(seconds), brief && "바라는 점: "+brief,
].filter(Boolean).join(" · ");
const timeOf = (at:string) => new Date(at).toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit",hour12:false});

function Elapsed({since}:{since:number|string}) {
  const [now,setNow] = useState(Date.now());
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  const seconds=Math.max(0,Math.floor((now-new Date(since).getTime())/1000)), minutes=Math.floor(seconds/60);
  return <span className="vs-elapsed" aria-hidden="true">{minutes>=60 ? Math.floor(minutes/60)+"시간 "+minutes%60+"분째" : minutes ? minutes+"분 "+seconds%60+"초째" : seconds+"초째"}</span>;
}

export function WorkPanel({job,cancel,watch}:{job:AiJob;cancel:()=>void;watch:(title:string,url:string)=>ReactNode}) {
  const work=job.work!, rows=work.films||[];
  return <div className="vs-work">
    <div className="vs-line">
      <strong role="status">{progressText(work)}</strong>{job.createdAt && <Elapsed since={job.createdAt}/>}<span className="v-spacer"/>
      <button onClick={cancel}>취소</button>
    </div>
    {work.basis && <p className="vs-basis">{basisText(work.basis)}</p>}
    {rows.length ? <ul>{rows.map((row,i)=><li key={i}>
      <div className="vs-work-row">
        {row.url && row.stage!=="done" && row.stage!=="failed" && watch(row.title+" 초안",row.url)}
        <div><strong>{row.title}</strong><span>{progressText(row)}</span><small>{row.stage==="failed" ? row.error : row.steps?.length && row.stage!=="done" ? "방금: "+row.steps.at(-1)!.text : row.about}</small></div>
      </div>
    </li>)}</ul> : <progress aria-label="진행" value={measured.includes(work.stage||"") ? work.progress||0 : undefined}/>}
    {!rows.length && !!work.steps?.length && <ol className="vs-steps" aria-label="지금까지 한 일">{work.steps.map(step=><li key={step.at+step.text}><time>{timeOf(step.at)}</time><span>{step.text}</span></li>)}</ol>}
    <small>다른 작업을 하셔도 됩니다. 앱을 켜 두면 계속 만듭니다.</small>
  </div>;
}

export const outcome = ({status,work}:AiJob) => {
  if (status==="canceled") return "작업을 취소했습니다.";
  const result=status==="completed" ? work?.result : undefined;
  if (result?.concepts) return "컨셉 "+result.concepts+"개를 제안받았습니다.";
  if (result?.films) return "영상 "+result.films+"편을 완성했습니다.";
  if (result?.trends) return "트렌드 "+result.trends.length+"개를 확인했습니다."+(result.again ? " 그중 "+result.again+"개는 전에 모아 둔 것입니다." : "");
  if (result?.parts) return "편집 재료를 저장했습니다.";
  return "";
};
export function Outcome({text,open,label="보기",close}:{text:string;open?:()=>void;label?:string;close:()=>void}) {
  return <div className="vs-outcome" role="status">
    <span>{text}</span>
    {open && <button onClick={open}>{label}</button>}
    <button className="v-quiet" aria-label="알림 닫기" onClick={close}><Icon name="close" size={13}/></button>
  </div>;
}

export function Batch({count,at,basis,past}:{count:number;at:string;basis?:WorkBasis;past?:boolean}) {
  return <header className="vs-batch">
    <strong>{past ? "전에 제안받은" : "제안받은"} 컨셉 {count}개</strong><small>{new Date(at).toLocaleString("ko-KR",{dateStyle:"short",timeStyle:"short"})}</small>
    {basis && <p>{basisText(basis)}</p>}
  </header>;
}
