import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { DrawAnimationsContext, usePageActive } from "./activity";
import { usePixelPoses, type PixelPoses } from "./pixel-poses";
import { participantCount } from "./participant-count";
import { ParticipantName } from "./participant-name";
import { PlatformBadge } from "./platform-badge";
import { RaffleReel } from "./raffle-reel";
import { Wheel } from "./roulette";
import { rouletteChance, wheelColors, wheelTextColor } from "./roulette-display";
import { syncRoundClocks } from "./round-clock.mjs";
import { WinnerCelebration } from "./winner-celebration";
import { WinnerCharacter } from "./winner-character";
import { VoteFill } from "./vote-fill";
import type { OutputFrame, OutputName, OutputPoll, OutputRaffle, OutputRoulette, OutputWinner } from "./output-types";
import "./style.css";
import "./audience.css";
import "./presentation.css";
import "./raffle-winner.css";
import "./output.css";

declare global {
  interface Window {
    output?: {
      subscribe: (callback: (frame: OutputFrame) => void) => () => void;
      names: (sequence: number, offset: number) => Promise<OutputName[]>;
    };
  }
}

function Timer({ seconds }: { seconds: number }) {
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return <time>{parts.map(part => String(part).padStart(2, "0")).join(":")}</time>;
}

// Keep the full question, answer or winner readable on resized capture sources.
function Fit({ text, className = "" }: { text: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = box.current!, content = node.firstElementChild as HTMLElement;
    function fit() {
      if (!node.clientWidth || !node.clientHeight) return;
      content.style.removeProperty("font-size");
      const fits = () => content.scrollWidth <= node.clientWidth + 1 && content.offsetHeight <= node.clientHeight + 1;
      if (fits()) return;
      let high = Math.ceil(parseFloat(getComputedStyle(content).fontSize)), low = 8;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        content.style.fontSize = mid + "px";
        if (fits()) low = mid; else high = mid - 1;
      }
      content.style.fontSize = low + "px";
    }
    const observer = new ResizeObserver(fit);
    observer.observe(node); fit();
    return () => observer.disconnect();
  }, [text]);
  return <span className={"screen-fit " + className} ref={box}><span dir="auto">{text}</span></span>;
}

// Original, grid-aligned intermission sprite. Only the tip of the tail moves.
const tailPoses: PixelPoses = [
  [0, 0], [4040, -5], [4180, -10], [4320, -15], [4480, -10], [4640, -5],
  [4800, 0], [4940, -5], [5080, -10], [5220, -15], [5480, -10], [5740, -5],
].map(([at, angle]) => [at, "rotate(" + angle + " 38 17)"] as const);
function RestingCat() {
  const tail = usePixelPoses(tailPoses, 6000, usePageActive());
  return <svg className="resting-cat" aria-hidden="true" viewBox="0 0 50 23" shapeRendering="crispEdges">
    <g ref={tail}>
      <path fill="#d57b44" d="M36 16h7v-2h2V9h1V7h3v1h1v7h-1v2h-2v2H36z" />
      <path fill="#ffbd7b" d="M38 16h5v-2h2V9h4v6h-2v1h-2v1h-7z" />
      <path fill="#ffe6c8" d="M45 10V9h1V7h3v1h1v3h-5z" />
      <path fill="#b35b36" d="M45 12h5v2h-5zm-3 4h2v3h-2z" />
    </g>
    <path fill="#cb7540" d="M11 18v-6h5V9h4V7h3V6h10v1h3v1h2v2h2v3h1v5h-1v2h-3v1H14v-3z" />
    <path fill="#ffb768" d="M13 17v-6h5V9h2V7h3V6h10v1h3v1h2v2h2v4h-1v2h-2v1h-3v1H14z" />
    <path fill="#e68b47" d="M23 6h3v4h-1v2h-1v-2h-1zm5 0h3v3h-1v1h-1V9h-1zm5 1h2v3h-1v1h-1z" />
    <path fill="#ffda9e" d="M21 7h2v1h-2zm5 0h2v1h-2zm5 0h2v1h-2z" />
    <path fill="#ffe6c8" d="M17 15h5v1h5v1h5v2h-2v2H18z" />
    <path fill="#ffb768" d="M3 9V3h2v1h2v2h2v1h6V6h2V4h2V3h1v8h1v6h-2v2H4v-2H2v-6h1z" />
    <path fill="#eca186" d="M4 5h1v1h1v1h1v1H4zm15 0v3h-3V7h1V6h1V5z" />
    <path fill="#ca6e35" d="M9 7h2v3H9zm4 0h2v2h-2zM2 12h2v1H2zm17 0h2v1h-2z" />
    <path fill="#fff0d8" d="M3 15h4v1h2v-1h1v-2h3v2h1v1h3v-1h3v3h-2v2H5v-1H3z" />
    <path fill="#3c2924" d="M5 13h1v1h3v1H6v-1H5zm9 1h3v-1h1v1h-1v1h-3zm-4 2h3v1h-1v1h-1v-1h-1z" />
    <path fill="#d28a5e" d="M3 19h5v2h7v-2h6v3H2v-2h1zm24 1h5v2h-6v-1h1z" />
    <path fill="#fff0d8" d="M2 20h1v-1h4v1h1v2H2zm13 0h1v-1h4v1h1v2h-6zm12 0h1v-1h3v1h1v2h-5z" />
  </svg>;
}

