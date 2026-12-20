import { useEffect, useId, useRef, useState } from "react";
import { sessionTimeLabel } from "../electron/session-label.mjs";
import type { AiSessionSelection } from "./ai-types";
import type { TimelineSession } from "./timeline-types";
import { Icon } from "./icons";

type Filters = { platform: string; dateFrom: string; dateTo: string; from: string; to: string };

export function AiScopeDialog({ sessions, currentId, selection, filters, running, onClose, onApply }: {
  sessions: TimelineSession[];
  currentId?: string;
  selection: AiSessionSelection;
  filters: Filters;
  running: boolean;
  onClose: () => void;
  onApply: (selection: AiSessionSelection, filters: Filters) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const timeControls = useId();
  const [draft, setDraft] = useState(filters);
  // Only the explicit all-broadcasts option follows newly added recordings.
  const [picked, setPicked] = useState<Set<string> | null>(() =>
    selection === "all" ? null : new Set(selection === "session" ? currentId ? [currentId] : [] : selection));
  const [expanded, setExpanded] = useState(!!(filters.dateFrom || filters.dateTo || filters.from || filters.to));
  const ids = sessions.filter(row => !picked || picked.has(row.id)).map(row => row.id);
  const all = ids.length > 0 && ids.length === sessions.length;
  function toggle(id: string) {
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }
  function apply() {
    if (!ids.length || running) return;
    const follow = selection === "session" && ids.length === 1 && ids[0] === currentId;
    onApply(!picked ? "all" : follow ? "session" : ids, draft);
  }
  useEffect(() => {
    const node = dialog.current;
    if (!node || node.open) return;
    node.showModal();
    node.querySelector('.ai-broadcast-list [aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }, []);
  return <dialog ref={dialog} className="panel ai-scope-dialog" aria-label="AI 분석 범위 설정" onCancel={onClose}>
    <div className="panel-heading">
      <h2>분석할 방송</h2>
      <button className="text-button" aria-label="AI 분석 범위 닫기" onClick={onClose}>닫기</button>
    </div>
    <div className="ai-broadcast-picker" role="group" aria-label="AI 분석 기록 범위">
      <button className="ai-broadcast-all" role="checkbox" aria-label="방송 전체 선택"
        aria-checked={all ? true : ids.length ? "mixed" : false} disabled={running || !sessions.length}
        onClick={() => setPicked(all ? new Set() : null)}>
        <span className="ai-broadcast-check">{all ? <Icon name="check" size={13} /> : <i />}</span>
        <span>전체 선택</span>
        <span className="ai-broadcast-count">{ids.length.toLocaleString()} / {sessions.length.toLocaleString()}개</span>
      </button>
      <div className="ai-broadcast-list">
        {sessions.map(row => {
          const date = sessionTimeLabel(row);
          return <button key={row.id} role="checkbox" aria-checked={!picked || picked.has(row.id)}
            disabled={running} onClick={() => toggle(row.id)} title={row.title + " · " + date}>
            <span className="ai-broadcast-check"><Icon name="check" size={13} /></span>
            <span className="ai-broadcast-title">{row.title || "방송 기록"}</span>
            <time dateTime={new Date(row.startedAt).toISOString()}>{date}</time>
          </button>;
        })}
        {!sessions.length && <p>선택할 방송 기록이 없습니다.</p>}
      </div>
    </div>
    <div className="ai-scope-options">
      <select aria-label="AI 분석 플랫폼" value={draft.platform} onChange={e => setDraft({ ...draft, platform: e.target.value })} disabled={running}>
        <option value="">전체 플랫폼</option><option value="chzzk">치지직</option><option value="youtube">YouTube</option>
        <option value="twitch">Twitch</option><option value="demo">테스트</option>
      </select>
      <button className="text-button" aria-expanded={expanded} aria-controls={timeControls}
        onClick={() => setExpanded(!expanded)}>
        날짜·시간{!expanded && (draft.dateFrom || draft.dateTo || draft.from || draft.to) ? " 적용 중" : ""}
        <Icon name="chevronDown" size={15} />
      </button>
    </div>
    <div className="ai-scope-grid" id={timeControls} hidden={!expanded}>
      <label>시작 일자<input aria-label="AI 분석 시작 일자" type="date" value={draft.dateFrom} onChange={e => setDraft({ ...draft, dateFrom: e.target.value })} disabled={running} /></label>
      <label>종료 일자<input aria-label="AI 분석 종료 일자" type="date" value={draft.dateTo} onChange={e => setDraft({ ...draft, dateTo: e.target.value })} disabled={running} /></label>
      <label>시작 시점 · 분<input aria-label="AI 분석 시작 시점" type="number" min="0" step="any" max="10080" value={draft.from} placeholder="처음" disabled={running} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label>
      <label>종료 시점 · 분<input aria-label="AI 분석 종료 시점" type="number" min="0" step="any" max="10080" value={draft.to} placeholder="끝" disabled={running} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label>
    </div>
    <button className="primary" disabled={!ids.length || running} onClick={apply}>범위 적용</button>
  </dialog>;
}
