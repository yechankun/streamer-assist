import {useLayoutEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {PlatformBadge} from './platform-badge';
import type {HistoryEvent} from './timeline-types';

export function HistoryMessage({event,onOpen}:{event:HistoryEvent;onOpen:(anchor:HTMLButtonElement)=>void}){
  const root=useRef<HTMLSpanElement>(null),[clipped,setClipped]=useState(false);
  useLayoutEffect(()=>{
    const node=root.current;if(!node)return;let alive=true;
    const measure=()=>{const text=node.querySelector('button')||node;if(alive&&text.clientWidth)setClipped(text.scrollWidth>text.clientWidth+1||text.scrollHeight>text.clientHeight+1);};
    measure();const observer=new ResizeObserver(measure);observer.observe(node);void document.fonts.ready.then(measure);
    return()=>{alive=false;observer.disconnect();};
  },[event.text]);
  return <span ref={root} className="history-message" title={event.replayDonationText?event.text+'\n'+event.replayDonationText:event.text}>
    {clipped?<button type="button" className="history-message-button" aria-label={(event.type==='donation'?'후원':'채팅')+' 원문 보기'} aria-haspopup="dialog" onClick={e=>onOpen(e.currentTarget)}>{event.text}</button>:event.text}
  </span>;
}

export function HistoryRecordDetail({event,anchor,fallback,onClose}:{event:HistoryEvent;anchor:HTMLButtonElement;fallback:HTMLDivElement|null;onClose:()=>void}){
  const root=useRef<HTMLDivElement>(null),text=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=root.current;if(!node)return;
    const position=()=>{
      const origin=anchor.getBoundingClientRect(),box=node.getBoundingClientRect();
      node.style.left=Math.max(12,Math.min(origin.left,innerWidth-box.width-12))+'px';
      node.style.top=(origin.bottom+box.height+8<=innerHeight-12?origin.bottom+8:Math.max(12,origin.top-box.height-8))+'px';
    };
    node.showPopover();position();text.current?.focus({preventScroll:true});
    const scroll=(e:Event)=>{if(e.target instanceof Node&&!node.contains(e.target))onClose();};
    const observer=new ResizeObserver(position);observer.observe(node);window.addEventListener('resize',position);window.addEventListener('scroll',scroll,true);
    return()=>{
      observer.disconnect();window.removeEventListener('resize',position);window.removeEventListener('scroll',scroll,true);
      const restore=node.contains(document.activeElement)||document.activeElement===document.body;
      if(node.matches(':popover-open'))node.hidePopover();
      if(restore&&(!document.activeElement||document.activeElement===document.body||node.contains(document.activeElement))&&!document.querySelector('dialog[open]')){
        const target=anchor.isConnected&&anchor.offsetParent!==null?anchor:fallback;
        if(target?.isConnected&&target.offsetParent!==null)target.focus({preventScroll:true});
      }
    };
  },[anchor,fallback]);
  return <div ref={root} className="history-record-detail" popover="auto" role="dialog" aria-label={(event.type==='donation'?'후원':'채팅')+' 원문'} onToggle={e=>{if(e.newState==='closed')onClose();}}>
    <header><div><PlatformBadge platform={event.platform} compact/><strong>{event.displayName||'시청자'}</strong><time title={event.sessionTitle}>{new Date(event.timestamp).toLocaleString('ko-KR')}</time></div><button type="button" className="icon-button" aria-label="원문 닫기" title="닫기" onClick={onClose}><Icon name="close" size={18}/></button></header>
    {event.type==='donation'&&<b className="history-detail-amount">{((event.amountMicros||0)/1000000).toLocaleString()} {event.currency}</b>}
    <div ref={text} className="history-detail-text" tabIndex={0} aria-label="원문 내용">{event.text}</div>
    {event.replayDonationText&&<small>{event.replayDonationText}</small>}
  </div>;
}
