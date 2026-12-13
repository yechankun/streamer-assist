const fs = require("node:fs");
const { defaultTextScale, textScales, defaultRaffleNameSize, raffleNameSizes, raffleNameSizeStep } = require("../resources/appearance.json");

const modifiers = ["CommandOrControl", "Alt", "Shift", "Super"];
const namedKeys = new Set([
  "Space",
  "Tab",
  "Enter",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Up",
  "Down",
  "Left",
  "Right",
  "Plus",
  "numadd",
  "numsub",
  "nummult",
  "numdiv",
  "numdec",
]);
function normalizeShortcut(value) {
  if (typeof value !== "string" || value.length > 80)
    throw new Error("올바른 단축키를 눌러 주세요.");
  const parts = value
    .split("+")
    .map((part) =>
      ["Control", "Ctrl"].includes(part) ? "CommandOrControl" : part,
    );
  const key = parts.pop();
  if (
    !key ||
    !(
      namedKeys.has(key) ||
      /^[A-Z0-9]$/.test(key) ||
      /^F([1-9]|1[0-9]|2[0-4])$/.test(key) ||
      /^num[0-9]$/.test(key) ||
      /^[,./;\x27\x60\[\]\\=-]$/.test(key)
    )
  )
    throw new Error("지원하지 않는 키입니다. 다른 키를 눌러 주세요.");
  if (
    new Set(parts).size !== parts.length ||
    parts.some((part) => !modifiers.includes(part))
  )
    throw new Error("올바른 단축키 조합을 눌러 주세요.");
  if (!parts.length && !/^F([1-9]|1[0-9]|2[0-4])$/.test(key))
    throw new Error(
      "Ctrl, Alt, Shift 또는 Windows 키를 함께 누르세요. F1~F24는 단독으로 사용할 수 있습니다.",
    );
  const normalized = [
    ...modifiers.filter((part) => parts.includes(part)),
    key,
  ].join("+");
  if (normalized === "F11")
    throw new Error("F11은 전체화면 전환에 사용합니다. 다른 단축키를 눌러 주세요.");
  if (
    [
      "Alt+F4",
      "CommandOrControl+Alt+Delete",
      "Super+L",
      "Super+D",
      "Super+Tab",
    ].includes(normalized)
  )
    throw new Error(
      "Windows에서 사용하는 조합입니다. 다른 단축키를 눌러 주세요.",
    );
  return normalized;
}
function shortcutLabel(value) {
  return value.replace("CommandOrControl", "Ctrl").replace("Super", "Win");
}
function normalizeSpeechVoice(value) {
  if (value === null) return null;
  if (!value || !["native", "browser"].includes(value.backend) || typeof value.voice !== "string" || !value.voice.trim() || value.voice.length > 512 ||
      typeof value.lang !== "string" || value.lang.length > 40 || /[\u0000-\u001f\u007f]/.test(value.voice + value.lang) || typeof value.local !== "boolean")
    throw Error("사용할 음성을 다시 선택하세요.");
  return { backend: value.backend, voice: value.voice, lang: value.lang, local: value.backend === "native" || value.local };
}

