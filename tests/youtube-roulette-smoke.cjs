const {app,safeStorage,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
const stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0',proofFile=path.join(profile,'youtube-roulette-proof.json');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,textScale:stage==='2'?150:100}));
fs.writeFileSync(path.join(profile,'channels.json'),JSON.stringify({chzzk:{channelId:'a'.repeat(32),name:'Fixture CHZZK'}}));
dialog.showMessageBox=async()=>({response:1});require('node:crypto').randomInt=()=>0;
let auth,manager,platforms,phase='startup';
const oauth=require('../electron/oauth.cjs');oauth.AuthManager=class extends oauth.AuthManager{constructor(options){super({...options,fetcher:async url=>{assert.equal(url,'https://oauth2.googleapis.com/revoke');return{ok:true,status:200};}});auth=this;}};
const readers=require('../electron/broadcast-monitor.cjs');readers.BroadcastReaders=class extends readers.BroadcastReaders{async read(channel,now){return{...channel,live:true,title:'Fixture live',broadcastId:'fixture-'+channel.platform,liveChatId:channel.platform==='youtube'?'fixture-live-chat':undefined,chatChannelId:'fixture-chat',startedAt:now-60000,viewers:3};}};
require('../electron/chzzk.cjs').PublicChat=class{constructor(options){this.options=options;this.closed=false;}async connect(){this.options.onStatus('연결됨');}disconnect(){this.closed=true;}};
require('../electron/youtube-stream.cjs').YouTubeStream=class{constructor(options){this.options=options;this.done=Promise.withResolvers();}start(){this.options.onReady();return this.done.promise;}disconnect(){this.done.resolve();}};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;}};
const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(...args){super(...args);manager=this;}};
app.whenReady().then(()=>{if(stage!=='0')return;const consent=require('../electron/youtube-consent.cjs'),vault=new oauth.CredentialVault(path.join(profile,'accounts.enc'),safeStorage);vault.accounts={youtube:{channelId:'fixture-youtube',name:'Fixture',accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:Date.now()+3600000,authorizationCheckedAt:Date.now(),profileCheckedAt:Date.now()},youtubeConsent:consent.acceptance({version:consent.version,terms:true,privacy:true,retention:true})};vault.save();});
const timer=setTimeout(()=>{console.error('YouTube roulette timeout: '+phase);app.exit(1);},70000);
app.once('browser-window-created',(_event,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const request=(action,payload={})=>js((a,p)=>window.assist.call(a,p),action,payload);
 const call=async(a,p={})=>{const r=await request(a,p);assert.ok(r.ok,r.error);return r.data;};
 const ws=async(a,p={})=>{const r=await js((a,p)=>window.assist.workspace(a,p),a,p);assert.ok(r.ok,r.error);await settleUI(win);return r.data;};
 const open=id=>ws('open',{id}),ready=()=>waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'renderer');
 const cache=()=>js(()=>JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(key=>key.startsWith('streamer-assist-roulette-')).map(key=>[key,localStorage.getItem(key)]))));
 const edit=async(id,label,value)=>{await js((id,label,value)=>{const e=document.querySelector('[data-workspace-instance="'+id+'"] [aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));},id,label,value);await settleUI(win);};
 const importPoll=async(title,targets)=>{
   await open('poll');await call('poll-start',{question:title,options:[title+' A',title+' B'],platforms:targets,youtubeMethod:'chat',chatPrefix:'!'});
   for(const [index,platform]of targets.entries())platforms.receive({platform,userId:title+index,name:'Fixture',id:title+index,text:'!'+(index+1),timestamp:Date.now()});
   await platforms.drain();await call('poll-stop');await settleUI(win);
   await js(()=>[...document.querySelectorAll('main:not([hidden]) button')].find(e=>e.textContent.includes('결과로 룰렛')).click());await settleUI(win);
   return manager.snapshot(win).active;
 };
 try{
  await ready();
  if(stage==='0'){
   await waitFor(()=>platforms.status.chzzk==='연결됨'&&platforms.status.youtube==='연결됨','collectors');
   phase='real mixed poll import and durable closed copy';
   await open('roulette');await edit('roulette','룰렛 제목','Manual retained');await edit('roulette','룰렛 항목 1','Manual A');await edit('roulette','룰렛 항목 2','Manual B');
   const mixed=await importPoll('MIXED-PRIVATE',['chzzk','youtube']);
   const clone=await ws('new-tab',{id:mixed});await ws('close-tab',{id:clone.id});
   const chzzk=await importPoll('CHZZK retained',['chzzk']);
   await open(mixed);await js(()=>document.querySelector('main:not([hidden]) .roulette-spin').click());await waitFor(()=>manager.rouletteRuns?.busy(mixed),'active derived roulette');
   const oldCache=JSON.parse(await cache());
   await js(id=>{window.fixtureStorageWrite=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='streamer-assist-roulette-document.'+id)throw Error('Fixture cache write failure');return window.fixtureStorageWrite.call(this,key,value);};},mixed);
   const failed=await request('auth-youtube-revoke');assert.equal(failed.ok,false);assert.notEqual(auth.vault.accounts.youtubeRemoval?.localDone,true);
   assert.ok(manager.library().purgeQueue?.length);assert.equal(manager.draft('roulette')['roulette.title'],'Manual retained');
   await js(()=>{Storage.prototype.setItem=window.fixtureStorageWrite;delete window.fixtureStorageWrite;});
   await call('auth-youtube-revoke');
   console.log('PASS: a real browser cache write failure keeps deletion pending and is retryable.');
   const saved=fs.readFileSync(path.join(profile,'workspace-layout.json'),'utf8'),stored=await cache();
   console.log('Mixed roulette cleanup: '+JSON.stringify({liveContains:JSON.stringify(manager.snapshot(win)).includes('MIXED-PRIVATE'),fileContains:saved.includes('MIXED-PRIVATE'),cacheContains:stored.includes('MIXED-PRIVATE'),runPresent:!!manager.rouletteRuns.snapshot(mixed)}));
   assert.ok(!JSON.stringify(manager.snapshot(win)).includes('MIXED-PRIVATE'));assert.ok(!saved.includes('MIXED-PRIVATE'));assert.ok(!stored.includes('MIXED-PRIVATE'));assert.equal(manager.rouletteRuns.snapshot(mixed),null);
   assert.equal(manager.draft('roulette')['roulette.title'],'Manual retained');assert.equal(manager.draft(chzzk)['roulette.title'],'CHZZK retained');
   assert.ok(!manager.snapshot(win).closedRoulettes.some(row=>row.id===clone.id));
   fs.writeFileSync(proofFile,JSON.stringify({mixed,clone:clone.id,chzzk,oldCache}));
   console.log('PASS #225: mixed original, closed copy, active result and disk/cache data removed while manual and CHZZK-only data survive.');
  }else if(stage==='1'){
   phase='stale cached values cannot return after a process restart';const proof=JSON.parse(fs.readFileSync(proofFile,'utf8'));
   await js(old=>{for(const[key,value]of Object.entries(old))if(value.includes('MIXED-PRIVATE'))localStorage.setItem(key,value);},proof.oldCache);
   win.webContents.reload();await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));await ready();
   assert.ok(!JSON.stringify(manager.snapshot(win)).includes('MIXED-PRIVATE'));assert.ok(!(await cache()).includes('MIXED-PRIVATE'));
   assert.equal(manager.draft('roulette')['roulette.title'],'Manual retained');assert.equal(manager.draft(proof.chzzk)['roulette.title'],'CHZZK retained');
   const legacy=await ws('new-tab',{kind:'roulette'});await ws('roulette-import',{source:legacy.id,title:'LEGACY-PRIVATE',items:[{name:'Legacy private A',weight:1},{name:'Legacy private B',weight:2}]});
   await js(()=>{for(const[id,title]of [['manual-legacy','MANUAL-LEGACY'],['youtube-legacy','YT-LEGACY']]){localStorage.setItem('streamer-assist-roulette-title.'+id,title);localStorage.setItem('streamer-assist-roulette-items.'+id,JSON.stringify([{name:title+' A',weight:1},{name:title+' B',weight:2}]));}});
   auth.beginYoutubeRemoval(true);auth.saveAccount('youtubeRemoval',{...auth.vault.accounts.youtubeRemoval,localDone:true});fs.writeFileSync(proofFile,JSON.stringify({...proof,legacy:legacy.id}));
   console.log('PASS: stale cache migration cannot revive deleted data; saved a pending startup cleanup case.');
  }else{
   phase='pending cleanup before the first window exists';const proof=JSON.parse(fs.readFileSync(proofFile,'utf8'));
   await waitFor(()=>js(()=>!!document.querySelector('[aria-label="이전 룰렛 출처 확인"]')),'legacy cache review before deletion can complete');
   assert.ok(auth.vault.accounts.youtubeRemoval);assert.equal(auth.snapshot().accounts.youtube.localDataDeleted,false,'old localDone alone does not certify cache deletion');
   await js(()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='목록 확인').click());await settleUI(win);
   win.setContentSize(900,650);await settleUI(win);await assertLayout(win,'legacy roulette review at 900px and 150% text');
   if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1'){const directory=path.join(__dirname,'../release/bug-fix-youtube-roulette');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'legacy-review-900-150.png'),(await win.webContents.capturePage()).toPNG());}
   await js(()=>document.querySelector('[data-roulette-review="manual-legacy"] button').click());await settleUI(win);
   await js(()=>document.querySelector('[data-roulette-review="youtube-legacy"] button:last-child').click());
   await js(id=>document.querySelector('[data-roulette-review="'+id+'"] button:last-child').click(),proof.legacy);
   await waitFor(()=>!auth.vault.accounts.youtubeRemoval,'startup cleanup completes after review and cache scrub');
   assert.ok(!JSON.stringify(manager.snapshot(win)).includes('LEGACY-PRIVATE'));assert.ok(!fs.readFileSync(path.join(profile,'workspace-layout.json'),'utf8').includes('LEGACY-PRIVATE'));assert.ok(!(await cache()).includes('LEGACY-PRIVATE'));
   assert.equal(manager.draft('roulette')['roulette.title'],'Manual retained');assert.equal(manager.draft(proof.chzzk)['roulette.title'],'CHZZK retained');
   assert.equal(manager.draft('manual-legacy')['roulette.title'],'MANUAL-LEGACY');assert.ok(!JSON.stringify(manager.snapshot(win)).includes('YT-LEGACY'));assert.ok(!(await cache()).includes('YT-LEGACY'));
   console.log('PASS: pending pre-window cleanup scrubs legacy imports and caches on startup before reporting completion.');
  }
  clearTimeout(timer);app.quit();
 }catch(error){clearTimeout(timer);let notice;try{notice=await js(()=>new Promise(resolve=>{const off=window.assist.subscribe(state=>{off();resolve(state.notice);});void window.assist.call('state');}));}catch{}console.error('Fixture state: '+JSON.stringify({status:platforms?.status,maintenance:auth?.vault.accounts.youtubeMaintenance!=null,consent:auth?.hasYoutubeConsent(),notice,legacy:manager?.snapshot(win).legacyRoulettes}));console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