function Standby({ seconds }: { seconds?: number }) {
  const resting = seconds !== undefined && seconds > 0;
  return <section className="screen-rest" data-timed={resting}>
    <RestingCat />
    {resting && <Timer seconds={seconds} />}
    <h1>{resting ? "잠깐 쉬어 갈게요" : "잠시 후 만나요"}</h1>
  </section>;
}

type HeaderProps = {
  title: string; label: string; seconds?: number | null; platforms?: OutputName["platform"][];
  meta?: string; children?: ReactNode;
};

// Give the title and the actual entry instruction the two reading lines.
// A phase replaces the instruction once entries close.
function Header({ title, label, seconds, platforms, meta, children }: HeaderProps) {
  return <header className="screen-heading" aria-label={label}>
    <h1><Fit text={title} /></h1>
    {seconds != null && <div className="screen-timer"><Timer seconds={seconds} /></div>}
    <div className="screen-instructions">
      {!!platforms?.length && <span className="screen-platforms">{platforms.map(platform => <PlatformBadge key={platform} platform={platform} />)}</span>}
      {children || <span className="screen-label">{label}</span>}
    </div>
    {meta && <div className="screen-meta">{meta}</div>}
  </header>;
}
function PublicPoll({ frame }: { frame: OutputPoll }) {
  const { phase, counts, title, options, price, native, prefix, hidden } = frame;
  const active = phase === "open" || (phase === "closing" && prefix !== null);
  const total = counts?.reduce((sum, n) => sum + n, 0) ?? 0;
  const ranked = phase === "closed" && !!counts && total > 0;
  const command = active ? prefix ?? "" : "";
  // Leave enough room for the complete copyable command, including Korean
  // prefixes. Fit measures the final glyphs at the actual capture width.
  const cells = [...command].reduce((n, c) => n + (c.charCodeAt(0) < 128 ? .63 : 1), .85);
  const tiedRanks = ranked && new Set(counts).size !== options.length;
  const rows = options.map((name, index) => ({ name, index, votes: counts?.[index] ?? 0 }));
  if (ranked) rows.sort((a, b) => b.votes - a.votes);
  const label = phase === "pending" ? (frame.unavailable ? "최종 집계 대기" : "최종 집계 중")
    : phase === "closing" ? "마감 중" : phase === "closed" ? (hidden ? "투표 종료" : frame.stored ? "투표 결과" : "최종 결과")
    : phase === "paused" ? "투표 대기" : frame.kind === "donation" ? "후원 투표 중" : "투표 중";
  const priceText = price && price.amount.toLocaleString("ko-KR", { maximumFractionDigits: 6 }) + (price.currency === "KRW" ? "원" : " " + price.currency);
  return <section className="screen-round screen-poll" data-count={options.length} data-ranked={ranked}>
    <Header title={title} label={label} seconds={frame.seconds} platforms={frame.platforms}
      meta={hidden ? "결과 비공개" : counts ? "총 " + total.toLocaleString() + "표" : undefined}>
      {active && <>
        {phase === "closing" && <span>{label}</span>}
        {native && <span>YouTube 기본 투표</span>}
        {prefix !== null && <span>{price ? "후원 메시지" : native ? "다른 채팅" : "채팅"}에 {command.length > 4
          ? "아래 명령어 입력"
          : <><b>{command}1</b> ~ <b>{command}{options.length}</b>{command ? " 입력" : "만 입력"}</>}</span>}
        {price && <span>{priceText}{price.plural ? "당 1표" : " 이상 · 1인 1표"} · 익명 제외</span>}
      </>}
    </Header>
    <div className="screen-answers" style={{ "--command-width": (ranked ? tiedRanks ? 4 : 2 : Math.max(1.2, cells)) + "em" } as CSSProperties}>
      {rows.map(({ name, index, votes }) => {
        const share = total ? votes / total : 0;
        const rank = ranked ? rows.findIndex(row => row.votes === votes) + 1 : 0;
        const tied = ranked && rows.filter(row => row.votes === votes).length > 1;
        return <div className="screen-answer" key={index} data-winner={rank === 1}>
          <div className="screen-command">
            <Fit text={ranked ? (tied ? "공동 " : "") + rank + "위" : command + (index + 1)} />
          </div>
          <Fit className="screen-answer-name" text={name} />
          {counts && <>
            <div className="screen-votes"><span>{votes.toLocaleString()}표</span><strong>{total ? rouletteChance(votes, total) : "0%"}</strong></div>
            <div className="screen-track"><VoteFill share={share} output /></div>
          </>}
        </div>;
      })}
    </div>
  </section>;
}

