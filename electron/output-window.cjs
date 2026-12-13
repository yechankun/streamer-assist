const path = require('node:path');
const { outputFrame, outputNames, wheels } = require('./output-frame.cjs');
const { visibleBounds } = require('./workspace-layout.cjs');

const title = 'Streamer Assist · 송출';

// Deliberately outside WorkspaceWindows. The capture target never acquires a
// workspace, even when the last operator tab is dragged away or closed.
class OutputWindow {
  constructor({ BrowserWindow, icon, dev, read, changed, failed, workArea, displays }) {
    Object.assign(this, { BrowserWindow, icon, dev, read, changed, failed, workArea, displays });
    this.source = null;
    this.sequence = 0;
    this.wheelChoices = [];
    this.win = null;
    this.ready = false;
  }
  status() {
    const source = this.source;
    return {
      open: !!this.win, wheels: this.wheelChoices,
      source: !source ? null : source.kind === 'break' ? { kind: 'break' } : source,
    };
  }
  workspaceChanged() {
    const { workspace, engine } = this.read();
    const choices = wheels(workspace, engine);
    if (JSON.stringify(choices) !== JSON.stringify(this.wheelChoices)) {
      this.wheelChoices = choices;
      this.changed();
    }
    if (this.source?.kind === 'roulette') {
      if (!choices.some(row => row.id === this.source.id && row.epoch === this.source.epoch)) this.standby();
      else this.refresh(true);
    }
  }
  owns(event) {
    return !!this.win && !this.win.isDestroyed() && event.sender === this.win.webContents &&
      event.senderFrame === this.win.webContents.mainFrame;
  }
  names(event, sequence, offset) {
    return this.owns(event) && this.sequence === sequence ? outputNames(this.source, this.read(), offset) : [];
  }
  open() {
    // Only an explicit focus action may restore a minimized scene. Restoring
    // while changing sources can flash the frame we are trying to hide.
    if (this.win) return;
    this.ready = false;
    const area = this.workArea();
    const width = Math.floor(Math.min(1280, area.width * .82, (area.height - 72) * 16 / 9));
    const { layout } = this.read().workspace;
    const saved = layout.value.outputBounds;
    const placement = saved ? visibleBounds(saved, this.displays()) :
      { width, height: Math.round(width * 9 / 16), useContentSize: true };
    const win = this.win = new this.BrowserWindow({
      title, icon: this.icon, ...placement,
      minWidth: 480, minHeight: 300, show: false,
      autoHideMenuBar: true, backgroundColor: '#111214',
      webPreferences: {
        preload: path.join(__dirname, 'output-preload.cjs'), partition: 'streamer-output',
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        backgroundThrottling: false, devTools: false,
      },
    });
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.on('page-title-updated', event => event.preventDefault());
    let normal;
    const remember = () => {
      if (!win.isFullScreen() && !win.isMaximized() && !win.isMinimized()) normal = win.getNormalBounds();
    };
    win.on('move', remember);
    win.on('resize', remember);
    win.on('close', remember);
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.control || input.alt || input.shift || input.meta || input.isAutoRepeat) return;
      if (input.key === 'Escape') {
        event.preventDefault();
        if (this.source) this.standby();
        else if (win.isFullScreen()) win.setFullScreen(false);
      }
      if (input.key === 'F11') { event.preventDefault(); win.setFullScreen(!win.isFullScreen()); }
    });
    win.on('closed', () => {
      if (win !== this.win) return;
      if (normal && this.ready && (!saved || ['x', 'y', 'width', 'height'].some(key => saved[key] !== normal[key]))) {
        try { layout.update(next => { next.outputBounds = normal; }); }
        catch { this.failed('송출 창 위치를 저장하지 못했습니다.'); }
      }
      this.win = null;
      this.ready = false;
      this.reset(null);
      this.changed();
    });
    const failed = () => {
      if (win !== this.win) return;
      this.close();
      this.failed('송출 창을 열 수 없습니다. 다시 열어 주세요.');
    };
    win.webContents.once('render-process-gone', failed);
    win.webContents.on('did-start-loading', () => { this.ready = false; });
    win.once('ready-to-show', () => { if (win === this.win) win.showInactive(); });
    const load = this.dev ? win.loadURL('http://127.0.0.1:5173/output.html')
      : win.loadFile(path.join(__dirname, '../dist/output.html'));
    void load.catch(failed);
  }
  connected(event) {
    if (!this.owns(event)) return;
    this.ready = true;
    this.previous = null;
    this.refresh(true);
  }
  reset(source) {
    clearTimeout(this.timer);
    this.timer = null;
    this.previous = null;
    this.wheelKey = null;
    this.sequence++;
    this.source = source;
  }
  standby() {
    if (!this.win) return;
    this.reset(null);
    this.refresh(true);
    this.changed();
  }
  select(input) {
    let source, frame;
    if (input.kind === 'break') {
      if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 120) throw Error('휴식 시간은 1~120분입니다.');
      source = { kind: 'break', until: this.read().now + input.minutes * 60000 };
    } else if (input.kind === 'standby') {
      source = null;
    } else {
      source = { kind: input.kind, id: input.id, ...(input.kind === 'roulette' && { epoch: input.epoch }) };
      if (typeof source.id !== 'string' || !(frame = outputFrame(source, this.read()))) throw Error('현재 진행 화면을 다시 선택하세요.');
    }
    this.open();
    this.reset(source);
    if (frame?.kind === 'roulette') this.wheelKey = JSON.stringify([frame.title, frame.items]);
    this.refresh(true);
    this.changed();
  }
  focus() {
    if (!this.win) return;
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }
  close() {
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
  }
  schedule(ms) {
    const at = performance.now() + ms;
    if (this.timer && this.at <= at) return;
    clearTimeout(this.timer);
    this.at = at;
    this.timer = setTimeout(() => this.refresh(true), ms);
    this.timer.unref?.();
  }
  refresh(immediate = false) {
    if (!this.win || !this.ready || this.win.isDestroyed()) return;
    if (!immediate) {
      if (this.source) this.schedule(100);
      return;
    }
    clearTimeout(this.timer);
    this.timer = null;
    try {
      const frame = outputFrame(this.source, this.read());
      if (!frame) return this.standby();
      if (frame.kind === 'roulette' && this.wheelKey !== JSON.stringify([frame.title, frame.items])) return this.standby();
      if (frame.kind === 'break' && !frame.seconds) return this.standby();
      if (frame.seconds > 0) this.schedule(1000);
      if (frame.kind === 'drawing') this.schedule(Math.ceil(frame.duration - frame.elapsed) + 1);
      if (frame.kind === 'roulette' && frame.running) this.schedule(Math.ceil(frame.duration - frame.elapsed) + 1);
      // Motion runs locally from a shared start point. Chat traffic must not
      // restart the animation or resend the entire reel as elapsed time changes.
      const signature = frame.kind === 'drawing' ? frame.turn : JSON.stringify(frame, (key, v) => key === 'elapsed' ? undefined : v);
      if (signature === this.previous) return;
      this.win.webContents.send('output:frame', { ...frame, sequence: this.sequence });
      this.previous = signature;
    } catch {
      // A malformed source must never leave the previous question or names up.
      if (this.source) this.standby();
      else this.close();
      this.failed('송출 화면을 갱신하지 못했습니다. 도구를 다시 선택하세요.');
    }
  }
}

module.exports = { OutputWindow };
