// Real localhost HTTP, replay manager/parser, encrypted archive, IPC and quit.
// No external platform, account, helper download/execution, audio or OBS.
const {app}=require('electron'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['448','449','477-pause','477-quit'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,manager,session,baseUrl,phase='startup',rateDeadline,rateStart,toolResponse,toolAborted=false,toolCalls=0,quitObserved=false;const requests=[],limited=Promise.withResolvers(),downloadEntered=Promise.withResolvers();
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://fixture');if(url.pathname==='/tool'){toolResponse=res;downloadEntered.resolve();return;}
 requests.push({path:url.pathname,position:Number(url.searchParams.get('playerMessageTime')),at:Date.now()});res.setHeader('Content-Type','application/json');const reply=content=>res.end(JSON.stringify({code:200,content}));
 if(!url.pathname.endsWith('/chats'))return reply({videoChatEnabled:true,liveOpenDate:new Date(session.startedAt).toISOString()});
 const row=(id,offset)=>({messageId:id,userIdHash:'viewer',content:'Original '+id,playerMessageTime:offset,messageTime:session.startedAt+offset,profile:{nickname:'Wait viewer'}}),position=Number(url.searchParams.get('playerMessageTime'));
 if(mode.startsWith('477'))return reply({videoChats:[row('chzzk-after-pause',1000)],nextPlayerMessageTime:null});
 if(!position)return reply({videoChats:[row('first',1000)],nextPlayerMessageTime:2000});
 if(!rateDeadline){rateStart=Date.now();rateDeadline=mode==='448'?Math.floor((rateStart+4000)/1000)*1000:rateStart+3000;res.statusCode=429;res.setHeader('Retry-After',mode==='448'?new Date(rateDeadline).toUTCString():'3');res.end('{}');limited.resolve();return;}
 reply({previousVideoChats:[row('first',1000)],videoChats:[row('last',3000)],nextPlayerMessageTime:null});
});
const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const tools=require('../electron/replay-tools.cjs');tools.ReplayTools=class extends tools.ReplayTools{constructor(root,options){super(root,{...options,fetcher:async(_url,options)=>{options.signal.addEventListener('abort',()=>{toolAborted=true;},{once:true});return fetch(baseUrl+'/tool',options);}});}ensure(...args){toolCalls++;return super.ensure(...args);}};
const providers=require('../electron/replay-providers.cjs');providers.ReplayProviders=class extends providers.ReplayProviders{constructor(options){super({...options,fetcher:(url,options)=>{const remote=new URL(url);return fetch(baseUrl+remote.pathname+remote.search,options);}});}};
const replay=require('../electron/replay-manager.cjs');replay.ReplayManager=class extends replay.ReplayManager{constructor(options){super(options);manager=this;}get nextAt(){return null;}};
const stopServer=()=>{server.closeAllConnections();server.close();};
const timeout=setTimeout(()=>{console.error('Replay wait timeout '+mode+': '+phase);stopServer();app.exit(1);},35000);
(async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));baseUrl='http://127.0.0.1:'+server.address().port;
 app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p),call=async(...args)=>{const result=await raw(...args);assert.ok(result.ok,result.error);return result.data;};
  const create=title=>{const at=Date.now()-120000,record=engine.start(title,0,at,{chatCaptureMode:'replay'});engine.stop(at+10000);return record;};
  const originals=async record=>(await call('timeline-query',{sessionId:record.id})).events.filter(row=>row.type==='chat');
  try{
   await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');session=create('Server wait '+mode);
   if(mode.startsWith('477')){
    phase='manual helper download and subscribed collection';const manual=raw('replay-tool-install',{platform:'twitch'});await downloadEntered.promise;await call('replay-start',{sessionId:session.id,sources:['https://www.twitch.tv/videos/901'],analyze:false});await waitFor(()=>toolCalls===2&&!!manager.active,'collection subscribes to same download');assert.equal(manager.tools.installing.size,1);
    const started=performance.now();
    if(mode==='477-quit'){
     phase='normal app quit with shared pending download';app.once('will-quit',()=>{
      try{assert.equal(manager.active,null);assert.equal(manager.tools.installing.size,0);assert.equal(toolAborted,true);quitObserved=true;console.log('PASS #477 quit: real app quit cancels the subscriber and its pending owner download in '+Math.round(performance.now()-started)+'ms, without a server response.');clearTimeout(timeout);stopServer();}catch(error){console.error(error.stack);stopServer();app.exit(1);}
     });setTimeout(()=>{if(!quitObserved){console.error('FAIL #477 quit: still waiting for shared download after 2000ms');stopServer();app.exit(1);}},2000).unref();app.quit();return;
    }
    phase='pause releases collection without cancelling independent download';await call('replay-cancel',{sessionId:session.id});await waitFor(()=>!manager.active,'collection paused while download stays pending',1500);assert.equal(manager.jobs.get(session.id).status,'paused');assert.equal(manager.tools.installing.size,1);assert.equal(toolAborted,false);const pausedMs=Math.round(performance.now()-started);
    const next=create('CHZZK while independent download continues');session=next;await call('replay-start',{sessionId:next.id,sources:['https://chzzk.naver.com/video/902'],analyze:false});await waitFor(()=>!manager.active&&manager.jobs.get(next.id)?.status==='completed','unrelated CHZZK import',8000);assert.equal((await originals(next)).length,1);assert.equal(manager.tools.installing.size,1);
    toolResponse.statusCode=503;toolResponse.end('fixture');const admitted=await manual;assert.equal(admitted.ok,true);assert.equal(admitted.data.started,true);await waitFor(()=>!manager.tools.installing.size,'owner download cleanup');console.log('PASS #477 pause: '+pausedMs+'ms to pause, independent download stays active, and CHZZK imports one original before the held response is released.');
   }else{
    phase='collect to real 429';await call('replay-start',{sessionId:session.id,sources:['https://chzzk.naver.com/video/901'],requestsPerSecond:1,analyze:false});await limited.promise;await waitFor(()=>manager.jobs.get(session.id)?.progress?.message?.startsWith('서버 요청 대기'),'server wait status');
    if(mode==='449'){
     await call('state');await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'waiting timeline');await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(el=>el.textContent==='다시보기 수집').click());await waitFor(()=>js(()=>document.querySelector('.replay-progress')?.textContent.includes('서버 요청 대기')),'rendered server wait');await settleUI(win);fs.writeFileSync(path.join(__dirname,'../release/bug-fix-replay-wait-449-waiting.png'),(await win.webContents.capturePage()).toPNG());
     phase='pause and resume at a different selected speed';await call('replay-cancel',{sessionId:session.id});await waitFor(()=>!manager.active,'paused server wait');assert.equal(manager.jobs.get(session.id).sources[0].cursor,2000);assert.equal((await originals(session)).length,1);await call('replay-start',{sessionId:session.id,requestsPerSecond:5,analyze:false});
    }
    await waitFor(()=>!manager.active&&manager.jobs.get(session.id)?.status==='completed','rate-limited collection completed',12000);
    const second=requests.filter(row=>row.path.endsWith('/chats')&&row.position===2000),actual=await originals(session);console.log('Server wait '+mode+': '+JSON.stringify({advertised:rateDeadline-rateStart,actual:second[1].at-rateStart,cursor:manager.jobs.get(session.id).sources[0].cursor,saved:actual.length}));assert.ok(second[1].at>=rateDeadline-5);assert.equal(second.length,2);assert.equal(actual.length,2);assert.equal(new Set(actual.map(row=>row.id)).size,2);assert.equal(requests.filter(row=>row.path.endsWith('/chats')&&row.position===0).length,1);console.log('PASS #'+mode+': real HTTP wait is respected, one saved cursor is retained and overlapping originals remain exactly two.');
   }
   phase='rendered completion';await call('state');await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline');await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(el=>el.textContent==='다시보기 수집').click());await waitFor(()=>js(()=>!!document.querySelector('.replay-workspace')),'replay screen');win.setContentSize(900,650);await call('text-scale-set',{scale:150});await settleUI(win);await assertLayout(win,'replay wait '+mode);fs.writeFileSync(path.join(__dirname,'../release/bug-fix-replay-wait-'+mode+'.png'),(await win.webContents.capturePage()).toPNG());clearTimeout(timeout);stopServer();app.quit();
  }catch(error){console.error('FAIL '+mode+' '+phase+': '+error.stack);clearTimeout(timeout);stopServer();app.exit(1);}
 }));require('../electron/main.cjs');
})().catch(error=>{console.error(error.stack);clearTimeout(timeout);stopServer();app.exit(1);});
