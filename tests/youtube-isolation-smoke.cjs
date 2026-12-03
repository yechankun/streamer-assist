// Actual auth cleanup and collectors, using only temporary credentials and local transports.
const {app,safeStorage,dialog,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));fs.writeFileSync(path.join(profile,'channels.json'),JSON.stringify({chzzk:{channelId:'a'.repeat(32),name:'Fixture CHZZK'}}));
dialog.showMessageBox=async()=>({response:1});require('node:crypto').randomInt=()=>0;
let auth,platforms,monitor,store,remoteFailure=false,deleteHeld=false,deleteFails=true,deleteEntered=false,releaseDelete,verified=false,policyTick,phase='startup';const chats=[],spinReplies=[];
const interval=global.setInterval;global.setInterval=(fn,ms,...args)=>{if(ms===3600000)policyTick=fn;return interval(fn,ms,...args);};
const authModule=require('../electron/oauth.cjs');authModule.AuthManager=class extends authModule.AuthManager{constructor(options){super({...options,fetcher:async url=>{if(url==='https://oauth2.googleapis.com/revoke')return{ok:!remoteFailure,status:remoteFailure?503:200,json:async()=>({error:'fixture'})};assert.equal(new URL(url).hostname,'www.googleapis.com');return{ok:true,status:200,json:async()=>({items:[{id:'fixture-youtube',snippet:{title:'Fixture'}}]})};}});auth=this;}async verifyYoutubeAuthorization(){setImmediate(()=>{verified=true;});return true;}};
const readers=require('../electron/broadcast-monitor.cjs');readers.BroadcastReaders=class extends readers.BroadcastReaders{async read(channel,now){return{...channel,live:true,title:'Fixture live',broadcastId:'fixture-'+channel.platform,liveChatId:channel.platform==='youtube'?'fixture-live-chat':undefined,chatChannelId:'fixture-chat',startedAt:now-60000,viewers:3};}};readers.BroadcastMonitor=class extends readers.BroadcastMonitor{constructor(...args){super(...args);monitor=this;}};
require('../electron/chzzk.cjs').PublicChat=class{constructor(options){this.options=options;this.closed=false;chats.push(this);}async connect(){this.options.onStatus('연결됨');}disconnect(){this.closed=true;}send(id,text){if(!this.closed)this.options.onMessage({platform:'chzzk',id,userId:id,name:id,text,timestamp:Date.now()});}};
require('../electron/youtube-stream.cjs').YouTubeStream=class{constructor(options){this.options=options;this.done=Promise.withResolvers();}start(){this.options.onReady();return this.done.promise;}disconnect(){this.done.resolve();}};
const platformModule=require('../electron/platforms.cjs');platformModule.Platforms=class extends platformModule.Platforms{constructor(...args){super(...args);platforms=this;}};
const stores=require('../electron/capture-store.cjs');stores.CaptureStore=class extends stores.CaptureStore{constructor(...args){super(...args);store=this;}deletePlatform(...args){if(deleteHeld){deleteEntered=true;return new Promise((resolve,reject)=>{releaseDelete=()=>deleteFails?reject(Error('Fixture archive deletion failed')):resolve(super.deletePlatform(...args));});}return super.deletePlatform(...args);}};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{const reply=await callback(event,action,...args);if(action==='roulette-spin')spinReplies.push(reply);return reply;}:callback);
app.whenReady().then(()=>{const consent=require('../electron/youtube-consent.cjs'),vault=new authModule.CredentialVault(path.join(profile,'accounts.enc'),safeStorage);vault.accounts={youtube:{channelId:'fixture-youtube',name:'Fixture',accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:Date.now()+3600000},youtubeConsent:consent.acceptance({version:consent.version,terms:true,privacy:true,retention:true})};vault.save();});
const timeout=setTimeout(()=>{console.error('YouTube isolation timeout: '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_event,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),request=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p),call=async(a,p={})=>{const r=await request(a,p);assert.ok(r.ok,r.error);return r.data;};
 const open=async id=>{const r=await js(id=>window.assist.workspace('open',{id}),id);assert.ok(r.ok,r.error);await settleUI(win);};
 const click=async selector=>{await js(s=>document.querySelector(s).click(),selector);await settleUI(win);};
 const poll=()=>call('poll-start',{question:'치지직 전용 투표',options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!'});
 const cleanupFailure=async()=>{deleteHeld=true;const pending=request('auth-youtube-revoke');await waitFor(()=>deleteEntered,'held local deletion');releaseDelete();const reply=await pending;deleteHeld=false;assert.equal(reply.ok,false);return reply;};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'renderer');await waitFor(()=>platforms.chat&&!platforms.chat.closed&&platforms.status.chzzk==='연결됨','healthy initial CHZZK collector');const selected=process.env.STREAMER_ASSIST_YOUTUBE_ISOLATION_CASE||process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(['350','351','155','158','success'].includes(selected),'each case needs its own fresh process/profile');
  if(!selected||selected==='350'){
   phase='manual roulette remains usable after YouTube local cleanup fails';await call('draw-animations-set',{enabled:false});await open('roulette');for(let i=1;i<=2;i++)await js((i)=>{const e=document.querySelector('[aria-label="룰렛 항목 '+i+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,i===1?'수동 A':'수동 B');e.dispatchEvent(new Event('input',{bubbles:true}));},i);await settleUI(win);await click('.roulette-form-bottom .primary');await click('.roulette-spin');await waitFor(()=>js(()=>document.querySelector('.roulette-outcome strong')?.textContent==='수동 A'),'first manual result');await cleanupFailure();const count=spinReplies.length;await click('.roulette-spin');await waitFor(()=>spinReplies.length>count,'new manual spin reply');const observed={ok:spinReplies.at(-1).ok,displayed:await js(()=>document.querySelector('.roulette-outcome strong')?.textContent),cleanupPending:!!auth.vault.accounts.youtubeRemoval};console.log('Manual roulette after failed cleanup: '+JSON.stringify(observed));assert.equal(observed.ok,true);assert.equal(observed.displayed,'수동 A');console.log('PASS #350: unrelated manual draws remain usable and their previous result is retained.');
  }
  if(selected==='351'||selected==='success'){
   deleteFails=selected!=='success';
   phase=(deleteFails?'failed':'successful')+' local cleanup preserves CHZZK transport, queued votes and manual ending';
   await call('start',{title:'혼합 기록의 치지직 유지'});await poll();const chat=platforms.chat;
   chat.send('before','!1');await platforms.drain();assert.deepEqual(platforms.engine.poll.counts,[1,0]);
   deleteHeld=true;deleteEntered=false;auth.beginYoutubeRemoval(true);auth.onYoutubeInvalidated();
   await waitFor(()=>deleteEntered,'deletion in progress');const pending=auth.youtubeRemovalTask;assert.ok(pending);
   chat.send('during','!2');await new Promise(setImmediate);await new Promise(setImmediate);
   assert.equal(chat.closed,false);assert.deepEqual(platforms.engine.poll.counts,[1,0]);assert.equal(platforms.ingress.pending,1,'receipt waits for archive rewrite');
   releaseDelete();if(deleteFails)await assert.rejects(pending,/Fixture archive deletion failed/);else await pending;deleteHeld=false;
   chat.send('after','!1');await platforms.drain();const ended=await request('poll-stop',{id:platforms.engine.poll.id});
   const observed={sameTransport:platforms.chat===chat,closed:chat.closed,monitorActive:monitor.active,counts:platforms.engine.poll.counts,ended:ended.ok};
   console.log('CHZZK after '+(deleteFails?'failed':'successful')+' cleanup: '+JSON.stringify(observed));
   assert.equal(observed.sameTransport,true);assert.equal(observed.closed,false);assert.equal(observed.monitorActive,true);assert.deepEqual(observed.counts,[2,1]);assert.equal(observed.ended,true);
   assert.ok(await store.flush(platforms.engine.current));
   const recorded=await store.query(platforms.engine.current,{kind:'chat'});
   assert.deepEqual(recorded.events.map(event=>event.text).sort(),['!1','!1','!2']);
   assert.ok(recorded.events.every(event=>event.platform==='chzzk'));
   console.log('PASS '+(deleteFails?'#351':'cleanup success')+': before/during/after votes are kept, saved to the archive and manually ended.');
  }
  if(!selected||selected==='155'){
   phase='a remote revoke failure does not stop healthy CHZZK monitoring or chat';const chat=platforms.chat;remoteFailure=true;const reply=await request('auth-youtube-revoke');assert.equal(reply.ok,false);const observed={sameTransport:platforms.chat===chat,closed:chat.closed,monitorActive:monitor.active,localDone:auth.vault.accounts.youtubeRemoval?.localDone};console.log('CHZZK after remote revoke failure: '+JSON.stringify(observed));assert.equal(observed.sameTransport,true);assert.equal(observed.closed,false);assert.equal(observed.monitorActive,true);assert.equal(observed.localDone,true);await poll();chat.send('remote-after','!2');await platforms.drain();assert.deepEqual(platforms.engine.poll.counts,[0,1]);console.log('PASS #155: remote revocation failure leaves the same healthy CHZZK monitor and collector running.');
  }
  if(!selected||selected==='158'){
   phase='periodic YouTube maintenance respects an explicit chat disconnect';await call('disconnect');const before=chats.length;verified=false;assert.equal(typeof policyTick,'function');policyTick();await waitFor(()=>verified,'real hourly maintenance authorization check');await new Promise(resolve=>setImmediate(resolve));const observed={createdChats:chats.length-before,monitorActive:monitor.active,chzzkConnected:!!platforms.chat&&!platforms.chat.closed};console.log('Manual disconnect after policy tick: '+JSON.stringify(observed));assert.equal(observed.createdChats,0);assert.equal(observed.monitorActive,false);assert.equal(observed.chzzkConnected,false);await call('connect');await waitFor(()=>platforms.chat&&!platforms.chat.closed,'explicit reconnect still works');console.log('PASS #158: automatic policy work respects manual disconnect and explicit reconnect remains available.');
  }
  clearTimeout(timeout);console.log('PASS: YouTube failure isolation and independent local/CHZZK controls.');app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
