// Actual scheduler, IPC, renderer and encrypted archive. Only platform replies
// and Twitch account access are fixtures; no real login, helper or broadcast.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,manager,phase='startup',holdDetail=false,releaseDetail,detailEntered,requests=[],recordSequence=0;const videos=new Map();
const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const providers=require('../electron/replay-providers.cjs');providers.ReplayProviders=class extends providers.ReplayProviders{
 constructor(options){super({...options,auth:{getAccess:async()=>{throw Error('트위치 계정을 먼저 연결하세요.');},config:{}},fetcher:async url=>{
  const uri=new URL(url);requests.push(uri.pathname);assert.equal(uri.hostname,'api.chzzk.naver.com');const session=engine.sessions.find(row=>row.id===manager?.active?.id)||engine.sessions[0],at=session.startedAt,videoNo=videos.get(session.id);
  if(uri.pathname.endsWith('/videos'))return{ok:true,json:async()=>({code:200,content:{totalPages:1,data:[{videoNo,liveId:session.sources.find(row=>row.platform==='chzzk')?.broadcastId,liveOpenDate:new Date(at).toISOString(),videoTitle:'Collected '+videoNo}]}})};
  const id=uri.pathname.match(/\/videos\/(\d+)/)?.[1];assert.ok(id);
  if(uri.pathname.endsWith('/chats'))return{ok:true,json:async()=>({code:200,content:{videoChats:[{messageId:'original-'+id,userIdHash:'viewer',content:'Original '+id,messageTime:at+1000,playerMessageTime:1000,profile:{nickname:'Viewer'}}],nextPlayerMessageTime:null}})};
  if(holdDetail){detailEntered.resolve();await new Promise(resolve=>{releaseDetail=resolve;});}
  return{ok:true,json:async()=>({code:200,content:{videoChatEnabled:true,liveOpenDate:new Date(at).toISOString()}})};
 }});}
};
const replay=require('../electron/replay-manager.cjs');replay.ReplayManager=class extends replay.ReplayManager{constructor(options){super(options);manager=this;}get nextAt(){return null;}};
const timeout=setTimeout(()=>{console.error('Replay discovery state timeout: '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const raw=(action,payload={})=>js((a,p)=>window.assist.call(a,p),action,payload),call=async(...args)=>{const result=await raw(...args);assert.ok(result.ok,result.error);return result.data;};
 const field=async(label,value)=>{await waitFor(()=>js(label=>!!document.querySelector('[aria-label="'+label+'"]'),label),label);await js((label,value)=>{const el=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));},label,value);};
 const button=text=>js(text=>[...document.querySelectorAll('.replay-workspace button')].find(el=>el.textContent===text).click(),text);
 const tab=async text=>{await js(text=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(el=>el.textContent===text).click(),text);await settleUI(win);};
 const names=()=>js(()=>[...document.querySelectorAll('.replay-source strong')].map(el=>el.textContent));
 const add=async id=>{await field('다시보기 영상 주소','https://chzzk.naver.com/video/'+id);await button('추가');};
 const chzzk={platform:'chzzk',channelId:'a'.repeat(32),broadcastId:'recorded-live'},twitch={platform:'twitch',channelId:'123',broadcastId:'twitch-live'};
 const record=async(title,sources)=>{await call('start',{title,offset:120});const session=engine.current,sequence=++recordSequence;videos.set(session.id,86112+(sequence-1)*100);if(sources.length)engine.attachSources(sources.map(source=>({...source,broadcastId:source.broadcastId+'-'+sequence,key:source.platform+':fixture',startedAt:session.startedAt,live:true})));await call('stop',{sessionId:session.id});await call('state');await field('방송 기록 선택',session.id);return session;};
 const proof=async label=>{await settleUI(win);fs.writeFileSync(path.join(__dirname,'../release/bug-fix-replay-discovery-'+label+'-'+(process.env.STREAMER_ASSIST_REPLAY_DISCOVERY_PROOF||'after')+'.png'),(await win.webContents.capturePage()).toPNG());};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');await call('capture-mode-set',{mode:'replay',autoAnalyze:false});await js(()=>window.assist.workspace('open',{id:'timeline'}));
  phase='583 scheduled collection replaces the displayed source';const session=await record('Scheduled actual video',[chzzk]);await tab('다시보기 수집');await add(86111);await waitFor(async()=>(await names()).some(text=>text.includes('86111')),'manual draft');
  holdDetail=true;detailEntered=Promise.withResolvers();manager.tick(manager.jobs.get(session.id).nextAt+1);await detailEntered.promise;await call('state');await settleUI(win);
  const shown=await names(),job=manager.jobs.get(session.id);console.log('Scheduled source baseline: '+JSON.stringify({shown,actual:job.sources.map(source=>source.videoId),status:job.status}));await proof('583-running');assert.deepEqual(shown,['Collected 86112']);
  holdDetail=false;releaseDetail();await waitFor(()=>!manager.active&&manager.jobs.get(session.id).status==='completed','scheduled completion',10000);await call('state');await waitFor(async()=>(await names()).includes('Collected 86112'),'completed actual video');
  await tab('AI 분석');await tab('다시보기 수집');assert.deepEqual(await names(),['Collected 86112']);await add(86113);
  await js(()=>document.querySelector('.replay-source button').click());assert.ok((await names()).every(text=>text.includes('86113')),'a deliberate removal stays removed');await button('채팅 가져오기');await waitFor(()=>manager.jobs.get(session.id).sources[0]?.videoId==='86113'&&!manager.active,'explicit new selection',10000);
  const originals=(await call('timeline-query',{sessionId:session.id})).events;assert.deepEqual(originals.filter(row=>row.type==='chat').map(row=>row.sourceVideoId).sort(),['86112','86113']);assert.ok(!requests.some(uri=>uri.includes('86111')));console.log('PASS #583: running/completed list follows the scheduler, survives navigation, and later deliberate edits still import the selected video.');
  phase='541 missing Twitch account in both source orders';for(const sources of [[twitch,chzzk],[chzzk,twitch]]){
   const record541=await record('No Twitch account '+sources[0].platform,sources);await button('연결된 방송에서 찾기');await waitFor(async()=>(await names()).includes('Collected '+videos.get(record541.id)),'CHZZK discovery without Twitch',5000);await button('채팅 가져오기');await waitFor(()=>!manager.active&&manager.jobs.get(record541.id)?.status==='completed','CHZZK import without Twitch',10000);assert.equal((await call('timeline-query',{sessionId:record541.id})).events.filter(row=>row.type==='chat').length,1);
  }await call('state');await proof('541');console.log('PASS #541: disconnected Twitch never blocks the real CHZZK discovery/parser/collection path in either source order.');
  phase='537 no channel creates no automatic reservation';const empty=await record('No channel',[]);console.log('No source native: '+JSON.stringify({sources:empty.sources,job:manager.jobs.get(empty.id)}));assert.equal(manager.jobs.has(empty.id),false);
  const requestCount=requests.length,rejected=await raw('replay-start',{sessionId:empty.id});assert.equal(rejected.ok,false);assert.match(rejected.error,/검색할 방송 출처/);assert.equal(requests.length,requestCount);
  await add(86121);await button('채팅 가져오기');await waitFor(()=>!manager.active&&manager.jobs.get(empty.id)?.status==='completed','manual URL without source',10000);assert.equal((await call('timeline-query',{sessionId:empty.id})).events.filter(row=>row.type==='chat').length,1);await call('state');await proof('537');console.log('PASS #537: no empty automatic reservation or repeated search, explicit empty import fails locally, and a manual URL still imports.');
  win.setContentSize(900,650);await call('text-scale-set',{scale:150});await settleUI(win);await assertLayout(win,'replay discovery 150%');await proof('scaled');clearTimeout(timeout);app.quit();
 }catch(error){holdDetail=false;releaseDetail?.();clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