function PublicRoster({ frame, sequence }: { frame: OutputRaffle; sequence: number }) {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ start: number; names: OutputName[] }>({ start: 0, names: [] });
  const loaded = useRef<{ start: number; revision: number; names: OutputName[] } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const next = useRef(0);
  const count = frame.count;
  const start = offset < count ? offset : 0;
  const limit = Math.min(120, count - start);
  useEffect(() => {
    let cancelled = false;
    if (!limit) { loaded.current = null; setPage({ start: 0, names: [] }); return; }
    const previous = loaded.current;
    const prefix = previous?.start === start && previous.revision === frame.revision
      ? previous.names.slice(0, limit) : [];
    // A growing round cannot change the beginning of the page. An edit,
    // filter change or new output source invalidates that prefix.
    void window.output?.names(sequence, start + prefix.length).then(rows => {
      if (cancelled) return;
      const names = prefix.concat(rows.slice(0, limit - prefix.length));
      loaded.current = { start, revision: frame.revision, names };
      setPage({ start, names });
    }).catch(() => { if (!cancelled) setPage({ start: 0, names: [] }); });
    return () => { cancelled = true; };
  }, [sequence, start, limit, frame.revision]);
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    let width = -1, height = -1;
    function measure() {
      const rect = node!.getBoundingClientRect();
      if (width === rect.width && height === rect.height) return;
      width = rect.width;
      height = rect.height;
      const items = [...node!.children] as HTMLElement[];
      // One layout pass even when a resize reveals a whole new page.
      for (const row of items) row.hidden = false;
      const last = rect.bottom;
      const firstOverflow = items.findIndex(row => row.getBoundingClientRect().bottom > last + .5);
      const visible = firstOverflow === -1 ? items.length : firstOverflow;
      for (let i = visible; i < items.length; i++) items[i].hidden = true;
      next.current = page.start + visible;
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [page, frame.size]);
  const latestCount = useRef(count);
  latestCount.current = count;
  useEffect(() => {
    if (!count) return;
    const timer = setInterval(() => {
      setOffset(next.current >= latestCount.current ? 0 : next.current);
    }, 6000);
    return () => clearInterval(timer);
  }, [!!count]);
  const entries = useMemo(() => page.names.map((name, i) =>
    <li key={page.start + i}><ParticipantName participant={name} /></li>), [page]);
  if (!count) return <div className="screen-waiting"><RestingCat /></div>;
  return <ul ref={list} className="screen-roster" aria-label="참여자" style={{ "--roster-size": frame.size / 12.8 + "vw" } as CSSProperties}>
    {entries}
  </ul>;
}