class Preferences {
  constructor({
    file,
    defaultShortcut,
    shortcuts,
    onMark,
    onShortcutState = () => {},
    write = atomicWrite,
  }) {
    this.file = file;
    this.defaultShortcut = normalizeShortcut(defaultShortcut);
    this.shortcuts = shortcuts;
    this.onMark = onMark;
    this.onShortcutState=onShortcutState;
    this.write = write;
    this.capturing = false;
    this.value = {
      shortcut: this.defaultShortcut,
      trayEnabled: true,
      lowMemory: false,
      excludeWorkspaceCapture: false,
      autoRecord: true,
      textScale: defaultTextScale,
      raffleNameSize: defaultRaffleNameSize,
      raffleCharacterEnabled: false,
      broadcastProfile: null,
      drawAnimationsEnabled: true,
      chatCaptureMode: "live",
      replayAutoAnalyze: false,
      speechVoice: null,
      chatSpeechEnabled: false,
    };
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      let shortcut = this.defaultShortcut;
      let speechVoice = null;
      try { speechVoice = normalizeSpeechVoice(saved.speechVoice); } catch {}
      try {
        shortcut = normalizeShortcut(saved.shortcut);
      } catch {}
      this.value = {
        autoRecord:
          typeof saved.autoRecord === "boolean" ? saved.autoRecord : true,
        shortcut,
        speechVoice,
        chatSpeechEnabled: saved.chatSpeechEnabled === true,
        excludeWorkspaceCapture: saved.excludeWorkspaceCapture === true,
        lowMemory: saved.lowMemory === true,
        textScale: textScales.includes(saved.textScale) ? saved.textScale : defaultTextScale,
        raffleNameSize: raffleNameSizes.includes(saved.raffleNameSize) ? saved.raffleNameSize : defaultRaffleNameSize,
        raffleCharacterEnabled: saved.raffleCharacterEnabled === true,
        broadcastProfile: ["chzzk","youtube","twitch"].includes(saved.broadcastProfile) ? saved.broadcastProfile : null,
        drawAnimationsEnabled: saved.drawAnimationsEnabled !== false,
        trayEnabled:
          typeof saved.trayEnabled === "boolean" ? saved.trayEnabled : true,
        chatCaptureMode: ["live","deferred","replay"].includes(saved.chatCaptureMode) ? saved.chatCaptureMode : "live",
        replayAutoAnalyze: saved.replayAutoAnalyze === true,
      };
    }
  }
  register(value = this.value.shortcut) {
    if(this.closed)return false;
    const registered=(
      this.shortcuts.isRegistered(value) ||
      this.shortcuts.register(value, this.onMark)
    );
    if(value===this.value.shortcut){
      this.cancelShortcutRetry();
      if(!registered&&!this.capturing)this.retryShortcut();
      this.notifyShortcut();
    }
    return registered;
  }
  notifyShortcut(){
    const state=this.snapshot(),signature=JSON.stringify([state.shortcut,state.shortcutCapturing,state.shortcutRegistered]);
    if(signature!==this.shortcutState){this.shortcutState=signature;this.onShortcutState(state);}
  }
  cancelShortcutRetry(){clearTimeout(this.shortcutRetry);this.shortcutRetry=null;}
  retryShortcut(){
    if(this.closed||this.capturing||this.shortcutRetry)return;
    this.shortcutRetry=setTimeout(()=>{this.shortcutRetry=null;if(this.closed||this.capturing)return;try{this.register();}catch{this.retryShortcut();this.notifyShortcut();}},1000);
    this.shortcutRetry.unref?.();
  }
  beginCapture() {
    this.cancelShortcutRetry();
    this.capturing = true;
    this.shortcuts.unregister(this.value.shortcut);
    this.notifyShortcut();
  }
  cancelCapture() {
    this.capturing = false;
    if (!this.register())
      throw new Error(
        "기존 단축키를 등록하지 못했습니다. 다른 단축키를 지정하세요.",
      );
  }
  setShortcut(value) {
    try {
      const next = normalizeShortcut(value);
      const previous = this.value.shortcut;
      if (next !== previous && this.shortcuts.isRegistered(next))
        throw new Error(
          "이미 사용 중인 단축키입니다. 다른 조합을 눌러 주세요.",
        );
      if (!this.register(next))
        throw new Error(
          "다른 앱이나 Windows에서 사용 중인 단축키입니다. 다른 조합을 눌러 주세요.",
        );
      try {
        this.write(this.file, { ...this.value, shortcut: next });
      } catch (error) {
        if (next !== previous) this.shortcuts.unregister(next);
        throw new Error("단축키 설정을 저장하지 못했습니다.");
      }
      if (next !== previous) this.shortcuts.unregister(previous);
      this.value.shortcut = next;
      this.capturing = false;
      this.cancelShortcutRetry();this.notifyShortcut();
    } catch (error) {
      this.capturing = false;
      this.register();
      throw error;
    }
  }
  setCaptureExclusion(enabled) {
    if (typeof enabled !== "boolean") throw Error("작업 창 캡처 설정을 확인하세요.");
    this.write(this.file, { ...this.value, excludeWorkspaceCapture: enabled });
    this.value.excludeWorkspaceCapture = enabled;
  }
  static lowMemoryAtStartup(file) {
    // Normal preferences loading handles corrupt files after app readiness.
    try { return JSON.parse(fs.readFileSync(file, "utf8"))?.lowMemory === true; }
    catch { return false; }
  }
  setLowMemory(enabled) {
    if (typeof enabled !== "boolean") throw Error("메모리 절약 설정을 확인하세요.");
    this.write(this.file, { ...this.value, lowMemory: enabled });
    this.value.lowMemory = enabled;
  }
  setTray(enabled) {
    if (typeof enabled !== "boolean")
      throw new Error("올바른 트레이 설정이 아닙니다.");
    this.write(this.file, { ...this.value, trayEnabled: enabled });
    this.value.trayEnabled = enabled;
  }
  setAutoRecord(enabled) {
    if (typeof enabled !== "boolean")
      throw new Error("자동 방송 감지 설정을 확인하세요.");
    this.write(this.file, { ...this.value, autoRecord: enabled });
    this.value.autoRecord = enabled;
  }
  setTextScale(scale) {
    if (!textScales.includes(scale)) throw new Error("지원하는 글자 크기를 선택하세요.");
    this.write(this.file, { ...this.value, textScale: scale });
    this.value.textScale = scale;
  }
  setSpeechVoice(value) {
    const speechVoice = normalizeSpeechVoice(value);
    this.write(this.file, { ...this.value, speechVoice });
    this.value.speechVoice = speechVoice;
  }
  setChatSpeech(enabled) {
    if (typeof enabled !== "boolean") throw Error("채팅 음성 설정을 확인하세요.");
    this.write(this.file, { ...this.value, chatSpeechEnabled: enabled });
    this.value.chatSpeechEnabled = enabled;
  }
  adjustRaffleNameSize(delta) {
    if(delta!==raffleNameSizeStep&&delta!==-raffleNameSizeStep)throw new Error("지원하는 참여자 이름 크기를 선택하세요.");
    const index=raffleNameSizes.indexOf(this.value.raffleNameSize),next=Math.min(raffleNameSizes.length-1,Math.max(0,index+Math.sign(delta)));
    if(next!==index)this.setRaffleNameSize(raffleNameSizes[next]);
  }
  setRaffleNameSize(size) {
    if (!raffleNameSizes.includes(size)) throw new Error("지원하는 참여자 이름 크기를 선택하세요.");
    this.write(this.file, { ...this.value, raffleNameSize: size });
    this.value.raffleNameSize = size;
  }
  setRaffleCharacter(enabled) {
    if (typeof enabled !== "boolean") throw new Error("당첨자 캐릭터 표시 설정을 확인하세요.");
    this.write(this.file, { ...this.value, raffleCharacterEnabled: enabled });
    this.value.raffleCharacterEnabled = enabled;
  }
  setDrawAnimations(enabled) {
    if (typeof enabled !== "boolean") throw new Error("추첨·룰렛 연출 설정을 확인하세요.");
    this.write(this.file, { ...this.value, drawAnimationsEnabled: enabled });
    this.value.drawAnimationsEnabled = enabled;
  }
  setBroadcastProfile(platform) {
    if (platform !== null && !["chzzk","youtube","twitch"].includes(platform)) throw Error("대표 방송 플랫폼을 확인하세요.");
    this.write(this.file,{...this.value,broadcastProfile:platform});
    this.value.broadcastProfile = platform;
  }
  snapshot() {
    return {
      ...this.value,
      defaultShortcut: this.defaultShortcut,
      shortcutCapturing: this.capturing,
      shortcutRegistered: this.shortcuts.isRegistered(this.value.shortcut),
    };
  }
  close(){this.closed=true;this.cancelShortcutRetry();}
  setCaptureMode(mode,autoAnalyze){
    if(mode===undefined&&autoAnalyze===undefined || mode!==undefined&&!["live","deferred","replay"].includes(mode) || autoAnalyze!==undefined&&typeof autoAnalyze!=="boolean")throw Error("채팅 수집 방식을 확인하세요.");
    const next={...this.value,...(mode!==undefined?{chatCaptureMode:mode}:{}),...(autoAnalyze!==undefined?{replayAutoAnalyze:autoAnalyze}:{})};
    this.write(this.file,next);this.value=next;
  }
}
function atomicWrite(file, value) {
  const temp = file + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}
module.exports = { Preferences, normalizeShortcut, shortcutLabel, normalizeSpeechVoice };
