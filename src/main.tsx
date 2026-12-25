import React, { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { Workspace, type WorkspacePageProps } from "./workspace";
import { BroadcastAvatar } from "./broadcast-profile";
import { useTabState } from "./workspace-state";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./presentation.css";
import "./audience.css";
import "./privacy.css";
import { InformationSettings } from "./privacy";
import { ChatVisibilitySetting } from "./chat-visibility";
import { ToolsHome, RafflePage, DonationPage } from "./audience";
import { ConnectPlatformButton } from "./tool-setup";
import type { AudienceState } from "./audience-types";
import { PollPresentation, changeScreen } from "./presentation";
import { RoulettePage, type RouletteImport, type RouletteImportOption } from "./roulette";
import {normalizeChoiceLabel,validChoiceLabel} from '../electron/choice-label.mjs';
import {sessionLabel} from '../electron/session-label.mjs';
import {keyboardFocusToken} from './keyboard-focus';
import { Icon, PlatformIcon } from "./icons";
import { shortcutFromKey, formatShortcut } from "./shortcut";
import { platforms, platformLabel, type Platform, type ParticipationPlatform } from "./platforms";
import { TwitchSettings } from "./twitch-settings";
import { YoutubeConsentDialog } from "./youtube-consent";
const TimelineWorkspace = lazy(() => import("./timeline").then(module => ({default: module.TimelineWorkspace})));
const AiSettings = lazy(() => import("./ai-settings").then(module => ({default: module.AiSettings})));
import { HelpTip } from "./help-tip";
import { LiveOptionsDialog } from "./live-options";
import { PollResultsButton, PollVisibilityOption } from "./poll-results";
import { pollEntryState } from "../electron/poll-entry-state.mjs";
import appearance from "../resources/appearance.json";
import { TextSizeControl } from "./text-size-control";
import { PollTimerInput, pollTimerSeconds } from "./poll-timer";
import "./text-size.css";
import type { TimelineSession, TimelineView } from "./timeline-types";
import type { ReplayState } from "./replay";

type Marker = {
  id: string;
  at: number;
  timecode: string;
  label: string;
  kind: string;
  evidence?: {
    messages: number;
    unique: number;
    ratio: number;
    samples?: string[];
  };
};
type Session = TimelineSession;
type PollPlatform = ParticipationPlatform;
const initialPollOptions = [{ id: 1, text: "" }, { id: 2, text: "" }];
type Poll = {
  id: string;
  resultsHidden?: boolean;
  settingsRevision?: number;
  timerDurationSeconds?: number|null;
  question: string;
  options: string[];
  counts: number[];
  youtubeCounts: number[] | null;
  youtubeTallyFinal?: boolean;
  youtubeTallySource?: 'legacy-stored';
  youtubeTallyUnavailable?: boolean;
  dataPlatforms?: PollPlatform[];
  active: boolean;
  mode: string;
  platforms?: PollPlatform[];
  chatPrefix?: string;
  votePolicy?: "first" | "latest";
  youtubeId?: string;
  openedAt?: number;
  closedAt?: number;
  closeRequestedAt?:number;
  endsAt?: number | null;
};
export type State = {
  roundClocks?:{id:string;openedAt:number;time:number}[];
  appInfo?: { version: string; distribution: "development" | "msix" | "nsis" };
  audience: AudienceState;
  current: Session | null;
  sessions: Session[];
  poll: Poll | null;
  chatCount: number;
  recentCount: number;
  connections: Record<Platform, string>;
  livePlatforms?: Partial<Record<Platform, boolean>>;
  demo: boolean;
  notice: string;
  noticeTone?: "warning" | "status";
  shortcut: string;
  monitoring?: { active: boolean; error?: string; platforms: Record<string,{live:boolean|null;error?:string}> };
  recordStorage?: { pending: number; error: string; encrypted: boolean; contentRevision?: number };
  replay?: ReplayState;
  settings: {
    textScale?: number;
    raffleNameSize?: number;
    raffleCharacterEnabled?: boolean;
    chatSpeechEnabled?: boolean;
    chatHidden?: boolean;
    chatVisibilityRevision?: number;
    excludeWorkspaceCapture?: boolean;
    captureIncomplete?: boolean;
    drawAnimationsEnabled?: boolean;
    broadcastProfile?: Platform | null;
    autoRecord?: boolean;
    chatCaptureMode?: "live"|"deferred"|"replay";
    replayAutoAnalyze?: boolean;
    trayEnabled: boolean;
    lowMemory: boolean;
    lowMemoryActive: boolean;
    defaultShortcut: string;
    shortcutCapturing: boolean;
    shortcutRegistered: boolean;
    startupManagedByWindows?: boolean;
    recordsEncrypted?: boolean;
    startupAvailable: boolean;
    openAtLogin: boolean;
  };
  windowFrame: { maximized: boolean; fullscreen?: boolean };
  viewerChat?: import("./viewer-chat").ViewerChatState | null;
  auth: {
    pending: string | null;
    twitchDevice?: { userCode: string; expiresAt: number } | null;
    accounts: Record<
      Platform,
      {
        configured: boolean;
        connected: boolean;
        name: string;
        avatar?: string;
        channelId?: string;
        paused?: boolean;
        removalPending?: boolean;
        localDataDeleted?: boolean;
        consentRequired?: boolean;
        maintenancePending?: boolean;
      }
    >;
  };
};
declare global {
  interface Window {
    assist?: {
      call: (
        action: string,
        payload?: unknown,
      ) => Promise<{ ok: boolean; error?: string; data?: unknown }>;
      windowControl: (
        action: "minimize" | "toggle-maximize" | "toggle-fullscreen" | "exit-fullscreen" | "close",
      ) => Promise<{ maximized: boolean; fullscreen: boolean }>;
      speech: (action: import("./speech-voices").SpeechAction, payload: import("./speech-voices").SpeechRequest) => Promise<import("./speech-voices").SpeechReply>;
      subscribeSpeech: (callback: (status: import("./speech-voices").SpeechStatus) => void) => () => void;
      subscribeGraphics: (callback: () => void) => () => void;
      workspace: (action: string, payload?: unknown) => Promise<{ ok: boolean; error?: string; data?: unknown }>;
      subscribeWorkspace: (cb: (kind: "state" | "settings" | "error" | "reset-roulette" | "dismiss-menu", value: unknown) => void) => () => void;
      subscribe: (cb: (state: State) => void) => () => void;
      subscribeAiState?: (cb: (state: import("./ai-types").AiState) => void) => () => void;
    };
  }
}
const empty: State = {
  audience: { raffle: null, donationPoll: null },
  current: null,
  sessions: [],
  poll: null,
  chatCount: 0,
  recentCount: 0,
  connections: { youtube: "미연결", chzzk: "미연결", twitch: "미연결" },
  demo: false,
  notice: "",
  shortcut: "",
  settings: {
    trayEnabled: true,
    lowMemory: false,
    lowMemoryActive: false,
    textScale: appearance.defaultTextScale,
    defaultShortcut: "",
    shortcutCapturing: false,
    shortcutRegistered: false,
    startupAvailable: false,
    openAtLogin: false,
  },
  windowFrame: { maximized: false },
  auth: {
    pending: null,
    accounts: {
      chzzk: { configured: false, connected: false, name: "" },
      youtube: { configured: false, connected: false, name: "" },
      twitch: { configured: false, connected: false, name: "" },
    },
  },
};
function tc(ms: number) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
function validVotePrefix(prefix: string) {
  return (
    prefix.length <= 12 &&
    !/^\s/.test(prefix) &&
    !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(prefix)
  );
}
function WorkspacePage({ state, tab, instanceId, active, theme, setTheme, openTab, settingsTarget, rouletteImport, rouletteSpinning, resetRoulette }: WorkspacePageProps) {
  const setTab = openTab;
  const youtubeError = state.monitoring?.platforms.youtube?.error;
  const youtubeStatus = youtubeError || state.connections.youtube;
  const [pollView, setPollView] = useTabState<"setup" | "broadcast">("page.pollView", "setup");
  const [livePollOptions,setLivePollOptions]=useState(false);
  const seenPoll = useRef<string | null>(null);
  useEffect(() => {
    if (tab !== "poll") return;
    const poll = state.poll;
    if (
      poll?.active &&
      poll.id !== seenPoll.current &&
      (poll.mode !== "native" || poll.youtubeId)
    ) {
      const timer = setTimeout(() => {
        seenPoll.current = poll.id;
        changeScreen(() => setPollView("broadcast"));
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [tab, state.poll?.id, state.poll?.active, state.poll?.youtubeId]);
  const [title, setTitle] = useTabState("page.title", "오늘의 방송");
  const [offset, setOffset] = useTabState("page.offset", 0);
  const [label, setLabel] = useTabState("page.label", "");
  const [question, setQuestion] = useTabState("page.question", "");
  const [options, setOptions] = useTabState("page.options", initialPollOptions);
  const nextOptionId = useRef(Math.max(0, ...options.map(option => option.id)) + 1);
  const optionInputs = useRef<(HTMLInputElement | null)[]>([]);
  const pollStartStatusId = useId();
  const [pollTimerEnabled, setPollTimerEnabled] = useTabState("page.pollTimerEnabled", false);
  const [pollStartHidden, setPollStartHidden] = useTabState("page.pollStartHidden", false);
  const [pollMinutes, setPollMinutes] = useTabState("page.pollMinutes", "1");
  const [pollSeconds, setPollSeconds] = useTabState("page.pollSeconds", "0");
  // A tab owns the next-round draft. Running/finalized rounds are rendered
  // directly from state.poll and must not write back into this draft.
  const timerSeconds = pollTimerSeconds(pollTimerEnabled, pollMinutes, pollSeconds);
  const [platformChoice, setPlatformDetails] = useState<Platform | null>(null);
  const platformDetails = platformChoice ?? platforms.find(id => id === state.auth.pending) ?? state.settings.broadcastProfile ?? "chzzk";
  const [settingsSection, setSettingsSection] = useState("general");
  const [aiSettingsPage, setAiSettingsPage] = useState<"connections" | "assignments">("connections");
  const [aiSettingsTarget, setAiSettingsTarget] = useState<string>();
  const [capturing, setCapturing] = useState(false);
  const capturePending = useRef(false);
  const captureButtonRef = useRef<HTMLButtonElement>(null);
  const [pollPlatforms, setPollPlatforms] = useTabState("page.pollPlatforms", {
    chzzk: true,
    youtube: true,
    twitch: true,
  });
  const [chatPrefix, setDraftChatPrefix] = useTabState("page.chatPrefix", () => {
    try {
      const saved = localStorage.getItem("streamer-assist-vote-prefix");
      return saved !== null && validVotePrefix(saved) ? saved : "!투표";
    } catch {
      return "!투표";
    }
  });
  const [youtubeMethod, setDraftYoutubeMethod] = useTabState<"chat" | "native">("page.youtubeMethod", () => {
    try {
      return localStorage.getItem("streamer-assist-youtube-poll-method") ===
        "native"
        ? "native"
        : "chat";
    } catch {
      return "chat";
    }
  });
  function setChatPrefix(value: string) {
    setDraftChatPrefix(value);
    try {
      if (validVotePrefix(value)) localStorage.setItem("streamer-assist-vote-prefix", value);
    } catch {}
  }
  function setYoutubeMethod(value: "chat" | "native") {
    setDraftYoutubeMethod(value);
    try { localStorage.setItem("streamer-assist-youtube-poll-method", value); } catch {}
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useTabState("page.selected", "");
  const [timelineView, setTimelineView] = useTabState<TimelineView>("timeline.view", "overview");
  const [historyScope, setHistoryScope] = useTabState("history.scope", "");
  const [channelUrl, setChannelUrl] = useState("");
  const [youtubeConsentOpen, setYoutubeConsentOpen] = useState(false);
  const [youtubeConsentResume, setYoutubeConsentResume] = useState(false);
  useEffect(() => {
    if (!capturing) return;
    const cancel = () => {
      setCapturing(false);
    };
    const handleKey = async (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        cancel();
        return;
      }
      if (capturePending.current) return;
      try {
        const shortcut = shortcutFromKey(event);
        if (!shortcut) return;
        capturePending.current = true;
        setCapturing(false);
        await call("shortcut-set", { shortcut });
      } catch (error) {
        setError(
          error instanceof Error
            ? error.message
            : "단축키를 인식하지 못했습니다.",
        );
      } finally {
        capturePending.current = false;
      }
    };
    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("blur", cancel);
      void window.assist?.call("shortcut-cancel");
    };
  }, [capturing]);
  useEffect(() => {
    if (!active || tab !== "settings" || settingsSection !== "general")
      setCapturing(false);
  }, [active, tab, settingsSection]);
  useEffect(() => {
    if (!state.settings.shortcutCapturing) setCapturing(false);
  }, [state.settings.shortcutCapturing]);
  async function beginShortcutCapture() {
    setError("");
    const result = await window.assist?.call("shortcut-capture");
    if (!result?.ok) {
      setError(result?.error || "단축키 입력을 시작하지 못했습니다.");
      return;
    }
    setCapturing(true);
    captureButtonRef.current?.focus();
  }
  useEffect(() => {
    if (tab !== "settings") return;
    setSettingsSection(settingsTarget.section || "general");
    setAiSettingsPage(settingsTarget.aiPage || "connections");
    setAiSettingsTarget(settingsTarget.aiTarget);
  }, [settingsTarget.revision, tab]);
  function openSettings(section = "general") {
    openTab("settings", { section });
  }
  function sendToRoulette(title: string, items: { name: string; weight: number }[], result: {kind:'poll'|'donation';id:string}) {
    void window.assist?.workspace("roulette-import", { source: instanceId, title, items, result,focus:keyboardFocusToken() });
  }
  function addOption() {
    if (options.length >= 4) return;
    setOptions([...options, { id: nextOptionId.current++, text: "" }]);
    requestAnimationFrame(() => optionInputs.current[options.length]?.focus());
  }
  async function call(action: string, payload?: unknown) {
    if (!window.assist) {
      setError("데스크톱 앱에서 실행하세요. npm run dev");
      return false;
    }
    const blocksInteraction=action!=="text-scale-set";
    if(blocksInteraction)setBusy(true);
    setError("");
    try {
      const result = await window.assist.call(action, payload);
      if (!result.ok) setError(result.error || "요청 실패");
      return result.ok;
    } catch {
      setError("앱과 통신하지 못했습니다.");
      return false;
    } finally {
      if(blocksInteraction)setBusy(false);
    }
  }
  async function controlWindow(
    action: "minimize" | "toggle-maximize" | "close",
  ) {
    try {
      await window.assist?.windowControl(action);
    } catch {
      setError("창 상태를 변경하지 못했습니다.");
    }
  }
  const sessionById = (id: string) => state.current?.id === id ? state.current : state.sessions.find(s => s.id === id);
  const session = selected ? sessionById(selected) : state.current || state.sessions[0];
  const historySession = historyScope ? sessionById(historyScope) : undefined;
  useEffect(()=>{
    // Wait for a real catalog snapshot before validating a cloned tab's draft.
    if(state.appInfo && selected && !sessionById(selected))setSelected("");
    if(state.appInfo && historyScope && !historySession)setHistoryScope("");
  },[state.appInfo?.version,selected,session?.id,setSelected,historyScope,historySession?.id,setHistoryScope]);
  const preparingTimeline = timelineView === "overview" && !state.current && (!selected || !session);
  const exportId = preparingTimeline ? undefined : timelineView === "records" ? historySession?.id : session?.id;
  const exportSession=exportId?sessionById(exportId):undefined;
  const selectTimelineSession=(id:string)=>{setSelected(id);setHistoryScope(id);};
  const selectHistorySession=(id:string)=>{setHistoryScope(id);if(id)setSelected(id);};
  const markers = session?.markers || [];
  const elapsed = state.current
    ? tc(Date.now() - state.current.startedAt)
    : "00:00:00";
  const poll = state.poll;
  const pollEntry = pollEntryState(poll, state.connections, state.demo);
  const availablePlatforms = platforms.filter(
    (platform) => state.auth.accounts[platform].connected,
  );
  const livePollPlatforms = availablePlatforms.filter((platform) => state.livePlatforms?.[platform] === true);
  const selectedPlatforms: PollPlatform[] = state.demo
    ? ["demo"]
    : livePollPlatforms.filter((platform) => pollPlatforms[platform]);
  const pollTargets: PollPlatform[] =
    poll?.platforms ||
    (poll?.mode === "demo" ? ["demo"] : ["chzzk", "youtube"]);
  const chatTargets = pollTargets.filter((platform): platform is Platform =>
    platform !== "demo" && (platform !== "youtube" || poll?.mode === "chat"),
  );
  const chatDataTargets = [...new Set([...(poll?.dataPlatforms || []), ...pollTargets])].filter((platform): platform is Platform =>
    platform !== "demo" && (platform !== "youtube" || poll?.mode === "chat"),
  );
  const hasChatVotes = !!poll && (poll.mode === "demo" || chatTargets.length > 0);
  const hasYoutubePoll =
    poll?.mode === "native" && pollTargets.includes("youtube");
  const chatVoteLabel =
    poll?.mode === "demo"
      ? "테스트 채팅"
      : chatDataTargets.length ? chatDataTargets.map(platformLabel).join(" · ") + " 채팅" : "채팅 투표";
  const selectedReady =
    state.demo ||
    selectedPlatforms.every(
      (platform) =>
        platform !== "demo" && state.connections[platform] === "연결됨",
    );
  const displayedPrefix = poll?.active ? (poll.chatPrefix ?? "") : chatPrefix;
  const displayedYoutubeMethod = poll?.active
    ? poll.mode === "native"
      ? "native"
      : "chat"
    : youtubeMethod;
  const voteCommands = [1, 2]
    .map((number) => displayedPrefix + number)
    .join(" · ");
  const displayedTargets = poll?.active ? pollTargets : selectedPlatforms;
  const nativeOnly = displayedYoutubeMethod === "native" && displayedTargets.length === 1 && displayedTargets[0] === "youtube";
  const pollParticipationLabel = displayedTargets.length
    ? displayedTargets.map((platform) => platform === "demo" ? "테스트 채팅"
      : platform === "youtube" && displayedYoutubeMethod === "native" ? "YouTube 기본 투표"
      : platformLabel(platform)).join(" · ")
    : !availablePlatforms.length ? ""
    : !livePollPlatforms.length ? "방송 대기" : "플랫폼 선택 필요";
  const prefixValid = validVotePrefix(chatPrefix);
  const pollOptionTexts = options.map((option) => normalizeChoiceLabel(option.text));
  const filledPollOptions = pollOptionTexts.filter(Boolean);
  const duplicatePollOptions = new Set(filledPollOptions).size !== filledPollOptions.length;
  const incompletePoll = !question.trim() || options.length < 2 || pollOptionTexts.some((text) => !validChoiceLabel(text));
  let pollStartHint = "";
  const needsPollConnection = !poll?.active && !state.demo && !availablePlatforms.length;
  if (poll?.active) pollStartHint = "진행 중인 투표를 먼저 종료하세요.";
  else if (duplicatePollOptions) pollStartHint = "선택지 이름이 겹칩니다. 서로 다르게 입력하세요.";
  else if (!nativeOnly && !prefixValid) pollStartHint = "투표 설정에서 채팅 명령을 확인하세요.";
  else if (Number.isNaN(timerSeconds)) pollStartHint = "자동 종료 시간을 1초~24시간으로 설정하세요.";
  else if (!needsPollConnection && !state.demo && !livePollPlatforms.length) pollStartHint = "연결된 채널의 방송이 시작되면 투표할 수 있습니다.";
  else if (!needsPollConnection && !selectedPlatforms.length) pollStartHint = "참여할 플랫폼을 선택하세요.";
  const pollStartNotice = incompletePoll || busy ? "" : pollStartHint;
  const pollTimerLabel = timerSeconds === null ? "타이머 꺼짐"
    : Number.isNaN(timerSeconds) ? "시간 확인 필요" : `자동 종료 ${tc(timerSeconds * 1000)}`;
  const hasChatTally = hasChatVotes || chatDataTargets.length > 0;
  const nativePending = !!hasYoutubePoll && (poll.youtubeCounts == null || (!poll.active && !poll.youtubeTallyFinal));
  const combined =
    poll?.counts.map(
      (n, i) =>
        (hasChatTally ? n : 0) +
        (hasYoutubePoll && !nativePending ? poll.youtubeCounts?.[i] || 0 : 0),
    ) || [];
  const total = combined.reduce((a, b) => a + b, 0);
  const canImportPoll =
    !!poll && !poll.active && !poll.resultsHidden && total > 0 && !nativePending && !rouletteSpinning;
  const rouletteSources:RouletteImportOption[]=[];
  if(canImportPoll&&poll)rouletteSources.push({id:poll.id,kind:'poll',title:poll.question,total,hidden:poll.resultsHidden});
  const donationSource=state.audience?.donationPoll;
  if(!rouletteSpinning&&donationSource&&!donationSource.active&&!donationSource.resultsHidden&&donationSource.counts.some(count=>count>0))
    rouletteSources.push({id:donationSource.id,kind:'donation',title:donationSource.question,total:donationSource.counts.reduce((sum,count)=>sum+count,0),hidden:donationSource.resultsHidden});
  const broadcastView = tab === "poll" && pollView === "broadcast" && !!poll;
  const visibleNotice =
    broadcastView &&
    /^(투표가 시작됐습니다|YouTube 실시간 투표가 시작됐습니다|투표 안내를 복사했습니다)/.test(
      state.notice,
    )
      ? ""
      : state.notice;

  function importPoll() {
    if (!poll || !canImportPoll) return;
    changeScreen(() => {
      sendToRoulette(poll.question, poll.options.map((name, index) => ({ name, weight: combined[index] })),{kind:'poll',id:poll.id});
    });
  }
  function importRoulette(id?:string){
    const source=rouletteSources.find(source=>source.id===id)||(!id&&rouletteSources.length===1?rouletteSources[0]:undefined);
    if(!source)return;
    if(source.kind==='poll'){importPoll();return;}
    if(donationSource?.id===source.id)changeScreen(()=>sendToRoulette(donationSource.question,donationSource.options.map((name,index)=>({name,weight:donationSource.counts[index]})),{kind:'donation',id:donationSource.id}));
  }
  function newPoll() {
    changeScreen(() => {
      setQuestion("");
      setOptions(initialPollOptions);
      setPollView("setup");
    });
  }
  async function startPoll() {
    await call("poll-start", {
      question,
      options: pollOptionTexts,
      platforms: selectedPlatforms,
      chatPrefix: nativeOnly ? "" : chatPrefix,
      youtubeMethod,
      timerSeconds,
      resultsHidden: pollStartHidden,
    });
  }

  return (
    <main hidden={!active} data-workspace-page={tab} data-workspace-instance={instanceId}>
        <div
          className={
            "content" +
            (broadcastView || ["home", "raffle", "donation"].includes(tab)
              ? " broadcast-content"
              : "") + (tab === "poll" && !poll ? " poll-compose-content" : "")
          }
        >
          {!broadcastView && ["timeline", "poll", "settings"].includes(tab) && (
            <div className="page-heading workspace-title">
              <h1>{tab === "timeline" ? "방송 타임라인" : tab === "poll" ? "숫자 투표" : "설정"}</h1>
            </div>
          )}
          {(error || visibleNotice || !window.assist) && (
            <div
              className={"notice" + (!error && state.noticeTone === "status" ? " notice-status" : "")}
              role={!error && state.noticeTone === "status" ? "status" : "alert"}
              title={error || visibleNotice || "데스크톱 앱에서 실행하세요."}
            >
              {error ||
                visibleNotice ||
                "브라우저 미리보기입니다. 실제 기록과 트레이 기능은 Electron 앱에서 실행됩니다."}
            </div>
          )}
          {tab === "timeline" && (
            <Suspense fallback={<div className="empty-state" role="status">방송 기록 화면을 준비하고 있습니다.</div>}><TimelineWorkspace current={state.current} session={session} sessions={state.sessions}
              chatCount={state.chatCount} recentCount={state.recentCount} autoRecord={state.settings.autoRecord ?? true}
              monitoring={state.monitoring} recordStorage={state.recordStorage} replayState={state.replay} busy={busy} shortcut={state.shortcut}
              exportControls={timelineView !== "video" && (state.current || state.sessions.length > 0) && (
                <div className="export-actions">
                  <button
                    aria-label="기록 내보내기"
                    className="secondary"
                    disabled={busy || !exportId}
                    title={exportSession ? "제목·메모·채팅 예시 포함 (Markdown) · "+sessionLabel(exportSession) : "내보낼 방송을 선택하세요"}
                    onClick={() =>
                      call("export", { sessionId: exportId })
                    }
                  >
                    <Icon name="export" size={16} /><span>기록 내보내기</span>
                  </button>
                  <button
                    className="secondary json-export"
                    disabled={busy || !exportId}
                    title={exportSession ? "연결 정보·메모·채팅 예시 포함 (JSON) · "+sessionLabel(exportSession) : "내보낼 방송을 선택하세요"}
                    aria-label="JSON으로 내보내기"
                    onClick={() =>
                      call("export", {
                        sessionId: exportId,
                        format: "json",
                      })
                    }
                  >
                    JSON
                  </button>
                </div>
              )}
              selected={selected} onSelect={selectTimelineSession} onAction={call} demo={state.demo}
              view={timelineView} setView={setTimelineView} historyScope={historyScope} setHistoryScope={selectHistorySession}
              onAiSettings={functionId => openTab("settings", { section: "ai", aiPage: functionId ? "assignments" : "connections", aiTarget: functionId })}/></Suspense>
          )}
          {broadcastView && poll && (
            <PollPresentation
              poll={poll}
              counts={nativePending && !hasChatTally ? null : combined}
              hasChatCommands={pollEntry.chat}
              hasNativeEntry={pollEntry.native}
              entryNotice={pollEntry.notice}
              busy={busy}
              nativePending={nativePending}
              canRoulette={canImportPoll}
              sources={[
                ...(hasChatTally ? [chatVoteLabel] : []),
                ...(hasYoutubePoll ? ["YouTube 기본 투표"] : []),
              ]}
              onCopy={() => void call("poll-copy")}
              onStop={() => void call("poll-stop", { id: poll.id })}
              onSetup={() => poll.active?setLivePollOptions(true):changeScreen(() => setPollView("setup"))}
              onNew={newPoll}
              onRoulette={importPoll}
              onVisibilityChange={()=>void call('poll-results-visibility',{kind:'poll',id:poll.id,hidden:!poll.resultsHidden})}
            />
          )}
          {tab === "poll" && !broadcastView && (
            <div className={"columns poll-page page-body screen-enter" + (poll ? " has-results" : "")}>
              <section className={"poll-editor" + (poll ? " panel" : "")} aria-label="새 투표 만들기">
                {poll && <h2>
                  <Icon name="poll" size={19} /> 새 투표 만들기
                </h2>}
                <label className="poll-question">
                  질문
                  <input
                    aria-label="투표 질문"
                    placeholder="예: 다음엔 어떤 게임을 할까요?"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    maxLength={100}
                  />
                </label>
                <div
                  className="options-field"
                  role="group"
                  aria-label="투표 선택지"
                >
                  <div className="options-heading">
                    선택지
                  </div>
                  <ol className="option-list">
                    {options.map((option, index) => (
                      <li className="option-row" key={option.id}>
                        <div className="poll-option-field">
                          <span className="poll-option-command" title={nativeOnly ? undefined : displayedPrefix + (index + 1)}>{index + 1}</span>
                          <input
                            ref={(input) => { optionInputs.current[index] = input; }}
                            aria-label={"선택지 " + (index + 1)}
                            value={option.text}
                            placeholder="선택지 입력"
                            maxLength={50}
                            onChange={(event) => {
                              setOptions(
                                options.map((item) =>
                                  item.id === option.id
                                    ? { ...item, text: event.target.value }
                                    : item,
                                ),
                              );
                            }}
                            onKeyDown={(event) => {
                              if (
                                event.key === "Enter" &&
                                !event.nativeEvent.isComposing &&
                                event.nativeEvent.keyCode !== 229
                              ) {
                                event.preventDefault();
                                optionInputs.current[index + 1]?.focus();
                              }
                            }}
                          />
                        </div>
                        {options.length > 2 && <button
                          className="icon-button option-remove"
                          aria-label={"선택지 " + (index + 1) + " 삭제"}
                          title="선택지 삭제"
                          onClick={() => {
                            setOptions(
                              options.filter((item) => item.id !== option.id),
                            );
                            requestAnimationFrame(() =>
                              optionInputs.current[Math.min(index, options.length - 2)]?.focus(),
                            );
                          }}
                        >
                          <Icon name="close" size={15} />
                        </button>}
                      </li>
                    ))}
                  </ol>
                  <button
                    className="secondary poll-add-option"
                    disabled={options.length >= 4}
                    title={options.length >= 4 ? "선택지는 최대 4개입니다." : undefined}
                    onClick={addOption}
                  >
                    <Icon name="plus" size={15} /> 선택지 추가
                  </button>
                </div>
                <details className="poll-help">
                  <summary>
                    <span>투표 설정</span>
                    <span className="poll-settings-summary">{pollStartHidden && "결과 가림 · "}{[pollParticipationLabel, pollTimerLabel].filter(Boolean).join(" · ")}</span>
                    <Icon name="arrow" size={14} />
                  </summary>
                  <div className="poll-settings-body">
                    {!needsPollConnection && <div className="poll-platform-field" role="group" aria-label="투표 플랫폼">
                      <span>참여 플랫폼</span>
                      <div className="poll-platform-buttons">
                        {displayedTargets.includes("demo") ? (
                          <span className="test-poll-target">
                            <Icon name="activity" size={16} /> 테스트 채팅
                          </span>
                        ) : (
                          availablePlatforms.map((platform) => {
                            const live = state.livePlatforms?.[platform] === true;
                            const enabled = live && displayedTargets.includes(platform);
                            return (
                              <button
                                key={platform}
                                className={"poll-platform-toggle " + platform}
                                data-platform={platform}
                                aria-label={platformLabel(platform) + " 투표 사용"}
                                aria-pressed={enabled}
                                title={live ? state.connections[platform] : "방송이 켜져 있을 때 선택할 수 있습니다."}
                                disabled={busy || !!poll?.active || !live}
                                onClick={() => setPollPlatforms((previous) => ({
                                  ...previous,
                                  [platform]: !previous[platform],
                                }))}
                              >
                                <PlatformIcon platform={platform} size={18} />
                                <span>{platformLabel(platform)}</span>
                                {enabled && <Icon name="check" size={13} />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>}
                    {!nativeOnly && <><h3>채팅 투표 입력</h3>
                    <div
                      className="vote-format-presets"
                      role="group"
                      aria-label="채팅 입력 형식"
                    >
                      <button
                        aria-pressed={displayedPrefix === "!투표"}
                        disabled={busy || !!poll?.active}
                        onClick={() => setChatPrefix("!투표")}
                      >
                        !투표 <small>기본</small>
                      </button>
                      <button
                        aria-pressed={displayedPrefix === "!"}
                        disabled={busy || !!poll?.active}
                        onClick={() => setChatPrefix("!")}
                      >
                        !번호
                      </button>
                      <button
                        aria-pressed={displayedPrefix === ""}
                        disabled={busy || !!poll?.active}
                        onClick={() => setChatPrefix("")}
                      >
                        번호만
                      </button>
                    </div>
                    <label>
                      원하는 접두어
                      <input
                        aria-label="채팅 투표 접두어"
                        value={displayedPrefix}
                        maxLength={12}
                        placeholder="예: !, #, !투표 "
                        disabled={busy || !!poll?.active}
                        onChange={(event) => setChatPrefix(event.target.value)}
                      />
                    </label>
                    <p
                      className={
                        prefixValid
                          ? "vote-command-preview"
                          : "vote-format-error"
                      }
                      title={voteCommands}
                    >
                      {prefixValid
                        ? voteCommands
                        : "앞 공백·줄바꿈 없이 12자 이하로 입력하세요."}
                    </p>
                    </>}
                    {availablePlatforms.includes("youtube") && (
                      <div className="youtube-vote-method">
                        <span>YouTube 참여 방식</span>
                        <div
                          className="vote-format-presets"
                          role="group"
                          aria-label="YouTube 참여 방식"
                        >
                          <button
                            aria-pressed={displayedYoutubeMethod === "chat"}
                            disabled={busy || !!poll?.active}
                            onClick={() => setYoutubeMethod("chat")}
                          >
                            채팅 명령
                          </button>
                          <button
                            aria-pressed={displayedYoutubeMethod === "native"}
                            disabled={busy || !!poll?.active}
                            onClick={() => setYoutubeMethod("native")}
                          >
                            기본 투표
                          </button>
                        </div>
                      </div>
                    )}
                    <PollTimerInput
                      enabled={pollTimerEnabled} minutes={pollMinutes} seconds={pollSeconds}
                      onEnabled={setPollTimerEnabled} onMinutes={setPollMinutes} onSeconds={setPollSeconds}
                      disabled={busy || !!poll?.active}
                    />
                    <PollVisibilityOption checked={pollStartHidden} onChange={setPollStartHidden}
                      disabled={busy || !!poll?.active} native={displayedTargets.includes("youtube") && displayedYoutubeMethod === "native"} />
                  </div>
                </details>
                {pollStartNotice && <div className="poll-start-note">
                  <p id={pollStartStatusId} role="status">{pollStartNotice}</p>
                </div>}
                {needsPollConnection ? <ConnectPlatformButton onClick={() => openSettings("platforms")} /> : <button
                  className="primary"
                  aria-describedby={pollStartNotice ? pollStartStatusId : undefined}
                  disabled={busy || incompletePoll || !selectedReady || !!pollStartHint}
                  onClick={() => void startPoll()}
                >
                  <Icon name="play" size={16} /> 투표 시작
                </button>}
                <PollResultsButton kind="poll" />
              </section>
              {poll && <section className="panel poll-result">
                <div className="panel-heading">
                  <h2>
                    <Icon name="poll" size={18} /> 투표 결과
                  </h2>
                  <span className={poll.active ? "tag auto" : "tag"}>
                    {poll.active ? "진행 중" : "종료"}
                  </span>
                </div>
                    <h3 title={poll.question}>{poll.question}</h3>
                    <p className="poll-total">
                      {poll.resultsHidden ? "비공개" : nativePending && !hasChatTally ? "집계 대기" : <>{nativePending && "채팅 집계 "}<strong>{total.toLocaleString()}</strong>{nativePending ? "표" : "표 집계"}</>}
                    </p>
                    <div className="result-legend">
                      {hasChatTally && (
                        <span>
                          <i className="dot green" /> {chatVoteLabel}
                        </span>
                      )}
                      {hasYoutubePoll && (
                        <span>
                          <i className="dot red" /> YouTube 투표
                        </span>
                      )}
                    </div>
                    <div className="vote-list">
                      {poll.options.map((o, i) => (
                        <div className="result-row" key={i}>
                          <div>
                            <span>
                              <span className="option-number">{i + 1}</span> {o}
                            </span>
                            <b>
                              {poll.resultsHidden ? "—" : nativePending ? (hasChatTally ? `채팅 ${combined[i]}표` : "집계 대기") :
                                `${combined[i]}표 · ${total ? Math.round((combined[i] / total) * 100) : 0}%`}
                            </b>
                          </div>
                          {!poll.resultsHidden && !nativePending && <div className="bar">
                            {hasChatTally && (
                              <span
                                className="chat-fill"
                                style={{
                                  width:
                                    String(
                                      total
                                        ? (poll.counts[i] / total) * 100
                                        : 0,
                                    ) + "%",
                                }}
                              />
                            )}
                            {hasYoutubePoll && (
                              <span
                                className="youtube-fill"
                                style={{
                                  width:
                                    String(
                                      total
                                        ? ((poll.youtubeCounts?.[i] || 0) /
                                            total) *
                                            100
                                        : 0,
                                    ) + "%",
                                }}
                              />
                            )}
                          </div>}
                          {!poll.resultsHidden && !nativePending && hasChatTally && hasYoutubePoll && <small>
                            {chatVoteLabel} {poll.counts[i]}표 · YouTube 투표 {poll.youtubeCounts?.[i]}표
                          </small>}
                        </div>
                      ))}
                      {nativePending && (
                        <p className="notice">
                          YouTube 기본 투표의 득표수를 기다리고 있습니다.
                        </p>
                      )}
                    </div>
                    <div className="poll-actions">
                      <button
                        className="secondary"
                        onClick={() =>
                          changeScreen(() => setPollView("broadcast"))
                        }
                      >
                        <Icon name="maximize" size={16} /> 현황 보기
                      </button>
                      <button
                        className="secondary"
                        disabled={busy || !!pollEntry.notice}
                        onClick={() => call("poll-copy")}
                      >
                        <Icon name="message" size={16} /> 투표 안내 복사
                      </button>
                      <button
                        className="secondary"
                        disabled={busy || !poll.active}
                        onClick={() => call("poll-stop", { id: poll.id })}
                      >
                        <Icon name="stop" size={16} /> 투표 종료
                      </button>
                    </div>
              </section>}
            </div>
          )}
          {tab === "settings" && (
            <div className="settings-page page-body">
              <div
                className="settings-tabs"
                role="tablist"
                aria-label="설정 항목"
              >
                <button
                  role="tab"
                  aria-selected={settingsSection === "general"}
                  aria-controls="settings-general"
                  onClick={() => setSettingsSection("general")}
                >
                  <Icon name="settings" size={16} /> 일반
                </button>
                <button
                  role="tab"
                  aria-selected={settingsSection === "platforms"}
                  aria-controls="settings-platforms"
                  onClick={() => setSettingsSection("platforms")}
                >
                  <Icon name="link" size={16} /> 플랫폼 연결
                </button>
                <button role="tab" aria-selected={settingsSection === "capture"} aria-controls="settings-capture" onClick={() => setSettingsSection("capture")}><Icon name="timeline" size={16} /> 방송 기록</button>
                <button role="tab" aria-selected={settingsSection === "ai"} aria-controls="settings-ai" onClick={() => { setAiSettingsPage("connections"); setAiSettingsTarget(undefined); setSettingsSection("ai"); }}><Icon name="activity" size={16} /> AI 연결</button>
                <button
                  role="tab"
                  aria-selected={settingsSection === "info"}
                  aria-controls="settings-info"
                  onClick={() => setSettingsSection("info")}
                >
                  <Icon name="info" size={16} /> 정보·데이터
                </button>
              </div>
              {settingsSection === "capture" && (
                <section id="settings-capture" className="panel capture-settings" role="tabpanel" aria-label="방송 기록 설정">
                  <form onSubmit={event => event.preventDefault()}>
                    <fieldset disabled={busy}>
                      <legend>채팅 저장 방식</legend>
                      <small>다음 방송부터 적용됩니다. 투표·추첨·마커와 시청자 수 기록은 그대로 유지됩니다.</small>
                      {[
                        ["live", "실시간 분석", "방송 중에 채팅을 저장하고 통계와 하이라이트를 계산합니다."],
                        ["deferred", "원문만 저장", "채팅은 실시간으로 저장하고 분석은 방송이 끝난 뒤에 합니다."],
                        ["replay", "다시보기에서 수집", "치지직·Twitch는 방송이 끝나면 다시보기에서 가져옵니다. YouTube 채팅은 실시간으로 저장합니다."],
                      ].map(([mode, label, description]) => (
                        <label key={mode}>
                          <input type="radio" name="capture" value={mode}
                            checked={(state.settings.chatCaptureMode || "live") === mode}
                            onChange={() => void call("capture-mode-set", {mode})} />
                          <span><strong>{label}</strong><small>{description}</small></span>
                        </label>
                      ))}
                    </fieldset>
                  </form>
                  <div className="setting-row">
                    <div><strong>종료 후 통계·하이라이트 자동 계산</strong></div>
                    <button className="switch" role="switch" aria-label="종료 후 자동 채팅 분석"
                      aria-checked={state.settings.replayAutoAnalyze === true} disabled={busy}
                      onClick={() => void call("capture-mode-set", { autoAnalyze: !state.settings.replayAutoAnalyze })}><span/></button>
                  </div>
                </section>
              )}
              {settingsSection === "ai" && <Suspense fallback={<div className="empty-state" role="status">AI 설정을 준비하고 있습니다.</div>}><AiSettings initialPage={aiSettingsPage} initialFunctionId={aiSettingsTarget} /></Suspense>}
              {settingsSection === "info" && (
                <InformationSettings
                  appVersion={state.appInfo?.version || "0.3.0"}
                  encrypted={state.settings.recordsEncrypted ?? false}
                  canClearHistory={
                    !state.current &&
                    !state.poll?.active &&
                    !state.audience?.raffle?.active &&
                    !state.audience?.donationPoll?.active &&
                    !(
                      state.audience?.raffle?.latestDraw &&
                      state.audience.raffle.latestDraw.endsAt > Date.now()
                    )
                  }
                  rouletteSpinning={rouletteSpinning}
                  busy={busy}
                  onClearHistory={async () => {
                    const success = await call("history-clear", {
                      confirm: true,
                    });
                    if (success) setSelected("");
                    return success;
                  }}
                  onResetRoulette={() => {
                    if (rouletteSpinning) return;
                    resetRoulette();
                  }}
                  onOpenPrivacy={() => void call("privacy-open")}
                  onOpenPolicyLink={url => void call("privacy-link-open", { url })}
                  onSupport={() => void call("support-open")}
                />
              )}
              {settingsSection !== "info" && settingsSection !== "ai" && settingsSection !== "capture" &&
                (settingsSection === "general" ? (
                  <div
                    className="general-settings"
                    id="settings-general"
                    role="tabpanel"
                    aria-label="일반 설정"
                  >
                    <section className="panel shortcut-settings">
                      <div className="panel-heading">
                        <h2>
                          <Icon name="bookmark" size={18} /> 타임라인 기록
                          단축키
                        </h2>
                        <span
                          className={
                            state.settings.shortcutRegistered
                              ? "tag auto"
                              : "tag"
                          }
                        >
                          {capturing
                            ? "키 입력 대기"
                            : state.settings.shortcutRegistered
                              ? "사용 가능"
                              : "등록 필요"}
                        </span>
                      </div>
                      <button
                        ref={captureButtonRef}
                        className={
                          capturing
                            ? "shortcut-recorder recording"
                            : "shortcut-recorder"
                        }
                        aria-label="기록 단축키 변경"
                        aria-pressed={capturing}
                        disabled={busy || !window.assist}
                        onClick={() =>
                          capturing
                            ? setCapturing(false)
                            : void beginShortcutCapture()
                        }
                      >
                        <span>
                          {capturing
                            ? "원하는 단축키를 눌러 주세요"
                            : formatShortcut(
                                state.shortcut ||
                                  state.settings.defaultShortcut,
                              )}
                        </span>
                        <span>
                          {capturing ? "Esc로 취소" : "클릭해서 변경"}
                        </span>
                      </button>
                      <div className="shortcut-bottom">
                        <HelpTip label="기록 단축키 안내">다른 창에서도 마커를 기록합니다. Ctrl·Alt·Shift·Win 조합 또는 F1~F24를 지정할 수 있습니다.</HelpTip>
                        <button
                          className="text-button"
                          disabled={busy || capturing}
                          onClick={() =>
                            call("shortcut-set", {
                              shortcut: state.settings.defaultShortcut,
                            })
                          }
                        >
                          기본값 복원
                        </button>
                      </div>
                      <div className="setting-row">
                        <div><strong>작업 창 캡처 제외 <HelpTip label="작업 창 캡처 제외 안내">지원되는 Windows 캡처에서 분리한 창을 포함한 모든 앱 창을 숨깁니다. 추첨이나 투표 창을 방송에 띄울 때는 꺼 두세요.</HelpTip></strong>
                          {state.settings.captureIncomplete && <p role="alert">일부 창에 적용하지 못했습니다. 다시 켜 주세요.</p>}
                        </div>
                        <button type="button" className="switch" role="switch" aria-label="작업 창 캡처 제외"
                          aria-checked={!!state.settings.excludeWorkspaceCapture && !state.settings.captureIncomplete}
                          disabled={busy || !window.assist} onClick={() => void call("capture-exclusion-set", {
                            enabled: !state.settings.excludeWorkspaceCapture || !!state.settings.captureIncomplete,
                          })}><span /></button>
                      </div>
                      <ChatVisibilitySetting />
                    </section>
                    <section className="panel behavior-settings">
                      <h2>
                        <Icon name="tray" size={18} /> 앱 실행
                      </h2>
                      <div className="setting-row">
                        <div><strong>자동 방송 감지</strong><p>하나라도 방송이 켜지면 기록하고, 모두 종료되면 저장합니다.</p></div>
                        <button className="switch" role="switch" aria-label="설정 자동 방송 감지" aria-checked={state.settings.autoRecord ?? true}
                          disabled={busy} onClick={()=>void call("auto-record-set",{enabled:!(state.settings.autoRecord ?? true)})}><span/></button>
                      </div>
                      <div className="setting-row">
                        <div>
                          <strong>시스템 트레이 사용 <HelpTip label="창 닫기와 트레이 안내">분리 창을 닫으면 열린 탭은 기본 창으로 돌아갑니다. 트레이를 사용하거나 다른 창이 열려 있으면 기본 창은 숨겨집니다. 트레이 없이 기본 창만 남아 있으면 닫을 때 앱이 종료됩니다.</HelpTip></strong>
                          <p>
                            {state.settings.trayEnabled ? "기본 창을 닫아도 계속 실행" : "다른 창이 없으면 기본 창을 닫을 때 종료"}
                          </p>
                        </div>
                        <button
                          className="switch"
                          role="switch"
                          aria-label="시스템 트레이 사용"
                          aria-checked={state.settings.trayEnabled}
                          disabled={busy}
                          onClick={() =>
                            call("tray-set", {
                              enabled: !state.settings.trayEnabled,
                            })
                          }
                        >
                          <span />
                        </button>
                      </div>
                      <div className="setting-row">
                        <div>
                          <strong>메모리 절약 모드 <HelpTip label="메모리 절약 모드 안내">그래픽 가속을 끄면 메모리 사용량이 줄지만 CPU 사용량이 늘고 애니메이션이 덜 부드러울 수 있습니다. 트레이에서도 앱을 종료한 뒤 다시 실행하세요.</HelpTip></strong>
                          <p role="status">{state.settings.lowMemory !== state.settings.lowMemoryActive
                            ? state.settings.lowMemory ? "다시 실행하면 켜집니다." : "현재 켜짐 · 다음 일반 실행 시 꺼집니다."
                            : state.settings.lowMemoryActive ? "그래픽 가속 꺼짐" : "다시 실행하면 적용됩니다."}</p>
                        </div>
                        <button className="switch" role="switch" aria-label="메모리 절약 모드"
                          aria-checked={state.settings.lowMemory} disabled={busy}
                          onClick={() => void call("low-memory-set", { enabled: !state.settings.lowMemory })}><span /></button>
                      </div>
                      <div className="setting-row">
                        <div>
                          <strong>Windows 로그인 시 자동 시작</strong>
                          <p>
                            {state.settings.startupManagedByWindows
                              ? "Windows 시작 앱 설정에서 켜거나 끌 수 있습니다."
                              : state.settings.startupAvailable
                                ? ""
                                : "설치 버전에서 사용할 수 있습니다."}
                          </p>
                        </div>
                        {state.settings.startupManagedByWindows ? (
                          <button
                            className="secondary startup-system-button"
                            onClick={() => void call("startup-settings")}
                          >
                            Windows 설정 열기
                          </button>
                        ) : (
                          <button
                            className="switch"
                            role="switch"
                            aria-label="Windows 로그인 시 자동 시작"
                            aria-checked={state.settings.openAtLogin}
                            disabled={busy || !state.settings.startupAvailable}
                            onClick={() =>
                              call("login-startup", {
                                enabled: !state.settings.openAtLogin,
                              })
                            }
                          >
                            <span />
                          </button>
                        )}
                      </div>
                    </section>
                    <section className="panel appearance-settings">
                      <div className="appearance-heading">
                      <h2>
                        <Icon
                          name={theme === "dark" ? "moon" : "sun"}
                          size={18}
                        />{" "}
                        화면 테마
                      </h2>
                      <div className="draw-animation-setting">
                        <span>추첨·룰렛 연출</span>
                        <button className="switch" role="switch" aria-label="추첨·룰렛 연출" aria-checked={state.settings.drawAnimationsEnabled !== false}
                          title="슬롯머신·룰렛 회전·당첨 폭죽·색종이 · Windows의 동작 줄이기와 별도로 적용 · 선택은 저장됩니다."
                          disabled={busy || !window.assist} onClick={() => void call("draw-animations-set", { enabled: state.settings.drawAnimationsEnabled === false })}><span /></button>
                      </div>
                      </div>
                      <div
                        className="theme-options"
                        role="group"
                        aria-label="화면 테마"
                      >
                        <button
                          aria-pressed={theme === "dark"}
                          onClick={() => setTheme("dark")}
                        >
                          <Icon name="moon" size={17} /> 다크
                        </button>
                        <button
                          aria-pressed={theme === "light"}
                          onClick={() => setTheme("light")}
                        >
                          <Icon name="sun" size={17} /> 라이트
                        </button>
                      </div>
                      <TextSizeControl value={state.settings.textScale ?? appearance.defaultTextScale} disabled={busy || !window.assist} onCommit={scale => void call("text-scale-set", { scale })} />
                    </section>
                    <section className="panel demo-settings">
                      <h2>
                        <Icon name="activity" size={18} /> 연결 없이 체험하기
                      </h2>
                      <p>
                        샘플 채팅과 후원으로 투표와 추첨을 체험하세요.
                      </p>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => call("demo")}
                      >
                        <Icon name={state.demo ? "stop" : "play"} size={15} />
                        {state.demo ? "테스트 채팅 끄기" : "테스트 채팅 켜기"}
                      </button>
                    </section>
                  </div>
                ) : (
                  <div
                    className="settings-grid"
                    id="settings-platforms"
                    data-unlinked={!availablePlatforms.length}
                    data-selected-account={platformDetails}
                    role="tabpanel"
                    aria-label="플랫폼 연결 설정"
                  >
                    <div className="platform-overview" role="group" aria-label="플랫폼별 연결 상태">
                      {platforms.map(platform => {
                        const account = state.auth.accounts[platform];
                        const monitor = state.monitoring?.platforms?.[platform];
                        const live = account.connected ? (monitor ? monitor.live : state.livePlatforms?.[platform]) : null;
                        return <button key={platform} type="button" aria-pressed={platformDetails === platform}
                          onClick={() => setPlatformDetails(platform)}>
                          <strong><PlatformIcon platform={platform} size={18}/>{platformLabel(platform)}</strong>
                          {account.connected ? <>
                            <span>{account.name || "연결됨"}</span>
                            <span>{live == null ? "방송 미확인" : live ? "방송 중" : "방송 대기"}</span>
                            <span>채팅 · {state.connections[platform]}</span>
                          </> : availablePlatforms.length > 0 && <span>미연결</span>}
                        </button>;
                      })}
                    </div>
                    <section className="panel account-card chzzk-account">
                      <div className="panel-heading">
                        <div className="platform-heading">
                          {state.auth.accounts.chzzk.connected ? <BroadcastAvatar platform="chzzk" name={state.auth.accounts.chzzk.name} avatar={state.auth.accounts.chzzk.avatar}/> : <span className="platform-avatar">
                            <PlatformIcon platform="chzzk" size={26} />
                          </span>}
                          <div>
                            <h2>치지직</h2>
                            <span title={state.auth.accounts.chzzk.name}>
                              {state.auth.accounts.chzzk.connected
                                ? state.auth.accounts.chzzk.name
                                : "공개 방송 채팅"}
                            </span>
                          </div>
                        </div>
                        {state.auth.accounts.chzzk.connected && <span className="tag auto">채널 연결됨</span>}
                      </div>
                      <label>
                        치지직 채널 주소
                        <input
                          aria-label="치지직 채널 주소"
                          value={channelUrl}
                          onChange={(e) => setChannelUrl(e.target.value)}
                          placeholder={
                            state.auth.accounts.chzzk.channelId
                              ? "https://chzzk.naver.com/" +
                                state.auth.accounts.chzzk.channelId
                              : "https://chzzk.naver.com/채널ID"
                          }
                          maxLength={2048}
                        />
                      </label>
                      <div className="actions">
                        <button
                          className="primary"
                          disabled={busy || !channelUrl.trim()}
                          onClick={() =>
                            call("chzzk-select", { channel: channelUrl })
                          }
                        >
                          <Icon name="link" size={16} /> 치지직 연결
                        </button>
                        {state.auth.accounts.chzzk.connected && (
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              call("auth-logout", { platform: "chzzk" })
                            }
                          >
                            채널 연결 해제
                          </button>
                        )}
                      </div>
                      <div className="account-footer">
                        <div
                          className="account-status"
                          hidden={!state.auth.accounts.chzzk.connected && state.connections.chzzk === "미연결"}
                          title={state.connections.chzzk}
                        >
                          <i
                            className={
                              state.connections.chzzk === "연결됨"
                                ? "dot green"
                                : "dot"
                            }
                          />
                          채팅 · {state.connections.chzzk}
                        </div>
                        <details className="account-help">
                          <summary>
                            연결 안내
                            <Icon name="arrow" size={12} />
                          </summary>
                          <div className="info-popover">
                            <p>
                              공개 채팅을 로그인 없이 읽습니다. 번호 투표 안내는
                              복사해서 채팅에 올려주세요. 로그인이 필요한 방송은
                              지원하지 않습니다.
                            </p>
                          </div>
                        </details>
                      </div>
                    </section>
                    <section className="panel account-card youtube-account">
                      <div className="panel-heading">
                        <div className="platform-heading">
                          <span className="platform-avatar">
                            <PlatformIcon platform="youtube" size={27} />
                          </span>
                          <div>
                            <h2>YouTube</h2>
                            <span title={state.auth.accounts.youtube.name}>
                              {state.auth.accounts.youtube.connected
                                ? state.auth.accounts.youtube.name
                                : "실시간 채팅과 기본 투표"}
                            </span>
                          </div>
                        </div>
                        <span
                          className={
                            state.auth.accounts.youtube.connected
                              ? "tag youtube-tag"
                              : "tag"
                          }
                        >
                          {state.auth.accounts.youtube.removalPending ? "철회·삭제 재시도 필요" : state.auth.accounts.youtube.maintenancePending ? "보관 정책 적용 필요" : state.auth.accounts.youtube.consentRequired && state.auth.accounts.youtube.connected ? "약관 확인 필요" : state.auth.accounts.youtube.paused ? "연결 일시 중지" : state.auth.accounts.youtube.connected ? "계정 연결됨" : "계정 미연결"}
                        </span>
                      </div>
                      {!state.auth.accounts.youtube.connected && <div className="youtube-connect-info">
                        <Icon name="link" size={20} />
                        <div>
                          <p>방송 채널 소유자 계정으로 연결하세요.</p>
                        </div>
                      </div>}
                      <div className="actions">
                        <button
                          className="primary youtube-button"
                          disabled={
                            busy || !!state.auth.accounts.youtube.removalPending || !state.auth.accounts.youtube.configured
                          }
                          onClick={() => { setYoutubeConsentResume(false); setYoutubeConsentOpen(true); }}
                        >
                          <PlatformIcon platform="youtube" size={18} />
                          {state.auth.pending === "youtube"
                            ? "브라우저에서 로그인 중…"
                            : state.auth.accounts.youtube.connected
                              ? "계정 다시 연결"
                              : "YouTube 로그인"}
                        </button>
                        {state.auth.pending === "youtube" && (
                          <button
                            className="text-button"
                            onClick={() =>
                              void window.assist?.call("auth-cancel")
                            }
                          >
                            로그인 취소
                          </button>
                        )}
                        {state.auth.accounts.youtube.connected &&
                          !state.auth.pending && (
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() => {
                                if (state.auth.accounts.youtube.consentRequired || state.auth.accounts.youtube.maintenancePending) { setYoutubeConsentResume(true); setYoutubeConsentOpen(true); }
                                else void call("auth-youtube-pause", { paused: !state.auth.accounts.youtube.paused });
                              }}
                            >
                              {state.auth.accounts.youtube.consentRequired || state.auth.accounts.youtube.maintenancePending ? "약관 확인 및 연결 재개" : state.auth.accounts.youtube.paused ? "연결 재개" : "연결 일시 중지"}
                            </button>
                          )}
                        {(state.auth.accounts.youtube.connected || state.auth.accounts.youtube.removalPending) && !state.auth.pending && (
                          <button className="secondary" disabled={busy} onClick={() => call("auth-youtube-revoke")}>
                            {state.auth.accounts.youtube.removalPending ? "철회·삭제 재시도" : "권한 철회 및 데이터 삭제"}
                          </button>
                        )}
                      </div>
                      {state.auth.accounts.youtube.removalPending && <p className="config-hint" role="status">
                        {state.auth.accounts.youtube.localDataDeleted ? "YouTube 데이터는 삭제했습니다. 인터넷 연결 후 Google 권한 철회를 재시도합니다." : "YouTube 접근을 중지했습니다. 관련 데이터 정리가 끝날 때까지 새 연결과 기록 사용을 제한합니다. 앱을 다시 실행해도 정리를 이어갑니다."}
                      </p>}
                      {!state.auth.accounts.youtube.removalPending && (state.auth.accounts.youtube.consentRequired || state.auth.accounts.youtube.maintenancePending) && <p className="config-hint">YouTube 연결 전에 약관·개인정보·기존 기록의 30일 보관 정책을 확인합니다. 동의 전에는 YouTube 수집을 시작하지 않습니다.</p>}
                      {!state.auth.accounts.youtube.configured && (
                        <p className="config-hint">
                          앱의 YouTube 연결 설정이 준비 중입니다.
                        </p>
                      )}
                      <div className="account-footer">
                        <div
                          className="account-status"
                          hidden={!state.auth.accounts.youtube.connected && youtubeStatus === "미연결"}
                          title={youtubeStatus}
                        >
                          <i
                            className={
                              !youtubeError && state.connections.youtube === "연결됨"
                                ? "dot red"
                                : "dot"
                            }
                          />
                          {youtubeError ? "방송 확인" : "채팅"} · {youtubeStatus}
                        </div>
                        <details className="account-help">
                          <summary>
                            연결 안내
                            <Icon name="arrow" size={12} />
                          </summary>
                          <div className="info-popover">
                            <p>
                              로그인과 권한 승인은 브라우저에서 진행합니다.
                              연결한 채널과 계정은 다음 실행에도 유지됩니다.
                              연결 일시 중지는 토큰과 기록을 유지합니다. 권한 철회 및 데이터 삭제는 Google 접근 권한과 앱이 관리하는 YouTube 기록을 제거합니다.
                            </p>
                          </div>
                        </details>
                      </div>
                    </section>
                    <TwitchSettings
                      account={state.auth.accounts.twitch}
                      status={state.connections.twitch}
                      pending={state.auth.pending}
                      device={state.auth.twitchDevice}
                      busy={busy}
                      onLogin={() => void call("auth-login", { platform: "twitch" })}
                      onCancel={() => void window.assist?.call("auth-cancel")}
                      onLogout={() => void call("auth-logout", { platform: "twitch" })}
                    />
                    {availablePlatforms.length > 0 && <div className="connection-actions">
                      <div className="actions">
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => call("connect")}
                        >
                          <Icon name="refresh" size={16} /> 방송 채팅 다시 찾기
                        </button>
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() => call("disconnect")}
                        >
                          채팅 수집 중지
                        </button>
                      </div>
                    </div>}
                  </div>
                ))}
              <footer className="settings-credit">
                <span>Special Thanks to</span>{" "}
                <a href="https://www.youtube.com/@mo_ve_" target="_blank" rel="noopener noreferrer"
                  onClick={event => { if (window.assist) { event.preventDefault(); void call("thanks-open"); } }}>모베</a>
              </footer>
            </div>
          )}
          {tab === "home" && (
            <ToolsHome
              onOpen={(id) => changeScreen(() => setTab(id))}
              onSettings={() => openSettings("platforms")}
              onDemo={() => void call("demo", { enabled: !state.demo })}
              busy={busy}
              connectedPlatforms={availablePlatforms}
              recording={!!state.current}
              title={state.current?.title || ""}
              elapsed={elapsed}
              markers={state.current?.markers || []}
              demo={state.demo}
              activities={{
                raffle: {
                  active: !!state.audience?.raffle?.active,
                  label: state.audience?.raffle?.active
                    ? "모집 중"
                    : "시작하기",
                },
                poll: {
                  active: !!poll?.active,
                  label: poll?.active ? "투표 중" : "시작하기",
                },
                donation: {
                  active: !!state.audience?.donationPoll?.active,
                  label: state.audience?.donationPoll?.active
                    ? "투표 중"
                    : "시작하기",
                },
                roulette: {
                  active: rouletteSpinning,
                  label: rouletteSpinning ? "회전 중" : "시작하기",
                },
              }}
            />
          )}
          {tab === "raffle" && <RafflePage
            fullscreen={state.windowFrame.fullscreen}
            nameSize={state.settings.raffleNameSize}
            characterEnabled={state.settings.raffleCharacterEnabled === true}
            viewerChatOpen={!!state.viewerChat}
            active={active}
            raffle={state.audience?.raffle || null}
            available={availablePlatforms}
            livePlatforms={state.livePlatforms || {}}
            connections={state.connections}
            demo={state.demo}
            onSettings={() => openSettings("platforms")}
          />}
          {tab === "donation" && <DonationPage
            active={active}
            poll={state.audience?.donationPoll || null}
            available={availablePlatforms}
            livePlatforms={state.livePlatforms || {}}
            connections={state.connections}
            demo={state.demo}
            onSettings={() => openSettings("platforms")}
            canRoulette={!rouletteSpinning}
            onRoulette={(title, items) =>
              changeScreen(() => {
                if (rouletteSpinning) return;
                if(donationSource)sendToRoulette(title, items,{kind:'donation',id:donationSource.id});
              })
            }
          />}
          {tab === "roulette" && <RoulettePage
            active={active}
            imported={rouletteImport}
            canImport={rouletteSources.length>0}
            importOptions={rouletteSources}
            onImport={importRoulette}
            onSpinningChange={() => {}}
          />}
          {state.demo && (tab !== "poll" || broadcastView) && <footer className="demo-status"><span><Icon name="activity" size={14} /> 테스트 데이터 · 실제 집계가 아닙니다.</span></footer>}
          {livePollOptions&&tab==="poll"&&poll&&<LiveOptionsDialog kind="poll" value={poll} available={availablePlatforms} livePlatforms={state.livePlatforms||{}} onClose={()=>setLivePollOptions(false)}/>}
        </div>
      {youtubeConsentOpen && active && tab === "settings" && <YoutubeConsentDialog resume={youtubeConsentResume} onClose={() => setYoutubeConsentOpen(false)} onOpenLink={url => { void call("privacy-link-open", { url }); }} onAccept={async payload => {
        const result = await window.assist?.call("youtube-consent-accept", payload);
        if (!result?.ok) throw new Error(result?.error || "동의를 적용하지 못했습니다.");
        setYoutubeConsentOpen(false);
        void call(youtubeConsentResume ? "auth-youtube-pause" : "auth-login", youtubeConsentResume ? { paused: false } : { platform: "youtube" });
        return true;
      }} />}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Workspace empty={empty} Page={WorkspacePage} />
  </React.StrictMode>,
);
