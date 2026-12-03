// Real app/IPC/monitor/archive paths. Accounts, broadcasts and transports are
// fixtures; the clock offset is confined to this child process.
const {app,dialog,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs'),{RecordStore}=require('../electron/record-store.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['479','480-seen','480-pending','490','552'].includes(mode));
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:true,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
const realNow=Date.now;let offset=0;Date.now=()=>realNow()+offset;
const youtube=mode==='479',firstChannel=youtube?'fixture-owner':'a'.repeat(32);let channels=[{platform:youtube?'youtube':'chzzk',channelId:firstChannel,name:'First fixture'}],stream={live:!youtube,broadcastId:'A',title:'Broadcast A',startedAt:Date.now()-300000,viewers:10},platforms,engine,monitor,main,phase='startup',hold=mode==='490';
let entered=Promise.withResolvers(),held=Promise.withResolvers();
const am=require('../electron/oauth.cjs'),snapshot=am.AuthManager.prototype.snapshot;
am.AuthManager.prototype.snapshot=function(){const value=snapshot.call(this);for(const c of channels)value.accounts[c.platform]={...c,connected:true,configured:true};return value;};am.AuthManager.prototype.monitoringChannels=()=>channels;am.AuthManager.prototype.hasYoutubeConsent=()=>false;am.AuthManager.prototype.refreshProfiles=async()=>{};
am.AuthManager.prototype.chatConfig=async()=>youtube?{youtube:stream.live,liveChatId:stream.live?'fixture-chat':'',youtubeStatus:'방송 대기'}:{chzzkChannelId:channels[0]?.channelId||''};
am.AuthManager.prototype.selectChzzkChannel=async channelId=>{channels=[{platform:'chzzk',channelId,name:'Next fixture'}];stream={...stream,broadcastId:'B',title:'Broadcast B',startedAt:Date.now(),viewers:20};return true;};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{
 constructor(...args){super(...args);platforms=this;engine=this.engine;}
 async readBroadcast(channel,now){if(hold){entered.resolve();await held.promise;}return{...channel,...stream,observedAt:now,...(youtube&&stream.live?{liveChatId:'fixture-chat'}:{})};}
 async ensureConnected(config){this.config=config;this.status.chzzk=config.chzzkChannelId?'연결됨':'미연결';this.status.youtube=config.youtube?'연결됨':'방송 대기';if(config.chzzkChannelId)this.chat={closed:false,disconnect(){this.closed=true;},async observeBroadcast(){}};this.notify();}
 async connect(config){return this.ensureConnected(config);}
 pollConfiguration(targets){return{mode:'chat',platforms:targets};}
};
const bm=require('../electron/broadcast-monitor.cjs');bm.BroadcastMonitor=class extends bm.BroadcastMonitor{constructor(options){super({...options,clock:()=>Date.now(),interval:60000});monitor=this;}};
const saved=()=>new RecordStore(profile,safeStorage).load(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const timeout=setTimeout(()=>{held.resolve();Date.now=realNow;console.error('Broadcast transition timeout '+mode+': '+phase);app.exit(1);},30000);
app.on('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);if(main)return;main=win;win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const receive=async text=>{platforms.receive({platform:youtube?'youtube':'chzzk',id:text,userId:text,name:text,text,timestamp:Date.now()});await platforms.drain();};
 const idle=()=>waitFor(()=>monitor.polling==null,'monitor idle'),automatic=async()=>{await waitFor(()=>engine.current&&monitor.polling==null,'automatic recording');return engine.current;};
 const messages=async id=>(await call('timeline-query',{sessionId:id,limit:1000})).events.filter(row=>row.type==='chat').map(row=>row.text);
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  if(mode==='479'){
   phase='resume live detection after test chat';await idle();assert.equal(engine.current,null);await call('demo');assert.equal(monitor.active,false);await call('demo');await sleep(150);const restarted=monitor.active;
   stream={...stream,live:true,broadcastId:'new-video',title:'New YouTube broadcast',startedAt:Date.now(),viewers:20};await monitor.poll();await sleep(100);console.log('After test chat: '+JSON.stringify({active:monitor.active,started:!!engine.current}));assert.equal(restarted,true);const session=await automatic();await receive('after-demo');await call('stop',{sessionId:session.id});assert.deepEqual(await messages(session.id),['after-demo']);
  }else if(mode==='490'){
   phase='broadcast starts while first lookup is pending';await entered.promise;offset=3000;const actualStart=Date.now();stream={...stream,startedAt:actualStart};offset+=700;hold=false;held.resolve();const session=await automatic();const analysis=await call('timeline-analysis',{sessionId:session.id});const sample=analysis.viewers[0];console.log('Delayed first observation: '+JSON.stringify({actualStart,recordStart:session.startedAt,captureStart:session.captureStartedAt,sampleAt:sample.at}));assert.equal(session.startedAt,actualStart);assert.ok(session.captureStartedAt>=actualStart);assert.ok(sample.at>=700,'the first sample must be after the actual start');await receive('after-start');await call('stop',{sessionId:session.id});assert.deepEqual(await messages(session.id),['after-start']);
  }else if(mode==='552'){
   phase='replace a live CHZZK channel before an offline notification';const first=await automatic();await receive('first-channel');await call('chzzk-select',{channel:'b'.repeat(32)});const next=await automatic();await receive('next-channel');await call('stop',{sessionId:next.id});console.log('Direct channel replacement: '+JSON.stringify({distinct:next.id!==first.id,oldSources:first.sources.map(row=>row.channelId),newSources:next.sources.map(row=>row.channelId)}));assert.notEqual(next.id,first.id);assert.deepEqual(first.sources.map(row=>row.channelId),['a'.repeat(32)]);assert.deepEqual(next.sources.map(row=>row.channelId),['b'.repeat(32)]);assert.deepEqual(await messages(first.id),['first-channel']);assert.deepEqual(await messages(next.id),['next-channel']);assert.ok(saved().sessions.some(row=>row.id===first.id));
  }else{
   phase='new broadcast observed while automatic detection is disabled';const first=await automatic();await receive('original-A');await call('auto-record-set',{enabled:false});stream={...stream,live:false,viewers:0};await monitor.poll();assert.equal(engine.current.id,first.id);stream={...stream,live:true,broadcastId:'B',title:'Broadcast B',startedAt:Date.now(),viewers:20};
   if(mode==='480-seen'){
    await monitor.poll();await call('poll-start',{question:'Independent audience tool',options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});await receive('!1');
    console.log('Disabled automatic recording boundary: '+JSON.stringify({sources:first.sources.map(row=>row.broadcastId),chats:await messages(first.id),votes:engine.poll.counts}));assert.deepEqual(await messages(first.id),['original-A'],'successor chat must not enter the old recording while automatic detection is disabled');assert.deepEqual(engine.poll.counts,[1,0],'independent audience tools still accept the same chat');
   }else{hold=true;entered=Promise.withResolvers();held=Promise.withResolvers();void monitor.poll();await entered.promise;}
   await call('auto-record-set',{enabled:true});hold=false;held.resolve();await idle();await sleep(100);const next=engine.current;console.log('Re-enabled recording: '+JSON.stringify({mode,distinct:next?.id!==first.id,title:next?.title,sources:next?.sources.map(row=>row.broadcastId),archived:engine.sessions.some(row=>row.id===first.id)}));assert.ok(next);assert.notEqual(next.id,first.id);assert.equal(next.title,'Broadcast B');await receive('new-B');await call('stop',{sessionId:next.id});assert.deepEqual(first.sources.map(row=>row.broadcastId),['A']);assert.deepEqual(next.sources.map(row=>row.broadcastId),['B']);assert.deepEqual(await messages(first.id),['original-A']);assert.deepEqual(await messages(next.id),['new-B']);
   const file=path.join(profile,'separate-B.json');dialog.showSaveDialog=async()=>({canceled:false,filePath:file});await call('export',{sessionId:next.id,format:'json'});assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).sources.map(row=>row.broadcastId),['B']);assert.equal(saved().sessions.filter(row=>[first.id,next.id].includes(row.id)).length,2);
  }
  console.log('PASS #'+mode+': real lifecycle, originals and encrypted sessions agree.');clearTimeout(timeout);Date.now=realNow;app.quit();
 }catch(error){hold=false;held.resolve();Date.now=realNow;console.error('FAIL #'+mode+' '+phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
});});require('../electron/main.cjs');
