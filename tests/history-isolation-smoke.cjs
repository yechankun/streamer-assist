// Real encrypted captures, archive IPC and rendered filters. No accounts/network/audio.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
global.fetch=async()=>{assert.fail('External network disabled in history isolation fixture');};
let engine,phase='startup',restore;const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{restore?.();console.error('History isolation timeout '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 win.setOpacity(0);win.setContentSize(1000,700);win.webContents.setBackgroundThrottling(false);
 const before=process.env.STREAMER_ASSIST_HISTORY_ISOLATION_BEFORE==='1',stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART,n=stage==='1'?205:1;
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p),call=async(a,p={})=>{const r=await raw(a,p);assert.ok(r.ok,r.error);return r.data;};
 const field=async(label,value)=>{await waitFor(()=>js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');return !!e&&(e.tagName!=='SELECT'||[...e.options].some(o=>o.value===v));},label,value),'field '+label);await js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));},label,value);await settleUI(win);};
 const click=async(selector,text)=>{await waitFor(()=>js((s,t)=>[...document.querySelectorAll(s)].some(e=>(!t||e.textContent.trim()===t)&&!e.disabled),selector,text),'click '+selector+' '+text);await js((s,t)=>[...document.querySelectorAll(s)].find(e=>(!t||e.textContent.trim()===t)&&!e.disabled).click(),selector,text);await settleUI(win);};
 const loaded=()=>js(()=>Number(document.querySelector('.history-records')?.dataset.loadedCount));
 const seed=async(platform,count)=>{await call('start',{title:'Isolation '+platform});const session=engine.current;for(let i=0;i<count;i++)engine.ingest({platform,id:platform+'-'+i,userId:'fixture',name:'Fixture',text:'HEALTHY '+platform+' '+i,timestamp:Date.now()});await call('stop',{sessionId:session.id});return session;};
 try{
  const bad=await seed('twitch',1),good=await seed('chzzk',n),catalog=await call('timeline-calendar',{}),date=catalog.days[0].date;
  const folder=id=>path.join(engine.journal.directory,id),chunk=id=>path.join(folder(id),fs.readdirSync(folder(id)).find(file=>/^\d{12}\.enc$/.test(file)));
  const badFile=chunk(bad.id),goodFile=chunk(good.id),original=fs.readFileSync(badFile),healthy=fs.readFileSync(goodFile);restore=()=>fs.writeFileSync(badFile,original);
  await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline');await click('.telemetry-tabs [role="tab"]','채팅·후원');await field('전체 기록 플랫폼','chzzk');await waitFor(async()=>await loaded()===Math.min(100,n),'healthy control');
  phase='corrupt unrelated Twitch archive';const corrupt=Buffer.from(original);corrupt[corrupt.length-1]^=1;fs.writeFileSync(badFile,corrupt);
  if(stage==='1'){
   fs.unlinkSync(path.join(folder(bad.id),'index.enc'));
   // A strict export boundary drops the writer's cached index and then detects
   // the unreadable original. Subsequent calendars exercise a cold rebuild.
   await assert.rejects(()=>engine.journal.call('export-watermark',bad));
  }
  await field('전체 기록 검색','HEALTHY');await waitFor(()=>js(()=>document.querySelector('.history-records')?.getAttribute('aria-busy')==='false'),'corrupt read');
  const response=await raw('timeline-history',{platform:'chzzk',dates:[date],limit:100});
  console.log('Unrelated corruption observation: '+JSON.stringify({stage,before,ok:response.ok,loaded:await loaded(),error:response.error||'',warning:await js(()=>document.querySelector('.history-record-partial')?.textContent||'')}));
  if(before){assert.equal(response.ok,false);assert.equal(await loaded(),0);await field('채팅 기록 방송 범위',good.id);await waitFor(async()=>await loaded()===Math.min(100,n),'single healthy scope control');restore();restore=null;assert.equal((await call('timeline-history',{platform:'chzzk',limit:100})).events.length,Math.min(100,n));console.log('REPRODUCED #540: unrelated corruption blocks all/date CHZZK reads; exact healthy scope and restored bytes work.');}
  else{
   assert.equal(response.ok,true,response.error);assert.equal(response.data.events.length,Math.min(100,n));assert.deepEqual(response.data.unavailableSessions,[{id:bad.id,title:bad.title}]);
   await waitFor(async()=>await loaded()===Math.min(100,n),'healthy rows despite unrelated corruption');await waitFor(()=>js(()=>!!document.querySelector('.history-record-partial')),'partial warning');
   assert.equal(await js(()=>document.querySelector('.history-load-status')?.textContent.includes('모든 기록')),false);
   while(await loaded()<n){const old=await loaded();await js(()=>{const node=document.querySelector('.history-records');node.scrollTop=node.scrollHeight;node.dispatchEvent(new Event('scroll',{bubbles:true}));});await waitFor(async()=>await loaded()>old,'next healthy page');}
   assert.equal(await loaded(),n);const displayed=new Set(),geometry=await js(()=>{const node=document.querySelector('.history-records');return{height:node.clientHeight,total:node.scrollHeight};});
   for(let top=0;top<=geometry.total+geometry.height;top+=Math.max(1,geometry.height*.75)){
    const ids=await js(async top=>{const node=document.querySelector('.history-records');node.scrollTop=top;node.dispatchEvent(new Event('scroll',{bubbles:true}));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return [...document.querySelectorAll('.history-chat-row')].map(row=>row.dataset.recordId);},top);for(const id of ids)displayed.add(id);
   }
   assert.equal(displayed.size,n);const expected=new Set();let cursor;
   do{const data=await call('timeline-history',{sessionId:good.id,platform:'chzzk',limit:100,before:cursor});assert.ok(!data.unavailableSessions);for(const event of data.events)expected.add(event.id);cursor=data.hasMore?data.nextCursor:null;}while(cursor);
   assert.equal(expected.size,n);assert.deepEqual([...displayed].sort(),[...expected].sort());
   if(stage==='1'){
    await field('채팅 기록 방송 범위',bad.id);await waitFor(async()=>await loaded()===0,'unreadable-only records');await waitFor(()=>js(()=>!!document.querySelector('.history-record-partial')),'unreadable-only notice');assert.ok(await js(()=>document.querySelector('.history-records .telemetry-empty strong').textContent.includes('불러오지 못했습니다')));
    await click('.history-modes button','날짜·용량 관리');await waitFor(()=>js(()=>document.querySelector('.history-area > .telemetry-empty strong')?.textContent==='날짜 기록을 불러오지 못했습니다'),'unreadable-only calendar');assert.equal(await js(()=>document.querySelector('.history-delete').disabled),true);assert.ok(await js(()=>document.querySelector('.history-selection').textContent.includes('확인된 용량')));
    await field('채팅 기록 방송 범위','');await waitFor(()=>js(date=>!!document.querySelector('.history-date[data-date="'+date+'"]'),date),'healthy dates restored by scope');await click('.history-modes button','채팅 기록');await waitFor(async()=>await loaded()===100,'healthy scope restored');
   }
   await click('.history-modes button','날짜·용량 관리');await waitFor(()=>js(date=>!!document.querySelector('.history-date[data-date="'+date+'"]'),date),'available healthy date');await click('.history-date[data-date="'+date+'"]');if(stage==='1')assert.equal(await js(()=>document.querySelector('.history-delete').disabled),true);await click('.history-modes button','채팅 기록');await waitFor(async()=>await loaded()===Math.min(100,n),'selected date healthy records');assert.ok(await js(()=>!!document.querySelector('.history-record-partial')));
   restore();restore=null;await click('.history-record-partial button','다시 시도');await waitFor(()=>js(()=>!document.querySelector('.history-record-partial')&&document.querySelector('.history-records')?.getAttribute('aria-busy')==='false'),'repaired archive retry');assert.equal(await loaded(),Math.min(100,n));
   await field('전체 기록 플랫폼','');await waitFor(async()=>await loaded()===Math.min(100,n+1),'all platforms recovered');const recovered=await call('timeline-history',{platform:'twitch',dates:[date]});assert.equal(recovered.events.length,1);assert.ok(!recovered.unavailableSessions);
   console.log('PASS #540: healthy '+n+' originals paginate under corruption; date/platform/scope filters, partial-state label and repair retry work.');
  }
  assert.ok(fs.readFileSync(goodFile).equals(healthy),'healthy original bytes unchanged');assert.ok(fs.readFileSync(badFile).equals(original),'original corrupt fixture restored');clearTimeout(timeout);app.quit();
 }catch(error){restore?.();clearTimeout(timeout);console.error('FAIL history isolation '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
