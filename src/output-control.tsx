import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ChatVisibilityButton, useChatVisibility } from "./chat-visibility";
import { Icon } from "./icons";
import type { State } from "./main";
import type { OutputSource } from "./output-types";
import "./output-control.css";

const labels = { raffle: "시청자 추첨", poll: "숫자 투표", donation: "도네 투표", roulette: "룰렛", break: "휴식" };
const shortLabels = { ...labels, raffle: "추첨", poll: "투표" };
const kindIcons = { raffle: "viewers", poll: "poll", donation: "donation", roulette: "roulette" } as const;

function useOutputRequest() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const perform = async (action: string, details?: object) => {
    setError("");
    setPending(true);
    try {
      const result = await window.assist?.workspace("output", { action, ...details });
      if (!result?.ok) { setError(result?.error || "송출 창을 제어하지 못했습니다."); return false; }
      return true;
    } catch {
      setError("송출 창을 제어하지 못했습니다.");
      return false;
    } finally { setPending(false); }
  };
  return { perform, pending, error };
}

function standbyShortcut(state: State) {
  return state.shortcut !== "CommandOrControl+Shift+B" && !state.settings.shortcutCapturing;
}

function CaptureSwitch({ state }: { state: State }) {
  const enabled = state.settings.excludeWorkspaceCapture === true && !state.settings.captureIncomplete;
  const { perform, pending, error } = useOutputRequest();
  return <div className="capture-switch">
    <div className="setting-row">
      <div><strong>작업 창 캡처 제외</strong></div>
      <button type="button" className="switch" role="switch" aria-label="작업 창 캡처 제외"
        aria-checked={enabled} disabled={!window.assist || pending}
        onClick={() => void perform("exclude", { enabled: !enabled })}><span /></button>
    </div>
    {(error || state.settings.captureIncomplete) && <p className="output-error" role="alert">
      {error || "일부 작업 창이 노출될 수 있습니다. 다시 켜 주세요."}
    </p>}
  </div>;
}

