import { useState } from "react";
import { Icon } from "./icons";

type Sighting = {at:string;text:string;source:string;date:string;when:string;state:string};
export type Trend = {id:string;title:string;seen:Sighting[]};
type Props = {trends:Trend[];chosen:string[];fresh:string[];choose:(ids:string[])=>void;busy:boolean;ready:boolean;idle:boolean;wait:string;
  study:(about:string,after:()=>void)=>void;read:(trend:Trend,index:number)=>void;forget:(trend:Trend)=>void;use:()=>void};
const monthOf = (at:string) => {const day=new Date(at);return day.getFullYear()+"년 "+(day.getMonth()+1)+"월";};
const dayOf = (at:string) => new Date(at).toLocaleDateString("ko-KR",{dateStyle:"medium"});
// How it fared, oldest first: a comeback reads "널리 쓰임 → 질려 함 → 다시 뜨는 중".
const course = (seen:Sighting[]) => seen.map(row=>row.state).reverse().filter((state,i,all)=>state && state!==all[i-1]).slice(-4).join(" → ");

// Trends kept from every search, as they stand now or as they stood in a month.
export function TrendShelf({trends,chosen,fresh,choose,busy,ready,idle,wait,study,read,forget,use}:Props) {
  const [about,setAbout] = useState(""), [find,setFind] = useState(""), [month,setMonth] = useState("");
  const months = [...new Set(trends.flatMap(trend=>trend.seen.map(row=>row.at)).sort().reverse().map(monthOf))];
  const shown = trends.flatMap(trend=>{
    const from=month ? trend.seen.findIndex(row=>monthOf(row.at)===month) : 0;
    if (from<0) return [];
    const seen=trend.seen.slice(from), {when,state,text}=seen[0];
    return [trend.title,when,state,text].join("\n").toLowerCase().includes(find.trim().toLowerCase()) ? [{trend,from,seen}] : [];
  });
  return <>
    {ready && idle && <form className="vs-ask" onSubmit={e=>{e.preventDefault();study(about,()=>setAbout(""));}}>
      {!trends.length && <p>AI가 유튜브에서 요즘 통하는 편집을 찾아 여기에 모읍니다. 모아 둔 트렌드는 어느 방송에서나 쓸 수 있습니다. 다시 조사하면 그때의 상태가 더해져, 식은 것과 다시 뜨는 것을 알 수 있습니다.</p>}
      <textarea aria-label="조사할 내용" rows={2} maxLength={500} disabled={busy} value={about} onChange={e=>setAbout(e.target.value)}
        placeholder="궁금한 것이 있으면 적어 주세요 (선택). 예: 2023년에 유행한 토크 편집"/>
      <div className="vs-line"><button className={trends.length ? "" : "v-primary"} disabled={busy}><Icon name="search" size={15}/>{wait || "트렌드 조사하기"}</button></div>
    </form>}
    {!!trends.length && <section className="vt-shelf" aria-label="모아 둔 트렌드">
      <div className="vs-line">
        <input type="search" aria-label="트렌드 찾기" placeholder="이름, 상태, 내용으로 찾기" value={find} onChange={e=>setFind(e.target.value)}/>
        {months.length>1 && <select aria-label="조사한 때" value={month} onChange={e=>setMonth(e.target.value)}>
          <option value="">전체 기간</option>{months.map(name=><option key={name}>{name}</option>)}
        </select>}
      </div>
      {!shown.length && <p className="vs-note">맞는 트렌드가 없습니다.</p>}
      <ul>{shown.map(({trend,from,seen})=><li key={trend.id} data-picked={chosen.includes(trend.id)||undefined}>
        <label className="vs-name">
          <input type="checkbox" checked={chosen.includes(trend.id)} onChange={()=>choose(chosen.includes(trend.id) ? chosen.filter(id=>id!==trend.id) : [...chosen,trend.id])}/>
          <strong>{trend.title}</strong>{fresh.includes(trend.id) && <em>방금 조사</em>}
        </label>
        <p className="vt-course">{course(seen) && <b>{course(seen)}</b>}{seen[0].when && <span>{seen[0].when}</span>}</p>
        <details>
          <summary><span>{seen[0].text}</span></summary>
          <ul>{seen.map((row,i)=><li key={i}>
            <small>{dayOf(row.at)} 조사{row.state && " · "+row.state}</small>
            {i>0 && <p>{row.text}</p>}
            <button type="button" className="v-link" title={"브라우저에서 열기"+(row.date ? " · "+row.date : "")} onClick={()=>read(trend,from+i)}>{row.source}</button>
          </li>)}</ul>
          <button type="button" className="v-quiet" onClick={()=>forget(trend)}>삭제</button>
        </details>
      </li>)}</ul>
      {!!chosen.length && <div className="vs-line vs-go">
        <span>{trends.filter(row=>chosen.includes(row.id)).map(row=>row.title).join(", ")}</span><span className="v-spacer"/>
        <button onClick={()=>choose([])}>선택 해제</button>
        <button className="v-primary" disabled={busy||!ready} onClick={use}>{wait || "고른 "+chosen.length+"개로 컨셉 받기"}</button>
      </div>}
    </section>}
  </>;
}
