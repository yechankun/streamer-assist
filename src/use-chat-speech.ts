import { useEffect, useRef, useState } from "react";
import { automaticBrowserVoice, findBrowserVoice, type SpeechChoice } from "./speech-voices";

// One main-process queue arbitrates native and Web Speech playback across windows.
export function useChatSpeech(channel: string, active: boolean, onStarted?: (firstRead: boolean, shared?: boolean) => void, onSelectionChanged?: () => void) {
  const [enabled, setEnabled] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState("");
  const generation = useRef(0), shown = useRef(active), voice = useRef<SpeechSynthesisVoice | null>(null), utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const session = useRef("");
  const starting = useRef<{ request: number; preview: boolean } | null>(null);
  const selectionChanged = useRef(onSelectionChanged); selectionChanged.current = onSelectionChanged;
  shown.current = active;
  const cancelBrowser = () => {
    if (!utterance.current) return;
    utterance.current = null; window.speechSynthesis?.cancel();
  };
  const stop = () => {
    const stoppedSession = session.current; session.current = "";
    generation.current++; cancelBrowser(); setEnabled(false); setPending(false);
    if (stoppedSession) void window.assist?.speech("stop", { channel, session: stoppedSession }).catch(() => {});
  };
  useEffect(() => {
    if (!active) stop();
    const visibility = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", visibility);
    const off = window.assist?.subscribeSpeech(status => {
      if (status.channel === "selection") {
        if (shown.current && (status.restartChannel === channel || starting.current && !starting.current.preview)) selectionChanged.current?.();
        return;
      }
      if (status.channel !== channel || status.session !== session.current) return;
      if(status.cancelUtterance)cancelBrowser();
      if (!status.active) { if (!status.error) generation.current++; setEnabled(false); setPending(false); cancelBrowser(); }
      if (status.active && status.resumed) {
        if(!shown.current||document.hidden){stop();return;}
        generation.current++; setPending(false); setError(""); onStarted?.(status.firstRead === true, status.shared === true); setEnabled(true);
      }
      if (status.error) setError(status.error);
      if (status.active && status.utterance) {
        const { id, text } = status.utterance;
        const playingSession = session.current;
        const complete = (error = false) => { void window.assist?.speech("complete", { channel, session: playingSession, id, error }).catch(() => stop()); };
        if (!shown.current || document.hidden || !voice.current) { complete(true); return; }
        try {
          const prompt = new SpeechSynthesisUtterance(text);
          prompt.voice = voice.current; prompt.lang = voice.current.lang;
          utterance.current = prompt;
          const done = (failed: boolean) => { if (utterance.current !== prompt) return; utterance.current = null; complete(failed); };
          prompt.onend = () => done(false); prompt.onerror = () => done(true);
          prompt.onboundary=event=>{
            if(utterance.current!==prompt)return;
            void window.assist?.speech('progress',{channel,session:playingSession,id,position:event.elapsedTime*1000,character:event.charIndex}).catch(()=>{});
          };
          window.speechSynthesis.speak(prompt);
        } catch { utterance.current = null; complete(true); }
      }
    });
    return () => { generation.current++; cancelBrowser(); document.removeEventListener("visibilitychange", visibility); off?.(); if (session.current) void window.assist?.speech("stop", { channel, session: session.current }).catch(() => {}); };
  }, [channel, active]);
  const start = async (choice?: SpeechChoice | null, preview = false, selectionRevision?: number, readOpening = true, activation: "open" | "preference" | "manual" = "manual") => {
    const request = ++generation.current; setPending(true); setError("");
    starting.current = { request, preview };
    try {
      if (choice === undefined) {
        const reply = await window.assist?.speech("selection", { channel });
        if (!reply?.ok) throw Error(reply?.error || "음성 설정을 읽지 못했습니다.");
        choice = reply.data?.selection ?? null;
        selectionRevision = reply.data?.revision;
      }
      const selectedVoice = choice?.backend === "browser" ? await findBrowserVoice(choice) : null;
      if (request !== generation.current || !shown.current || document.hidden) return false;
      voice.current = selectedVoice;
      let startedSession = crypto.randomUUID(); session.current = startedSession;
      let reply = await window.assist?.speech("start", { channel, session: startedSession, choice, preview, revision: selectionRevision, readOpening, activation });
      if (!reply?.ok && reply?.data?.fallbackLocal && choice === null) {
        const fallback = await automaticBrowserVoice();
        if (request !== generation.current || !shown.current || document.hidden) return false;
        if (fallback) {
          setError(""); setPending(true);
          voice.current = await findBrowserVoice(fallback);
          if (request !== generation.current || !shown.current || document.hidden) return false;
          startedSession = crypto.randomUUID(); session.current = startedSession;
          reply = await window.assist?.speech("start", { channel, session: startedSession, choice: fallback, preview, revision: selectionRevision, readOpening, activation });
        }
      }
      if (request !== generation.current || !shown.current || document.hidden) {
        // A suspended session may already have resumed while its original
        // start reply was in flight. Only an actual close/stop invalidates it.
        if (session.current !== startedSession || !shown.current || document.hidden) void window.assist?.speech("stop", { channel, session: startedSession });
        return false;
      }
      if (!reply?.ok) throw Error(reply?.error || "음성을 사용할 수 없습니다.");
      if (reply.data?.active) { setError(""); onStarted?.(reply.data.firstRead === true); }
      setEnabled(reply.data?.active === true); return reply.data?.active === true;
    } catch (cause) { if (request === generation.current) setError(cause instanceof Error ? cause.message : "음성을 사용할 수 없습니다."); return false; }
    finally { if (starting.current?.request === request) starting.current = null; if (request === generation.current) setPending(false); }
  };
  const speak = async (text: string,token?:string) => {
    try {
      const reply = await window.assist?.speech("speak", { channel, session: session.current, text,token });
      if (!reply?.ok) { setError(reply?.error || "음성을 재생하지 못했습니다."); stop(); }
      else if (reply.data?.accepted === false) { cancelBrowser(); setEnabled(false); }
    } catch { setError("음성을 재생하지 못했습니다."); stop(); }
  };
  return { enabled, pending, error, start, stop, speak, clearError: () => setError("") };
}
