import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRoundActivityClock, usePageActive } from "./activity";
import { flushSync } from "react-dom";
import { Icon } from "./icons";
import { LiveStageTimer } from "./live-stage";
import { PollResultsButton } from "./poll-results";
import { useOutputRound } from "./output-target";
import { VoteFill } from "./vote-fill";

let screenTransition: ViewTransition | null = null;
export function cancelScreenTransition() {
  screenTransition?.skipTransition(); screenTransition = null;
}

export function changeScreen(update: () => void) {
  if (
    !document.startViewTransition ||
    document.querySelector("dialog[open]") ||
    document.visibilityState !== "visible"
  ) {
    update();
    return;
  }
  const transition = document.startViewTransition(() => flushSync(update));
  screenTransition = transition;
  const clear = () => { if (screenTransition === transition) screenTransition = null; };
  void transition.finished.then(clear, clear);
  void transition.ready.catch(() => {});
}
export function AnimatedNumber({
  value,
  suffix = "",
  animate = true,
}: {
  value: number;
  suffix?: string;
  animate?: boolean;
}) {
  const [display, setDisplay] = useState(value);
  const previous = useRef({ value, time: -Infinity });
  const active = usePageActive();
  useLayoutEffect(() => {
    const { value: from, time } = previous.current;
    const started = performance.now();
    if (from !== value) previous.current = { value, time: started };
    // During bursts show the latest tally immediately. A single vote needs
    // no in-between numbers, even on a 240 Hz monitor.
    if (!animate || !active || Math.abs(value - from) < 2 || started - time < 400) {
      setDisplay(value);
      return;
    }
    const tick = () => {
      const progress = Math.min(1, (performance.now() - started) / 400);
      const next = Math.round(from + (value - from) * (1 - (1 - progress) ** 3));
      setDisplay(next);
      if (next !== value) timer = window.setTimeout(tick, 40);
    };
    let timer = window.setTimeout(tick, 40);
    return () => window.clearTimeout(timer);
  }, [value, active, animate]);
  return (
    <span className="animated-number">
      {(animate && active ? display : value).toLocaleString()}
      {suffix}
    </span>
  );
}
type LivePoll = {
  id: string;
  question: string;
  options: string[];
  active: boolean;
  resultsHidden?: boolean;
  openedAt?: number;
  closedAt?: number;
  closeRequestedAt?:number;
  endsAt?: number | null;
  mode: string;
  votePolicy?:"first"|"latest";
  chatPrefix?: string;
  donation?:{currency:string;minimumMicros:number;plural:boolean};
  ignoredCurrency?:number;
  youtubeTallyUnavailable?:boolean;
  youtubeTallySource?:'legacy-stored';
};
export function PollPresentation({
  poll,
  counts,
  sources,
  hasChatCommands,
  hasNativeEntry,
  entryNotice,
  busy,
  nativePending,
  canRoulette,
  onCopy,
  onStop,
  onSetup,
  onNew,
  onRoulette,
  onVisibilityChange,
}: {
  poll: LivePoll;
  counts: number[] | null;
  sources: string[];
  hasChatCommands: boolean;
  hasNativeEntry: boolean;
  entryNotice: string | null;
  busy: boolean;
  nativePending: boolean;
  canRoulette: boolean;
  onCopy: () => void;
  onStop: () => void;
  onSetup: () => void;
  onNew: () => void;
  onRoulette: () => void;
  onVisibilityChange: () => void;
}) {
  const concealed = poll.resultsHidden === true;
  const published = useOutputRound(poll.id);
  const [previewId, setPreviewId] = useState<string | null>(null);
  // The local preview must never change shared visibility, permit a wheel
  // import, or survive a change of tab, audience selection or round.
  const canPreview = published && concealed && !poll.active && !nativePending && !!counts;
  const preview = canPreview && previewId === poll.id;
  useEffect(() => { if (!preview && previewId) setPreviewId(null); }, [preview, previewId]);
  const hidden = concealed && !preview;
  const closing=poll.active&&poll.mode==='native'&&Number.isFinite(poll.closeRequestedAt);
  const now = useRoundActivityClock(poll.id,poll.active, poll.active&&!closing ? poll.endsAt ?? undefined : undefined);
  const total = counts?.reduce((sum, count) => sum + count, 0) ?? 0;
  const ranked = !poll.active && !nativePending && !hidden && total > 0;
  const rows = poll.options.map((option, index) => ({ option, index, count: counts?.[index] ?? 0 }));
  if (ranked) rows.sort((a, b) => b.count - a.count);
  const donation = poll.donation;
  const amount = donation && (donation.minimumMicros / 1_000_000).toLocaleString("ko-KR", { maximumFractionDigits: 6 });
  const price = donation && (donation.currency === "KRW" ? amount + "원" : amount + " " + donation.currency);
  const showPercent = !hidden && !nativePending;
  return (
    <section
      className={
        "broadcast-poll page-body screen-enter" +
        (hidden ? " results-hidden" : "")
      }
      data-ended={!poll.active}
      aria-label="방송용 투표 현황"
    >
      <div className="broadcast-toolbar">
        <span className={poll.active && !entryNotice ? "stage-status live" : "stage-status"}>
          <i className="dot" />
          {preview ? "이 창에서만 보는 중" : poll.active ? closing?'종료 요청 중':entryNotice || "투표 중" : nativePending || hidden ? "투표 종료" : poll.youtubeTallySource==='legacy-stored'?"저장된 결과":"최종 결과"}
        </span>
        <div className="stage-sources">
          {sources.map((source) => (
            <span key={source}>{source}</span>
          ))}
        </div>
        <button className="text-button" aria-label="투표 설정" disabled={closing} onClick={onSetup}>
          <Icon name="settings" size={16} /> {poll.active?"실시간 설정":"투표 설정"}
        </button>
        <PollResultsButton kind={poll.mode === "donation" ? "donation" : "poll"} />
      </div>
      <div className="broadcast-title">
        <h2 title={poll.question}>{poll.question}</h2>
      </div>
      {poll.active && !entryNotice && <div className="stage-participation" data-open><Icon name="message" size={20}/><span className="stage-participation-text">
        {poll.mode==="donation"?<><strong>{poll.chatPrefix}1 ~ {poll.chatPrefix}{poll.options.length}</strong>을 후원 메시지에 입력{donation && <> · <strong>{price}{donation.plural ? "당 1표" : " 이상 · 1인 1표"}</strong></>}</>:
          hasNativeEntry?<>YouTube <strong>기본 투표</strong>에서 선택{hasChatCommands&&<> · 다른 플랫폼 채팅은 <strong>{poll.chatPrefix||""}1 ~ {poll.chatPrefix||""}{poll.options.length}</strong></>}</>:<>채팅에 <strong>{poll.chatPrefix||""}1 ~ {poll.chatPrefix||""}{poll.options.length}</strong> 입력</>}
      </span><div className="stage-rule-tags">{donation ? <>{!donation.plural&&<span title="추가 후원은 1인 1표 방식으로 받은 한 표만 옮깁니다. 이전 금액 배수 표는 유지됩니다.">1표만 선택 변경</span>}<span>익명 후원 제외</span>{!!poll.ignoredCurrency && <span>다른 통화 {poll.ignoredCurrency}건 제외</span>}</> : <>
        {hasNativeEntry && <span>{hasChatCommands ? "YouTube · " : "1인 1표 · "}선택 변경 불가</span>}
        {hasChatCommands && <span>{hasNativeEntry ? "채팅 · " : "1인 1표 · "}{poll.votePolicy==='latest'?'선택 변경 가능':'첫 선택 유지'}</span>}
      </>}</div></div>}
      {!poll.active && nativePending && <div className="stage-participation" data-open="false" role="status">
        <Icon name="timeline" size={17}/><span className="stage-participation-text">{poll.youtubeTallyUnavailable?'YouTube 최종 집계 확인 필요':'YouTube 최종 집계를 기다리고 있습니다.'}</span>
        {poll.youtubeTallyUnavailable&&<button type="button" className="text-button" disabled={busy} onClick={onStop}>다시 확인</button>}
      </div>}
      {!poll.active && donation && !!poll.ignoredCurrency && <small className="stage-hint">다른 통화 {poll.ignoredCurrency}건 제외</small>}
      <div className="broadcast-stats">
        <div>
          <span>{nativePending && counts ? "채팅 집계" : "총 투표수"}</span>
          <strong>
            {hidden ? (
              "비공개"
            ) : !counts ? "집계 대기" : (
              <>
                <AnimatedNumber key={poll.id+":"+nativePending} value={total} animate={poll.active} />
                <small>표</small>
              </>
            )}
          </strong>
        </div>
        <LiveStageTimer className="poll-elapsed" openedAt={poll.openedAt} closedAt={poll.closedAt} endsAt={closing?null:poll.endsAt} active={poll.active} now={now} remainingFirst/>
      </div>
      <div
        className="broadcast-rows"
        style={{ "--row-count": poll.options.length } as React.CSSProperties}
      >
        {rows.map(({ option, index, count }, position) => {
          const rank = ranked ? rows.findIndex(row => row.count === count) + 1 : 0;
          const tied = ranked && (rows[position - 1]?.count === count || rows[position + 1]?.count === count);
          const winner = rank === 1;
          const percent = total ? count / total * 100 : 0;
          return (
            <div
              className={"broadcast-row" + (winner ? " winner" : "")}
              key={poll.id+":"+option}
              style={{ "--row-index": position } as React.CSSProperties}
            >
              <div className="broadcast-option">
                {poll.active
                  ? <span className={hasChatCommands ? "poll-entry-command" : undefined}>{hasChatCommands ? (poll.chatPrefix ?? "") + (index + 1) : "OPTION " + (index + 1)}</span>
                  : ranked && <span className="poll-rank">{tied ? "공동 " : ""}{rank}위</span>}
                <h3 title={option}>{option}</h3>
              </div>
              <div
                className="broadcast-track"
                role={showPercent ? "meter" : undefined}
                aria-label={showPercent ? option + " 득표율" : undefined}
                aria-valuenow={showPercent ? Number(percent.toFixed(1)) : undefined}
                aria-valuemin={showPercent ? 0 : undefined}
                aria-valuemax={showPercent ? 100 : undefined}
              >
                {!nativePending && <VoteFill share={hidden ? null : percent / 100} />}
                <div className="broadcast-tally">
                  {hidden ? (
                    <span>—</span>
                  ) : !counts ? <span>집계 대기</span> : (
                    <>
                      <b>
                        <AnimatedNumber key={String(nativePending)} value={count} suffix="표" animate={poll.active} />
                      </b>
                      {showPercent && <span>{percent.toFixed(1)}%</span>}
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {nativePending && poll.active && (
        <p className="stage-hint">
          YouTube 기본 투표의 득표수를 기다리고 있습니다.
        </p>
      )}
      <div className="broadcast-controls">
        {poll.active && !entryNotice && <button className="secondary" disabled={busy} onClick={onCopy}>
          <Icon name="message" size={17} /> 참여 안내 복사
        </button>}
        <div className="poll-primary-controls">
        {poll.active ? (
          <button
            className="primary stage-primary"
            disabled={busy}
            onClick={onStop}
          >
            <Icon name="stop" size={18} /> 투표 종료
          </button>
        ) : !concealed && !nativePending && counts && total === 0 ? (
          <button className="primary stage-primary" onClick={onNew}>새 투표</button>
        ) : (
          <>
            {canPreview ? (
              <button type="button" className="primary stage-primary poll-local-preview"
                aria-pressed={preview} onClick={() => setPreviewId(preview ? null : poll.id)}>
                <Icon name={preview ? "eyeOff" : "eye"} size={18} />{preview ? "다시 가리기" : "여기서만 보기"}
              </button>
            ) : (
              <button
                className="primary stage-primary"
                disabled={concealed || !canRoulette || busy}
                onClick={onRoulette}
              >
                <Icon name="roulette" size={18} /> 결과로 룰렛
              </button>
            )}
            <button className="secondary" onClick={onNew}>
              새 투표
            </button>
          </>
        )}
        </div>
        <button
          className="text-button hide-results"
          aria-pressed={concealed}
          disabled={busy}
          onClick={onVisibilityChange}
        >
          <Icon name={concealed ? published ? "broadcast" : "eye" : "eyeOff"} size={17} />
          {concealed ? published ? "송출에 공개" : "결과 보기" : "결과 가리기"}
        </button>
      </div>
    </section>
  );
}