function PublicRaffle({ frame, sequence }: { frame: OutputRaffle; sequence: number }) {
  const active = frame.phase === "open";
  return <section className="screen-round screen-raffle">
    <Header title={frame.title} label={active ? "참여자 모집 중" : frame.phase === "closed" ? "모집 종료" : "모집 대기"}
      seconds={frame.seconds} platforms={frame.platforms}
      meta={"참여자 " + participantCount(frame.count)}>
      {active && <>
        <span>{frame.keyword ? <>채팅 맨 앞에 <b>{frame.keyword}</b> 입력</> : "채팅으로 참여하세요"}</span>
        {frame.subscribersOnly && <span>구독자·멤버만 참여</span>}
      </>}
    </Header>
    <PublicRoster key={sequence + ":" + frame.eligibilityRevision} frame={frame} sequence={sequence} />
  </section>;
}

function PublicWinner({ frame }: { frame: OutputWinner }) {
  return <DrawAnimationsContext.Provider value={frame.animations}>
    <section className="screen-winner">
      <WinnerCelebration id={frame.turn} enabled />
      {frame.character && <WinnerCharacter seed={frame.turn} active messageCount={0} />}
      <h1><PlatformBadge platform={frame.winner.platform} /><Fit text={frame.winner.name} /></h1>
      <div className="screen-congrats">당첨을 축하합니다!</div>
    </section>
  </DrawAnimationsContext.Provider>;
}

function PublicWheel({ frame }: { frame: OutputRoulette }) {
  const { running, winner, items } = frame;
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  return <section className="screen-round screen-wheel">
    <div className="roulette-wheel-space">
      <Wheel items={items} rotation={frame.rotation} spinning={running} winner={winner}
        durationMs={frame.duration} elapsedMs={frame.elapsed} fromRotation={frame.from} />
    </div>
    <div className="screen-wheel-copy">
      {(running || winner !== null) && <span className="screen-wheel-state">{running ? "룰렛 회전 중" : "당첨 결과"}</span>}
      <h1><Fit text={winner !== null ? items[winner].name : frame.title || "룰렛"} /></h1>
      <ol className="screen-legend">
        {items.map((item, index) => <li key={index} data-winner={winner === index} data-excluded={!item.weight}>
          <i style={{ backgroundColor: wheelColors[item.colorSlot], color: wheelTextColor(wheelColors[item.colorSlot]) }}>{index + 1}</i>
          <Fit text={item.name} />
          <b>{rouletteChance(item.weight, total)}</b>
        </li>)}
      </ol>
    </div>
  </section>;
}

function display(frame: OutputFrame): ReactNode {
  switch (frame.kind) {
    case "standby": return <Standby />;
    case "break": return <Standby seconds={frame.seconds} />;
    case "poll": case "donation": return <PublicPoll frame={frame} />;
    case "raffle": return <PublicRaffle frame={frame} sequence={frame.sequence} />;
    case "roulette": return <PublicWheel frame={frame} />;
    case "drawing": return <section className="screen-round screen-drawing">
      <Header title={frame.title} label="추첨 중" />
      <div className="screen-drum"><RaffleReel key={frame.turn} active playback={frame}
        draw={{ id: frame.turn, startedAt: 0, endsAt: frame.duration, participantCount: frame.total }} /></div>
    </section>;
    case "winner": return <PublicWinner key={frame.turn} frame={frame} />;
  }
}

function Output() {
  const [frame, setFrame] = useState<OutputFrame>({ kind: "standby", sequence: 0 });
  useEffect(() => window.output?.subscribe(next => {
    if (next.kind === "drawing") syncRoundClocks([{ id: next.turn, openedAt: 0, time: next.elapsed }]);
    setFrame(next);
  }), []);
  return <div className="audience-screen" data-screen={frame.kind} key={frame.sequence}>{display(frame)}</div>;
}

createRoot(document.getElementById("output")!).render(<Output />);
