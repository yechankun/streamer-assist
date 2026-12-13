// Original #393 load and controls through the actual queue, archive and roster.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false,replayAutoAnalyze:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F23';global.fetch=async()=>{throw Error('External HTTP disabled in participation order fixture');};require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let platforms,phase='startup';const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;}pollConfiguration(){return{mode:'chat',platforms:['chzzk','youtube']};}};const timer=setTimeout(()=>{console.error('Participation order timeout: '+phase);app.exit(1);},40000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');const engine=platforms.engine,queue=platforms.ingress;
  for(const [mode,total]of [['replay',20972],['replay',0],['live',20972]]){
   // Give each independent load the same watchdog on shared Windows runners.
   if (process.env.CI === 'true') timer.refresh();
   phase=mode+' load '+total;await call('capture-mode-set',{mode,autoAnalyze:false});await call('start',{title:'Participation FIFO '+phase});await call('raffle-start',{title:'Order',platforms:['chzzk','youtube'],entryMode:'keyword',keyword:'!join',subscribersOnly:false,excludeWinners:false});const id=engine.current.id,raffle=engine.audience.raffle;assert.equal(queue.maxMemoryBytes,16*1024*1024);const resume=queue.pause(),base=Date.now(),message=(platform,userId,text)=>({platform,kind:'chat',userId,name:userId,id:phase+'-'+userId,text,timestamp:base});
   for(let i=0;i<total;i++)queue.push(message('chzzk','ordinary-'+i,'x'.repeat(96)),base);
   queue.push(message('youtube','First viewer','!join'),base);queue.push(message('chzzk','Second viewer','!join'),base);queue.flushSpill();resume();await queue.drain();const actual=await call('raffle-participants',{id:raffle.id,offset:0,limit:10});assert.equal(actual.total,2);assert.deepEqual(actual.participants.map(row=>row.name),['First viewer','Second viewer']);
   await js(()=>window.assist.workspace('open',{id:'raffle'}));await call('state');await waitFor(()=>js(()=>document.querySelectorAll('main:not([hidden]) .raffle-participant-button').length===2),'roster DOM');const shown=await js(()=>[...document.querySelectorAll('main:not([hidden]) .raffle-participant-button')].map(row=>row.title));assert.deepEqual(shown,['First viewer','Second viewer']);
   const originals=await call('timeline-history',{sessionId:id,text:'!join'});assert.deepEqual(originals.events.map(row=>row.platform).sort(),mode==='replay'?['youtube']:['chzzk','youtube']);assert.equal(queue.pending,0);console.log('PASS #393 '+JSON.stringify({mode,ordinary:total,queueLimit:queue.maxMemoryBytes,api:actual.participants.map(row=>row.name),dom:shown,participationOriginals:originals.events.length}));await call('raffle-stop',{id:raffle.id});await call('stop',{sessionId:id});
  }
  clearTimeout(timer);app.quit();
 }catch(error){clearTimeout(timer);console.error('FAIL participation order '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
