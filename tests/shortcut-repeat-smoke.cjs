// Actual Windows hotkey messages and controlled F22 input in an isolated profile.
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const appModule=require('./app-under-test.cjs');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,before=process.env.STREAMER_ASSIST_SHORTCUT_REPEAT_BEFORE==='1';assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);const key='CommandOrControl+Alt+Shift+F22';process.env.STREAMER_ASSIST_SHORTCUT=key;fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:true,chatSpeechEnabled:false,shortcut:key}));appModule('electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];global.fetch=async()=>{throw Error('External network disabled in shortcut repeat fixture');};
if(!process.argv.includes('--hidden'))process.argv.push('--hidden');
let preferences,engine,manager,phase='startup';const prefs=appModule('electron/preferences.cjs');prefs.Preferences=class extends prefs.Preferences{constructor(options){super(options);preferences=this;}};const pm=appModule('electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};const wm=appModule('electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(options){super(options);manager=this;}};
app.on('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);});const timeout=setTimeout(()=>{console.error('Shortcut repeat timeout '+phase);app.exit(1);},40000);
app.once('browser-window-created',(_,main)=>main.webContents.once('did-finish-load',async()=>{
 const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(win,a,p={})=>{const r=await js(win,(a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;},delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const workspace=async(win,a,p={})=>{const r=await js(win,(a,p)=>window.assist.workspace(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const koffi=require('koffi'),lib=koffi.load('user32.dll'),keyboard=lib.func('void __stdcall keybd_event(uint8_t key,uint8_t scan,uint32_t flags,uintptr_t extra)'),state=lib.func('int16_t __stdcall GetAsyncKeyState(int key)'),keys=[0x11,0x12,0x10,0x85],pressed=[];
 const down=k=>{keyboard(k,0,0,0);if(!pressed.includes(k))pressed.push(k);},up=k=>{keyboard(k,0,2,0);const at=pressed.indexOf(k);if(at>=0)pressed.splice(at,1);},release=()=>{for(const k of [...pressed].reverse())up(k);},mods=()=>{for(const k of keys.slice(0,-1))down(k);};
 const count=()=>engine.current.markers.length;
 const tap=async()=>{try{mods();down(0x85);await delay(20);up(0x85);}finally{release();}await delay(40);};
 const hold=async()=>{try{mods();down(0x85);await delay(520);for(let i=0;i<5;i++){assert.ok(state(0x85)&0x8000,'same F22 remains held');down(0x85);await delay(25);}}finally{release();}await delay(40);};
 try{
  await waitFor(()=>js(main,()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');assert.ok(preferences.shortcuts.isRegistered(key),'only inject after the app owns its fixture chord');await waitFor(()=>keys.every(k=>!(state(k)&0x8000)),'no real modifier held',1500);assert.equal(main.isVisible(),false);await call(main,'start',{title:'Nonrepeating global marker'});const id=engine.current.id;
  phase='single tap';await tap();assert.equal(count(),1);
  phase='one continuously held chord';const initial=count();await hold();const held=count()-initial;assert.equal(held,before?6:1);console.log('Held F22 marker count: '+JSON.stringify({before,held,hidden:!main.isVisible()}));
  phase='quick presses while modifiers remain held';const double=count();try{mods();for(let i=0;i<2;i++){down(0x85);await delay(10);up(0x85);await delay(15);}}finally{release();}await waitFor(()=>count()===double+2,'both quick presses delivered');
  phase='ten separate fast presses';const rapid=count();for(let i=0;i<10;i++)await tap();assert.equal(count(),rapid+10);
  phase='capture releases and restores OS ownership';preferences.beginCapture();assert.equal(preferences.shortcuts.isRegistered(key),false);preferences.cancelCapture();assert.equal(preferences.shortcuts.isRegistered(key),true);
  phase='primary window promotion preserves marker hotkey';await call(main,'tray-set',{enabled:false});const clone=await workspace(main,'new-window',{id:'timeline'}),child=manager.windows.get(clone.windowId);await waitFor(()=>js(child,()=>!!document.querySelector('[data-workspace-ready="true"]')),'secondary ready');await workspace(main,'open',{id:'poll'});main.hide();child.hide();
  // Only drag hit-testing is a fixture. The actual HWND is destroyed on merge.
  const target=child.getContentBounds(),origin=main.getContentBounds(),start={x:origin.x+200,y:origin.y+24},drop={x:target.x+100,y:target.y+24},token='shortcut-promotion',hitTest=manager.target;
  // Real renderers can update strip geometry between IPC calls. This fixture
  // tests HWND destruction/hotkey reattachment, so fix only the hit-test result.
  manager.target=()=>({windowId:clone.windowId,before:null});
  try{await workspace(main,'drag-start',{id:'poll',token,point:start});await workspace(main,'drag-move',{token,point:drop});void workspace(main,'drag-end',{token,point:drop}).catch(()=>{});await waitFor(()=>main.isDestroyed()&&manager.main===child,'promoted primary');}finally{manager.target=hitTest;}
  assert.ok(preferences.shortcuts.isRegistered(key));const moved=count();await tap();await hold();assert.equal(count()-moved,before?7:2);
  phase='persist actual markers';const total=before?26:16;assert.equal(count(),total);await call(child,'stop',{sessionId:id});const saved=new(appModule('electron/record-store.cjs').RecordStore)(profile,safeStorage).load();assert.equal(saved.sessions.find(s=>s.id===id).markers.length,total);assert.ok(keys.every(k=>!(state(k)&0x8000)));console.log((before?'REPRODUCED':'PASS')+' #362: hold '+held+', quick pair 2, ten taps 10, capture restore, promoted HWND, encrypted marker total '+total);clearTimeout(timeout);app.quit();
 }catch(error){release();clearTimeout(timeout);console.error('FAIL shortcut repeat '+phase+': '+error.stack);app.exit(1);}
}));appModule('electron/main.cjs');
