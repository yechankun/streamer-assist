import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {usePageActive} from './activity';
import {currentTextScale,textScaleEvent} from './text-size';
import {Icon,PlatformIcon} from './icons';
import {HelpTip} from './help-tip';
import type {TimelineAnalysis} from './timeline-types';

type Filters={from?:number;to?:number;platform?:string;text?:string;kind?:string;participantKey?:string};
type ParticipantPage={offset:number;total:number;items:TimelineAnalysis['participants'];hasMore:boolean};
export function TimelineParticipants({sessionId,startedAt,filters,total:summaryTotal,ready,active,revision=0,cursor,setCursor,onSelect}:{
  sessionId?:string;startedAt?:number;filters:Filters;total:number;ready:boolean;active:boolean;revision?:number;onSelect:(key:string,name:string)=>void;
  cursor:{scope:string;offset:number};setCursor:(value:{scope:string;offset:number})=>void;
}){
  const area=useRef<HTMLDivElement>(null),pageActive=usePageActive();
  const [rows,setRows]=useState(1);
  const [result,setResult]=useState<{key:string;query:string;page:ParticipantPage}|null>(null),[busy,setBusy]=useState(true),[retry,setRetry]=useState(0);
  const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const scope=JSON.stringify([sessionId,startedAt,filters]),offset=cursor.scope===scope?cursor.offset:0;
  const query=scope+'|'+revision,key=query+'|'+offset+'|'+rows;
  const fresh=result?.key===key,items=fresh&&ready?result.page.items:[];
  const total=result?.query===query?result.page.total:summaryTotal;
  useLayoutEffect(()=>{
    const element=area.current;if(!element)return;
    const measure=()=>setRows(Math.max(1,Math.min(120,Math.floor(element.clientHeight/(40*currentTextScale())))));
    const observer=new ResizeObserver(measure);observer.observe(element);measure();window.addEventListener(textScaleEvent,measure);
    return()=>{observer.disconnect();window.removeEventListener(textScaleEvent,measure);};
  },[]);
  useEffect(()=>{
    if(pageActive&&ready&&sessionId&&cursor.scope!==scope)setCursor({scope,offset:0});
  },[pageActive,ready,sessionId,scope,cursor.scope]);
  useEffect(()=>{
    if(!pageActive||!ready||!sessionId||cursor.scope!==scope)return;
    let disposed=false,pending=false;
    const load=async()=>{
      if(pending)return;pending=true;setBusy(true);setFailure(null);
      try{
        const reply=await window.assist?.call('timeline-participants',{sessionId,...filters,offset,limit:rows});
        if(disposed)return;if(!reply?.ok)throw Error(reply?.error||'참여 시청자를 불러오지 못했습니다.');
        const page=reply.data as ParticipantPage;setResult({key,query,page});
        if(offset>0&&offset>=page.total)setCursor({scope,offset:Math.max(0,Math.floor((page.total-1)/rows)*rows)});
      }catch(error){if(!disposed)setFailure({key,message:error instanceof Error?error.message:'참여 시청자를 불러오지 못했습니다.'});}
      finally{pending=false;if(!disposed)setBusy(false);}
    };
    void load();const timer=active?setInterval(()=>void load(),5000):undefined;
    return()=>{disposed=true;clearInterval(timer);};
  },[pageActive,ready,sessionId,scope,cursor.scope,key,active,retry]);
  const previous=()=>{if(ready&&!busy&&offset>0)setCursor({scope,offset:Math.max(0,offset-rows)});};
  const next=()=>{if(ready&&!busy&&fresh&&result.page.hasMore)setCursor({scope,offset:offset+items.length});};
  const error=failure?.key===key?failure.message:'';
  return <section className="panel participant-panel">
    <div className="panel-heading"><h2>참여 시청자 <span className="count">{ready?total:sessionId?'—':0}</span></h2><HelpTip label="참여 시청자 ID 안내">같은 플랫폼 계정에는 같은 분석 ID를 사용합니다. 닉네임을 클릭하면 해당 시청자의 기록을 조회합니다.</HelpTip></div>
    <div className="participant-area" ref={area} aria-busy={ready&&(busy||(!fresh&&!error))}>
      {error?<div className="participant-list-message" role="alert"><p>{error}</p><button className="text-button" onClick={()=>setRetry(n=>n+1)}>다시 불러오기</button></div>:items.map(person=><button key={person.key} className="participant-row" title={person.displayName||'시청자'} disabled={!ready} onClick={()=>{if(ready&&fresh)onSelect(person.key,person.displayName||'시청자');}}>
        <span>{person.platform==='demo'?<Icon name="message" size={15}/>:<PlatformIcon platform={person.platform} size={15}/>} {person.displayName||'시청자'}</span>
        <small>{person.subscriber?'구독/멤버':person.roles.join(' · ')}</small><b>{person.chats}개</b>
      </button>)}
      {!error&&fresh&&ready&&total===0&&<div className="participant-list-message">참여 시청자가 없습니다.</div>}
    </div>
    {(total>rows||offset>0)&&<div className="participant-pagination" role="group" aria-label="참여 시청자 명단 넘기기">
      <button className="icon-button" aria-label="이전 참여 시청자" aria-disabled={!ready||busy||offset===0} onClick={previous}><Icon name="arrow" className="participant-previous" size={16}/></button>
      <span role="status">{total?offset+1:0}–{Math.min(offset+rows,total)} / {total}</span>
      <button className="icon-button" aria-label="다음 참여 시청자" aria-disabled={!ready||busy||!fresh||!result.page.hasMore} onClick={next}><Icon name="arrow" size={16}/></button>
    </div>}
  </section>;
}
