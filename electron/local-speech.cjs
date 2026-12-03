const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const fs = require("node:fs"), path = require("node:path");
const unavailable = "Windows 음성을 사용할 수 없습니다. Windows 설정의 음성 언어와 오디오 출력을 확인하세요.";
const unavailableError = () => Object.assign(Error(unavailable), { code: 'NATIVE_SPEECH_UNAVAILABLE' });
const same = (a, b) => a && b && a.windowId === b.windowId && a.channel === b.channel && (!a.session || !b.session || a.session === b.session);
const channelKey = owner => JSON.stringify([owner.windowId, owner.channel]);
const characters = new Intl.Segmenter("ko", { granularity: "grapheme" });

class LocalSpeech {
  constructor({ notify = () => {}, canResume = () => true, onResume = () => ({}), spawnProcess = spawn, platform = process.platform } = {}) {
    Object.assign(this, { notify, canResume, onResume, spawnProcess, platform });
    this.queue = []; this.sequence = 0; this.generation = 0; this.owner = null; this.child = null; this.active = null;
    this.suspended = []; this.currentRequest = null;
    this.failed = new Map(); this.recoveredTokens = new Set();
  }
  worker() {
    if (this.ready) return this.ready;
    if (this.platform !== "win32") return Promise.reject(unavailableError());
    const script = fs.readFileSync(path.join(__dirname, "tts-worker.ps1"), "utf8");
    const executable = path.join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    const child = this.spawnProcess(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    this.ready = new Promise((resolve, reject) => {
      let buffer = "", settled = false;
      const timeout = setTimeout(() => fail(), 10000);
      const fail = () => {
        if (!settled) { settled = true; clearTimeout(timeout); reject(unavailableError()); }
        if (this.child !== child) return;
        this.child = null; this.ready = null; child.kill();
        this.stopNative(unavailable);
      };
      child.once("error", fail); child.once("exit", fail); child.stdin.on("error", fail);
      // PowerShell diagnostics can contain source fragments: never surface them.
      child.stderr.on("data", () => {});
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", chunk => {
        buffer += chunk; if (buffer.length > 65536) { fail(); return; }
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
          let message; try { message = JSON.parse(line); } catch { continue; }
          if (message.event === "ready" && !settled) {
            settled = true; clearTimeout(timeout);
            resolve({ voice: String(message.voice || "Windows").slice(0, 160), voices: (Array.isArray(message.voices) ? message.voices : [])
              .filter(row => typeof row.name === "string" && typeof row.lang === "string")
              .map(row => ({ name: row.name.slice(0, 160), lang: row.lang.slice(0, 40) })) });
          }
          else if (message.event === "error") fail();
          else if (message.event === "progress" && this.child === child && this.choice?.backend !== "browser") this.progress(this.owner,message.id,message);
          else if (message.event === "done" && message.id === this.active?.id) {
            if (message.error) fail(); else this.complete(this.owner, message.id);
          }
        }
      });
    });
    return this.ready;
  }
  async start(owner, choice = null, preview = false, delayMs = 0, automatic = false) {
    const previous = this.currentRequest;
    this.suspended = this.suspended.filter(request => !same(request.owner, owner) && this.canResume(request.owner));
    const shared = previous && !previous.preview && previous.owner.windowId !== owner.windowId && previous.owner.channel === owner.channel && owner.channel.startsWith('winner:');
    const request = { owner, choice, preview, readyAt: Date.now() + delayMs };
    if (automatic && !preview && previous && (previous.preview || shared && this.canResume(previous.owner))) {
      this.suspended.push({ ...request, shared: !!shared });
      return { active: false };
    }
    const suspend = previous && !previous.preview && !same(previous.owner, owner) && this.canResume(previous.owner);
    if (suspend) this.suspended.push(previous);
    this.stopCurrent(undefined, suspend ? { suspended: true } : {});
    return this.activate(request);
  }
  async activate(request, resuming = false) {
    const { owner, choice, preview } = request, generation = ++this.generation;
    this.owner = owner; this.choice = choice; this.preview = preview; this.currentRequest = request; request.ready = false;
    try {
      const ready = choice?.backend === "browser" ? { voice: choice.voice } : this.worker();
      const remaining = Math.max(0, request.readyAt - Date.now());
      const [status] = await Promise.all([ready, remaining ? delay(remaining) : undefined]);
      if (generation !== this.generation || !same(this.owner, owner)) return { active: false };
      if (resuming && !this.canResume(owner)) { this.stop(owner); return { active: false }; }
      if (choice?.backend === "native" && !status.voices?.some(row => row.name === choice.voice)) throw Error("선택한 음성이 없습니다. 음성을 다시 선택하세요.");
      const retry = !preview && this.failed.get(channelKey(owner));
      if (retry) {
        this.failed.delete(channelKey(owner));
        if (choice?.local !== false) {
          this.queue = retry.rows.filter(row => !row.source?.deleted).map(row => ({ ...row, id: ++this.sequence }));
          this.recoveredTokens = new Set(this.queue.map(row => row.token).filter(Boolean));
        }
      }
      request.ready = true;
      if (resuming) this.notify(owner, { active: true, resumed: true, shared: request.shared === true, ...this.onResume(owner) });
      this.pump();
      return { active: true, ...status };
    } catch (error) {
      if (generation === this.generation && same(this.owner, owner)) { this.stopCurrent(error.message); this.resume(); }
      throw error;
    }
  }
  resume() {
    if (this.owner) return;
    while (this.suspended.length) {
      const request = this.suspended.pop();
      if (!this.canResume(request.owner)) continue;
      void this.activate(request, true).catch(() => {});
      return;
    }
  }
  speak(owner, text, {source,onError,token}={}) {
    if (!same(this.owner, owner)) return false;
    if(source?.deleted)return true;
    if (token) {
      const existing = [this.active, ...this.queue].find(row => row?.token === token);
      if (existing) { if (onError) existing.onError = onError; return true; }
      if (this.recoveredTokens.has(token)) return true;
    }
    if (typeof text !== "string" || text.length > 10000) throw Error("읽을 채팅을 확인하세요.");
    const clean = [...characters.segment(text.replace(/[\u0000-\u001f\u007f]/g, " ").trim())]
      .slice(0, 500).map(part => part.segment).join("");
    if (!clean) return true; // Ignoring a silent message does not mute this owner.
    this.queue.push({ id: ++this.sequence, text: clean,...(source?{source}:{}),...(onError?{onError}:{}),...(token?{token}:{}) });
    // Prefer fresh reactions to an ever-growing audio backlog.
    if (this.queue.length > 5) this.queue.shift();
    this.pump(); return true;
  }
  pump() {
    this.queue=this.queue.filter(row=>!row.source?.deleted);
    if (this.active || !this.owner || !this.queue.length) return;
    this.active = this.queue.shift();
    const id = this.active.id, owner = this.owner;
    // Boundary-less engines need an initial allowance for a long request. Once
    // real audio/text progress arrives, detect sixty seconds of inactivity.
    const length=[...characters.segment(this.active.text)].length;
    this.playbackProgress={id,position:0,character:0,observed:false,advanced:false,grace:Math.max(60000,length*500+15000)};
    this.armPlaybackTimeout(owner,id);
    if (this.choice?.backend === "browser") this.notify(owner, { active: true, utterance: {id:this.active.id,text:this.active.text} });
    else this.write({ action: "speak", id:this.active.id,text:this.active.text, voice: this.choice?.voice || "" });
  }
  armPlaybackTimeout(owner,id) {
    if(!same(this.owner,owner)||this.active?.id!==id)return;
    clearTimeout(this.playbackTimeout);
    this.playbackTimeout=setTimeout(()=>this.complete(owner,id,true),this.playbackProgress.advanced?60000:this.playbackProgress.grace);
    this.playbackTimeout.unref?.();
  }
  progress(owner,id,progress={}) {
    if(!same(this.owner,owner)||this.active?.id!==id||this.playbackProgress?.id!==id)return false;
    const previous=this.playbackProgress;
    const validPosition=Number.isFinite(progress.position)&&progress.position>=0,validCharacter=Number.isSafeInteger(progress.character)&&progress.character>=0&&progress.character<=this.active.text.length;
    if(!validPosition&&!validCharacter)return false;
    const position=validPosition?progress.position:previous.position;
    const character=validCharacter?progress.character:previous.character;
    const observed=previous.observed;previous.observed=true;
    if(position<=previous.position&&character<=previous.character)return false;
    // The first boundary at character zero only signals the start of a word;
    // a long unbroken word must keep its initial reading allowance.
    previous.advanced||=character>0||observed&&position>previous.position;
    previous.position=Math.max(previous.position,position);previous.character=Math.max(previous.character,character);
    this.armPlaybackTimeout(owner,id);return true;
  }
  complete(owner, id, error = false) {
    if (!same(this.owner, owner) || this.active?.id !== id) return;
    if (error) { this.stopCurrent("음성을 재생하지 못했습니다. 다른 음성을 선택하세요."); this.resume(); return; }
    clearTimeout(this.playbackTimeout); this.active = null;this.playbackProgress=null;
    if (this.preview && !this.queue.length) { this.stopCurrent(); this.resume(); }
    else this.pump();
  }
  write(value) { if (this.child?.stdin.writable) this.child.stdin.write(JSON.stringify(value) + "\n"); }
  stopCurrent(error, status = {}) {
    clearTimeout(this.playbackTimeout);
    this.playbackProgress=null;
    if (error) for (const row of [this.active, ...this.queue]) row?.onError?.();
    const owner = this.owner; this.owner = null; this.currentRequest = null; this.queue = []; this.active = null; this.choice = null; this.preview = false; this.recoveredTokens.clear();
    this.write({ action: "cancel" });
    if (owner) this.notify(owner, { active: false, ...status, ...(error ? { error } : {}) });
  }
  pruneDeleted(){
    this.queue=this.queue.filter(row=>!row.source?.deleted);
    for (const [key, retry] of this.failed) {
      retry.rows = retry.rows.filter(row => !row.source?.deleted);
      if (!retry.rows.length) this.failed.delete(key);
    }
    if(!this.active?.source?.deleted)return;
    const id=this.active.id;clearTimeout(this.playbackTimeout);this.active=null;
    if(this.choice?.backend==='browser')this.notify(this.owner,{active:true,cancelUtterance:id});
    else this.write({action:'cancel'});
    this.pump();
  }
  remove(matches) {
    this.suspended = this.suspended.filter(request => !matches(request.owner));
    for (const [key, retry] of this.failed) if (matches(retry.owner)) this.failed.delete(key);
    if (this.owner && matches(this.owner)) { this.generation++; this.stopCurrent(); this.resume(); }
  }
  stop(owner) { this.remove(current => same(current, owner)); }
  stopWindow(windowId) { this.remove(owner => owner.windowId === windowId); }
  stopChannel(channel) { this.remove(owner => owner.channel === channel); }
  stopChats() { this.failed.clear(); this.suspended = []; if (this.owner && !this.preview) { this.generation++; this.stopCurrent(); } }
  stopNative(error) {
    this.suspended = this.suspended.filter(request => request.choice?.backend === "browser");
    if(this.owner&&this.choice?.backend!=="browser"){
      const rows = [this.active, ...this.queue].filter(row => row && !row.source?.deleted);
      if (!this.preview && rows.length) {
        this.failed.set(channelKey(this.owner), { owner: this.owner, rows });
        if (this.failed.size > 16) this.failed.delete(this.failed.keys().next().value);
      }
      this.generation++;this.stopCurrent(error);this.resume();
    }
  }
  stopAll(error) { this.failed.clear(); this.suspended = []; this.generation++; this.stopCurrent(error); }
  close() {
    this.stopAll();
    const child = this.child; this.child = null; this.ready = null;
    child?.stdin.end(); child?.kill();
  }
}
module.exports = { LocalSpeech };
