// Real monitor decisions, encrypted capture, renderer statistics and exports.
// Accounts/readers/transports are fixtures; no external services are contacted.
const {app,dialog,safeStorage}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {waitFor}=require('./layout-check.cjs'),{RecordStore}=require('../electron/record-store.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['220','222','222-return'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:true,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
const channels=[{platform:'chzzk',channelId:'a'.repeat(32),name:'CHZZK fixture'},{platform:'twitch',channelId:'123',name:'Twitch fixture'}],base=Date.now()-300000;
const streams={chzzk:{live:true,broadcastId:'c-original',title:'Original CHZZK',startedAt:base,viewers:mode==='220'?120:160},twitch:{live:false,broadcastId:'t-new',title:'New Twitch',startedAt:base+200000,viewers:0}};
let platforms,engine,monitor,phase='startup';const am=require('../electron/oauth.cjs'),snapshot=am.AuthManager.prototype.snapshot;
am.AuthManager.prototype.snapshot=function(){const value=snapshot.call(this);for(const row of channels)value.accounts[row.platform]={...row,connected:true,configured:true};return value;};am.AuthManager.prototype.monitoringChannels=()=>channels;am.AuthManager.prototype.chatConfig=async()=>({chzzkChannelId:channels[0].channelId});
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{
 constructor(...args){super(...args);platforms=this;engine=this.engine;}
 async readBroadcast(channel,now){return{...channel,...streams[channel.platform],observedAt:now};}
 async ensureConnected(config){this.config=config;this.status.chzzk='연결됨';this.status.twitch='연결됨';}
 pollConfiguration(targets){return{mode:'chat',platforms:targets};}
};
const bm=require('../electron/broadcast-monitor.cjs');bm.BroadcastMonitor=class extends bm.BroadcastMonitor{constructor(options){super({...options,interval:60000});monitor=this;}};
const timeout=setTimeout(()=>{console.error('Recording integrity timeout '+mode+': '+phase);app.exit(1);},35000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const raw=async session=>(await call('timeline-query',{sessionId:session.id,limit:1000})).events;
 const exportFile=async(session,format)=>{const file=path.join(profile,session.id+'.'+format);dialog.showSaveDialog=async()=>({canceled:false,filePath:file});await call(format==='json'?'export':'timeline-export',{sessionId:session.id,format});return fs.readFileSync(file,'utf8');};
 const kpis=()=>js(()=>[...document.querySelectorAll('.viewer-kpis strong')].map(node=>node.textContent));
 const open=async session=>{
  await call('state');await js(()=>[...document.querySelectorAll('nav button')].find(b=>b.textContent.includes('방송 타임라인')).click());await waitFor(()=>js(()=>!!document.querySelector('[aria-label="방송 기록 선택"]')),'recording selector');
  if(!engine.current||engine.current.id!==session.id){
   await waitFor(()=>js(id=>[...document.querySelector('[aria-label="방송 기록 선택"]').options].some(row=>row.value===id),session.id),'archived recording option');
   await js(id=>{const node=document.querySelector('[aria-label="방송 기록 선택"]');node.value=id;node.dispatchEvent(new Event('change',{bubbles:true}));},session.id);
  }
  await waitFor(()=>js(()=>!!document.querySelector('.viewer-kpis strong')),'viewer stats');
 };
 const receive=async(platform,id,text)=>{platforms.receive({platform,kind:'chat',userId:id,id,name:id,text,timestamp:Date.now()});await platforms.drain();};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');await waitFor(()=>engine.current&&monitor.polling==null,'first automatic recording');
  const original=engine.current;
  if(mode==='220'){
   phase='confirmed terminal response';streams.chzzk.viewers=180;await monitor.poll();await open(original);await waitFor(async()=>(await kpis())[1]==='150명','live average 150');
   streams.chzzk.live=false;streams.chzzk.viewers=0;await monitor.poll();assert.equal(engine.current,null);await open(original);
   const jsonl=(await exportFile(original,'jsonl')).trim().split('\n').map(line=>JSON.parse(line)),samples=jsonl.filter(row=>row.type==='viewers');
   await waitFor(async()=>(await kpis()).length===3,'archived viewer stats');const actual={samples:samples.map(row=>row.sources.find(source=>source.platform==='chzzk').count),kpis:await kpis()};console.log('Terminal automatic recording: '+JSON.stringify(actual));
   assert.deepEqual(actual.samples,[120,180]);assert.deepEqual(actual.kpis,['180명','150명','180명']);
   console.log('PASS #220: confirmed end closes the real automatic recording without inventing a zero-viewer sample; UI and JSONL preserve the two live observations and average 150.');
   phase='real zero and partial stream end controls';streams.chzzk={...streams.chzzk,live:true,broadcastId:'zero-control',startedAt:Date.now(),viewers:0};await monitor.poll();const zero=engine.current;assert.ok(zero);
   streams.twitch={...streams.twitch,live:true,startedAt:Date.now(),viewers:40};await monitor.poll();streams.chzzk.live=false;await monitor.poll();assert.equal(engine.current.id,zero.id);
   streams.twitch.live=false;await monitor.poll();assert.equal(engine.current,null);
   const controls=(await exportFile(zero,'jsonl')).trim().split('\n').map(line=>JSON.parse(line)).filter(row=>row.type==='viewers');
   assert.equal(controls.length,3);assert.equal(controls[0].sources[0].count,0);assert.equal(controls[0].sources[0].live,true);
   assert.deepEqual(controls.at(-1).sources.map(row=>[row.platform,row.count,row.live]),[['chzzk',0,false],['twitch',40,true]]);
   console.log('PASS #220 controls: an observed live zero remains, and one ended source contributes zero while another live source keeps the recording running.');
  }else{
   phase='manually stopped source versus a new platform';await call('stop',{sessionId:original.id});await monitor.poll();assert.equal(engine.current,null);
   streams.twitch={...streams.twitch,live:true,viewers:40,startedAt:Date.now()-1000};await monitor.poll();const next=engine.current;assert.ok(next);assert.notEqual(next.id,original.id);
   await call('poll-start',{question:'Tools still accept CHZZK',options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});
   await call('raffle-start',{title:'Independent recruitment',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});
   await receive('chzzk','held-chat','!1');await receive('twitch','new-chat','new recording');
   const analysis=await call('timeline-analysis',{sessionId:next.id});const actual={sources:next.sources.map(row=>row.platform),start:next.startedAt,total:analysis.viewers.at(-1).sources.reduce((n,row)=>n+(row.count||0),0),raw:(await raw(next)).map(row=>row.platform)};
   await open(next);await waitFor(async()=>(await kpis())[0]==='40명','new recording viewer total');assert.deepEqual(await kpis(),['40명','40명','40명']);
   assert.deepEqual(engine.poll.counts,[1,0]);assert.equal(engine.audience.candidates.size,1,'recording suppression does not disable tools');
   if(mode==='222-return'){
    phase='a genuinely new broadcast can join';streams.chzzk={...streams.chzzk,broadcastId:'c-return',startedAt:Date.now(),viewers:60};await monitor.poll();await receive('chzzk','return-chat','!2');
    assert.deepEqual(next.sources.map(row=>row.broadcastId).sort(),['c-return','t-new']);assert.deepEqual((await raw(next)).map(row=>row.text).sort(),['!2','new recording']);assert.deepEqual(engine.poll.counts,[1,1]);
    streams.twitch.live=false;await monitor.poll();assert.equal(engine.current.id,next.id);streams.chzzk.live=false;await monitor.poll();assert.equal(engine.current,null);
    console.log('PASS #222 return: the same new recording admits a later genuinely new CHZZK broadcast, keeps independent tools and closes after its own sources end.');
   }else{
    streams.twitch.live=false;streams.twitch.viewers=0;await monitor.poll();actual.closedAutomatically=engine.current===null;
    if(engine.current)await call('stop',{sessionId:next.id});const json=JSON.parse(await exportFile(next,'json'));actual.exportSources=json.sources.map(row=>row.platform);
    console.log('Stopped CHZZK versus new Twitch: '+JSON.stringify(actual));assert.deepEqual(actual,{sources:['twitch'],start:streams.twitch.startedAt,total:40,raw:['twitch'],closedAutomatically:true,exportSources:['twitch']});
    const saved=new RecordStore(profile,safeStorage).load().sessions.find(row=>row.id===next.id);assert.deepEqual(saved.sources.map(row=>row.platform),['twitch']);
    await call('start',{title:'Explicit manual recording'});const manual=engine.current;await receive('chzzk','manual-chat','explicit manual');assert.equal((await raw(manual)).length,1);await call('stop',{sessionId:manual.id});
    console.log('PASS #222: a stopped source stays out of the new automatic recording, total, original archive and JSON; tools and explicit manual recording still work.');
   }
  }
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+mode+' '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
