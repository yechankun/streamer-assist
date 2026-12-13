import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import type { State } from "./main";

type Visibility = {
  global: boolean;
  hidden: boolean;
  canResume: boolean;
  revision: number;
  pending: boolean;
  shortcutAvailable: boolean;
  error: string;
  hide: () => void;
  resume: () => void;
};
const ChatVisibilityContext = createContext<Visibility | null>(null);

export function useChatVisibility() {
  const value = useContext(ChatVisibilityContext);
  if (!value) throw Error("채팅 표시 상태를 확인할 수 없습니다.");
  return value;
}

function useVisibility(channel: string, revision: number, canResume: boolean, shortcutAvailable = false): Visibility {
  const [localHold, setLocalHold] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const hidden = canResume || localHold === revision;
  const update = useCallback(async (next: boolean) => {
    if (!window.assist) return;
    const id = ++request.current;
    // Hide immediately in this window. Only a new main-process snapshot may
    // release the hold, including after a failed or out-of-order IPC reply.
    if (next) setLocalHold(revision);
    setPending(true);
    setError("");
    try {
      const result = await window.assist.speech("visibility", { channel, hidden: next, revision });
      if (!result.ok) throw Error();
    } catch {
      if (id === request.current) setError(next ? "채팅을 가리지 못했습니다. 다시 시도해 주세요." : "채팅을 다시 표시하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (id === request.current) setPending(false);
    }
  }, [channel, revision]);
  const hide = useCallback(() => { void update(true); }, [update]);
  const resume = useCallback(() => { void update(false); }, [update]);

  return { global: channel === "visibility", hidden, canResume, revision, pending, shortcutAvailable, error, hide, resume };
}

export function ChatVisibilityProvider({ state, children }: { state: State; children: ReactNode }) {
  const value = useVisibility("visibility", state.settings.chatVisibilityRevision ?? 0, state.settings.chatHidden === true,
    state.shortcut !== "CommandOrControl+Shift+H" && !state.settings.shortcutCapturing);
  return <ChatVisibilityContext.Provider value={value}>{children}</ChatVisibilityContext.Provider>;
}

export function ConversationVisibility({ channel, visibility, children }: {
  channel: string; visibility?: { hidden: boolean; revision: number }; children: ReactNode;
}) {
  const all = useChatVisibility();
  const person = useVisibility(channel, visibility?.revision ?? 0, visibility?.hidden === true);
  // Reset the reader only when this person or the emergency control changes.
  const value = { ...(all.hidden ? all : person), revision: all.revision + person.revision };
  return <ChatVisibilityContext.Provider value={value}>{children}</ChatVisibilityContext.Provider>;
}

export function ChatVisibilitySetting() {
  const { shortcutAvailable } = useChatVisibility();
  return <div className="setting-row">
    <div><strong>시청자·당첨자 채팅</strong>{shortcutAvailable && <p>Ctrl+Shift+H</p>}</div>
    <ChatVisibilityButton />
  </div>;
}

export function ChatVisibilityButton() {
  const { global, hidden, pending, error, hide, resume, shortcutAvailable, canResume } = useChatVisibility();
  const label = global ? (canResume ? "전체 채팅 재개" : "전체 채팅 가리기") : (canResume ? "새 채팅부터 보기" : "채팅 가리기");
  const title = global
    ? canResume ? "개별로 가린 사람을 제외하고 모든 창에 새 채팅부터 표시" : "모든 창의 시청자·당첨자 채팅 가리기 및 음성 중지" + (shortcutAvailable ? " (Ctrl+Shift+H)" : "")
    : canResume ? "이 시청자의 새 채팅부터 표시" : "이 시청자의 채팅 가리기 및 음성 중지";
  return <>
    <button type="button" className={(global ? "secondary" : "icon-button") + " chat-visibility-toggle"}
      data-chat-hidden={hidden} aria-pressed={hidden} aria-label={label} title={title}
      aria-keyshortcuts={shortcutAvailable && !canResume ? "Control+Shift+H" : undefined}
      disabled={!window.assist} aria-disabled={pending}
      onKeyDown={event => { if (event.repeat && event.key === "Enter") event.preventDefault(); }}
      onClick={event => { if (!pending && event.detail < 2) (canResume ? resume : hide)(); }}>
      <Icon name={hidden ? "eyeOff" : "eye"} size={global ? 17 : 20} />
      {global && label}
    </button>
    {error && <span className="chat-visibility-error" role="alert">{error}</span>}
  </>;
}
