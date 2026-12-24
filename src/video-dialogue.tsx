import { useEffect, useRef, useState } from "react";
import { aiCall } from "./ai-common";
import { Icon } from "./icons";
import { clock } from "./video-frames";
import type { Line } from "./video-speech";

type Source={name:string;url:string};
type Request=Record<string,unknown>&{dialogue?:Line[];sequence?:{dialogue?:Line[]}[]};
type Result={id?:string;review?:boolean};
type Editor={groups:Line[][];sources:Source[];finish:(groups?:Line[][])=>void};

export function useDialogueReview(active:boolean){
  const [editor,open]=useState<Editor>();
  async function send(request:Request,sources:Source[],signal:AbortSignal){
    let payload=request;
    for(;;){
      signal.throwIfAborted();
      const result=await aiCall<Result>("video-run",payload);
      if(!result.review)return result;
      signal.throwIfAborted();
      const rows=await new Promise<Line[][]|undefined>(resolve=>{
        const abort=()=>finish();
        const finish=(changes?:Line[][])=>{
          signal.removeEventListener("abort",abort);
          open(undefined);
          resolve(changes);
        };
        signal.addEventListener("abort",abort,{once:true});
        open({sources,groups:(payload.sequence??[payload]).map(r=>r.dialogue??[]),finish});
      });
      if(!rows)return {};
      payload=payload.sequence?{...payload,sequence:payload.sequence.map((r,i)=>({...r,dialogue:rows[i]}))}:{...payload,dialogue:rows[0]};
    }
  }
  return {send,dialog:editor&&<DialogueEditor editor={editor} active={active}/>};
}

function DialogueEditor({editor,active}:{editor:Editor;active:boolean}){
  const {groups,sources,finish}=editor;
  const [items,set]=useState(groups);
  const [source,select]=useState(groups.findIndex(g=>g.some(line=>line[2])));
  const [filter,search]=useState("");
  const [page,go]=useState(0);
  const modal=useRef<HTMLDialogElement>(null);
  const audio=useRef<HTMLAudioElement>(null);
  const stop=useRef(0);
  const [playing,setPlaying]=useState<number|null>(null);
  useEffect(()=>{
    const el=modal.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    const el=audio.current;
    return ()=>el?.pause();
  },[source,active,page,filter]);
  const query=filter.trim().toLowerCase();
  const matches=groups[source].flatMap((line,i)=>line[2]&&line[2].toLowerCase().includes(query)?[i]:[]);
  const pages=Math.max(1,Math.ceil(matches.length/30));
  const play=(a:number,b:number)=>{
    const el=audio.current!;
    if(playing===a&&!el.paused){el.pause();return;}
    setPlaying(a);
    stop.current=b;
    el.currentTime=a/1000;
    void el.play().catch(()=>setPlaying(null));
  };
  return <dialog className="vd-dialogue" ref={modal} onCancel={e=>{e.preventDefault();finish();}} aria-label="대사 확인">
    <div className="vd-dialogue-bar">
      <strong>대사 확인</strong>
      {groups.length>1&&<select aria-label="대사 원본" value={source} onChange={e=>{select(+e.target.value);go(0);search("");}}>
        {groups.map((g,i)=>g.some(line=>line[2])&&<option key={i} value={i}>{i+1}. {sources[i].name}</option>)}
      </select>}
      <input type="search" aria-label="대사 검색" placeholder="대사 검색" value={filter} onChange={e=>{search(e.target.value);go(0);}}/>
    </div>
    <audio key={source} ref={audio} src={sources[source].url} preload="metadata" onPause={()=>setPlaying(null)} onTimeUpdate={e=>{
      if(e.currentTarget.currentTime*1000>=stop.current)e.currentTarget.pause();
    }}/>
    <div className="vd-dialogue-list" key={source+"-"+page}>
      {matches.slice(30*page,30*(page+1)).map(i=>{
        const [a,b,text,voice]=items[source][i];
        return <div key={i}>
          <button className="v-jump" title={playing===a?"일시정지":"원본 듣기"} aria-label={clock(a)+" 원본 듣기"} aria-pressed={playing===a} onClick={()=>play(a,b)}><Icon name={playing===a?"pause":"play"} size={12}/>{clock(a)}</button>
          {voice&&<span className="vd-voice">화자 {voice}</span>}
          <textarea rows={1} value={text} maxLength={800} aria-label={clock(a)+" 대사"} placeholder="분석에서 제외"
            onChange={e=>{
              const next=items.slice();
              next[source]=items[source].slice();
              next[source][i]=voice?[a,b,e.target.value,voice]:[a,b,e.target.value];
              set(next);
            }}/>
        </div>;
      })}
      {!matches.length&&<p>검색 결과가 없습니다.</p>}
    </div>
    <div className="vd-dialogue-bar">
      {pages>1&&<><button disabled={!page} onClick={()=>go(page-1)}>이전</button>{page+1} / {pages}<button disabled={page+1===pages} onClick={()=>go(page+1)}>다음</button></>}
      <small>비운 대사는 제외됩니다.</small>
      <button className="v-quiet" onClick={()=>finish()}>취소</button>
      <button className="v-primary" onClick={()=>finish(items)}>수정 반영</button>
    </div>
  </dialog>;
}
