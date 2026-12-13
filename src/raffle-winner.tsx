import { useLayoutEffect, useRef } from "react";
import { useTextScale } from "./text-size";
import { Icon } from "./icons";
import { ParticipantName } from "./participant-name";
import type { RaffleDraw, WinnerChat } from "./audience-types";
import { WinnerCelebration } from "./winner-celebration";
import { ChatMessages } from "./viewer-chat";
import { ChatSpeechButton } from "./chat-speech";
import { ConversationVisibility } from "./chat-visibility";
import { CharacterToggle, WinnerCharacter } from "./winner-character";
import { cancelScreenTransition } from "./presentation";
import "./raffle-winner.css";
import { useDrawAnimations, usePageActive } from "./activity";

export function RaffleWinner({ draw, chat, active, busy, characterEnabled, onCharacterChange, onClose }: {
  draw: RaffleDraw; chat: WinnerChat; active: boolean; busy: boolean; characterEnabled: boolean; onCharacterChange: (enabled: boolean) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null), revealed = useRef(false);
  const drawAnimations = useDrawAnimations(), visible = usePageActive() && active;
  useLayoutEffect(() => {
    if (!visible || revealed.current) return;
    revealed.current = true;
    if (!drawAnimations) return;
    const animation = panel.current?.animate([{ opacity: 0, transform: "translateY(8px) scale(.985)" }, { opacity: 1, transform: "none" }],
      { duration: 350, easing: "cubic-bezier(.2,.8,.25,1)" });
    return () => animation?.cancel();
  }, [visible, drawAnimations]);
  const textScale = useTextScale();
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (active && !element.open) { cancelScreenTransition(); element.showModal(); }
    else if (!active && element.open) element.close();
    return () => { if (element.open) element.close(); };
  }, [active]);
  const identity = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const group = identity.current;
    const label = group?.querySelector<HTMLElement>(".participant-display-name");
    if (!group || !label || !active) return;
    // Measure the rendered name, including the current font, badges and character layout.
    const fit = () => {
      if (!group.clientWidth) return;
      const preferred = parseFloat(getComputedStyle(group).fontSize);
      const fits = (size: number) => {
        label.style.fontSize = size + "px";
        return label.offsetHeight <= Math.ceil(size * 1.3 * 3);
      };
      if (fits(preferred)) return;
      let low = Math.min(16, preferred), high = Math.floor(preferred);
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (fits(mid)) low = mid; else high = mid - 1;
      }
      label.style.fontSize = low + "px";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(group);
    return () => observer.disconnect();
  }, [active, characterEnabled, draw.winner.name, textScale]);
  return <dialog ref={dialog} className="raffle-winner-dialog" aria-labelledby="raffle-winner-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <WinnerCelebration id={draw.id} enabled={active} />
    <div ref={panel} className={"winner-panel" + (characterEnabled ? " winner-character-mode" : "")}>
    <header className="winner-heading">
      <h2 id="raffle-winner-title">당첨을 축하합니다!</h2>
      <div className="winner-heading-actions"><CharacterToggle enabled={characterEnabled} disabled={busy} onChange={onCharacterChange} />
      <button className="secondary raffle-winner-close" type="button" autoFocus disabled={busy} onClick={onClose}><Icon name="close" size={16} /> 닫기</button></div>
    </header>
    <div className="winner-conversation">
    {characterEnabled && <WinnerCharacter key="character" seed={draw.id} messageCount={chat.messageCount} active={active} />}
    <div className="winner-dialogue" key="dialogue">
    <div className="winner-identity" ref={identity}><ParticipantName participant={draw.winner} /></div>
    <ConversationVisibility key={draw.id} channel={"winner:" + draw.id} visibility={chat.visibility}>
      <ChatMessages {...chat} active={active} characterMode={characterEnabled} label="당첨자 채팅" controls={<ChatSpeechButton channel={"winner:" + draw.id} active={active} messages={chat.messages} messageCount={chat.messageCount} />} />
    </ConversationVisibility>
    </div></div>
    </div>
  </dialog>;
}
