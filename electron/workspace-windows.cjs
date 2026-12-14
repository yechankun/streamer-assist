const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { WorkspaceLayout, TABS, isTab, makeTab, inactiveTab, findTab, moveInLayout, visibleBounds } = require("./workspace-layout.cjs");
const { RouletteRuns } = require('./roulette-runs.cjs');
const { libraryOf, putDocument, validRouletteId, purgeYoutubeLibrary, pendingRoulettePurges } = require('./roulette-library.cjs');
const point = value => value && Number.isFinite(value.x) && Number.isFinite(value.y) && Math.abs(value.x) < 100000 && Math.abs(value.y) < 100000;
const inside = (p, r) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
class WorkspaceWindows {
  constructor({ main, BrowserWindow, screen, file, icon, dev, hidden, broadcast, onSettings, onBlur, onMainChanged, onMainClose, onClosed, onHidden, isShortcutCapturing, drawAnimations, resolveImport, onLegacyClassified, onPrepare }) {
    this.onPrepare = onPrepare;
    Object.assign(this, { main, BrowserWindow, screen, icon, dev, hidden, broadcast, onSettings, onBlur, onMainChanged, onMainClose, onClosed, onHidden, isShortcutCapturing, drawAnimations, resolveImport, onLegacyClassified });
    this.layout = new WorkspaceLayout(file);
    this.windows = new Map([["main", main]]);
    this.zOrder = ["main"];
    this.drafts = new Map(); this.strips = new Map(); this.stripGeometry = new Map(); this.topbarPeeks = new Set(); this.headerHeights = new Map(); this.epochs = {}; this.drag = null; this.quitting = false;
    const rectangle = visibleBounds(this.layout.window("main").bounds||main.getNormalBounds(), screen.getAllDisplays());
    main.setMinimumSize(Math.min(900,rectangle.width),Math.min(650,rectangle.height));
    main.setBounds(rectangle);
    this.trackBounds("main", main);
    if(this.layout.window('main').maximized)main.maximize();
  }
  all() { return [...this.windows.values()].filter(win => !win.isDestroyed()); }
  revealHidden() {
    this.hidden = false;
    for (const win of this.all()) if (win !== this.main && !win.isVisible()) win.showInactive();
  }
  rememberBounds(win){
    if(win.isMaximized()||win.isFullScreen())return;
    this.normalBounds??=new WeakMap();this.normalBounds.set(win,{...win.getNormalBounds()});
  }
  restorableBounds(win){return win.isMaximized()||win.isFullScreen()?this.normalBounds?.get(win)||win.getNormalBounds():win.getNormalBounds();}
  id(win) { return [...this.windows].find(([, value]) => value === win)?.[0]; }
  viewWindow(id) {
    const value=this.layout.window(id),drag=this.drag;
    if(!drag?.floating)return value;
    const tab=this.layout.tab(drag.id)?.tab;
    if(id===drag.floatingId)return{...drag.floating,tabs:[...(tab?[tab]:[]),...drag.floating.tabs],active:drag.id};
    if(id!==drag.source||!value)return value;
    const tabs=value.tabs.filter(tab=>tab.id!==drag.id),active=['home','settings'].includes(value.active)||tabs.some(tab=>tab.id===value.active&&tab.mode==='loaded')?value.active:tabs.find(tab=>tab.mode==='loaded')?.id||'home';
    return{...value,tabs,active};
  }
  owner(event) { return this.all().find(win => win.webContents === event.sender && event.senderFrame === win.webContents.mainFrame); }
  runs() { return this.rouletteRuns ||= new RouletteRuns({notify:()=>this.emit(),enabled:()=>this.drawAnimations?.()!==false}); }
  library() { return libraryOf(this.layout.value); }
  draft(id) { return this.drafts.get(id)||this.library().documents[id]?.draft||{}; }
  saveRoulette(id,draft) {
    const next=structuredClone(this.layout.value);if(!putDocument(next,id,draft))return;
    this.layout.update(value=>{value.rouletteLibrary=next.rouletteLibrary;});
  }
  async purgeYoutubeRoulettes(before) {
    const target=this.all().find(win=>win.webContents.getURL()&&!win.webContents.isLoadingMainFrame());
    if(!target)throw Error('앱 화면이 준비되면 룰렛 저장소 정리를 다시 시도합니다.');
    const {purgeRouletteCaches,readRouletteCaches,clearRouletteCaches}=await import('./roulette-cache-cleanup.mjs');
    let caches=await target.webContents.executeJavaScript('('+readRouletteCaches.toString()+')(localStorage)');
    const generation=this.library().generation;
    if(caches.generation>generation)throw Error('룰렛 저장 상태가 달라 정리를 완료하지 못했습니다. 목록 초기화 후 다시 시도하세요.');
    if(caches.generation<generation){
      await target.webContents.executeJavaScript('('+clearRouletteCaches.toString()+')(localStorage,'+JSON.stringify(generation)+')');
      caches=await target.webContents.executeJavaScript('('+readRouletteCaches.toString()+')(localStorage)');
    }
    this.migrateRouletteCaches(caches);
    const plan=purgeYoutubeLibrary(this.layout.value,before);
    if(plan.legacy.length){this.emit();throw Error('이전 버전 룰렛의 출처를 확인하세요. 화면 상단의 목록 확인에서 보존·삭제 범위를 선택할 수 있습니다.');}
    if(plan.ids.length){
      this.layout.update(next=>{next.rouletteLibrary=plan.library;});
      for(const id of plan.ids){this.drafts.delete(id);this.rouletteRuns?.remove(id);this.epochs[id]=(this.epochs[id]||0)+1;}
    }
    try{
      if(!plan.purged.length)return;
      await target.webContents.executeJavaScript('('+purgeRouletteCaches.toString()+')(localStorage,'+JSON.stringify(plan.library.generation)+','+JSON.stringify(plan.purged)+')');
      if(this.library().purgeQueue?.length)this.layout.update(next=>{
        const library=libraryOf(next),delivered=new Set(plan.purged.map(row=>row.id+':'+row.libraryGeneration+':'+row.generation));
        const pending=library.purgeQueue.filter(row=>!delivered.has(row.id+':'+row.libraryGeneration+':'+row.generation));
        if(pending.length)library.purgeQueue=pending;else delete library.purgeQueue;
        next.rouletteLibrary=library;
      });
    }finally{if(plan.ids.length)this.emit();}
  }
  migrateRouletteCaches(payload) {
    const library=this.library();if(payload.generation!==library.generation)return{generation:library.generation,ignored:true};
    if(!Array.isArray(payload.documents))throw Error('룰렛 목록을 확인하세요.');
    const next=structuredClone(this.layout.value);let changed=false;
    for(const item of payload.documents){if(!validRouletteId(item?.id))continue;const previous=library.documents[item.id];if(previous&&item.generation!==previous.generation)continue;
      const draft={...previous?.draft,...(!previous?{'roulette.origin':{kind:'legacy'}}:{}),'roulette.title':item.draft?.['roulette.title']??previous?.draft['roulette.title']??'','roulette.items':item.draft?.['roulette.items']??previous?.draft['roulette.items']};
      if(putDocument(next,item.id,draft,previous?.generation??0))changed=true;
    }
    if(changed)this.layout.update(value=>{value.rouletteLibrary=next.rouletteLibrary;});
    return{generation:this.library().generation};
  }
  spinning(id) { return this.rouletteRuns?.busy(id) || (this.drafts.get(id)?.["roulette.spinEndsAt"] || 0) > Date.now(); }
  prepareRoulette(win,payload) {
    const entry=this.layout.tab(payload.instanceId);
    if(!entry||entry.window.id!==this.id(win)||entry.tab.mode!=='loaded'||entry.tab.kind!=='roulette')throw Error('현재 룰렛 탭을 확인하세요.');
    if(payload.epoch!==undefined&&payload.epoch!==(this.epochs[payload.instanceId]||0))throw Error('룰렛 설정이 변경됐습니다. 다시 시도하세요.');
    const previous=this.draft(payload.instanceId);
    const result=this.runs().prepare(payload.instanceId,{...payload,title:payload.title??previous['roulette.title']??''});
    this.drafts.set(payload.instanceId,{...previous,'roulette.spinEndsAt':0,'roulette.view':'stage',
      'roulette.title':payload.title??previous['roulette.title']??'',
      'roulette.items':result.items.map((item,index)=>({...item,id:previous['roulette.items']?.[index]?.id??index+1,...(previous['roulette.items']?.[index]?.colorSlot!==undefined?{colorSlot:previous['roulette.items'][index].colorSlot}:{})}))});
    this.emit();return result;
  }
  snapshot(win) {
    const windowId = this.id(win), value = this.viewWindow(windowId);
    const library=this.library(),loaded=new Set(this.layout.value.windows.flatMap(row=>row.tabs.filter(tab=>tab.mode==='loaded').map(tab=>tab.id)));
    return { version: 2, ...value, windowId, isMain: windowId === "main",
      drafts: Object.fromEntries((value?.tabs || []).filter(tab => tab.mode === "loaded").map(tab => [tab.id, this.draft(tab.id)])),
      rouletteLibraryGeneration:library.generation,
      rouletteDocumentGenerations:Object.fromEntries(Object.entries(library.documents).map(([id,doc])=>[id,doc.generation])),
      purgedRoulettes:pendingRoulettePurges(library),
      legacyRoulettes:Object.entries(library.documents).filter(([,doc])=>!doc.purged&&doc.draft['roulette.origin']?.kind==='legacy').map(([id,doc])=>({id,title:doc.draft['roulette.title']||'룰렛',summary:doc.draft['roulette.items'].map(item=>item.name).filter(Boolean).slice(0,2).join(' · ')})),
      closedRoulettes:Object.entries(library.documents).filter(([id,doc])=>!doc.purged&&!loaded.has(id)).sort((a,b)=>b[1].updated-a[1].updated).map(([id,doc])=>({id,title:doc.draft['roulette.title']||doc.draft['roulette.items'].map(item=>item.name).filter(Boolean).slice(0,2).join(' · ')||'룰렛'})),
      rouletteAnySpinning:[...new Set([...this.layout.value.windows.flatMap(row=>row.tabs.filter(tab=>tab.kind==='roulette').map(tab=>tab.id)),...this.rouletteRuns?.runs.keys()||[]])].some(id=>this.spinning(id)),
      rouletteSpinning: Object.fromEntries((value?.tabs || []).filter(tab => tab.kind === "roulette").map(tab => [tab.id, this.spinning(tab.id)])),
      rouletteRuns: Object.fromEntries((value?.tabs || []).filter(tab => tab.kind === 'roulette'&&tab.mode==='loaded').map(tab=>[tab.id,this.rouletteRuns?.snapshot(tab.id)||null])),
      epochs: this.epochs, topbarPeek: this.topbarPeeks?.has(windowId) || false,
      drop: this.drag?.target?.windowId === windowId ? { id: this.drag.id, before: this.drag.target.before } : null };
  }
  emit() {
    for (const win of this.all()) win.webContents.send("assist:workspace-state", this.snapshot(win));
  }
  restore() {
    for (const entry of this.layout.value.windows) if (entry.id !== "main") this.create(entry.id);
    this.emit();
  }
  trackBounds(id, win) {
    this.onPrepare?.(win);
    this.rememberBounds(win);
    win.on("hide", () => this.onHidden?.(win));
    win.on("minimize", () => this.onHidden?.(win));
    win.webContents.on("did-start-loading", () => this.onHidden?.(win));
    // On Windows these events can fire before setFullScreen updates its flag.
    const frameChanged = () => setImmediate(() => { if (!win.isDestroyed()) this.broadcast(true); });
    win.on("enter-full-screen", frameChanged);
    win.on("leave-full-screen", frameChanged);
    win.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "F11" && !input.control && !input.alt && !input.meta && !input.shift) {
        if (this.isShortcutCapturing?.()) return;
        event.preventDefault();
        if (!input.isAutoRepeat) { this.rememberBounds(win);win.setFullScreen(!win.isFullScreen()); }
      }
    });
    const dismiss = () => { if (!win.isDestroyed()) win.webContents.send("assist:workspace-dismiss-menu"); };
    // Native draggable title-bar areas do not dispatch DOM pointer events.
    if (process.platform === "win32" && win.hookWindowMessage) {
      win.hookWindowMessage(0x00a1, dismiss); // WM_NCLBUTTONDOWN
      win.hookWindowMessage(0x00a4, dismiss); // WM_NCRBUTTONDOWN
    }
    win.on("blur", dismiss); win.on("move", dismiss);
    win.on("focus", () => { const current=this.id(win);if(current){this.zOrder = this.zOrder.filter(value => value !== current); this.zOrder.push(current);} });
    let timer;
    const save = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const current=this.id(win);
        if (this.quitting || win.isDestroyed() || !current || this.drag?.floatingId === current || !this.layout.window(current)) return;
        this.rememberBounds(win);
        try { this.layout.update(next => { const row=next.windows.find(row => row.id === current);row.bounds = this.restorableBounds(win);row.maximized=win.isMaximized()&&!win.isFullScreen(); }); }
        catch (error) { win.webContents.send("assist:workspace-error", error.message); }
      }, 180);
    };
    win.on("move", save); win.on("resize", save);win.on('maximize',save);win.on('unmaximize',save);
    win.on("closed", () => { clearTimeout(timer);this.onClosed?.(win);const current=this.id(win);if(current){this.forgetStrip(current);this.zOrder=this.zOrder.filter(value=>value!==current);this.windows.delete(current);} });
  }
  create(id, inactive = false) {
    if (this.windows.has(id)) return this.windows.get(id);
    const value = this.viewWindow(id);
    if (!value) throw new Error("열 창을 찾을 수 없습니다.");
    const saved = value.bounds || { ...this.restorableBounds(this.main), x: this.main.getBounds().x + 40, y: this.main.getBounds().y + 70 };
    const rectangle=visibleBounds(saved,this.screen.getAllDisplays());
    const win = new this.BrowserWindow({ ...rectangle, minWidth: Math.min(900,rectangle.width), minHeight: Math.min(650,rectangle.height),
      frame: false, show: false, backgroundColor: "#111214", title: "Streamer Assist · 작업 창", icon: this.icon,
      webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    this.windows.set(id, win); this.zOrder.push(id); this.trackBounds(id, win);
    win.on("page-title-updated", event => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.webContents.on("did-finish-load", () => { this.emit(); this.broadcast(true); });
    win.webContents.on("did-start-loading", () => { this.onBlur?.(win); if (this.drag?.source === this.id(win)) this.finish(true); });
    win.on("blur", () => this.onBlur?.(win));
    win.once("ready-to-show", () => { if ((!this.hidden || this.main.isVisible()) && !win.isDestroyed()) inactive ? win.showInactive() : win.show(); });
    win.on("maximize", this.broadcast); win.on("unmaximize", this.broadcast); win.on("show", this.broadcast);
    win.on("close", event => {
      if (this.quitting) return;
      const currentId=this.id(win);
      if(currentId==="main"){this.onMainClose?.(event,win);return;}
      event.preventDefault();
      try {
        if (this.drag) this.finish(true);
        // Preserve open tools when closing an entire secondary window.
        const source = this.layout.window(currentId), tabs = source?.tabs || [];
        this.layout.update(next => {
          const main = next.windows.find(row => row.id === "main");
          main.tabs.push(...tabs);
          const active = tabs.find(tab => tab.mode === "loaded" && tab.id === source.active) || tabs.find(tab => tab.mode === "loaded");
          if (active) main.active = ["home", "settings"].includes(source?.active) ? source.active : active.id;
          next.windows = next.windows.filter(row => row.id !== currentId);
        });
        this.destroy(currentId); this.emit(); this.broadcast(true); this.show(this.main);
      } catch (error) { if (!win.isDestroyed()) win.webContents.send("assist:workspace-error", error.message); }
    });
    if(value.maximized)win.maximize();
    if (this.dev) {
      win.webContents.on("before-input-event", (event, input) => {
        if (input.type === "keyDown" && input.key === "F12" && !input.control && !input.alt && !input.meta) { event.preventDefault(); win.webContents.toggleDevTools(); }
      });
      win.loadURL("http://127.0.0.1:5173/?workspace=" + encodeURIComponent(id));
    } else win.loadFile(path.join(__dirname, "../dist/index.html"), { query: { workspace: id } });
    return win;
  }
  show(win) { if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  fade(drag, win) {
    const allowed = !drag.windowMove && this.all().length >= 2;
    for (const [previous, opacity] of drag.opacities) if (previous !== win || !allowed) {
      if (!previous.isDestroyed()) previous.setOpacity?.(opacity);
      drag.opacities.delete(previous);
    }
    if (!allowed || !win || win.isDestroyed()) return;
    if (!drag.opacities.has(win)) { drag.opacities.set(win, win.getOpacity?.() ?? 1); win.setOpacity?.(.75); }
  }
  forgetStrip(id) { this.strips.delete(id); this.stripGeometry?.delete(id); this.headerHeights?.delete(id); this.topbarPeeks?.delete(id); }
  // Electron can flush queued IPC during destroy(), after the tabs have moved.
  // Remember the old sender only to reject those requests without touching the new owner.
  closeDetached(win) {
    if (!win || win.isDestroyed()) return;
    if (win.webContents) (this.retiredSenders ||= new WeakSet()).add(win.webContents);
    win.destroy();
  }
  isRetired(event) { return this.retiredSenders?.has(event.sender) === true; }
  destroy(id) {
    const win = this.windows.get(id);
    this.windows.delete(id);
    this.forgetStrip(id);
    this.closeDetached(win);
  }
  removeMergedSource(sourceId, destinationId, committed = false) {
    const source=this.windows.get(sourceId),destination=this.windows.get(destinationId);
    if(!source||!destination)return;
    const promote=sourceId==="main",destinationStrip=this.strips.get(destinationId);
    const destinationGeometry=this.stripGeometry?.get(destinationId),destinationHeight=this.headerHeights?.get(destinationId);
    if(!committed)this.layout.update(next=>{
      next.windows=next.windows.filter(row=>row.id!==sourceId);
      if(promote)next.windows.find(row=>row.id===destinationId).id="main";
    });
    this.onBlur?.(source);
    this.windows.delete(sourceId);this.forgetStrip(sourceId);this.zOrder=this.zOrder.filter(id=>id!==sourceId);
    if(promote){
      this.windows.delete(destinationId);this.windows.set("main",destination);
      this.forgetStrip(destinationId);if(destinationStrip)this.strips.set("main",destinationStrip);
      if(destinationGeometry)this.stripGeometry?.set("main",destinationGeometry);if(destinationHeight)this.headerHeights?.set("main",destinationHeight);
      this.zOrder=this.zOrder.map(id=>id===destinationId?"main":id);
      this.main=destination;this.onMainChanged?.(destination);
    }
    this.closeDetached(source);
  }
  target(p) {
    for (const id of [...this.zOrder].reverse()) {
      const win = this.windows.get(id);
      const strip = this.strips.get(id);
      if (id === this.drag?.floatingId || !win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) continue;
      if (!inside(p, win.getBounds())) continue;
      // A visible window body occludes any strip underneath it.
      if (!strip) return null;
      const origin = win.getContentBounds();
      if (!inside(p, { ...strip.rect, x: origin.x + strip.rect.x, y: origin.y + strip.rect.y })) return null;
      return { windowId: id, before: strip.tabs.find(tab => tab.id !== this.drag?.id && p.x < origin.x + tab.x + tab.width / 2)?.id || null };
    }
    return null;
  }
  matchesDrag(windowId, payload) { return this.drag?.source === windowId && (!this.drag.token || this.drag.token === payload.token); }
  peekTopbars(p) {
    let target;
    if (p) for (const id of [...this.zOrder].reverse()) {
      const win = this.windows.get(id);
      if (id === this.drag?.floatingId || !win || win.isDestroyed() || !win.isVisible() || win.isMinimized() || !inside(p, win.getBounds())) continue;
      const origin = win.getContentBounds();
      if (this.layout.window(id)?.hideTopbar && inside(p, { ...origin, height: this.headerHeights?.get(id) || 60 })) target = id;
      break;
    }
    const previous = this.topbarPeeks || new Set();
    if (previous.size === (target ? 1 : 0) && (!target || previous.has(target))) return;
    this.topbarPeeks = new Set(target ? [target] : []);
    if (target && this.stripGeometry?.has(target)) this.strips.set(target, this.stripGeometry.get(target));
    for (const id of previous) if (id !== target && this.layout.window(id)?.hideTopbar) this.strips.delete(id);
    for (const id of new Set([...previous, ...this.topbarPeeks])) {
      const win = this.windows.get(id); if (win && !win.isDestroyed()) win.webContents.send("assist:workspace-state", this.snapshot(win));
    }
  }
  moveDrag(drag, p) {
    this.peekTopbars(p);
    const oldTarget = drag.target;
    drag.point = p;
    clearTimeout(drag.timeout); drag.timeout = setTimeout(() => { try { this.finish(true); } catch {} }, 120000);
    drag.target = drag.windowMove ? null : this.target(p);
    let changed = oldTarget?.windowId !== drag.target?.windowId || oldTarget?.before !== drag.target?.before;
    if (this.layout.tab(drag.id)?.tab.mode !== "unloaded" && (!drag.target || drag.reuseWindow)) {
      if (!drag.floatingId) {
        const source = this.windows.get(drag.source), value = this.layout.window(drag.source);
        drag.floatingId = "win-" + randomUUID();
        const tab=this.layout.tab(drag.id).tab;
        drag.floating={id:drag.floatingId,tabs:TABS.filter(kind=>kind!==tab.kind).map(kind=>inactiveTab(kind)),active:drag.id,hideInactive:value.hideInactive,hideTopbar:value.hideTopbar,bounds:this.restorableBounds(source)};
        try { this.create(drag.floatingId, true); } catch (error) { this.finish(true); throw error; }
        changed = true;
      }
      const floating = this.windows.get(drag.floatingId);
      if (floating && !floating.isDestroyed()) {
        this.fade(drag, floating);
        if (floating.isMaximized()) {
          floating.unmaximize();
          if (drag.reuseWindow) drag.offset.x = drag.offset.x / drag.width * floating.getBounds().width;
        }
        const x = Math.round(p.x - (drag.reuseWindow ? drag.offset.x : Math.min(drag.offset.x, 150))), y = Math.round(p.y - drag.offset.y);
        if (drag.position?.x !== x || drag.position?.y !== y) { floating.setPosition(x, y); drag.position = { x, y }; }
      }
    }
    // Pointer motion moves the native window; React receives updates only when
    // a tab's ownership or insertion marker changes.
    if (changed) this.emit();
  }
  finish(cancel = false) {
    const drag = this.drag; if (!drag) return;
    clearTimeout(drag.timeout);
    const source = this.windows.get(drag.source);
    if (source && !source.isDestroyed() && drag.backgroundThrottling !== undefined) source.webContents?.setBackgroundThrottling?.(drag.backgroundThrottling);
    for (const [win, opacity] of drag.opacities) if (!win.isDestroyed()) win.setOpacity?.(opacity);
    let committed=false,merge=false,destinationId=drag.source;
    try{
      if(!cancel&&(drag.windowMove||drag.target||drag.floatingId)){
        destinationId=drag.windowMove?drag.source:drag.target?.windowId||drag.floatingId||drag.source;
        const moved=this.windows.get(drag.floatingId),loaded=this.layout.tab(drag.id)?.tab.mode==='loaded';
        this.layout.update(next=>{
          if(!drag.windowMove){
            if(drag.floating&&destinationId===drag.floatingId)next.windows.push({...drag.floating,tabs:[],bounds:this.restorableBounds(moved)});
            moveInLayout(next,drag.id,destinationId,drag.target?.before||null);
            const origin=next.windows.find(row=>row.id===drag.source);
            // Moving an absence marker does not consume its original window.
            merge=!!(loaded&&drag.target&&destinationId!==drag.source&&origin&&!origin.tabs.some(tab=>tab.mode==='loaded'));
            if(merge){next.windows=next.windows.filter(row=>row.id!==drag.source);if(drag.source==='main')next.windows.find(row=>row.id===destinationId).id='main';}
          }
          if(moved&&!moved.isDestroyed()&&destinationId===drag.floatingId){const row=next.windows.find(row=>row.id===destinationId);if(row){row.bounds=this.restorableBounds(moved);row.maximized=moved.isMaximized()&&!moved.isFullScreen();}}
        });
        committed=true;
      }
      this.drag=null;
      if(merge)this.removeMergedSource(drag.source,destinationId,true);
      const destination=this.windows.get(merge&&drag.source==='main'?'main':destinationId);
      if(committed&&destination)this.show(destination);
    }finally{
      // Failed release and cancellation discard only this gesture's preview.
      // No whole-layout rollback can erase another window's concurrent edits.
      this.drag=null;
      if(drag.floating&&(!committed||destinationId!==drag.floatingId))this.destroy(drag.floatingId);
      else if(!committed&&drag.floatingId){const win=this.windows.get(drag.floatingId);if(win&&!win.isDestroyed()){win.setBounds(drag.originalBounds);if(drag.originalMaximized)win.maximize();}}
      this.peekTopbars(null);this.emit();this.broadcast(true);
    }
  }
  clone(win, id, separate) {
    const source = this.layout.tab(id);
    if (!source || source.window.id !== this.id(win)) throw new Error("열 탭을 찾을 수 없습니다.");
    const tab = makeTab(source.tab.kind), destination = separate ? "win-" + randomUUID() : source.window.id;
    const original = structuredClone(this.layout.value);
    const sourceDraft=this.draft(id);
    this.layout.update(next => {
      if (separate) next.windows.push({ id: destination, tabs: [tab], active: tab.id, hideInactive: source.window.hideInactive, hideTopbar: source.window.hideTopbar,
        bounds: { ...this.restorableBounds(win), x: win.getBounds().x + 40, y: win.getBounds().y + 70 } });
      else { const target = next.windows.find(row => row.id === destination); const index = target.tabs.findIndex(row => row.id === id); target.tabs.splice(index + 1, 0, tab); target.active = tab.id; }
      if(tab.kind==='roulette')putDocument(next,tab.id,sourceDraft);
    });
    this.drafts.set(tab.id, { ...structuredClone(sourceDraft), __seedFrom: id });
    this.rouletteRuns?.share(id,tab.id);
    try { if (separate) this.create(destination); }
    catch (error) { this.drafts.delete(tab.id);this.rouletteRuns?.remove(tab.id);this.layout.update(next=>{next.windows=structuredClone(original.windows);if(next.rouletteLibrary)delete next.rouletteLibrary.documents[tab.id];});throw error; }
    this.emit(); if (!separate) this.show(win);
    return { id: tab.id, windowId: destination };
  }
  async handle(win, action, payload = {}) {
    const windowId = this.id(win), value = this.viewWindow(windowId);
    const owned = id => this.layout.tab(id)?.window.id === windowId || (this.drag?.id === id && [this.drag.source,this.drag.floatingId].includes(windowId));
    switch (action) {
      case "state": return this.snapshot(win);
      case 'roulette-migrate': {
        return this.migrateRouletteCaches(payload);
      }
      case 'roulette-classify-legacy': {
        if(typeof payload.hasYoutube!=='boolean')throw Error('룰렛의 YouTube 데이터 포함 여부를 선택하세요.');
        const document=this.library().documents[payload.id];
        if(!document||document.purged||document.draft['roulette.origin']?.kind!=='legacy')return{ignored:true};
        const draft={...document.draft,'roulette.origin':{kind:payload.hasYoutube?'unknown':'manual'}};
        this.layout.update(next=>{putDocument(next,payload.id,draft,document.generation+1);});
        this.drafts.set(payload.id,draft);this.epochs[payload.id]=(this.epochs[payload.id]||0)+1;this.emit();this.onLegacyClassified?.();return;
      }
      case 'roulette-restore': {
        const doc=this.library().documents[payload.id];if(!doc||doc.purged)throw Error('저장된 룰렛을 찾을 수 없습니다.');
        const existing=this.layout.tab(payload.id);
        if(existing?.tab.mode==='loaded'){
          this.layout.update(next=>{next.windows.find(row=>row.id===existing.window.id).active=payload.id;});this.emit();this.show(this.windows.get(existing.window.id));return {id:payload.id,windowId:existing.window.id};
        }
        this.layout.update(next=>{const old=findTab(next,payload.id);if(old)old.window.tabs.splice(old.index,1);const target=next.windows.find(row=>row.id===windowId);target.tabs.push(makeTab('roulette',payload.id));target.active=payload.id;});
        this.drafts.set(payload.id,structuredClone(doc.draft));this.epochs[payload.id]=(this.epochs[payload.id]||0)+1;this.emit();return {id:payload.id,windowId};
      }
      case "strip": {
        if (Number.isFinite(payload.headerHeight) && payload.headerHeight > 0 && payload.headerHeight < 200) this.headerHeights?.set(windowId, payload.headerHeight);
        const { rect, tabs } = payload;
        const visible = payload.visible !== false && (!value.hideTopbar || payload.visible === true);
        if (!rect && !visible) { this.strips.delete(windowId); return; }
        if (!rect || !["x", "y", "width", "height"].every(key => Number.isFinite(rect[key])) || rect.width < 0 || rect.height < 0 || !Array.isArray(tabs) || tabs.length > value.tabs.length) throw new Error("탭 영역을 확인할 수 없습니다.");
        const geometry = { rect, tabs: tabs.filter(tab => owned(tab.id) && Number.isFinite(tab.x) && Number.isFinite(tab.width)) };
        this.stripGeometry?.set(windowId, geometry);
        if (visible || this.topbarPeeks?.has(windowId)) this.strips.set(windowId, geometry); else this.strips.delete(windowId);
        return;
      }
      case "draft": {
        const entry = this.layout.tab(payload.id);
        if (!entry || entry.tab.mode === "unloaded") return;
        if (!owned(payload.id) || typeof payload.key !== "string" || payload.key.length > 80 || ["__proto__", "constructor", "prototype", "__seedFrom", "roulette.origin"].includes(payload.key) || JSON.stringify(payload.value ?? null).length > 65536) throw new Error("허용되지 않은 탭 변경입니다.");
        if(entry.tab.kind==='roulette'&&(payload.epoch!==undefined&&payload.epoch!==(this.epochs[payload.id]||0)||payload.libraryGeneration!==undefined&&payload.libraryGeneration!==this.library().generation||payload.documentGeneration!==undefined&&payload.documentGeneration!==(this.library().documents[payload.id]?.generation||0)))return {ignored:true};
        const draft = { ...this.draft(payload.id), [payload.key]: payload.value };
        if (JSON.stringify(draft).length > 262144) throw new Error("탭 입력 내용이 너무 큽니다.");
        if(entry.tab.kind==='roulette'&&payload.key.startsWith('roulette.'))this.saveRoulette(payload.id,draft);
        this.drafts.set(payload.id, draft);
        if (payload.key === "roulette.spinEndsAt") this.emit();
        return;
      }
      case "open": {
        let id = payload.id;
        if (["home", "settings"].includes(id)) {
          this.layout.update(next => { next.windows.find(row => row.id === windowId).active = id; });
          if (id === "settings") this.onSettings?.(win, payload);
        } else {
          let entry = this.layout.tab(id);
          if (!entry || entry.window.id !== windowId) {
            if(!isTab(id)&&this.library().documents[id])return this.handle(win,'roulette-restore',{id});
            const existing = value.tabs.find(tab => tab.kind === id);
            if (existing) id = existing.id;
            else if (isTab(id)) {
              const tab = makeTab(id); id = tab.id;
              this.layout.update(next => { next.windows.find(row => row.id === windowId).tabs.push(tab); });
            } else throw new Error("지원하지 않는 탭입니다.");
          }
          this.layout.update(next => { const entry = findTab(next, id); entry.tab.mode = "loaded"; entry.window.active = id; });
        }
        this.emit(); return { id };
      }
      case "new-tab": {
        if (payload.id) return this.clone(win, payload.id, false);
        const placeholder = value.tabs.find(tab => tab.kind === payload.kind && tab.mode === "unloaded");
        const tab = placeholder ? { ...placeholder, mode: "loaded" } : makeTab(payload.kind);
        this.layout.update(next => {
          const target = next.windows.find(row => row.id === windowId);
          if (placeholder) target.tabs.find(row => row.id === tab.id).mode = "loaded";
          else target.tabs.push(tab);
          target.active = tab.id;
        });
        this.emit(); return { id: tab.id, windowId };
      }
      case "new-window": return this.clone(win, payload.id, true);
      case 'roulette-start': {
        if(!owned(payload.id)||this.layout.tab(payload.id)?.tab.mode!=='loaded')throw Error('현재 룰렛 탭을 확인하세요.');
        return this.runs().start(payload.id,payload.runId);
      }
      case 'roulette-dismiss': {
        if(!owned(payload.id))throw Error('현재 룰렛 탭을 확인하세요.');
        if(this.rouletteRuns?.busy(payload.id))return false;
        const changed=this.rouletteRuns?.remove(payload.id,payload.runId)||false;if(changed)this.emit();return changed;
      }
      case "hide-inactive":
        if (typeof payload.enabled !== "boolean") throw new Error("표시 옵션을 확인하세요.");
        this.layout.update(next => { next.windows.find(row => row.id === windowId).hideInactive = payload.enabled; }); this.emit(); return;
      case "hide-topbar":
        if (typeof payload.enabled !== "boolean") throw new Error("표시 옵션을 확인하세요.");
        if (this.drag) this.finish(true);
        this.layout.update(next => { next.windows.find(row => row.id === windowId).hideTopbar = payload.enabled; });
        if (payload.enabled) this.strips.delete(windowId);
        this.emit(); return;
      case "close-tab":
        if (!owned(payload.id) || this.drag) throw new Error("닫을 수 없는 탭입니다.");
        this.layout.close(payload.id);if(this.rouletteRuns?.snapshot(payload.id)?.phase==='ready')this.runs().start(payload.id,this.rouletteRuns.snapshot(payload.id).id); this.drafts.delete(payload.id); this.emit(); return;
      case "close-all": {
        if (this.drag) throw new Error("이동을 마친 뒤 탭을 닫으세요.");
        const ids = value.tabs.map(tab => tab.id);
        this.layout.closeAll(windowId);
        for (const id of ids) {if(this.rouletteRuns?.snapshot(id)?.phase==='ready')this.runs().start(id,this.rouletteRuns.snapshot(id).id);this.drafts.delete(id);}
        this.emit(); return;
      }
      case "drag-start": {
        const windowMove = payload.windowMove === true;
        if ((!windowMove && (!owned(payload.id) || !this.layout.tab(payload.id))) || !point(payload.point) || this.drag || (payload.token !== undefined && (typeof payload.token !== "string" || payload.token.length > 80))) throw new Error("이동할 수 없는 탭입니다.");
        const reuseWindow = windowMove || (this.layout.tab(payload.id)?.tab.mode === "loaded" && value.tabs.filter(tab => tab.mode === "loaded").length === 1);
        this.drag = { id: payload.id, source: windowId, originalBounds: this.restorableBounds(win), originalMaximized: win.isMaximized(),
          offset: { x: payload.point.x - win.getBounds().x, y: payload.point.y - win.getBounds().y }, width: win.getBounds().width,
          windowMove, reuseWindow, token: payload.token, point: payload.point, opacities: new Map(), target: null, floatingId: reuseWindow ? windowId : null };
        if (win.webContents?.setBackgroundThrottling) {
          this.drag.backgroundThrottling = win.webContents.getBackgroundThrottling();
          win.webContents.setBackgroundThrottling(false);
        }
        return;
      }
      case "drag-move": {
        if (this.matchesDrag(windowId, payload) && point(payload.point)) this.moveDrag(this.drag, payload.point);
        return;
      }
      case "drag-end": {
        if (!this.matchesDrag(windowId, payload)) return;
        if (point(payload.point)) {
          const target = this.drag.windowMove ? null : this.target(payload.point);
          if (target) this.drag.target = target;
          else this.moveDrag(this.drag, payload.point);
        }
        this.finish(false); return;
      }
      case "drag-cancel": if (this.matchesDrag(windowId, payload)) this.finish(true); return;
      case "drag-blur": {
        if (!this.matchesDrag(windowId, payload)) return false;
        // A floating app window can acquire focus as it finishes loading. Keep
        // the source's pointer capture alive; leaving the app still cancels.
        await new Promise(setImmediate);
        if (this.all().some(target => target.isFocused?.())) return false;
        if (this.matchesDrag(windowId, payload)) this.finish(true);
        return true;
      }
      case "roulette-import": {
        if (!owned(payload.source) || !["poll", "donation", "roulette"].includes(this.layout.tab(payload.source)?.tab.kind) || !Array.isArray(payload.items) || payload.items.length > 12 || typeof payload.title !== "string") throw new Error("룰렛 항목을 확인하세요.");
        const resolved=this.resolveImport?.(payload)||{title:payload.title.slice(0,100),items:require('./roulette.cjs').rouletteItems(payload.items),origin:{kind:'legacy'}};
        const items=resolved.items;
        const direct=this.layout.tab(payload.source)?.tab.kind === 'roulette';
        const target=direct?this.layout.tab(payload.source).tab:makeTab('roulette');
        if (this.spinning(target.id)) throw new Error("룰렛이 멈춘 뒤 다시 시도하세요.");
        const focus=payload.focus&&Number.isSafeInteger(payload.focus.pointer)&&payload.focus.pointer>=0&&Number.isSafeInteger(payload.focus.focus)&&payload.focus.focus>=0?{pointer:payload.focus.pointer,focus:payload.focus.focus}:null;
        const imported={id:randomUUID(),title:resolved.title,items,focus};
        const draft={...this.draft(target.id),imported,'roulette.title':imported.title,'roulette.items':items.map((item,index)=>({...item,id:index+1})),'roulette.view':'stage','roulette.lastImport':imported.id,'roulette.origin':resolved.origin,'roulette.dismissedRun':null};
        // Persist the layout before exposing the import. A failed save must not
        // leave a latent replacement that silently applies on the next open.
        this.layout.update(next => { const row=next.windows.find(row=>row.id===windowId);if(!direct)row.tabs.push(target);row.active=target.id;putDocument(next,target.id,draft,(this.library().documents[target.id]?.generation||0)+1); });
        this.drafts.set(target.id,draft);this.rouletteRuns?.remove(target.id);this.epochs[target.id]=(this.epochs[target.id]||0)+1;this.emit();return;
      }
      case 'roulette-focus-consumed': {
        const draft=this.draft(payload.id);
        if(!owned(payload.id)||draft.imported?.id!==payload.importId)return{ignored:true};
        this.drafts.set(payload.id,{...draft,imported:{...draft.imported,focus:null}});return;
      }
      case "roulette-reset": {
        const ids=[...new Set([...this.layout.value.windows.flatMap(row=>row.tabs.filter(tab=>tab.kind==='roulette').map(tab=>tab.id)),...Object.keys(this.library().documents),...this.rouletteRuns?.runs.keys()||[]])];
        if (ids.some(id => this.spinning(id))) throw new Error("룰렛이 멈춘 뒤 다시 시도하세요.");
        const library=this.library(),generation=library.generation+1;this.layout.update(next=>{next.rouletteLibrary={generation,sequence:library.sequence,documents:{},...(library.purgeQueue?.length?{purgeQueue:library.purgeQueue}:{})};});
        for (const id of ids) { this.drafts.delete(id);this.rouletteRuns?.remove(id); this.epochs[id] = (this.epochs[id] || 0) + 1; }
        for(const target of this.all())target.webContents.send('assist:workspace-reset-roulette',{all:true,generation});this.emit();return;
      }
      default: throw new Error("지원하지 않는 탭 동작입니다.");
    }
  }
  shutdown() {
    this.quitting = true;
    if (this.drag) this.finish(true);
    this.layout.update(next => { for (const row of next.windows) { const win = this.windows.get(row.id); if (win && !win.isDestroyed()){row.bounds = this.restorableBounds(win);row.maximized=win.isMaximized()&&!win.isFullScreen();} } });
  }
}
module.exports = { WorkspaceWindows };
