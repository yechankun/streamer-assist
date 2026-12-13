// Real encrypted originals, statistics, participant navigation and chat history.
// All people and accounts are fixtures; no external transports are contacted.
const {app,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['12','45','scope','delayed','active','retry'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup',holdId=null,holdOnce=false,failNext=false;const entered=Promise.withResolvers(),release=Promise.withResolvers();
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{const reply=await callback(event,action,...args);if(action==='timeline-participants'){if(process.env.STREAMER_ASSIST_PARTICIPANT_REPLY_DELAY==='1')await new Promise(resolve=>setTimeout(resolve,150));if(reply.ok&&args[0].limit!=null)assert.ok(args[0].limit<=120);if(failNext){failNext=false;return{ok:false,error:'임시 명단 읽기 실패'};}if(holdId===args[0].sessionId&&args[0].offset>0&&!holdOnce){holdOnce=true;entered.resolve();await release.promise;}}return reply;}:callback);
const timeout=setTimeout(()=>{console.error('Timeline participants timeout '+mode+': '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const field=async(label,value)=>{await waitFor(()=>js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');return e&&(e.tagName!=='SELECT'||[...e.options].some(o=>o.value===String(v)));},label,value),label);await js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));},label,value);};
 const create=async(count,prefix='Viewer',keepActive=false)=>{await call('start',{title:prefix,offset:120});const session=engine.current;for(let i=0;i<count;i++)for(let n=0;n<count-i;n++)engine.ingest({platform:['chzzk','youtube','twitch'][i%3],kind:'chat',id:prefix+'-'+i+'-'+n,userId:prefix+'-'+i,name:prefix+' '+String(i).padStart(2,'0'),text:(i%2?'keep ':'other ')+prefix+' '+i+' message '+n,timestamp:session.startedAt+1000+i*1000},Date.now());if(!keepActive)await call('stop',{sessionId:session.id});return session;};
 const open=async session=>{await js(()=>[...document.querySelectorAll('nav button')].find(b=>b.textContent.includes('방송 타임라인')).click());await field('방송 기록 선택',engine.current?.id===session.id?'':session.id);await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline');await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(b=>b.textContent==='채팅 통계').click());await waitFor(()=>js(()=>!!document.querySelector('.participant-panel h2 .count')),'participant panel');};
 const visible=()=>js(()=>[...document.querySelectorAll('.participant-row > span')].map(node=>node.textContent.trim()));
 const loaded=()=>js(()=>document.querySelector('.participant-area')?.getAttribute('aria-busy')!=='true'&&document.querySelectorAll('.participant-row').length>0);
 const scan=async()=>{const reached=new Set();let first='',iterations=0;await waitFor(loaded,'participant rows');while(iterations++<100){let names;
    // A layout refresh can invalidate rows between ready and read IPC calls.
    await waitFor(async()=>{
      names=await js(()=>document.querySelector('.participant-area')?.getAttribute('aria-busy')==='false'
        ? [...document.querySelectorAll('.participant-row > span')].map(node=>node.textContent.trim()) : []);
      return names.length>0 && names[0]!==first;
    },'read current participant page');
    first=names[0];for(const name of names){assert.ok(!reached.has(name),'no duplicate name on subsequent page');reached.add(name);}assert.equal(await js(()=>{const area=document.querySelector('.participant-area').getBoundingClientRect();return[...document.querySelectorAll('.participant-row')].every(node=>{const r=node.getBoundingClientRect();return r.top>=area.top-.5&&r.bottom<=area.bottom+.5&&r.left>=area.left-.5&&r.right<=area.right+.5;});}),true,'participant rows fit without clipping');const more=await js(()=>{const b=document.querySelector('[aria-label="다음 참여 시청자"]');return !!b&&!b.disabled&&b.getAttribute('aria-disabled')!=='true';});if(!more)break;await js(()=>document.querySelector('[aria-label="다음 참여 시청자"]').click());await waitFor(async()=>await loaded()&&(await visible())[0]!==first,'next participant page');}return[...reached];};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.setContentSize(900,650);if(mode==='active')await call('capture-mode-set',{mode:'deferred',autoAnalyze:false});const session=await create(mode==='12'?12:45,'Viewer',mode==='active');await call('state');await open(session);await settleUI(win);
  if(mode==='12'||mode==='45'){
   phase='every counted viewer is reachable';const measurements=[];
   for(const [width,height,scale]of [[900,650,100],[1240,850,100],[900,650,150]]){win.setContentSize(width,height);await call('text-scale-set',{scale});await settleUI(win);await waitFor(loaded,'resized participant page');if(await js(()=>!!document.querySelector('[aria-label="이전 참여 시청자"]')))while(await js(()=>document.querySelector('[aria-label="이전 참여 시청자"]')?.getAttribute('aria-disabled')==='false')){const previousFirst=(await visible())[0];await js(()=>document.querySelector('[aria-label="이전 참여 시청자"]').click());await waitFor(async()=>await loaded()&&(await visible())[0]!==previousFirst,'previous participant page');}
    const names=await scan(),detail=await call('timeline-analysis',{sessionId:session.id});measurements.push({width,height,scale,unique:detail.uniqueParticipants,summaryNames:detail.participants.length,reachable:names.length});
    if(width===900)fs.writeFileSync(path.join(__dirname,'../release/bug-fix-timeline-participants-'+mode+'-'+(process.env.STREAMER_ASSIST_PARTICIPANT_PROOF||'after')+'.png'),(await win.webContents.capturePage()).toPNG());
    await assertLayout(win,'participant list '+mode+' '+width);
   }
   console.log('Reachable participant names: '+JSON.stringify(measurements));assert.ok(measurements.every(row=>row.reachable===row.unique));
   const last='Viewer '+String((mode==='12'?12:45)-1).padStart(2,'0');await js(name=>[...document.querySelectorAll('.participant-row')].find(b=>b.textContent.includes(name)).click(),last);await waitFor(()=>js(()=>!!document.querySelector('.history-chat-row')),'selected viewer chat');assert.equal(await js(()=>document.querySelectorAll('.history-chat-row').length),1);
   await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(b=>b.textContent==='채팅 통계').click());await waitFor(loaded,'returned participant page');console.log('Returned participant page: '+JSON.stringify(await visible()));assert.ok((await visible()).includes(last),'return to the same participant page');
   console.log('PASS #380 '+mode+': every counted viewer is reachable at both window sizes, including beyond the summary top 30; the last name opens its exact original chat.');
  }else if(mode==='scope'){
   phase='participant list uses the exact statistics scope';const filters={sessionId:session.id,platform:'youtube',from:10000,to:40000,text:'keep',kind:'chat'};const statistics=await call('timeline-analysis',filters),seen=[];
   for(let offset=0;;){const page=await call('timeline-participants',{...filters,offset,limit:3});assert.equal(page.total,statistics.uniqueParticipants);seen.push(...page.items);if(!page.hasMore)break;offset+=page.items.length;}
   assert.equal(seen.length,statistics.uniqueParticipants);assert.ok(seen.every(row=>row.platform==='youtube'&&Number(row.displayName.slice(-2))%2===1));assert.equal(new Set(seen.map(row=>row.key)).size,seen.length);
   for(const input of [{offset:-1},{offset:1.5},{limit:0},{limit:121}])assert.equal((await js(input=>window.assist.call('timeline-participants',input),{sessionId:session.id,...input})).ok,false);
   await field('기록 플랫폼','youtube');await field('분석 시작 분','0');await field('분석 종료 분','0.5');await field('채팅 검색','keep');
   await waitFor(()=>js(()=>document.querySelector('.participant-panel .count')?.textContent==='5'),'filtered participant count');const visibleScope=await scan();assert.deepEqual(visibleScope.sort(),[1,7,13,19,25].map(i=>'Viewer '+String(i).padStart(2,'0')).sort());
   console.log('PASS #380 scope: bounded complete pages match filtered statistics, keep unique keys and reject invalid ranges.');
  }else if(mode==='active'){
   phase='active deferred recording remains light';assert.equal((await scan()).length,45);assert.equal(engine.journal.analysisWorker,undefined);assert.equal(fs.existsSync(path.join(engine.journal.reader.folder(session.id),'analysis-participants.sqlite')),false);
   engine.ingest({platform:'chzzk',kind:'chat',id:'new-live',userId:'new-live',name:'New Live',text:'new participant',timestamp:Date.now()},Date.now());await call('state');await waitFor(()=>js(()=>document.querySelector('.participant-panel .count')?.textContent==='46'),'live participant refresh',8000);
   assert.equal(await js(()=>document.querySelector('.chat-insights .tag')?.textContent),'분석 대기');assert.equal(engine.journal.analysisWorker,undefined);await call('stop',{sessionId:session.id});console.log('PASS #380 active: all 45 deferred participants are reachable, the next live entrant refreshes to 46, and no detailed analysis worker/index starts.');
  }else if(mode==='retry'){
   phase='list read failure and explicit retry';await waitFor(loaded,'first participant page');const first=(await visible())[0];failNext=true;await js(()=>document.querySelector('[aria-label="다음 참여 시청자"]').click());
   await waitFor(()=>js(()=>document.querySelector('.participant-list-message')?.textContent.includes('임시 명단 읽기 실패')),'scoped list error');assert.equal(await js(()=>document.querySelector('.participant-area').getAttribute('aria-busy')),'false');assert.equal((await visible()).length,0);
   await js(()=>[...document.querySelectorAll('.participant-list-message button')].find(b=>b.textContent==='다시 불러오기').click());await waitFor(async()=>await loaded()&&(await visible())[0]!==first,'retried exact participant page');console.log('PASS #380 retry: a failed page exposes explicit retry without stale clickable people or a stuck busy state.');
  }else{
   phase='late page response cannot replace another recording';const other=await create(7,'Other');await open(session);await waitFor(loaded,'first original page');holdId=session.id;
   await waitFor(()=>js(()=>document.querySelector('[aria-label="다음 참여 시청자"]')?.getAttribute('aria-disabled')==='false'),'enabled original page navigation');
   // Trigger the rendered control only after its new scope is ready. The
   // delayed-response gate must not depend on native window focus timing.
   await js(()=>{const button=document.querySelector('[aria-label="다음 참여 시청자"]');button.focus();button.click();});await waitFor(()=>holdOnce,'held original-page IPC response',5000);await entered.promise;assert.equal(await js(()=>document.activeElement.getAttribute('aria-label')),'다음 참여 시청자');await field('방송 기록 선택',other.id);await waitFor(async()=>await loaded()&&(await visible()).every(name=>name.startsWith('Other')),'other recording participants');release.resolve();await new Promise(resolve=>setTimeout(resolve,100));assert.ok((await visible()).every(name=>name.startsWith('Other')));
   console.log('PASS #380 delayed: a held original-page response cannot replace another recording or open its viewers.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){release.resolve();clearTimeout(timeout);console.error('FAIL #380 '+mode+' '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
