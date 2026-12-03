// Actual replay discovery/collection parsers, reservation scheduler, encrypted
// originals and UI. HTTP responses are local fixtures; no network is used.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['218','219','paused-0','paused-1'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const base=Date.now()-120000,videos=[{videoNo:910001,liveId:'broadcast-A',liveOpenDate:new Date(base).toISOString(),videoTitle:'Replay A'},{videoNo:910002,liveId:'broadcast-B',liveOpenDate:new Date(base+30000).toISOString(),videoTitle:'Replay B'}];
let engine,manager,phase='startup';const discoveries=new Map(),collections=new Map();
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const rp=require('../electron/replay-providers.cjs');rp.ReplayProviders=class extends rp.ReplayProviders{constructor(options){super({...options,fetcher:async url=>{
 const uri=new URL(url);assert.equal(uri.hostname,'api.chzzk.naver.com');let content;
 if(uri.pathname.endsWith('/videos'))content={data:videos,totalPages:1};
 else{const id=Number(uri.pathname.match(/\/videos\/(\d+)/)?.[1]),video=videos.find(row=>row.videoNo===id);assert.ok(video);
  if(uri.pathname.endsWith('/chats')){collections.set(id,(collections.get(id)||0)+1);content={videoChats:[{messageId:'replay-'+id,userIdHash:'viewer-'+id,messageTime:Date.parse(video.liveOpenDate)+1000,playerMessageTime:1000,content:'Replay original '+id,profile:JSON.stringify({nickname:'Fixture '+id})}],nextPlayerMessageTime:null};}
  else content={...video,videoChatEnabled:true};
 }
 return{ok:true,json:async()=>({code:200,content})};
 }});}async discover(session,signal){discoveries.set(session.id,(discoveries.get(session.id)||0)+1);return super.discover(session,signal);}};
