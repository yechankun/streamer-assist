const {app,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,before=process.env.STREAMER_ASSIST_ROSTER_UPDATES_BEFORE==='1';assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];global.fetch=async()=>{throw Error('External HTTP disabled in roster fixture');};
let engine,phase='startup',reads=0,serial=0;const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;this.status.chzzk='연결됨';}};const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{const result=await callback(event,action,...args);if(action==='raffle-participants'){reads++;assert.ok(args[0].limit<=120);}return result;}:callback);
const timeout=setTimeout(()=>{console.error('Roster update timeout '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;},names=()=>js(()=>[...document.querySelectorAll('.raffle-participant-button .participant-display-name')].map(node=>node.textContent));
 const arrow=direction=>'[aria-label="'+(direction>0?'다음':'이전')+' 참여자 명단"]',ready=()=>js(()=>document.querySelector('[aria-label="다음 참여자 명단"]')?.getAttribute('aria-disabled')==='false');
 const move=async direction=>{const first=(await names())[0];await waitFor(ready,'ready page');await js(selector=>document.querySelector(selector).click(),arrow(direction));await waitFor(async()=>await ready()&&(await names())[0]!==first,'changed page');await settleUI(win);return names();};
 const send=(i,name)=>engine.ingest({platform:'chzzk',id:'roster-update-'+(++serial),userId:'viewer-'+i,name,text:'entry',timestamp:Date.now()});
 const seed=async(labels,size,width,height)=>{win.setContentSize(width,height);await call('raffle-name-size-set',{size});if(engine.audience.raffle?.active)engine.audience.stopRaffle();engine.audience.startRaffle({title:phase,platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false});labels.forEach((name,i)=>send(i,name));await call('state');await js(()=>window.assist.workspace('open',{id:'raffle'}));await waitFor(async()=>(await names())[0]===labels[0],'new roster');await settleUI(win);const auto=await js(()=>document.querySelector('[aria-label="명단 자동 넘김 끄기"]')?.getAttribute('aria-label'));if(auto)await js(label=>document.querySelector('[aria-label="'+label+'"]').click(),auto);};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  for(const second of [true,false]){
   phase='#402 '+(second?'second':'first')+' page';const labels=Array.from({length:28},(_,i)=>String(i+1).padStart(2,'0')+' '+['두','세글자','여섯글자이름','여덟글자시청자명'][i%4]);await seed(labels,48,1240,850);const first=await names();assert.ok(first.length<28);if(second)await move(1);const large=await names();await js(()=>document.querySelector('[aria-label="참여자 이름 기본 크기로"]').click());await waitFor(()=>js(()=>{const button=document.querySelector('.raffle-participant-button');return !!button&&parseFloat(getComputedStyle(button).fontSize)===28;}),'reset font');
   if(!before||!second)await waitFor(async()=>(await names()).length===28,'one complete compact page');await settleUI(win);const compact=await names(),controls=await js(()=>!!document.querySelector('.raffle-roster-controls'));if(before&&second){assert.ok(compact.length<28);assert.equal(controls,true);}else{assert.deepEqual(compact,labels);assert.equal(controls,false);}console.log((before&&second?'REPRO':'PASS')+' #402 '+JSON.stringify({second,large:large.length,compact:compact.length,controls}));
  }
  for(const change of ['add','rename','control']){
   phase='#544 '+change;const labels=Array.from({length:100},(_,i)=>String(i+1).padStart(3,'0')+' '+'가'.repeat(i%5===4?1:14));await seed(labels,40,1000,700);const first=await names(),second=await move(1),third=await move(1),initialReads=reads;
   if(change==='add')send(100,'101 새 참가자');else if(change==='rename')send(99,'100 바뀐 마지막 이름');
   await call('state');
   if(change==='rename'||(before&&change==='add'))await waitFor(()=>reads>initialReads,'refreshed roster');
   await settleUI(win);
   if(change==='add'&&!before)assert.equal(reads,initialReads,'no request for names past a full page');
   assert.deepEqual(await names(),third,'current page remains anchored');
   const backSecond=await move(-1),backFirst=await move(-1),same=JSON.stringify([first,second])===JSON.stringify([backFirst,backSecond]);
   if(!before&&change!=='control'){
     const last=await move(-1);
     assert.equal(last.at(-1),change==='add'?'101 새 참가자':'100 바뀐 마지막 이름','wrapped page includes latest changes');
   }
   console.log('Roster boundary comparison: '+JSON.stringify({change,first:first.map(s=>s.slice(0,3)),second:second.map(s=>s.slice(0,3)),third:third.map(s=>s.slice(0,3)),backFirst:backFirst.map(s=>s.slice(0,3)),backSecond:backSecond.map(s=>s.slice(0,3))}));if(before&&change!=='control')assert.equal(same,false);else{assert.deepEqual(backSecond,second);assert.deepEqual(backFirst,first);}console.log((before&&change!=='control'?'REPRO':'PASS')+' #544 '+JSON.stringify({change,first:first.map(s=>s.slice(0,3)),second:second.map(s=>s.slice(0,3)),third:third.map(s=>s.slice(0,3)),backFirst:backFirst.map(s=>s.slice(0,3)),backSecond:backSecond.map(s=>s.slice(0,3))}));
  }
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