export function OutputControl({ state, active, round, onOpenChange, onSettings }: {
  state: State; active: string; round: string | null; onOpenChange: (open: boolean) => void; onSettings: () => void;
}) {
  const { perform, pending, error } = useOutputRequest();
  const trigger = useRef<HTMLButtonElement>(null), popover = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [minutes, setMinutes] = useState("5");
  const { output } = state;
  const source = output?.source;
  const description = source ? shortLabels[source.kind] : output?.open ? "대기" : "송출 창";
  const shortcut = standbyShortcut(state);
  const choices: (OutputSource & { title: string; note: string })[] = [];
  const { raffle, donationPoll } = state.audience;
  if (raffle) choices.push({ kind: "raffle", id: raffle.id, title: raffle.title, note: raffle.active ? "모집 중" : raffle.winnerChat ? "추첨" : "종료" });
  for (const poll of [state.poll, donationPoll]) if (poll) {
    choices.push({ kind: poll.mode === "donation" ? "donation" : "poll", id: poll.id, title: poll.question,
      note: poll.resultsHidden ? "가림" : poll.active ? "투표 중" : "종료" });
  }
  const wheels = output?.wheels || [];
  for (const wheel of wheels) choices.push({ ...wheel, kind: "roulette", note: active === wheel.id ? "현재 탭" : "" });
  const current = choices.find(choice => choice.kind === "roulette" ? active === choice.id : round === choice.id);
  const quick = !source && current;
  if (current) choices.unshift(...choices.splice(choices.indexOf(current), 1));
  useLayoutEffect(() => {
    if (!expanded) return;
    const el = popover.current!, button = trigger.current!;
    const position = () => {
      const anchor = button.getBoundingClientRect();
      el.style.top = (button.closest("header")?.offsetHeight || anchor.bottom) + 6 + "px";
      el.style.left = Math.max(10, Math.min(anchor.right - el.offsetWidth / 2, innerWidth - el.offsetWidth - 10)) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(el); observer.observe(button);
    window.addEventListener("resize", position);
    return () => { observer.disconnect(); window.removeEventListener("resize", position); };
  }, [expanded]);
  function dismiss() {
    if (!popover.current?.matches(":popover-open")) return;
    popover.current.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  async function show(selection: OutputSource | { kind: "break"; minutes: number } | { kind: "standby" }) {
    if (await perform("show", selection)) dismiss();
    else if (!popover.current?.matches(":popover-open")) popover.current?.showPopover();
  }
  const valid = /^\d{1,3}$/.test(minutes) && Number(minutes) > 0 && Number(minutes) <= 120;
  const startBreak = (event: FormEvent) => {
    event.preventDefault();
    if (valid && !pending) void show({ kind: "break", minutes: Number(minutes) });
  };
  return <div className="output-controls" data-open={output?.open} data-live={!!source} data-quick={!!quick} data-warning={state.settings.captureIncomplete}>
    {quick && <button type="button" className="output-quick" disabled={pending || !window.assist}
      title={labels[quick.kind] + " 송출 창에 띄우기"} aria-label={labels[quick.kind] + " 송출 창에 띄우기"}
      onClick={() => void show(quick)}>
      <Icon name="broadcast" size={18} /><span>{output?.open ? shortLabels[quick.kind] + " 띄우기" : "송출 창"}</span>
    </button>}
    <button type="button" ref={trigger} className="output-trigger" popoverTarget="output-panel"
      title={state.settings.captureIncomplete ? "작업 창 캡처 제외 확인" : quick ? "다른 화면 선택" : output?.open ? "송출 창 · " + description : "송출 창"}
      aria-label="송출 창" aria-expanded={expanded} aria-controls="output-panel" disabled={!window.assist}>
      {quick ? <Icon name="chevronDown" size={15} /> : <><Icon name="broadcast" size={18} /><span>{description}</span></>}
    </button>
    {source && <button className="output-standby" type="button" aria-label="즉시 대기 화면으로 전환"
      title={"대기 화면으로 전환" + (shortcut ? " (Ctrl+Shift+B)" : "")}
      aria-keyshortcuts={shortcut ? "Control+Shift+B" : undefined}
      onMouseDown={event => event.preventDefault()}
      onClick={() => void show({ kind: "standby" })}><Icon name="pause" size={15} /></button>}
    <div ref={popover} id="output-panel" className="output-panel" role="dialog" aria-label="송출 화면 선택" popover="auto"
      onToggle={() => {
        const open = !!popover.current?.matches(":popover-open");
        setExpanded(open); onOpenChange(open);
        if (open) {
          const panel = popover.current!;
          panel.style.left = Math.max(10, Math.min(trigger.current!.getBoundingClientRect().right - panel.offsetWidth / 2, innerWidth - panel.offsetWidth - 10)) + "px";
          panel.querySelector<HTMLButtonElement>('[aria-pressed="true"],.output-choice')?.focus({ preventScroll: true });
        }
      }}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); dismiss(); } }}>
      <div className="output-menu-title">
        <strong>송출 창</strong>
        {output?.open && <button type="button" className="icon-button" aria-label="송출 창 앞으로" title="창 앞으로" onClick={() => { dismiss(); void perform("focus"); }}><Icon name="restore" size={16} /></button>}
        <button type="button" className="icon-button" aria-label="송출 설정" title="송출 설정"
          onClick={() => { dismiss(); onSettings(); }}><Icon name="settings" size={16} /></button>
        {output?.open && <button className="icon-button output-close" type="button" title="송출 창 닫기" aria-label="송출 창 닫기"
          onClick={() => { dismiss(); void perform("close"); }}><Icon name="close" size={16} /></button>}
      </div>
      {!output?.open && <p className="output-capture-tip">OBS 윈도우 캡쳐 · <b>Streamer Assist · 송출</b></p>}
      <div className="output-choices">
        {choices.map(choice => {
          const selected = source?.kind === choice.kind && source.id === choice.id;
          return <button type="button" className="output-choice" data-output-tool={choice.kind} key={choice.kind + choice.id}
            disabled={pending} aria-pressed={selected} title={choice.title} onClick={() => {
              if (selected) { dismiss(); void perform("focus"); } else void show(choice);
            }}>
            <Icon name={kindIcons[choice.kind]} size={18} />
            <span><strong>{labels[choice.kind]}</strong>{choice.title && choice.title !== labels[choice.kind] && <small>{choice.title}</small>}</span>
            {selected ? <Icon name="check" size={16} /> : <b>{choice.note}</b>}
          </button>;
        })}
        {!choices.length && <p className="output-empty">진행 중인 추첨·투표·룰렛이 여기에 표시됩니다.</p>}
        <button className="output-choice" data-output-tool="standby" type="button" disabled={pending}
          aria-pressed={!!output?.open && !source} onClick={() => void show({ kind: "standby" })}>
          <Icon name="pause" size={18} /><span><strong>{output?.open ? "대기 화면" : "대기 화면 열기"}</strong></span>
          {output?.open && (shortcut ? <kbd>Ctrl+Shift+B</kbd> : !source && <Icon name="check" size={16} />)}
        </button>
        <form className="output-break" onSubmit={startBreak}>
          <Icon name="timeline" size={18} />
          <strong>휴식 타이머</strong>
          <label><input type="number" aria-label="휴식 시간" min="1" max="120" step="1" required
            value={minutes} onChange={event => setMinutes(event.currentTarget.value)} />분</label>
          <button type="submit" className="secondary" disabled={!valid || pending}>{source?.kind === "break" ? "다시 시작" : "시작"}</button>
        </form>
      </div>
      <CaptureSwitch state={state} />
      {error && <p className="output-error" role="alert">{error}</p>}
    </div>
  </div>;
}

