import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import { ParticipantName } from "./participant-name";
import { ChatSpeechButton } from "./chat-speech";
import { ConversationVisibility, useChatVisibility } from "./chat-visibility";
import { cancelScreenTransition } from "./presentation";
import type { Participant, WinnerChat, WinnerChatMessage } from "./audience-types";
import "./viewer-chat.css";

const chatClock = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export type ViewerChatState = Omit<WinnerChat, "drawId"> & { id: string; participant: Pick<Participant, "key" | "platform" | "name" | "subscriber"> };
export type ViewerChatTarget = { platform: Participant["platform"]; name: string; userId?: string; participantKey?: string; subscriber?: boolean };
export function openViewerChat(target: ViewerChatTarget) { window.dispatchEvent(new CustomEvent("assist:viewer-chat", { detail: target })); }

export function ChatMessages({ lastMessage, messages, messageCount, active, label, controls, characterMode = false }: {
  lastMessage: WinnerChatMessage | null; messages: WinnerChatMessage[]; messageCount: number; active: boolean; label: string; controls?: ReactNode; characterMode?: boolean;
}) {
  const list = useRef<HTMLOListElement>(null), follow = useRef(true), [following, setFollowing] = useState(true);
  const { hidden } = useChatVisibility();
  useLayoutEffect(() => {
    if (hidden) { follow.current = true; setFollowing(true); return; }
    const node = list.current; if (!node) return;
    const update = () => { if (active && follow.current) node.scrollTop = messageCount > 0 ? node.scrollHeight : 0; };
    update();
    const observer = new ResizeObserver(update); observer.observe(node);
    return () => observer.disconnect();
  }, [messageCount, active, lastMessage?.token, characterMode, hidden]);
  const render = (message: WinnerChatMessage) => <><time dateTime={new Date(message.timestamp).toISOString()}>{chatClock.format(message.timestamp)}</time><p>{message.text}</p></>;
  return <div className={"winner-chat-layout" + (controls ? " has-controls" : "")}>
    {controls && <div className="winner-chat-toolbar">{controls}</div>}
    {hidden ? <div className="winner-chat-messages chat-hidden" role="status">
      <Icon name="eyeOff" size={26} />
      <strong>채팅을 가리고 음성을 멈췄어요</strong>
      <span>다시 켜면 새 메시지부터 표시됩니다.</span>
    </div> : <ol ref={list} className="winner-chat-messages" role="log" tabIndex={0} aria-label={label} aria-live="polite" aria-relevant="additions" onScroll={() => { const e = list.current; if (e) { follow.current = e.scrollHeight - e.scrollTop - e.clientHeight < 32; setFollowing(follow.current); } }}>
      {lastMessage && <li className="winner-chat-before" key="before">{render(lastMessage)}</li>}
      {messages.map((message, index) => <li className="winner-chat-current" key={"live:" + (message.id || message.receivedAt + ":" + index)}>{render(message)}</li>)}
    </ol>}
    {!hidden && !following && <button className="text-button winner-chat-follow" onClick={() => { follow.current = true; if (list.current) { list.current.scrollTop = list.current.scrollHeight;list.current.focus({preventScroll:true}); }setFollowing(true); }}>최신 채팅으로 <Icon name="arrow" size={14} /></button>}
  </div>;
}

export function ViewerChatDialog({ chat, onClose }: { chat: ViewerChatState; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opener]=useState(()=>{const node=document.activeElement instanceof HTMLElement?document.activeElement:null;return{node,roster:node?.closest<HTMLElement>('.raffle-participants'),key:node?.dataset.viewerKey,offset:Number(node?.dataset.participantOffset),raffleId:node?.closest<HTMLElement>('.raffle-participants')?.dataset.raffleId};});
  useLayoutEffect(() => { const e = dialog.current; if (!e) return; cancelScreenTransition(); e.showModal(); return () => {
    if (e.open) e.close();
    // Native dialog restoration refers to the old DOM node. A resized or
    // repacked roster can contain a replacement button for the same viewer.
    queueMicrotask(()=>{if(opener.node&&!opener.node.isConnected&&opener.roster?.isConnected&&opener.roster.offsetParent!==null&&opener.key&&Number.isSafeInteger(opener.offset)&&
      (!document.activeElement||document.activeElement===document.body)&&!document.querySelector('dialog[open]'))
      opener.roster.dispatchEvent(new CustomEvent('assist:restore-viewer-opener',{detail:{key:opener.key,offset:opener.offset,raffleId:opener.raffleId}}));});
  }; }, []);
  const channel = "viewer:" + chat.id;
  return <ConversationVisibility channel={channel} visibility={chat.visibility}>
    <dialog ref={dialog} className="viewer-chat-dialog" aria-label={chat.participant.name + " 시청자 채팅"} onCancel={event => { event.preventDefault(); onClose(); }}>
      <header className="viewer-chat-heading">
        <div className="viewer-chat-identity"><ParticipantName participant={chat.participant} /></div>
        <div className="viewer-chat-actions">
          <ChatSpeechButton channel={channel} active={!chat.loading} messages={chat.messages} messageCount={chat.messageCount} />
          <button autoFocus className="icon-button" aria-label="시청자 채팅 닫기" title="닫기" onClick={onClose}><Icon name="close" size={22} /></button>
        </div>
      </header>
      <ChatMessages {...chat} active label="시청자 채팅" />
    </dialog>
  </ConversationVisibility>;
}
