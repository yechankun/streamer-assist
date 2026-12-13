import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import type { State } from "./main";

type Visibility = {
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

export function ChatVisibilityProvider({ state, children }: { state: State; children: ReactNode }) {
  const revision = state.settings.chatVisibilityRevision ?? 0;
  const [localHold, setLocalHold] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const canResume = state.settings.chatHidden === true;
  const hidden = canResume || localHold === revision;
  const shortcutAvailable = state.shortcut !== "CommandOrControl+Shift+H" && !state.settings.shortcutCapturing;
  const update = useCallback(async (next: boolean) => {
    if (!window.assist) return;
    const id = ++request.current;
    // Hide immediately in this window. Only a new main-process snapshot may
    // release the hold, including after a failed or out-of-order IPC reply.
    if (next) setLocalHold(revision);
    setPending(true);
    setError("");
    try {
      const result = await window.assist.speech("visibility", { channel: "visibility", hidden: next, revision });
      if (!result.ok) throw Error();
    } catch {
      if (id === request.current) setError(next ? "모든 창에 적용하지 못했습니다. 다시 가려 주세요." : "채팅을 다시 표시하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (id === request.current) setPending(false);
    }
  }, [revision]);
  const hide = useCallback(() => { void update(true); }, [update]);
  const resume = useCallback(() => { void update(false); }, [update]);

  return <ChatVisibilityContext.Provider value={{ hidden, canResume, revision, pending, shortcutAvailable, error, hide, resume }}>
    {children}
  </ChatVisibilityContext.Provider>;
}

export function ChatVisibilityButton({ labelled = false }: { labelled?: boolean }) {
  const { hidden, pending, error, hide, resume, shortcutAvailable, canResume } = useChatVisibility();
  const label = canResume ? "새 채팅부터 보기" : "채팅 가리기";
  const title = canResume ? "모든 창에 새 채팅부터 표시 · 이 창에서 기존 자동 읽기 설정 적용"
    : "모든 창의 시청자·당첨자 채팅 가리기 및 음성 중지" + (shortcutAvailable ? " (Ctrl+Shift+H)" : "");
  return <>
    <button type="button" className={(labelled ? "secondary" : "icon-button") + " chat-visibility-toggle"}
      data-chat-hidden={hidden} aria-pressed={hidden} aria-label={label} title={title}
      aria-keyshortcuts={shortcutAvailable && !canResume ? "Control+Shift+H" : undefined}
      disabled={!window.assist} aria-disabled={pending}
      onKeyDown={event => { if (event.repeat && event.key === "Enter") event.preventDefault(); }}
      onClick={event => { if (!pending && event.detail < 2) (canResume ? resume : hide)(); }}>
      <Icon name={hidden ? "eyeOff" : "eye"} size={labelled ? 17 : 20} />
      {labelled && label}
    </button>
    {error && <span className="chat-visibility-error" role="alert">{error}</span>}
  </>;
}
