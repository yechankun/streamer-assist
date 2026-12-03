// Actual localhost HTTP, encrypted capture and IPC. A real HTTP 200 body is
// interrupted after its headers; no external platform or account is contacted.
const {app}=require('electron'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['420','420-cancel','343','343-permission','343-old'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,manager,session,baseUrl,phase='startup',secondRequests=0,bodyFailures=0,ready=false;const requests=[];
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://fixture'),position=Number(url.searchParams.get('playerMessageTime'));requests.push({path:url.pathname,position,at:performance.now()});res.setHeader('Content-Type','application/json');const reply=content=>res.end(JSON.stringify({code:200,content}));
 if(!url.pathname.endsWith('/chats'))return reply({videoChatEnabled:true,liveOpenDate:new Date(session.startedAt).toISOString()});
 const message=(offset,id)=>({messageId:id,userIdHash:'viewer',content:'Original '+id,playerMessageTime:offset,messageTime:session.startedAt+offset,profile:JSON.stringify({nickname:'Transport viewer'})});
 if(position===0)return reply({videoChats:[message(1000,'first')],nextPlayerMessageTime:2000});
 secondRequests++;
 if(mode.startsWith('420')&&secondRequests===1){res.writeHead(200);res.write('{"code":200,"content":{"videoChats":[');setTimeout(()=>res.destroy(),20);return;}
 if(mode.startsWith('343')&&!ready){res.statusCode=mode==='343-permission'?403:404;res.end('{}');return;}
 reply({previousVideoChats:[message(1000,'first')],videoChats:[message(3000,'last')],nextPlayerMessageTime:null});
});
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const providers=require('../electron/replay-providers.cjs');providers.ReplayProviders=class extends providers.ReplayProviders{constructor(options){super({...options,fetcher:async(url,options)=>{const remote=new URL(url),response=await fetch(baseUrl+remote.pathname+remote.search,options),read=response.json.bind(response);response.json=async()=>{try{return await read();}catch(error){bodyFailures++;throw error;}};return response;}});}};
const rm=require('../electron/replay-manager.cjs');rm.ReplayManager=class extends rm.ReplayManager{constructor(options){super(options);manager=this;}};
const timeout=setTimeout(()=>{console.error('Replay transport timeout '+mode+': '+phase);server.closeAllConnections();app.exit(1);},50000);
(async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));baseUrl='http://127.0.0.1:'+server.address().port;
 app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
  const originals=async()=>{const reply=await call('timeline-history',{sessionId:session.id});return reply.events;};
  try{
   await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');const at=Date.now()-(mode==='343-old'?3*86400000:120000);session=engine.start('HTTP transport',0,at,{chatCaptureMode:'replay'});engine.attachSources([{platform:'chzzk',channelId:'a'.repeat(32),broadcastId:'fixture-live',startedAt:at,key:'chzzk:fixture',live:true}]);engine.stop(at+10000);manager.afterStop(session);manager.jobs.get(session.id).nextAt=Date.now()+600000;manager.nextAt=null;
   phase='first import';await call('replay-start',{sessionId:session.id,sources:[{url:'https://chzzk.naver.com/video/901',startedAt:at}],requestsPerSecond:5,analyze:false});
   if(mode==='420-cancel'){await waitFor(()=>bodyFailures===1,'real body read failure');assert.ok(manager.active,'body failure remains in a retryable operation');await call('replay-cancel',{sessionId:session.id});await waitFor(()=>!manager.active,'cancelled retry');assert.equal(manager.jobs.get(session.id).status,'paused');assert.equal((await originals()).length,1);assert.equal(secondRequests,1);console.log('PASS #420 cancel: aborting the real body-error backoff preserves one original and sends no retry.');}
   else{
    await waitFor(()=>!manager.active&&['waiting','failed','completed'].includes(manager.jobs.get(session.id).status),'first import settled',12000);const first=manager.jobs.get(session.id),before={status:first.status,cursor:first.sources[0].cursor,saved:(await originals()).length,bodyFailures,secondRequests};
    console.log('Transport '+mode+': '+JSON.stringify(before));
    if(mode==='420'){assert.equal(first.status,'completed');assert.equal(bodyFailures,1);assert.equal(secondRequests,2);assert.equal(before.saved,2);const calls=requests.filter(row=>row.path.endsWith('/chats')&&row.position===2000);assert.ok(calls[1].at-calls[0].at>=900);}
    else if(mode==='343'){
     assert.equal(first.status,'waiting');assert.ok(manager.nextAt>Date.now());assert.equal(before.saved,1);assert.equal(first.sources[0].cursor,2000);phase='reserved retry after the same video becomes ready';ready=true;manager.tick(first.nextAt+1);await waitFor(()=>!!manager.active,'reserved operation');await manager.active.done;assert.equal(manager.jobs.get(session.id).status,'completed');assert.equal((await originals()).length,2);assert.deepEqual(requests.filter(row=>row.path.endsWith('/chats')).map(row=>row.position),[0,2000,2000]);
    }else{assert.equal(first.status,'failed');assert.equal(manager.nextAt,null);const count=requests.length;ready=true;manager.tick(Date.now()+120000);await new Promise(resolve=>setTimeout(resolve,30));assert.equal(requests.length,count);assert.equal(before.saved,1);}
    console.log('PASS replay transport '+mode+': exact originals and cursor, bounded retry policy and overlap deduplication.');
   }
   await call('state');await js(()=>window.assist.workspace('open',{id:'timeline'}));await settleUI(win);clearTimeout(timeout);server.closeAllConnections();await new Promise(resolve=>server.close(resolve));app.quit();
  }catch(error){clearTimeout(timeout);server.closeAllConnections();server.close();console.error('FAIL '+mode+' '+phase+': '+error.stack);app.exit(1);}
 }));require('../electron/main.cjs');
})().catch(error=>{console.error(error.stack);clearTimeout(timeout);server.close();app.exit(1);});
