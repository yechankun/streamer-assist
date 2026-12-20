const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,restart=process.env.STREAMER_ASSIST_WORKSPACE_RESTART==='1';assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];global.fetch=async()=>{throw Error('External HTTP disabled in highlight fixture');};
let engine;const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timer=setTimeout(()=>{console.error('Highlight recovery timeout');app.exit(1);},30000);
app.once('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',async()=>{
 const call=async(a,p={})=>{const r=await win.webContents.executeJavaScript('window.assist.call('+JSON.stringify(a)+','+JSON.stringify(p)+')');assert.ok(r.ok,r.error);return r.data;};
 // Cooldown is measured on receipt. Keep this clock exact across the two
 // processes, and distinguish it from the platform's earlier send time.
 const chat=(id,viewer,at)=>engine.ingest(
   {id,platform:'chzzk',userId:'viewer'+viewer,name:'Fixture viewer',text:'ㅋㅋ',timestamp:at-123},
   at,{roundTimes:{...engine.roundStamp(at),[engine.current.id]:at}}
 );
 const burst=(prefix,at)=>{for(let i=0;i<15;i++)chat(prefix+i,i%5,at);};
 const autos=()=>engine.current.markers.filter(marker=>marker.kind==='auto');
 try{
  await win.webContents.executeJavaScript('void window.assist.subscribe(state=>{window.highlightFixtureState=state;})');
  if(!restart){await call('start',{title:'Highlight boundary'});burst('first-',Date.now()+123);assert.equal(autos().length,1);await call('state');console.log('PASS #117 setup: actual encrypted metadata contains an active recording and one automatic highlight before normal process exit.');}
  else{
   assert.ok(engine.current);assert.equal(autos().length,1);
   const first=autos()[0].detectedAt;
   assert.ok(Number.isFinite(first));
   assert.equal(engine.lastAuto,first);
   burst('inside-',first+1000);assert.equal(autos().length,1,'restart must preserve cooldown');
   burst('exact-',first+45000);assert.equal(autos().length,1,'the exact 45-second boundary stays suppressed');
   chat('after-boundary',0,first+45001);assert.equal(autos().length,2);
   await call('state');assert.equal(await win.webContents.executeJavaScript('window.highlightFixtureState.current.markers.filter(marker=>marker.kind==="auto").length'),2);await call('stop',{sessionId:engine.current.id});await call('start',{title:'Independent next recording'});burst('next-recording-',Date.now()+123);assert.equal(autos().length,1);console.log('PASS #117: actual restart preserves the 45-second suppression, allows the next burst after it and resets detection for a new recording.');}
  clearTimeout(timer);app.quit();
 }catch(error){console.error(error.stack);clearTimeout(timer);app.exit(1);}
});});require('../electron/main.cjs');
