// Virtual provider/wall/monotonic time, actual ingress, encrypted storage,
// analysis worker, two renderers and exports. Never changes the OS clock.
const fs=require('node:fs'),path=require('node:path'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,restart=process.env.STREAMER_ASSIST_WORKSPACE_RESTART==='1',proof=path.join(profile,'recording-clock-proof.json'),restored=restart?JSON.parse(fs.readFileSync(proof,'utf8')):null;
const realNow=Date.now;let advanced=restored?.advanced||0,correction=restored?.correction||0;Date.now=()=>realNow()+advanced+correction;
const clocks=require('../electron/round-clocks.cjs');clocks.RoundClocks=class extends clocks.RoundClocks{constructor(saved){super(saved,{mono:()=>performance.now()+advanced});}};
const {app,dialog}=require('electron'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),before=process.env.STREAMER_ASSIST_RECORDING_CLOCK_BEFORE==='1';assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';global.fetch=async()=>{throw Error('External HTTP disabled in recording clock fixture');};require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let platforms,replay,workspace,phase='startup',serial=0;const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;}};const rm=require('../electron/replay-manager.cjs');rm.ReplayManager=class extends rm.ReplayManager{constructor(options){super(options);replay=this;}};const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(...args){super(...args);workspace=this;}};
const timeout=setTimeout(()=>{console.error('Recording clock timeout '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,main)=>main.webContents.once('did-finish-load',async()=>{
 const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js(main,(a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;},ws=async(a,p={})=>{const r=await js(main,(a,p)=>window.assist.workspace(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const ready=async win=>{await waitFor(()=>js(win,()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.setOpacity(0);win.webContents.setBackgroundThrottling(false);await js(win,()=>{window.assist.subscribe(state=>{window.recordingClockState=state;});});};
 const send=(text,timestamp,user='viewer')=>platforms.receive({platform:'chzzk',id:'recording-clock-'+(++serial),userId:user,name:user,text,timestamp});
 const burst=async at=>{for(let i=0;i<15;i++)send('ㅋㅋ clock reaction',at,'viewer-'+i%5);await platforms.drain();};
 const originals=async session=>(await call('timeline-history',{sessionId:session.id})).events.filter(row=>row.type==='chat');
 const exports=async session=>{const file=path.join(profile,'clock-'+session.id+'.jsonl');dialog.showSaveDialog=async()=>({canceled:false,filePath:file});await call('timeline-export',{sessionId:session.id,format:'jsonl'});const rows=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);return{manifest:rows[0].session,chats:rows.filter(row=>row.type==='chat'),markers:rows.find(row=>row.type==='markers').markers};};
 const verifyState=async(session,count)=>{await call('state');for(const win of [main,other])await waitFor(()=>js(win,(id,count)=>{const s=window.recordingClockState;return(s?.current?.id===id?s.current:s?.sessions.find(row=>row.id===id))?.markers.length===count;},session.id,count),'same marker count in both windows');};
 const displayClock=async(session,expected)=>{await call('state');const values=[];for(const win of [main,other]){
  await waitFor(()=>js(win,()=>!!document.querySelector('[aria-label="방송 기록 선택"]')),'loaded timeline selector');
  await js(win,(advance,shift)=>{window.fixtureRealNow||=Date.now;Date.now=()=>window.fixtureRealNow()+advance+shift;const select=document.querySelector('[aria-label="방송 기록 선택"]');select.value='';select.dispatchEvent(new Event('change',{bubbles:true}));},advanced,correction);
  await waitFor(()=>js(win,title=>document.querySelector('.telemetry-session h2')?.textContent===title,session.title),'active timeline heading');await settleUI(win);
  let text,target;
  // A whole-second clock can be one frame behind the next second boundary.
  // Observe its next normal tick rather than sampling that boundary once.
  await waitFor(async()=>{text=await js(win,()=>document.querySelector('.telemetry-session .clock')?.textContent);target=typeof expected==='function'?expected():expected;return !!text&&Math.abs(text.split(':').reduce((n,s)=>n*60+Number(s),0)-target)<=1;},'rendered elapsed catches up to independent clock',5000);values.push(text);
 }return values;};
 let other;
 try{
  await ready(main);await ws('open',{id:'timeline'});const opened=await ws('new-window',{id:'timeline'});other=workspace.windows.get(opened.windowId);await ready(other);
  if(restart){
   phase='#547 actual process restoration';const elapsed=()=>61+(realNow()-restored.physicalSavedAt)/1000,session=platforms.engine.current;assert.equal(session.id,restored.id);await call('mark',{label:'after actual restart'});send('after actual restart',realNow()+advanced);await platforms.drain();const values=await displayClock(session,()=>elapsed()-(before?30:0));await call('stop',{sessionId:session.id});const raw=await originals(session),exported=await exports(session);assert.equal(raw.length,2);assert.equal(exported.markers.length,2);assert.equal(session.markers[0].id,restored.markerId);
   if(!before){assert.ok(session.markers[1].at>=session.markers[0].at);assert.ok(session.endedAt>=session.startedAt+session.markers[1].at);assert.ok(raw.every(row=>row.timestamp<=session.endedAt));assert.ok(session.endedAt-session.startedAt>=61000&&Math.abs((session.endedAt-session.startedAt)/1000-elapsed())<1.5);}
   console.log((before?'REPRO':'PASS')+' #547 actual restart '+JSON.stringify({markers:session.markers.map(row=>row.at),duration:session.endedAt-session.startedAt,values}));clearTimeout(timeout);app.quit();return;
  }
  for(const delayed of [true,false]){
   phase='#223 '+(delayed?'delayed':'control');await call('start',{title:phase,offset:120});const session=platforms.engine.current,sourceAt=session.startedAt+(delayed?90000:120000);await burst(sourceAt);assert.equal(session.markers.length,1);const liveId=session.markers[0].id,initial=session.markers[0].at;
   if(before)assert.ok(initial>=119900&&initial<122000);else assert.equal(initial,sourceAt-session.startedAt);
   await call('stop',{sessionId:session.id});const raw=await originals(session);assert.equal(raw.length,15);assert.ok(raw.every(row=>row.timestamp===sourceAt));
   // Also verify reanalysis can repair valid metadata created by older versions.
   if(!before&&delayed){session.markers[0].at=120000;session.markers[0].timecode='00:02:00';}
   await call('replay-analyze',{sessionId:session.id});await waitFor(()=>session.analysisComputedAt&&!replay.active,'reanalysis');await verifyState(session,1);assert.equal(session.markers[0].id,liveId);const final=session.markers[0].at;
   if(before)assert.ok(final>=119900&&final<122000);else assert.equal(final,sourceAt-session.startedAt);
   const exported=await exports(session);assert.equal(exported.chats.length,15);assert.equal(exported.markers[0].at,final);assert.ok(platforms.engine.summary(session).includes('클립 시작 후보: '+(before&&delayed?'00:01:45':delayed?'00:01:15':'00:01:45')));
   console.log((before&&delayed?'REPRO':'PASS')+' #223 '+JSON.stringify({delayed,source:sourceAt-session.startedAt,initial,afterAnalysis:final,chatCount:raw.length}));
  }
  for(const offset of [0,60])for(const shift of [-30000,0,30000]){
   phase='#547 offset '+offset+' shift '+shift;await call('start',{title:phase,offset});const session=platforms.engine.current;await call('mark',{label:'first'});send('before correction',realNow()+advanced);await platforms.drain();advanced+=100;correction+=shift;await call('mark',{label:'second'});send('after correction',realNow()+advanced);await platforms.drain();const values=await displayClock(session,before?Math.max(0,offset+shift/1000):offset);await call('stop',{sessionId:session.id});await verifyState(session,2);const raw=await originals(session),exported=await exports(session);assert.equal(raw.length,2);assert.equal(exported.chats.length,2);assert.equal(exported.manifest.endedAt,session.endedAt);assert.deepEqual(exported.markers.map(row=>row.at),session.markers.map(row=>row.at));
   const ordered=session.markers[1].at>=session.markers[0].at&&session.endedAt>=session.startedAt&&raw.every(row=>row.timestamp<=session.endedAt)&&session.markers.every(row=>session.startedAt+row.at<=session.endedAt);
   if(before&&shift<0)assert.equal(ordered,false);else assert.ok(ordered,'markers, originals and end retain order');
   if(!before||shift===0)assert.ok(Math.abs(session.markers[1].at-session.markers[0].at-100)<1500,'elapsed follows physical progression');
   console.log((before&&shift!==0?'REPRO':'PASS')+' #547 '+JSON.stringify({offset,shift,markers:session.markers.map(row=>row.at),duration:session.endedAt-session.startedAt,ordered,values}));correction=0;
  }
  for(const shift of [-30000,0]){
   phase='#555 shift '+shift;await call('start',{title:phase,offset:180});const session=platforms.engine.current;advanced+=1000;await burst(realNow()+advanced);assert.equal(session.markers.length,1);advanced+=46000;correction=shift;await burst(realNow()+advanced);const liveCount=session.markers.length;assert.equal(liveCount,before&&shift?1:2);await verifyState(session,liveCount);correction=0;await call('stop',{sessionId:session.id});const raw=await originals(session);assert.equal(raw.length,30);await call('replay-analyze',{sessionId:session.id});await waitFor(()=>session.analysisComputedAt&&!replay.active,'clock-corrected reanalysis');assert.equal(session.markers.length,2);await verifyState(session,2);const exported=await exports(session);assert.equal(exported.markers.length,2);assert.equal(exported.chats.length,30);console.log((before&&shift?'REPRO':'PASS')+' #555 '+JSON.stringify({shift,liveCount,rebuilt:session.markers.length,chats:raw.length}));
  }
  // Read actual durable metadata independently of the in-memory engine.
  const {RecordStore}=require('../electron/record-store.cjs');const saved=new RecordStore(profile,require('electron').safeStorage).load();assert.equal(saved.sessions.length,10);assert.equal(saved.sessions.reduce((n,s)=>n+s.markers.length,0),18);console.log('PASS encrypted metadata independently reloads all ten completed cases.');
  phase='restart setup';await call('start',{title:'Corrected recording restart',offset:60});const current=platforms.engine.current;advanced+=1000;correction=-30000;await call('mark',{label:'before actual restart'});send('before actual restart',realNow()+advanced);await platforms.drain();await call('state');fs.writeFileSync(proof,JSON.stringify({id:current.id,markerId:current.markers[0].id,advanced,correction,physicalSavedAt:realNow()}));console.log('PASS #547 saved the corrected active recording before actual normal process exit.');clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
