import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import "./poll-results.css";

export function PollVisibilityOption({ checked, disabled, onChange, native = false }: {
  checked: boolean; disabled: boolean; onChange: (checked: boolean) => void; native?: boolean;
}) {
  return <div className="poll-start-visibility">
    <label className="check-label">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
      처음부터 결과 가리기
    </label>
    {checked && native && <small>앱에서만 가립니다. YouTube 자체 투표 화면에는 적용되지 않습니다.</small>}
  </div>;
}

type Result = {
  id: string; question: string; options: string[]; counts: number[]; mode: string;
  platforms?: string[]; dataPlatforms?: string[]; youtubeCounts?: number[] | null;
  youtubeTallyFinal?: boolean; youtubeTallyUnavailable?:boolean; openedAt?: number; closedAt?: number; resultsHidden?:boolean;
  youtubeTallySource?:'legacy-stored';
};
type Page = { total: number; items: Result[] };
function time(result: Result) {
  const value = result.closedAt ?? result.openedAt;
  return Number.isFinite(value) ? new Date(value!).toLocaleString("ko-KR") : "시간 미상";
}
export function PollResultsButton({ kind }: { kind: "poll" | "donation" }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="text-button poll-results-trigger" aria-label={(kind === "poll" ? "숫자 투표" : "도네 투표") + " 지난 결과"}
      onClick={() => setOpen(true)}><Icon name="timeline" size={16} />지난 결과</button>
    {open && createPortal(<PollResultsDialog kind={kind} onClose={() => setOpen(false)} />, document.body)}
  </>;
}
function ResultDetail({ result, checkingFinal, onRefresh }: {
  result: Result; checkingFinal: boolean; onRefresh: () => void;
}) {
  // The parent keys this view by round and saved visibility. Refreshing counts
  // preserves a preview, but switching rounds or closing the dialog discards it.
  const privateResult = result.resultsHidden === true;
  const [hidden, setHidden] = useState(privateResult);
  const native = result.mode === "native";
  const waiting = native && (result.youtubeCounts == null || !result.youtubeTallyFinal);
  const hasChat = result.platforms?.some(platform => platform !== "youtube") ||
    result.dataPlatforms?.some(platform => platform !== "youtube");
  const counts = hidden || (waiting && !hasChat) ? null : result.counts.map((count, i) =>
    (native && !hasChat ? 0 : count) + (!waiting && native ? result.youtubeCounts?.[i] || 0 : 0));
  const total = counts?.reduce((sum, count) => sum + count, 0);
  const status = waiting ? (result.youtubeTallyUnavailable ? "YouTube 최종 집계 확인 필요" : "YouTube 최종 집계 대기")
    : result.youtubeTallySource === "legacy-stored" ? "저장된 결과" : "최종 결과";
  const action = privateResult ? (hidden ? "여기서만 보기" : "다시 가리기")
    : hidden ? "여기서 보기" : "여기서 가리기";
  return <section className="poll-result-detail" aria-label="선택한 투표 결과">
    <div className="poll-result-controls">
      <span className="field-caption" role="status">
        {hidden ? privateResult ? "결과 가림" : "이 창에서만 가림" : status}
        {privateResult && !hidden && <strong>이 창에서만 보는 중</strong>}
      </span>
      {waiting && result.youtubeTallyUnavailable && <button type="button" className="text-button"
        disabled={checkingFinal} onClick={onRefresh}>다시 확인</button>}
      <button type="button" className="secondary poll-result-preview" aria-pressed={hidden}
        title="이 창에서만 결과를 확인합니다. 저장된 결과는 유지됩니다."
        onClick={() => setHidden(value => !value)}>
        <Icon name={hidden ? "eye" : "eyeOff"} size={16} />{action}
      </button>
    </div>
    <h3>{result.question}</h3><time>{time(result)}</time>
    <ol>{result.options.map((option, i) => <li key={i}>
      <span>{option}</span><strong>{counts ? counts[i] + "표" : "—"}</strong>
      {!waiting && counts && <div className="poll-result-track"><i style={{ width: (total ? counts[i] / total * 100 : 0) + "%" }} /></div>}
    </li>)}</ol>
    <p className="poll-result-total">{waiting ? "채팅 집계" : "총 투표수"}
      <strong>{hidden ? "비공개" : total === undefined ? "집계 대기" : total + "표"}</strong>
    </p>
  </section>;
}
function PollResultsDialog({ kind, onClose }: { kind: "poll" | "donation"; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useId();
  const [page, setPage] = useState<Page>({ total: 0, items: [] });
  const [selected, setSelected] = useState<string | null>(null), [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [checkingFinal,setCheckingFinal]=useState(false);
  const limit = 20;
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => { dialog.current?.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    let active = true, pending = false;
    setLoading(true);
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const reply = await window.assist?.call("poll-results", { kind, offset, limit });
        if (!reply?.ok) throw Error(reply?.error || "결과를 불러오지 못했습니다.");
        if (active) {
          const next = reply.data as Page;
          setPage(next); setError("");
          setSelected(id => next.items.some(row => row.id === id) ? id : next.items[0]?.id ?? null);
        }
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "결과를 불러오지 못했습니다."); }
      finally { pending = false; if (active) setLoading(false); }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [kind, offset]);
  const result = page.items.find(row => row.id === selected);
  const refreshFinal=async()=>{
    if(!result)return;setCheckingFinal(true);setError('');
    try{
      const reply=await window.assist?.call('poll-final-refresh',{id:result.id});if(!reply?.ok)throw Error(reply?.error||'집계를 확인하지 못했습니다.');
      const updated=reply.data as Result|undefined;
      if(updated)setPage(page=>({...page,items:page.items.map(row=>row.id===updated.id?updated:row)}));
    }catch(cause){setError(cause instanceof Error?cause.message:'집계를 확인하지 못했습니다.');}finally{setCheckingFinal(false);}
  };
  return <dialog ref={dialog} className="poll-results-dialog" aria-labelledby={heading} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2 id={heading}>{kind === "poll" ? "숫자 투표" : "도네 투표"} 지난 결과</h2>
      <button type="button" className="secondary" onClick={onClose} aria-label="지난 투표 결과 닫기"><Icon name="close" size={16} />닫기</button></header>
    {error && <p className="poll-results-error" role="alert">{error}</p>}
    {loading && !page.items.length ? <p className="poll-results-empty" role="status">결과를 불러오는 중입니다.</p> : !page.items.length ?
      <p className="poll-results-empty">완료된 투표가 없습니다.</p> : <div className="poll-results-body">
        {page.total > 1 && <nav aria-label="완료된 투표 목록">{page.items.map(row => <button type="button" key={row.id} aria-pressed={row.id === selected}
          onClick={() => setSelected(row.id)}><strong>{row.question}</strong><time>{time(row)}</time></button>)}</nav>}
        {result && <ResultDetail key={[kind, offset, result.id, result.resultsHidden === true].join(":")}
          result={result} checkingFinal={checkingFinal} onRefresh={() => void refreshFinal()} />}
      </div>}
    {page.total > limit && <footer><button type="button" className="secondary" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>이전</button>
      <span>{Math.floor(offset / limit) + 1} / {Math.ceil(page.total / limit)}</span>
      <button type="button" className="secondary" disabled={loading || offset + limit >= page.total} onClick={() => setOffset(offset + limit)}>다음</button></footer>}
  </dialog>;
}
