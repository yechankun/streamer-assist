import { useEffect, useRef, useState } from "react";
import type { WinnerChatMessage } from "./audience-types";
import { Icon } from "./icons";
import { SpeechVoiceDialog } from "./speech-voice-dialog";
import { useChatSpeech } from "./use-chat-speech";
import { useChatSpeechPreference } from "./chat-speech-preference";
import { ChatVisibilityButton, useChatVisibility } from "./chat-visibility";

type SpeechProps = {
  channel: string; active: boolean; messages: WinnerChatMessage[]; messageCount: number;
};

export function ChatSpeechButton(props: SpeechProps) {
  const { hidden, revision } = useChatVisibility();
  const openedAtRevision = useRef(revision);
  return <div className="chat-speech-control">
    <ChatVisibilityButton />
    <ChatReader key={revision} {...props} active={props.active && !hidden} resuming={revision !== openedAtRevision.current} />
  </div>;
}

function ChatReader({ channel, active, messages, messageCount, resuming }: SpeechProps & { resuming: boolean }) {
  const [settings, setSettings] = useState(false);
  const preference = useChatSpeechPreference();
  const [saveError, setSaveError] = useState("");
  const [visible, setVisible] = useState(!document.hidden);
  // A resume, like enabling speech, gives only the requesting window the
  // first turn. A slower background voice lookup cannot take ownership.
  const resumePending = useRef(resuming);
  const [voiceRevision, setVoiceRevision] = useState(0), previouslyEnabled = useRef(preference.enabled);
  const lastSeen = useRef(messageCount), currentCount = useRef(messageCount);
  currentCount.current = messageCount;
  const readFromOpening = useRef(preference.enabled), openingChannel = useRef(channel);
  if(openingChannel.current!==channel){openingChannel.current=channel;readFromOpening.current=preference.enabled;lastSeen.current=messageCount;}
  const reader = useChatSpeech(channel, active && !settings, (firstRead, shared) => {
    resumePending.current = false;
    // The winner can send messages while the draw animation is still playing.
    if (firstRead && readFromOpening.current) lastSeen.current = 0;
    else if (shared) lastSeen.current = currentCount.current;
    readFromOpening.current = false;
  }, () => setVoiceRevision(value => value + 1));
  useEffect(() => { if (!active) setSettings(false); }, [active]);
  useEffect(() => { const update = () => setVisible(!document.hidden); document.addEventListener("visibilitychange", update); return () => document.removeEventListener("visibilitychange", update); }, []);
  // Start once per opening/preference change. Losing queue ownership must not
  // start a loop that steals speech back from another window or a preview.
  useEffect(() => {
    const activation = resumePending.current || (!previouslyEnabled.current && preference.enabled) ? "preference" : "open";
    previouslyEnabled.current = preference.enabled;
    if (!active || !visible || !preference.enabled || settings) {
      // Keep the initial unread position while settings interrupt the opening
      // delay. Once reading has begun, settings pause fresh automatic reading.
      if (!active || !preference.enabled || settings && !readFromOpening.current) lastSeen.current = currentCount.current;
      if(!preference.enabled)readFromOpening.current = false;
      reader.stop();
      return;
    }
    void reader.start(undefined, false, undefined, readFromOpening.current, activation);
    return () => reader.stop();
  }, [channel, active, visible, preference.enabled, settings, voiceRevision]);
  useEffect(() => {
    if (!preference.enabled || !active || settings) {
      if (!preference.enabled || !active || !readFromOpening.current) lastSeen.current = messageCount;
      return;
    }
    if (!reader.enabled || document.hidden) return;
    const from = lastSeen.current, delta = Math.max(0, messageCount - from); lastSeen.current = messageCount;
    if (!delta) return;
    // The shared queue starts the first message and bounds its waiting backlog.
    // Trimming here would discard it before an idle queue can start playback.
    for (const message of messages.slice(-delta)) {
      if (message.position === undefined || message.position > from) void reader.speak(message.text,message.token);
    }
  }, [messages, messageCount, reader.enabled, active, channel, preference.enabled, settings]);
  const failedEnabled = !!reader.error && preference.enabled;
  const speechOn = active && (reader.enabled || failedEnabled);
  const retry = async () => {
    setSaveError("");
    try {
      await preference.setEnabled(true);
      await reader.start(undefined, false, undefined, readFromOpening.current);
    } catch (cause) { setSaveError(cause instanceof Error ? cause.message : "음성 설정을 저장하지 못했습니다."); }
  };
  const toggle = async () => {
    setSaveError("");
    const next = !speechOn && !reader.pending;
    try {
      await preference.setEnabled(next);
      if (!next) { reader.stop(); reader.clearError(); }
      // If another window took ownership or a voice failed to start, the saved
      // preference is already on; this click retries rather than muting it.
      if (next && preference.enabled) {
        lastSeen.current = currentCount.current;
        await reader.start(undefined, false, undefined, readFromOpening.current);
      }
    }
    catch (cause) { setSaveError(cause instanceof Error ? cause.message : "음성 설정을 저장하지 못했습니다."); }
  };
  return <>
    <button className={"icon-button chat-speech-toggle" + (speechOn ? " enabled" : "")} type="button" aria-label={speechOn || reader.pending ? "채팅 TTS 끄기" : "채팅 TTS 켜기"}
      aria-pressed={speechOn} aria-busy={reader.pending} title={reader.pending ? "음성 준비 중 · 눌러서 취소" : failedEnabled ? "음성을 사용할 수 없음 · 눌러서 자동 읽기 끄기" : reader.enabled ? "채팅 읽기 켜짐 · 눌러서 끄기" : "채팅 읽기"}
      disabled={!window.assist || !active} onClick={() => void toggle()}><Icon name={speechOn ? "volume" : "volumeOff"} size={21} /></button>
    <button className="icon-button chat-voice-settings" type="button" aria-label="TTS 음성 설정" title="음성 선택·미리듣기" disabled={!window.assist || !active}
      onClick={() => { reader.stop(); setSettings(true); }}><Icon name="settings" size={16} /></button>
    {(saveError || reader.error) && !settings && <span className="chat-speech-error" role="alert">{saveError || reader.error}
      {reader.error && preference.enabled && <button type="button" className="text-button" aria-label="채팅 음성 다시 시도" disabled={reader.pending} onClick={() => void retry()}>다시 시도</button>}</span>}
    {settings && active && <SpeechVoiceDialog channel={channel + ":preview"} onClose={() => setSettings(false)} />}
  </>;
}
