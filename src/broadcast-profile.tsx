import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { State } from "./main";
import { platforms, platformLabel, type Platform } from "./platforms";
import { Icon, PlatformIcon } from "./icons";
import "./broadcast-profile.css";
const initials = new Intl.Segmenter("ko", { granularity: "grapheme" });

function profileStatus(state:State, platform:Platform) {
  if(state.auth.accounts[platform]?.paused) return "일시 중지";
  if(!state.monitoring?.active) return "연결됨";
  const observed=state.monitoring.platforms[platform];
  if(!observed || observed.error || observed.live==null) return "방송 미확인";
  return (state.livePlatforms?.[platform] ?? observed.live) ? "방송 중" : "방송 대기";
}

export function BroadcastAvatar({ platform, name, avatar }: { platform:Platform; name:string; avatar?:string }) {
  const [failed,setFailed] = useState(false);
  useEffect(()=>setFailed(false),[avatar]);
  return <span className={"broadcast-avatar " + platform}>
    {!failed && avatar?.startsWith("data:image/") ? <img src={avatar} alt="" onError={()=>setFailed(true)} /> : <span>{initials.segment(name.trim()).containing(0)?.segment || <PlatformIcon platform={platform} size={19} />}</span>}
    <span className="broadcast-avatar-platform"><PlatformIcon platform={platform} size={12}/></span>
  </span>;
}
export function BroadcastProfile({ state, onSettings, hideWhenUnconnected, onOpenChange }: {state:State;onSettings:()=>void;hideWhenUnconnected:boolean;onOpenChange?:(open:boolean)=>void}) {
  const [open,setOpen] = useState(false), [busy,setBusy] = useState(false),[error,setError] = useState("");
  const menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const initialFocus = useRef<"first"|"last"|"selected">("selected");
  const available = platforms.filter(platform=>state.auth.accounts[platform]?.connected);
  const preferred = state.settings.broadcastProfile;
  const availablePreference = available.find(platform=>platform === preferred) || null;
  const selected = available.find(platform=>platform === preferred) || available.find(platform=>profileStatus(state,platform) === "방송 중") || available[0];
  const signature = available.map(platform=>platform+":"+(state.auth.accounts[platform].channelId || state.auth.accounts[platform].name)).join("|");
  useEffect(()=>{if(signature) void window.assist?.call("broadcast-profiles").catch(()=>{});},[signature]);
  useEffect(()=>{onOpenChange?.(open);},[open,onOpenChange]);
  useEffect(()=>()=>onOpenChange?.(false),[onOpenChange]);
  useEffect(()=>{if(!available.length){menu.current?.hidePopover();setOpen(false);}},[available.length]);
  useLayoutEffect(()=>{
    if(!open)return;
    positionMenu();const observer=new ResizeObserver(positionMenu);
    if(trigger.current)observer.observe(trigger.current);
    if(menu.current)observer.observe(menu.current);
    window.addEventListener('resize',positionMenu);
    return()=>{observer.disconnect();window.removeEventListener('resize',positionMenu);};
  },[open,state.settings.textScale,signature]);
  function focusChoice(edge:"first"|"last"|"selected") {
    const choices=[...menu.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitemradio"]:not(:disabled)') || []];
    (edge === "last" ? choices.at(-1) : edge === "first" ? choices[0] : choices.find(button=>button.getAttribute("aria-checked") === "true") || choices[0])?.focus();
  }
  function positionMenu() {
    const element=menu.current,button=trigger.current;
    if(!element?.matches(':popover-open')||!button)return;
    const anchor=button.getBoundingClientRect(),bounds=element.getBoundingClientRect();
    element.style.top=Math.max(12,Math.min(anchor.bottom+8,innerHeight-bounds.height-12))+'px';
    element.style.left=Math.max(12,Math.min(anchor.right-bounds.width,innerWidth-bounds.width-12))+'px';
  }
  function toggleMenu(edge:"first"|"last"|"selected"="selected", showOnly=false) {
    if(!available.length){onSettings();return;}
    const element=menu.current, button=trigger.current;if(!element || !button)return;
    initialFocus.current=edge;
    if(showOnly && element.matches(":popover-open")){focusChoice(edge);return;}
    if(showOnly)element.showPopover();else element.togglePopover();
    positionMenu();
  }
  async function choose(platform:Platform|null) {
    if(busy) return;
    setBusy(true);setError("");
    try {
      const result = await window.assist?.call("broadcast-profile-set",{platform});
      if(!result?.ok) throw Error(result?.error || "대표 프로필을 저장하지 못했습니다.");
      menu.current?.hidePopover();trigger.current?.focus();
    } catch(cause) {setError(cause instanceof Error ? cause.message : "프로필을 변경하지 못했습니다.");}
    finally {setBusy(false);}
  }
  if (hideWhenUnconnected && !selected) return null;
  const account = selected ? state.auth.accounts[selected] : null;
  return <div className="broadcast-profile">
    <button ref={trigger} className="broadcast-profile-trigger" aria-label="대표 방송 프로필 선택" aria-haspopup="menu" aria-expanded={open}
      title={account ? account.name+" · 대표 방송 프로필 선택" : "방송 플랫폼 연결"}
      onClick={()=>toggleMenu()}
      onKeyDown={event=>{if(event.key === "ArrowDown" || event.key === "ArrowUp"){event.preventDefault();toggleMenu(event.key === "ArrowDown" ? "first" : "last",true);}}}>
      {selected && account ? <><BroadcastAvatar platform={selected} name={account.name} avatar={account.avatar}/><span className="broadcast-profile-name"><strong>{account.name || platformLabel(selected)}</strong><small>{platformLabel(selected)} · {profileStatus(state,selected)}</small></span></> : <><span className="broadcast-avatar"><Icon name="viewers" size={20}/></span><span>{state.demo ? "테스트 채널" : "방송 연결"}</span></>}
      <span className="profile-chevron" aria-hidden="true">⌄</span>
    </button>
    <div ref={menu} popover="auto" className="broadcast-profile-menu" role="menu" aria-label="대표 프로필"
      onToggle={()=>{const opened=!!menu.current?.matches(":popover-open");setOpen(opened);if(opened)focusChoice(initialFocus.current);}}
      onKeyDown={event=>{
        if(event.key === "Escape"){event.preventDefault();menu.current?.hidePopover();trigger.current?.focus();return;}
        if(!["ArrowDown","ArrowUp","Home","End"].includes(event.key))return;
        const buttons=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="menuitemradio"]:not(:disabled)')];
        const current=buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next=event.key === "Home" ? 0 : event.key === "End" ? buttons.length-1 : (current+(event.key === "ArrowDown"?1:-1)+buttons.length)%buttons.length;
        event.preventDefault();buttons[next]?.focus();
      }}>
      <h2>대표 방송 프로필</h2>
      {available.map(platform=>{
        const value=state.auth.accounts[platform];
        return <button key={platform} type="button" role="menuitemradio" aria-checked={availablePreference === platform} disabled={busy} onClick={()=>void choose(platform)}>
          <BroadcastAvatar platform={platform} name={value.name} avatar={value.avatar}/><span><strong>{value.name || platformLabel(platform)}</strong><small>{platformLabel(platform)} · {profileStatus(state,platform)}</small></span>
          {availablePreference === platform && <Icon name="check" size={17}/>}</button>;
      })}
      <button type="button" role="menuitemradio" className="profile-auto" aria-checked={!availablePreference} disabled={busy} onClick={()=>void choose(null)}>자동 선택{!availablePreference && <Icon name="check" size={16}/>}</button>
      {error && <p role="status">{error}</p>}
      <button className="profile-manage" onClick={()=>{menu.current?.hidePopover();onSettings();}}><Icon name="settings" size={15}/>연결 관리</button>
    </div>
  </div>;
}