const rm=require('../electron/replay-manager.cjs');rm.ReplayManager=class extends rm.ReplayManager{constructor(options){super(options);manager=this;}};
const timeout=setTimeout(()=>{console.error('Replay reservation timeout '+mode+': '+phase);app.exit(1);},55000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const rows=async session=>(await call('timeline-query',{sessionId:session.id,limit:100})).events;
 const open=async session=>{
  await call('state');await js(()=>[...document.querySelectorAll('nav button')].find(b=>b.textContent.includes('방송 타임라인')).click());
  await waitFor(()=>js(id=>[...document.querySelector('[aria-label="방송 기록 선택"]')?.options||[]].some(row=>row.value===id),session.id),'archived recording option');
  await js(id=>{const select=document.querySelector('[aria-label="방송 기록 선택"]');select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));},session.id);
  await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline tabs');await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(b=>b.textContent==='다시보기 수집').click());
  await waitFor(()=>js(()=>!!document.querySelector('.replay-workspace')),'replay workspace');
 };
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  if(mode==='paused-1'){
   phase='actual restart of paused collection';const proof=JSON.parse(fs.readFileSync(path.join(profile,'paused-proof.json'),'utf8')),job=manager.jobs.get(proof.id);
   assert.equal(job.status,'paused');assert.equal(job.nextAt,proof.nextAt);assert.equal(manager.nextAt,null);assert.equal(manager.active,null);
   await open(engine.sessions.find(row=>row.id===proof.id));await waitFor(()=>js(()=>document.querySelector('.replay-heading .pill')?.textContent==='수집 일시 중지'),'restored paused UI');
   assert.equal(discoveries.size,0);assert.equal(collections.size,0);console.log('PASS #219 paused stage 1: actual restart preserves paused collection and its original deadline; no import or analysis is spuriously queued.');clearTimeout(timeout);app.quit();return;
  }
  await call('capture-mode-set',{mode:'replay',autoAnalyze:mode!=='218'});
  const sessions=[];
  for(let i=0;i<(mode==='paused-0'?1:2);i++){
   await call('start',{title:'Recording '+String.fromCharCode(65+i),offset:120-i*30});const session=engine.current,video=videos[i];
   engine.attachSources([{platform:'chzzk',channelId:'a'.repeat(32),key:'chzzk:fixture:'+video.liveId,broadcastId:video.liveId,startedAt:Date.parse(video.liveOpenDate),title:video.videoTitle,live:true}]);
   await call('stop',{sessionId:session.id});sessions.push(session);
  }
  if(mode==='paused-0'){
   phase='normal quit during manual analysis of a paused collection';const session=sessions[0];await call('replay-cancel',{sessionId:session.id});const due=manager.jobs.get(session.id).nextAt;
   const held=Promise.withResolvers(),entered=Promise.withResolvers();manager.store.rebuild=()=>{entered.resolve();return held.promise;};manager.store.cancelAnalysis=()=>held.reject(Error('fixture shutdown during manual analysis'));
   await call('replay-analyze',{sessionId:session.id});await entered.promise;assert.equal(manager.jobs.get(session.id).status,'analyzing');
   fs.writeFileSync(path.join(profile,'paused-proof.json'),JSON.stringify({id:session.id,nextAt:due}));console.log('PASS #219 paused stage 0: real paused reservation is saved, manual analysis is in progress and normal app quit must retain its collection policy.');clearTimeout(timeout);app.quit();return;
  }
  if(mode==='218'){
   for(let i=0;i<2;i++){
    phase='linked replay discovery '+i;await open(sessions[i]);await js(()=>[...document.querySelectorAll('.replay-workspace button')].find(b=>b.textContent==='연결된 방송에서 찾기').click());
    await waitFor(()=>js(()=>document.querySelectorAll('.replay-source').length>0),'matched source');assert.deepEqual(await js(()=>[...document.querySelectorAll('.replay-source strong')].map(row=>row.textContent)),[videos[i].videoTitle]);
    await js(()=>[...document.querySelectorAll('.replay-workspace button')].find(b=>b.textContent==='채팅 가져오기').click());await waitFor(()=>manager.jobs.get(sessions[i].id)?.status==='completed'&&!manager.active,'actual import');
    const events=await rows(sessions[i]);assert.deepEqual(events.map(row=>row.sourceVideoId),[String(videos[i].videoNo)]);
   }
   console.log('PASS #218: linked discovery and real CHZZK collection keep two explicit broadcast IDs 30 seconds apart in separate archives, one matching source video per recording.');
  }else{
   phase='manual analysis while collection is reserved';const due=sessions.map(session=>manager.jobs.get(session.id).nextAt);assert.ok(due.every(at=>at>Date.now()));
   await open(sessions[0]);await js(()=>[...document.querySelectorAll('.replay-workspace button')].find(b=>b.textContent==='저장한 기록 분석').click());await waitFor(()=>!manager.active&&Number.isFinite(sessions[0].analysisComputedAt),'manual analysis finished');
   await call('state');await waitFor(()=>js(()=>['분석 완료','다시보기 준비 대기'].includes(document.querySelector('.replay-heading .pill')?.textContent)),'analysis result reflected in UI');
   const afterAnalysis={status:manager.jobs.get(sessions[0].id).status,nextAt:manager.jobs.get(sessions[0].id).nextAt,label:await js(()=>document.querySelector('.replay-heading .pill').textContent)};
   phase='original real 30-second reservation deadline';await waitFor(()=>Date.now()>Math.max(...due)+1500&&!manager.active,'original reservation window',40000);
   const actual={afterAnalysis,discoveries:sessions.map(session=>discoveries.get(session.id)||0),saved:await Promise.all(sessions.map(async session=>(await rows(session)).length))};
   console.log('Reserved collection after manual analysis: '+JSON.stringify(actual));assert.equal(afterAnalysis.status,'waiting');assert.equal(afterAnalysis.nextAt,due[0]);assert.equal(afterAnalysis.label,'다시보기 준비 대기');assert.deepEqual(actual.discoveries,[1,1]);assert.deepEqual(actual.saved,[1,1]);
   for(let i=0;i<2;i++)assert.deepEqual((await rows(sessions[i])).map(row=>row.sourceVideoId),[String(videos[i].videoNo)]);
   const file=path.join(profile,'reservation.jsonl');dialog.showSaveDialog=async()=>({canceled:false,filePath:file});await call('timeline-export',{sessionId:sessions[0].id});assert.equal(fs.readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line)).filter(row=>row.type==='chat').length,1);
   console.log('PASS #219: manual analysis preserves the original collection reservation and waiting UI; both real deadlines import their own originals and analysis/export complete normally.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+mode+' '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
