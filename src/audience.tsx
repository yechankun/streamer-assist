import { useTabState } from "./workspace-state";
import { useOutputRound } from "./output-target";
import {normalizeChoiceLabel,validChoiceLabel} from '../electron/choice-label.mjs';
import {donationCurrencies,donationAmountStep,validDonationAmount,defaultDonationPrice} from '../electron/donation-amount.mjs';
import { PollTimerInput, pollTimerSeconds } from "./poll-timer";
import { ToolSettings } from "./tool-setup";
import { LiveOptionsDialog } from "./live-options";
import { PollResultsButton, PollVisibilityOption } from "./poll-results";
import { RaffleTitle, RaffleRuleToggles, RafflePlatformToggles, RaffleTimerControl, type RaffleChanges, type RaffleTimerExpectation } from "./raffle-live-controls";
import { ChatSpeechToggle } from "./chat-speech-preference";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {keyboardFocusToken,canRestoreKeyboardFocus,type KeyboardFocusToken} from './keyboard-focus';
import { platformLabel, supportsDonation, type Platform } from "./platforms";
import { Icon, PlatformIcon } from "./icons";
import { HelpTip } from "./help-tip";
import { RaffleReel } from "./raffle-reel";
import { RaffleRoster } from "./raffle-roster";
import { raffleEntryState } from "../electron/raffle-entry-notice.mjs";
import { pollEntryState } from "../electron/poll-entry-state.mjs";
import { participantCount } from "./participant-count";
import appearance from "../resources/appearance.json";
import { RaffleWinner } from "./raffle-winner";
import { CharacterToggle } from "./winner-character";
import { useRoundActivityClock, useDrawAnimations } from "./activity";
import {roundNow} from './round-clock.mjs';
import { AnimatedNumber, changeScreen, PollPresentation } from "./presentation";
import type {
  AudiencePlatform,
  DonationPoll,
  RaffleState,
} from "./audience-types";
import type { RouletteItem } from "./roulette";
export const tools = [
  {
    id: "raffle",
    title: "시청자 추첨",
    icon: "viewers" as const,
  },
  {
    id: "poll",
    title: "숫자 투표",
    icon: "poll" as const,
  },
  {
    id: "donation",
    title: "도네 투표",
    icon: "donation" as const,
  },
  {
    id: "roulette",
    title: "룰렛",
    icon: "roulette" as const,
  },
];
type HomeProps = {
  onDemo: () => void;
  busy: boolean;
  onOpen: (id: string) => void;
  onSettings: () => void;
  recording: boolean;
  connected: boolean;
  title: string;
  elapsed: string;
  markers: { label: string; timecode: string; kind: string }[];
  activities: Record<string, { active: boolean; label: string }>;
  demo: boolean;
};
export function ToolsHome({
  onDemo,
  busy,
  onOpen,
  onSettings,
  connected,
  recording,
  title,
  elapsed,
  markers,
  activities,
  demo,
}: HomeProps) {
  const needsConnection = !recording && !connected && !demo;
  const highlights = markers.filter((marker) => marker.kind === "auto").length;
  return (
    <section
      className={"tools-home page-body screen-enter" + (needsConnection ? " disconnected-home" : "")}
      aria-label="방송 워크스페이스"
    >
      <header className="workspace-heading">
        <div>
          <h1>{recording ? "내 방송" : "방송 준비"}</h1>
        </div>
        {needsConnection && <button className="secondary home-demo-start" disabled={busy || !window.assist} onClick={onDemo}>
          <Icon name="play" size={15}/> 연결 없이 체험하기
        </button>}
        {demo && <button className="secondary home-demo-stop" disabled={busy} onClick={onDemo}>
          <Icon name="stop" size={15}/> 테스트 채팅 끄기
        </button>}
        {recording && <span className={"workspace-status" + (recording ? " recording" : "")}>
          <i className={recording ? "dot green" : "dot"} />
          {demo ? "테스트 모드" : "기록 중"}
        </span>}
      </header>
      <div className="workspace-grid">
        {recording ? <article className="workspace-session">
          <div className="workspace-session-heading">
            <span className="workspace-symbol">
              <Icon name="activity" size={22} />
            </span>
            <div>
              <span className="field-caption">내 방송 타임라인</span>
              <h2 title={title}>
                {title}
              </h2>
            </div>
          </div>
          <div className="workspace-clock">
            <span className="field-caption">
              기록 경과 시간
            </span>
            <time>{elapsed}</time>
          </div>
          <div className="workspace-metrics">
            <div>
              <span>기록한 순간</span>
              <strong>
                {markers.length}
                <small>개</small>
              </strong>
            </div>
            <div>
              <span>채팅 하이라이트</span>
              <strong>
                {highlights}
                <small>개</small>
              </strong>
            </div>
          </div>
          <div className="workspace-moments">
            <span className="field-caption">최근 기록</span>
            {markers.length ? (
              markers
                .slice(-2)
                .reverse()
                .map((marker, index) => (
                  <div className="workspace-moment" key={index}>
                    <time>{marker.timecode}</time>
                    <span title={marker.label}>{marker.label}</span>
                  </div>
                ))
            ) : (
              <p>기록을 시작하면 남긴 순간이 이곳에 쌓여요.</p>
            )}
          </div>
          <button
            className="workspace-timeline"
            onClick={() => onOpen("timeline")}
          >
            <Icon name="timeline" size={17} />
            타임라인 이어보기
            <Icon name="arrow" size={17} />
          </button>
        </article> : needsConnection ? <article className="workspace-session workspace-start workspace-connect">
          <div className="home-connect-body">
            <h2>방송 플랫폼</h2>
            <ul className="home-platforms" aria-label="지원 플랫폼">
              {(["chzzk", "youtube", "twitch"] as const).map(platform => <li key={platform}><PlatformIcon platform={platform} size={17}/>{platformLabel(platform)}</li>)}
            </ul>
            <button className="primary" onClick={onSettings}><Icon name="link" size={17}/>플랫폼 연결</button>
          </div>
          <button className="workspace-timeline" onClick={() => onOpen("timeline")}><Icon name="timeline" size={17}/>방송 타임라인<Icon name="arrow" size={17}/></button>
        </article> : <article className="workspace-session workspace-start">
          <span className="workspace-symbol"><Icon name="viewers" size={24}/></span>
          <h2>{demo ? "테스트 채널" : "연결된 방송"}</h2>
          <div className="workspace-start-actions">
            <button className="primary" onClick={() => onOpen("raffle")}>시청자 추첨 시작</button>
            <button className="secondary" onClick={() => onOpen("timeline")}>방송 타임라인</button>
          </div>
        </article>}
        <section className="workspace-tools" aria-label="시청자 참여 도구">
          <div className="workspace-tools-heading">
            <div>
              <h2>시청자 참여 도구</h2>
            </div>
          </div>
          <div className="tool-cards">
            {tools.map((tool) => (
              <button
                className="tool-card"
                key={tool.id}
                data-tool={tool.id}
                onClick={() => onOpen(tool.id)}
              >
                <span className="tool-symbol">
                  <Icon name={tool.icon} size={25} />
                </span>
                <div className="tool-copy">
                  <h2>{tool.title}</h2>
                </div>
                {activities[tool.id]?.active && <span
                  className={
                    "tool-state" +
                    (activities[tool.id]?.active ? " active" : "")
                  }
                >
                  {activities[tool.id]?.active && <i className="dot green" />}
                  {activities[tool.id].label}
                </span>}
                <span className="tool-card-arrow">
                  <Icon name="arrow" size={18} />
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
      {!needsConnection && <div className="workspace-bottom">
        <button className="text-button" onClick={onSettings}>
          <Icon name="link" size={15} /> 플랫폼 연결 관리{" "}
          <Icon name="arrow" size={14} />
        </button>
      </div>}
    </section>
  );
}

type ConnectionProps = {
  available: Platform[];
  livePlatforms: Partial<Record<Platform, boolean>>;
  connections: Record<Platform, string>;
  demo: boolean;
  onSettings: () => void;
};
function PlatformPicker({
  available,
  connections,
  livePlatforms,
  demo,
  onSettings,
  value,
  onChange,
  disabled = false,
}: ConnectionProps & {
  value: AudiencePlatform[];
  onChange: (value: AudiencePlatform[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="audience-platforms">
      <span className="field-caption">참여 플랫폼</span>
      <div className="platform-picker">
        {demo ? (
          <span className="tag">테스트 채팅</span>
        ) : (
          available.map((platform) => (
            <button
              type="button"
              key={platform}
              className={
                "audience-platform " +
                platform +
                (livePlatforms[platform] === true && value.includes(platform) ? " selected" : "")
              }
              aria-label={
                platformLabel(platform) + " 참여 플랫폼"
              }
              aria-pressed={livePlatforms[platform] === true && value.includes(platform)}
              disabled={disabled || livePlatforms[platform] !== true}
              title={livePlatforms[platform] === true ? connections[platform] : "방송이 켜져 있을 때 선택할 수 있습니다."}
              onClick={() =>
                onChange(
                  value.includes(platform)
                    ? value.filter((p) => p !== platform)
                    : [...value, platform],
                )
              }
            >
              <PlatformIcon platform={platform} size={18} />
              {platformLabel(platform)}
              {livePlatforms[platform] === true && value.includes(platform) && <Icon name="check" size={13} />}
            </button>
          ))
        )}
        {!demo && !available.length && (
          <button type="button" className="secondary" onClick={onSettings}>
            <Icon name="link" size={15} /> 플랫폼 연결
          </button>
        )}
      </div>
    </div>
  );
}
function useTargets(props: ConnectionProps, value: AudiencePlatform[]) {
  const selected: AudiencePlatform[] = props.demo
    ? ["demo"]
    : value.filter((p) => p !== "demo" && props.available.includes(p) && props.livePlatforms[p] === true);
  return {
    selected,
    ready:
      selected.length > 0 &&
      (props.demo ||
        selected.every(
          (p) => p !== "demo" && props.connections[p] === "연결됨",
        )),
  };
}
function targetSummary(selected: AudiencePlatform[], demo: boolean) {
  if (demo) return "테스트 채팅";
  if (!selected.length) return "플랫폼 선택 필요";
  return selected.map(p => p === "demo" ? "테스트 채팅" : platformLabel(p)).join(" · ");
}
async function invoke(action: string, payload: unknown = {}) {
  const reply = await window.assist?.call(action, payload);
  if (!reply?.ok)
    throw new Error(reply?.error || "데스크톱 앱에서 실행하세요.");
  return reply.data;
}
function useActions() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const locked = useRef(false);
  async function run(action: string, payload?: unknown) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await invoke(action, payload);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "실행하지 못했습니다.");
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}
function TimerInput({
  enabled,
  seconds,
  onEnabled,
  onSeconds,
  disabled = false,
}: {
  enabled: boolean;
  seconds: string;
  onEnabled: (value: boolean) => void;
  onSeconds: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="audience-timer">
      <label className="check-label">
        <input
          type="checkbox"
          checked={enabled}
          disabled={disabled}
          onChange={(e) => onEnabled(e.target.checked)}
        />{" "}
        자동 종료 타이머
      </label>
      {enabled && (
        <label className="timer-seconds">
          <input
            aria-label="자동 종료 시간"
            type="number"
            min={1}
            max={86400}
            value={seconds}
            disabled={disabled}
            onChange={(e) => onSeconds(e.target.value)}
          />
          <span>초</span>
        </label>
      )}
    </div>
  );
}
function timerValid(enabled: boolean, seconds: string) {
  return (
    !enabled ||
    (Number.isInteger(Number(seconds)) &&
      Number(seconds) >= 1 &&
      Number(seconds) <= 86400)
  );
}
function clock(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
const defaultRafflePlatforms: AudiencePlatform[] = ["chzzk", "youtube", "twitch"];
type RaffleFields = Omit<RaffleState["config"], "timerSeconds"> & {
  title: string; timerEnabled: boolean; seconds: string;
};
type NextRaffle = {
  replacing: { id: string; revision: number; closedAt?: number; drawId: string | null };
  fields: RaffleFields;
};
// Keep the tab's existing draft separate from a copy of the completed round.
function useRaffleField<K extends keyof RaffleFields>(
  key: K, initial: RaffleFields[K], next: NextRaffle | null,
  setNext: React.Dispatch<React.SetStateAction<NextRaffle | null>>,
) {
  const [value, setValue] = useTabState<RaffleFields[K]>("raffle." + key, initial);
  function update(value: RaffleFields[K]) {
    if (!next) setValue(value);
    else setNext(current => current && { ...current, fields: { ...current.fields, [key]: value } });
  }
  return [next ? next.fields[key] : value, update] as const;
}

export function RafflePage({
  active,
  raffle,
  fullscreen,
  nameSize = appearance.defaultRaffleNameSize,
  characterEnabled = false,
  viewerChatOpen = false,
  ...connection
}: ConnectionProps & { active: boolean; raffle: RaffleState | null; fullscreen?: boolean; nameSize?: number; characterEnabled?: boolean; viewerChatOpen?: boolean }) {
  const drawAnimations = useDrawAnimations();
  const [view, setView] = useTabState<"setup" | "stage">("raffle.view", "setup");
  useOutputRound(view === "stage" ? raffle?.id : undefined);
  const [shownRound, setShownRound] = useTabState("raffle.roundSource", "");
  const [next, setNext] = useTabState<NextRaffle | null>("raffle.next", null);
  const [title, setTitle] = useRaffleField("title", "", next, setNext),
    [entryMode, setEntryMode] = useRaffleField("entryMode", "any", next, setNext),
    [keyword, setKeyword] = useRaffleField("keyword", "!참여", next, setNext);
  const [subscribersOnly, setSubscribersOnly] = useRaffleField("subscribersOnly", false, next, setNext),
    [excludeWinners, setExcludeWinners] = useRaffleField("excludeWinners", true, next, setNext);
  const [platforms, setPlatforms] = useRaffleField("platforms", defaultRafflePlatforms, next, setNext);
  const [timerEnabled, setTimerEnabled] = useRaffleField("timerEnabled", false, next, setNext),
    [seconds, setSeconds] = useRaffleField("seconds", "60", next, setNext);
  const { selected, ready } = useTargets(connection, platforms);
  const { busy, error, setError, run } = useActions();
  const drawButton=useRef<HTMLButtonElement>(null),winnerCloseFocus=useRef<{token:KeyboardFocusToken;raffleId:string;drawId:string}|null>(null);
  const [rosterReady,setRosterReady]=useState<{id:string;revision:number}|null>(null);
  useLayoutEffect(()=>{
    const request=winnerCloseFocus.current;
    if(!request)return;
    if(!active||raffle?.id!==request.raffleId||raffle.latestDraw?.id!==request.drawId){winnerCloseFocus.current=null;return;}
    if(busy||raffle.winnerChat?.drawId===request.drawId)return;
    winnerCloseFocus.current=null;
    if(canRestoreKeyboardFocus(request.token,drawButton.current)){
      const target=drawButton.current?.disabled?drawButton.current.parentElement?.querySelector<HTMLButtonElement>('button:not(:disabled)'):drawButton.current;
      target?.focus();
    }
  },[active,busy,raffle?.id,raffle?.latestDraw?.id,raffle?.winnerChat?.drawId]);
  const pendingDraw = !!raffle?.latestDraw && roundNow(raffle.id) < raffle.latestDraw.endsAt;
  useLayoutEffect(() => {
    if (next && (raffle?.id !== next.replacing.id || raffle.active)) {
      setNext(null);
      setError("");
      setView(raffle ? "stage" : "setup");
    }
  }, [next?.replacing.id, raffle?.id, raffle?.active]);
  const now = useRoundActivityClock(raffle?.id,active && (!!raffle?.active || pendingDraw), pendingDraw ? raffle!.latestDraw!.endsAt : raffle?.active ? raffle.endsAt ?? undefined : undefined, pendingDraw);
  useEffect(() => {
    if (!raffle) {
      if (shownRound) { setShownRound(""); setError(""); setView("setup"); }
      return;
    }
    // Showing a shared round is separate from each tab's next-round draft.
    // Transfer the shown ID with cloned/moved tabs, preserving their view too.
    if (shownRound === raffle.id) return;
    setShownRound(raffle.id);
    const timer = setTimeout(() => { if (active) changeScreen(() => setView("stage")); else setView("stage"); }, 0);
    return () => clearTimeout(timer);
  }, [raffle?.id]);
  // A completed/instant redraw must not compare against the stopped clock's
  // previous sample and get stuck in the drawing state.
  const drawing = !!raffle?.latestDraw && pendingDraw && now < raffle.latestDraw.endsAt;
  const result = raffle?.latestDraw;
  // Excluding a winner updates the next pool as soon as the spin starts.
  // Keep the current spin's count visible until the winner is on screen.
  const drawPool = drawing ? result?.participantCount : raffle?.eligibleCount;
  const { notice: entryNotice, platforms: entryPlatforms } = raffleEntryState(raffle, connection.connections, connection.demo);
  const canStart =
    ready &&
    !drawing &&
    timerValid(timerEnabled, seconds) &&
    (entryMode === "any" || !!keyword.trim()) &&
    !busy;
  const frozen = !!raffle?.active;
  // Inline edits must not disable the next control while an input's blur is
  // being saved. Partial updates and atomic toggles merge in the main process.
  async function updateInline(action: string, payload: object) {
    setError("");
    try { await invoke(action, { id: raffle?.id, ...payload }); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : "모집 설정을 변경하지 못했습니다."); return false; }
  }
  const configure = (changes: RaffleChanges, timer?: RaffleTimerExpectation) => updateInline("raffle-configure", { changes, ...timer });
  const toggle = (field: "subscribersOnly" | "excludeWinners" | "platforms", platform?: AudiencePlatform) => updateInline("raffle-toggle", { field, platform,
    enabled:field==='platforms'?!raffle?.config.platforms.includes(platform!):!raffle?.config[field],
    ...(field==='platforms'?{visiblePlatforms:connection.demo?['demo']:connection.available}:{}) });
  const settingsSummary = [
    targetSummary(selected, connection.demo),
    subscribersOnly ? "구독자·멤버십" : "전체 시청자",
    excludeWinners ? "당첨자 제외" : "중복 당첨 허용",
    timerEnabled ? (timerValid(true, seconds) ? `${seconds}초 후 종료` : "타이머 확인 필요") : "타이머 꺼짐",
  ].join(" · ");
  function prepareNext(round: RaffleState) {
    const { timerSeconds, ...conditions } = round.config;
    changeScreen(() => {
      setError("");
      setNext({
        replacing: { id: round.id, revision: round.settingsRevision || 0, closedAt: round.closedAt, drawId: round.latestDraw?.id ?? null },
        fields: { ...conditions, title: round.title, timerEnabled: timerSeconds != null, seconds: String(timerSeconds ?? 60) },
      });
      setView("setup");
    });
  }
  async function start() {
    await run("raffle-start", {
      replacing: next?.replacing ?? null,
      title,
      entryMode,
      keyword,
      subscribersOnly,
      excludeWinners,
      platforms: selected,
      timerSeconds: timerEnabled ? Number(seconds) : null,
    });
  }
  async function reset() {
    if (!await run("raffle-reset", { id: raffle?.id })) return;
    setTitle(""); setEntryMode("any"); setKeyword("!참여");
    setSubscribersOnly(false); setExcludeWinners(true); setPlatforms(defaultRafflePlatforms);
    setTimerEnabled(false); setSeconds("60"); setView("setup");
  }
  return (
    <section
      hidden={!active}
      className="raffle-page page-body"
      aria-label="시청자 추첨"
    >
      {view === "setup" || !raffle ? (
        <div className="audience-setup tool-setup screen-enter">
          <section className="audience-editor tool-composer">
            <div className="tool-heading">
              <h1>{next ? "다음 모집 준비" : "시청자 추첨"}</h1>
              <HelpTip label="시청자 추첨 안내">같은 플랫폼 계정은 한 번만 참여합니다. 모집 중에도 추첨할 수 있고, 모집 종료 후에도 다시 뽑을 수 있습니다.</HelpTip>
              <CharacterToggle enabled={characterEnabled} disabled={busy} onChange={enabled => void run("raffle-character-set", { enabled })} />
            </div>
            <label>
              추첨 제목
              <input
                aria-label="추첨 제목"
                placeholder="예: 오늘 함께할 시청자를 뽑아요"
                maxLength={100}
                value={title}
                disabled={frozen}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div className="entry-method">
              <span className="field-caption">참여 방식</span>
              <div className="segmented-buttons">
                <button
                  type="button"
                  className={entryMode === "any" ? "selected" : ""}
                  disabled={frozen}
                  onClick={() => setEntryMode("any")}
                >
                  아무 채팅
                </button>
                <button
                  type="button"
                  className={entryMode === "keyword" ? "selected" : ""}
                  disabled={frozen}
                  onClick={() => setEntryMode("keyword")}
                >
                  참여 키워드
                </button>
              </div>
            </div>
            {entryMode === "keyword" && (
              <input
                aria-label="추첨 참여 키워드"
                maxLength={30}
                placeholder="예: !참여"
                value={keyword}
                disabled={frozen}
                onChange={(e) => setKeyword(e.target.value)}
              />
            )}
            <ToolSettings label="모집 설정" summary={settingsSummary}>
              <PlatformPicker
                {...connection}
                value={platforms}
                onChange={setPlatforms}
                disabled={frozen}
              />
              <div className="raffle-filters">
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={subscribersOnly}
                    disabled={frozen}
                    onChange={(e) => setSubscribersOnly(e.target.checked)}
                  />{" "}
                  구독자·멤버십만 참여
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={excludeWinners}
                    disabled={frozen}
                    onChange={(e) => setExcludeWinners(e.target.checked)}
                  />{" "}
                  이미 뽑힌 참여자 제외
                </label>
              </div>
              <TimerInput
                enabled={timerEnabled}
                seconds={seconds}
                onEnabled={setTimerEnabled}
                onSeconds={setSeconds}
                disabled={frozen}
              />
            </ToolSettings>
            <div className="audience-form-bottom">
              {next && <p className="audience-form-error">새 모집을 시작하면 이전 명단과 당첨 기록이 지워집니다.</p>}
              {(error || !ready || !timerValid(timerEnabled, seconds)) && <p role="status" className="audience-form-error">
                {error || (!ready ? "연결된 방송 채팅을 선택하세요." : "자동 종료 시간을 1초~24시간으로 설정하세요.")}
              </p>}
              <button
                className="primary"
                disabled={frozen ? busy : !canStart}
                onClick={() =>
                  frozen ? changeScreen(() => setView("stage")) : void start()
                }
              >
                <Icon name="play" size={17} />{" "}
                {frozen ? "모집 현황 보기" : next ? "새 모집 시작" : "참여자 모집 시작"}
              </button>
              {raffle && !frozen && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => changeScreen(() => { setNext(null); setError(""); setView("stage"); })}
                >
                  {next ? "취소하고 이전 모집으로" : "이전 모집 현황"}
                </button>
              )}
            </div>
          </section>
        </div>
      ) : (
        raffle && (
          <div
            className="raffle-stage screen-enter"
            data-draw-state={drawing ? "drawing" : result ? "revealed" : "idle"}
            aria-label="방송용 시청자 추첨"
          >
            <header className="raffle-stage-overview">
              <div className="stage-heading-main">
                <RaffleTitle title={raffle.title} disabled={drawing || busy} configure={configure}/>
                <div className="stage-phase">
                  <span className={raffle.active && !entryNotice ? "stage-status live" : "stage-status"}><i className="dot"/>{drawing ? "추첨 중" : !raffle.active ? "모집 종료" : entryNotice ?? "참여자 모집 중"}</span>
                  {raffle.active && !entryNotice && <div className="stage-participation raffle-guidance" data-open>
                    <span className="stage-participation-text"><span className="stage-entry-platforms" role="group" aria-label="참여 가능한 채팅 플랫폼">{entryPlatforms.map(platform => <span key={platform} data-platform={platform} role="img" aria-label={(platform === "demo" ? "테스트" : platformLabel(platform)) + " 채팅"} title={(platform === "demo" ? "테스트" : platformLabel(platform)) + " 채팅"}>{platform === "demo" ? <Icon name="viewers" size={16}/> : <PlatformIcon platform={platform} size={16}/>}</span>)}</span>{raffle.config.entryMode === "keyword" ? <>채팅 맨 앞에 <strong>{raffle.config.keyword}</strong> 입력</> : "채팅을 남기면 추첨에 참여됩니다."}</span>
                  </div>}
                </div>
              </div>
              <RaffleTimerControl raffle={raffle} now={now} disabled={drawing || busy} configure={configure}/>
            </header>
            <RaffleRuleToggles raffle={raffle} disabled={drawing || busy} configure={configure} toggle={toggle}/>
            <div className="raffle-roster-card">
            <div className="raffle-stage-heading">
              <div className="raffle-count-and-platforms">
              <div className="raffle-count" role="status" aria-label={"참여자 " + participantCount(raffle.candidateCount)}>
                <Icon name="viewers" size={22} /><span className="raffle-count-label">참여자</span><strong>{participantCount(raffle.candidateCount)}</strong>
                {drawPool != null && drawPool !== raffle.candidateCount && <span className="eligible-count">추첨 대상 {participantCount(drawPool)}</span>}
              </div>
              <RafflePlatformToggles raffle={raffle} available={connection.available} disabled={drawing||busy} demo={connection.demo} toggle={toggle}/>
              </div>
              <div className="raffle-stage-actions">
                <ChatSpeechToggle />
                <CharacterToggle enabled={characterEnabled} disabled={busy} onChange={enabled => void run("raffle-character-set", { enabled })} />
                <div className="raffle-name-size" role="group" aria-label="참여자 이름 크기">
                  <button type="button" className="icon-button" aria-label="참여자 이름 작게" title="이름 작게" disabled={busy} aria-disabled={nameSize <= appearance.raffleNameSizes[0]} onClick={() => {if(nameSize > appearance.raffleNameSizes[0])void updateInline("raffle-name-size-set", { delta: -appearance.raffleNameSizeStep });}}><Icon name="minimize" size={17} /></button>
                  <button type="button" className="icon-button raffle-name-size-reset" aria-label="참여자 이름 기본 크기로" title={`이름 크기 ${nameSize}px · 누르면 기본 크기`} disabled={busy} aria-disabled={nameSize === appearance.defaultRaffleNameSize} onClick={() => {if(nameSize!==appearance.defaultRaffleNameSize)void updateInline("raffle-name-size-set", { size: appearance.defaultRaffleNameSize });}}><span aria-hidden="true">가</span></button>
                  <button type="button" className="icon-button" aria-label="참여자 이름 크게" title="이름 크게" disabled={busy} aria-disabled={nameSize >= appearance.raffleNameSizes[appearance.raffleNameSizes.length - 1]} onClick={() => {if(nameSize < appearance.raffleNameSizes[appearance.raffleNameSizes.length - 1])void updateInline("raffle-name-size-set", { delta: appearance.raffleNameSizeStep });}}><Icon name="plus" size={17} /></button>
                </div>
                <button className="icon-button raffle-fullscreen" aria-label={fullscreen ? "추첨 전체화면 종료" : "추첨 전체화면"} title={fullscreen ? "전체화면 종료 (F11)" : "전체화면 (F11)"} aria-pressed={!!fullscreen}
                  onClick={() => { void window.assist?.windowControl("toggle-fullscreen").catch(() => setError("전체화면을 변경하지 못했습니다.")); }}><Icon name={fullscreen ? "fullscreenExit" : "fullscreen"} size={20} /></button>
              </div>
            </div>
            <div className="raffle-stage-main">
              <RaffleRoster key={raffle.id} raffle={raffle} active={active} drawing={drawing} nameSize={nameSize} onReady={setRosterReady} />
              {drawing && result && <section className="raffle-pick drawing" aria-label="추첨 중" aria-live="polite">
                <div className="raffle-slot"><RaffleReel key={result.id} draw={result} active={active} clockId={raffle.id} /></div>
              </section>}
            </div>
            </div>
            {(error || raffle.reason) && (
              <p className="stage-hint" role="status">
                {error || raffle.reason}
              </p>
            )}
            <div className="broadcast-controls">
              <div className="raffle-primary-controls">
              <button ref={drawButton} className="primary raffle-draw" disabled={busy || drawing || raffle.eligibleCount === 0 || rosterReady?.id!==raffle.id || rosterReady?.revision!==(raffle.eligibilityRevision||0)}
                onClick={() => void run("raffle-draw", { id: raffle.id, eligibilityRevision:raffle.eligibilityRevision||0, reducedMotion: !drawAnimations })}>
                <Icon name="sparkles" size={19} />{drawing ? "추첨 중…" : result ? "다시 추첨하기" : "추첨하기"}
              </button>
                {raffle.active ? (
                  <button
                    className="secondary"
                    disabled={busy}
                    aria-label="모집 종료" title="모집 종료" onClick={() => void run("raffle-stop", { id: raffle.id })}
                  >
                    <Icon name="stop" size={17} /> 모집 종료
                  </button>
                ) : (
                  <button
                    className="secondary"
                    aria-label="모집 재개" title="현재 명단으로 참여자를 계속 모집합니다"
                    disabled={drawing||busy}
                    onClick={() => void run("raffle-resume", { id: raffle.id })}
                  >
                    <Icon name="play" size={17} /> 모집 재개
                  </button>
                )}
              </div>
              <div className="raffle-secondary-controls">
                {!raffle.active && (
                  <button className="secondary" disabled={drawing || busy} title="같은 조건으로 다음 모집을 준비합니다" onClick={() => prepareNext(raffle)}>
                    <Icon name="plus" size={17} /> 다음 모집 준비
                  </button>
                )}
                <button className={raffle.active ? "secondary" : "icon-button"} disabled={busy}
                  aria-label={raffle.active ? "참여 안내 복사" : "모집 종료 안내 복사"}
                  title={raffle.active ? "참여 안내 복사" : "모집 종료 안내 복사"} onClick={() => void run("raffle-copy")}>
                  <Icon name="message" size={17}/>{raffle.active && <span className="raffle-copy-label">참여 안내 복사</span>}
                </button>
              </div>
              {!raffle.active && <button className="secondary raffle-reset" disabled={drawing || busy}
                title="참여자 명단과 당첨 기록을 비우고 새 추첨을 준비합니다"
                onClick={() => void reset()}><Icon name="refresh" size={17} /> 추첨 초기화</button>}
            </div>
          </div>
        )
      )}
      {result && raffle?.winnerChat?.drawId === result.id && !raffle.winnerChat.loading && !drawing && <RaffleWinner key={result.id} draw={result} chat={raffle.winnerChat} active={active && !viewerChatOpen} busy={busy} characterEnabled={characterEnabled} onCharacterChange={enabled => void run("raffle-character-set", { enabled })} onClose={() => {const token=keyboardFocusToken();winnerCloseFocus.current=token?{token,raffleId:raffle.id,drawId:result.id}:null;void run("raffle-winner-close", { id: result.id });}} />}
    </section>
  );
}
function decimalMicros(value: string) {
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  const micros = Number(
    BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0")),
  );
  return Number.isSafeInteger(micros) ? micros : NaN;
}
export function DonationPage({
  active,
  poll,
  canRoulette,
  onRoulette,
  ...connection
}: ConnectionProps & {
  active: boolean;
  poll: DonationPoll | null;
  canRoulette: boolean;
  onRoulette: (title: string, items: RouletteItem[]) => void;
}) {
  const [view, setView] = useTabState<"setup" | "stage">("donation.view", "setup");
  const [appliedPollSource,setAppliedPollSource]=useTabState("donation.pollSource","");
  const [liveOptions,setLiveOptions]=useState(false);
  const [question, setQuestion] = useTabState("donation.question", ""),
    [options, setOptions] = useTabState<{ id: number; text: string }[]>("donation.options", [{ id: 1, text: "" }, { id: 2, text: "" }]);
  const [prefix, setPrefix] = useTabState("donation.prefix", "!투표"),
    [currency, setCurrency] = useTabState("donation.currency", "KRW"),
    [price, setPrice] = useTabState("donation.price", "1000"),
    [plural, setPlural] = useTabState("donation.plural", false);
  const [currencyPrices,setCurrencyPrices]=useTabState<Record<string,string>>("donation.currencyPrices",{});
  const [timerEnabled, setTimerEnabled] = useTabState("donation.timerEnabled", false),
    [minutes, setMinutes] = useTabState("donation.timerMinutes", "1"),
    [seconds, setSeconds] = useTabState("donation.timerSeconds", "0"),
    [platforms, setPlatforms] = useTabState<AudiencePlatform[]>("donation.platforms", [
      "chzzk",
      "youtube",
    ]);
  const [startHidden, setStartHidden] = useTabState("donation.startHidden", false);
  const optionInputs = useRef<(HTMLInputElement | null)[]>([]),
    nextId = useRef(Math.max(99, ...options.map(option => option.id)) + 1);
  const { busy, error, setError, run } = useActions();
  const applicable = {
    ...connection,
    available: connection.available.filter(
      (p) => supportsDonation(p) && (p !== "chzzk" || currency === "KRW"),
    ),
  };
  const { selected, ready } = useTargets(applicable, platforms);
  const frozen = !!poll?.active;
  useEffect(() => {
    if (!poll) return;
    // Live settings belong to the shared round, not the pending form. Accept
    // the older id:revision marker when restoring a cloned/moved draft.
    const source=poll.id;if(source===appliedPollSource.split(":")[0])return;
    setAppliedPollSource(source);
    const timer = setTimeout(() => {if(active)changeScreen(() => setView("stage"));else setView("stage");}, 0);
    return () => clearTimeout(timer);
  }, [poll?.id]);
  const minimumMicros = decimalMicros(price);
  const timerSeconds = pollTimerSeconds(timerEnabled, minutes, seconds);
  const prefixValid =
    prefix.length <= 12 &&
    !/^\s/.test(prefix) &&
    !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(prefix);
  const complete = !!question.trim() && options.length >= 2 && options.every(o => validChoiceLabel(o.text));
  const duplicate = new Set(options.map(o => normalizeChoiceLabel(o.text))).size !== options.length;
  const priceValid = validDonationAmount(currency,minimumMicros);
  const valid = ready && complete && options.length <= 4 && !duplicate && prefixValid && priceValid && !Number.isNaN(timerSeconds);
  const startNotice = error || (complete && !frozen ? !ready ? "연결된 방송 채팅을 선택하세요."
    : duplicate ? "서로 다른 선택지를 입력하세요."
    : !priceValid ? "유효한 후원 금액을 입력하세요."
    : !prefixValid ? "참여 명령 접두어를 확인하세요."
    : Number.isNaN(timerSeconds) ? "자동 종료 시간을 확인하세요." : "" : "");
  const settingsSummary = [...(startHidden ? ["결과 가림"] : []), targetSummary(selected, connection.demo),
    priceValid ? `${Number(price).toLocaleString("ko-KR", { maximumFractionDigits: 6 })} ${currency}${plural ? "당 1표" : " 이상 · 1인 1표"}` : "금액 확인 필요",
    timerEnabled ? Number.isNaN(timerSeconds) ? "타이머 확인 필요" : `${timerSeconds}초 후 종료` : "타이머 꺼짐",
  ].join(" · ");
  function add() {
    if (options.length >= 4 || frozen) return;
    setOptions([...options, { id: nextId.current++, text: "" }]);
    setError("");
    requestAnimationFrame(() => optionInputs.current[options.length]?.focus());
  }
  function reset() {
    changeScreen(() => {
      setQuestion("");
      setOptions([{ id: nextId.current++, text: "" }, { id: nextId.current++, text: "" }]);
      setError("");
      setView("setup");
    });
  }
  async function start() {
    await run("donation-start", {
      question,
      options: options.map((o) => normalizeChoiceLabel(o.text)),
      platforms: selected,
      chatPrefix: prefix,
      currency,
      minimumMicros,
      plural,
      timerSeconds,
      resultsHidden: startHidden,
    });
  }
  return (
    <section hidden={!active} className="donation-page" aria-label="도네 투표">
      {view === "setup" || !poll ? (
        <div className="donation-setup tool-setup page-body screen-enter">
          <section className="audience-editor donation-editor tool-composer">
            <div className="tool-heading">
              <h1>도네 투표</h1>
            </div>
            <label>
              투표 질문
              <input
                aria-label="도네 투표 질문"
                placeholder="예: 다음 콘텐츠를 골라주세요"
                maxLength={100}
                value={question}
                disabled={frozen}
                onChange={(e) => setQuestion(e.target.value)}
              />
            </label>
            <div className="tool-options-field">
              <span className="field-caption">선택지</span>
              <ol className="donation-options tool-item-list">
                {options.map((option, index) => (
                  <li key={option.id}>
                    <div className="tool-option-field">
                      <span className="tool-option-number" title={prefix + (index + 1)}>{index + 1}</span>
                      <input
                        ref={element => { optionInputs.current[index] = element; }}
                        aria-label={"도네 선택지 " + (index + 1)}
                        placeholder={"선택지 " + (index + 1)}
                        value={option.text}
                        maxLength={50}
                        disabled={frozen}
                        onChange={(e) => {
                          setError("");
                          setOptions(
                            options.map((o) =>
                              o.id === option.id
                                ? { ...o, text: e.target.value }
                                : o,
                            ),
                          );
                        }}
                        onKeyDown={e => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                            e.preventDefault();
                            optionInputs.current[index + 1]?.focus();
                          }
                        }}
                      />
                    </div>
                    {options.length > 2 && <button
                      className="icon-button"
                      aria-label={"도네 선택지 " + (index + 1) + " 삭제"}
                      disabled={frozen}
                      onClick={() => {
                        setOptions(options.filter((o) => o.id !== option.id));
                        requestAnimationFrame(() => optionInputs.current[Math.min(index, options.length - 2)]?.focus());
                      }}
                    >
                      <Icon name="close" size={15} />
                    </button>}
                  </li>
                ))}
              </ol>
              {options.length < 4 &&
                <button
                  className="secondary tool-add-option"
                  aria-label="도네 선택지 추가"
                  disabled={frozen}
                  onClick={add}
                >
                  <Icon name="plus" size={16} /> 선택지 추가
                </button>}
            </div>
            <ToolSettings label="투표 설정" summary={settingsSummary} className="donation-config">
              <PlatformPicker
                {...applicable}
                value={platforms}
                onChange={setPlatforms}
                disabled={frozen}
              />
              <div className="donation-price-fields">
                <label>
                  투표 통화
                  <select
                    aria-label="도네 투표 통화"
                    value={currency}
                    disabled={frozen}
                    onChange={(e) => {
                      const next=e.target.value;
                      setCurrencyPrices({...currencyPrices,[currency]:price});
                      setCurrency(next);
                      setPrice(currencyPrices[next]??defaultDonationPrice(next));
                    }}
                  >
                    {donationCurrencies.map(
                      (c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  {plural ? "1표당 금액" : "최소 후원 금액"}
                  <input
                    aria-label="도네 투표 금액"
                    type="number"
                    min={donationAmountStep(currency)}
                    max="1000000000"
                    step={donationAmountStep(currency)}
                    aria-invalid={!priceValid}
                    value={price}
                    disabled={frozen}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                </label>
              </div>
              <div className="entry-method">
                <span className="field-caption">투표수 계산 <HelpTip label="도네 투표 집계 안내">1인 1표는 최소 금액 이상의 후원만 집계하며, 다시 후원하면 이 방식으로 받은 한 표만 이동합니다. 이전 금액 배수 표는 유지됩니다. 금액 배수는 후원 건마다 내림 계산하며 남은 금액을 이월하지 않습니다. 선택한 통화의 신규 후원 메시지만 집계합니다.</HelpTip></span>
                <div className="segmented-buttons">
                  <button
                    type="button"
                    className={!plural ? "selected" : ""}
                    aria-pressed={!plural}
                    disabled={frozen}
                    onClick={() => setPlural(false)}
                  >
                    1인 1표
                  </button>
                  <button
                    type="button"
                    className={plural ? "selected" : ""}
                    aria-pressed={plural}
                    disabled={frozen}
                    onClick={() => setPlural(true)}
                  >
                    금액 배수
                  </button>
                </div>
              </div>
              <label>
                참여 명령 접두어
                <input
                  aria-label="도네 투표 접두어"
                  value={prefix}
                  maxLength={12}
                  placeholder="예: !투표"
                  disabled={frozen}
                  onChange={(e) => setPrefix(e.target.value)}
                />
              </label>
              <PollTimerInput
                enabled={timerEnabled} minutes={minutes} seconds={seconds}
                onEnabled={setTimerEnabled} onMinutes={setMinutes} onSeconds={setSeconds}
                disabled={frozen || busy}
              />
              <PollVisibilityOption checked={startHidden} onChange={setStartHidden} disabled={frozen || busy} />
              <div className="tool-command-preview">{options.map((_, index) => prefix + (index + 1)).join(" · ")}</div>
            </ToolSettings>
            <div className="audience-form-bottom">
              {startNotice && <p className="audience-form-error" role="status">{startNotice}</p>}
              <button className="primary" disabled={frozen ? busy : !valid || busy}
                onClick={() => frozen ? changeScreen(() => setView("stage")) : void start()}>
                <Icon name="play" size={17} />{frozen ? "투표 현황 보기" : "도네 투표 시작"}
              </button>
              {poll && !frozen && <button className="secondary" onClick={() => changeScreen(() => setView("stage"))}>이전 투표 현황</button>}
              <PollResultsButton kind="donation" />
            </div>
          </section>
        </div>
      ) : (
        poll && (
          <>
            <PollPresentation
              poll={poll}
              counts={poll.counts}
              hasChatCommands={pollEntryState(poll, connection.connections, connection.demo).chat}
              hasNativeEntry={false}
              entryNotice={pollEntryState(poll, connection.connections, connection.demo).notice}
              sources={[...new Set([...(poll.dataPlatforms || []), ...poll.platforms])].map((p) =>
                p === "chzzk"
                  ? "치지직 치즈"
                  : p === "youtube"
                    ? "YouTube Super Chat"
                    : "테스트 후원",
              )}
              busy={busy}
              nativePending={false}
              canRoulette={
                canRoulette && !poll.active && poll.counts.some((c) => c > 0)
              }
              onCopy={() => void run("donation-copy")}
              onStop={() => void run("donation-stop", { id: poll.id })}
              onVisibilityChange={()=>void run('poll-results-visibility',{kind:'donation',id:poll.id,hidden:!poll.resultsHidden})}
              onSetup={() => poll.active?setLiveOptions(true):changeScreen(() => setView("setup"))}
              onNew={reset}
              onRoulette={() =>
                onRoulette(
                  poll.question,
                  poll.options.map((name, i) => ({
                    name,
                    weight: poll.counts[i],
                  })),
                )
              }
            />
            {(error || poll.reason) && (
              <p className="stage-hint" role="status">
                {error || poll.reason}
              </p>
            )}
          </>
        )
      )}
      {liveOptions&&poll&&<LiveOptionsDialog kind="donation" value={poll} available={connection.available} livePlatforms={connection.livePlatforms} onClose={()=>setLiveOptions(false)}/>}
    </section>
  );
}