export function OutputSettings({ state }: { state: State }) {
  const { shortcutAvailable } = useChatVisibility();
  const { perform, pending, error } = useOutputRequest();
  return <section id="settings-output" className="panel output-settings" role="tabpanel" aria-label="송출 설정">
    <div className="setting-row">
      <div>
        <h2><Icon name="broadcast" size={20} /> 시청자용 송출 창</h2>
        <p>OBS 윈도우 캡쳐 · <b>Streamer Assist · 송출</b></p>
        <p>윈도우 일치 우선순위 · <b>제목이 일치하는 창 찾기</b></p>
      </div>
      <button type="button" className="secondary" disabled={!window.assist || pending}
        onClick={() => void (state.output?.open ? perform("focus") : perform("show", { kind: "standby" }))}>
        {state.output?.open ? "창 앞으로" : "대기 화면 열기"}</button>
    </div>
    {error && <p className="output-error" role="alert">{error}</p>}
    <CaptureSwitch state={state} />
    <p>Windows의 지원되는 캡처에서 설정·기록을 보는 창을 숨깁니다.</p>
    <div className="setting-row">
      <div><strong>대기 화면 전환</strong></div>
      <kbd>{standbyShortcut(state) ? "Ctrl+Shift+B" : "송출 창에서 Esc"}</kbd>
    </div>
    <div className="setting-row">
      <div><strong>시청자·당첨자 채팅</strong><p>가리면 모든 창에서 자동 읽기도 멈춥니다.</p></div>
      <div className="output-chat-actions">{shortcutAvailable && <kbd>Ctrl+Shift+H</kbd>}<ChatVisibilityButton labelled /></div>
    </div>
    <details className="output-key-help">
      <summary>송출 범위와 단축키</summary>
      <p>OBS에서 제목만 일치하도록 설정하면 송출 창을 닫아도 작업 창으로 전환되지 않습니다.</p>
      <p>선택한 도구만 표시합니다. 프로필·기록·개별 채팅·설정은 작업 창에 남습니다.</p>
      <p>단축키는 앱을 선택한 동안 작동합니다. 대기 중에도 추첨과 투표는 계속됩니다.</p>
      <p>화면 전체를 캡처하면 뒤에 있는 창이 보일 수 있습니다. 파일 선택 창과 다른 앱은 보호되지 않습니다.</p>
      <p>방송 프로그램의 오디오 설정에 따라 작업 창의 자동 읽기 소리가 나갈 수 있습니다.</p>
    </details>
  </section>;
}
