// Real roster IPC and Chromium layout/keyboard. No accounts or live transports.
const {app,ipcMain}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['198','199','199-held','flow','286'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup',pageCalls=0,held=false;const gate=Promise.withResolvers(),entered=Promise.withResolvers();
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;this.status.chzzk='연결됨';}};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{
 const result=await callback(event,action,...args);if(action==='raffle-participants'){pageCalls++;assert.ok(args[0].limit<=120,'bounded transport request');if(mode==='199-held'&&args[0].offset>0&&!held){held=true;entered.resolve();await gate.promise;}}return result;
}:callback);
const timeout=setTimeout(()=>{console.error('Roster layout timeout '+mode+': '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const names=()=>js(()=>[...document.querySelectorAll('main:not([hidden]) .raffle-participant-button .participant-display-name')].map(node=>node.textContent));
 const next='[aria-label="다음 참여자 명단"]',previous='[aria-label="이전 참여자 명단"]';
 const ready=()=>js(s=>{const b=document.querySelector(s);return !!b&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&document.querySelectorAll('main:not([hidden]) .raffle-participant-button').length>0;},next);
 const space=async()=>{await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,text:' '});await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});};
 const add=(count,long=false)=>{for(let i=0;i<count;i++)engine.ingest({platform:'chzzk',kind:'chat',id:'entry-'+i,userId:'viewer-'+i,name:long?'키보드시청자'+String(i).padStart(3,'0'):'P'+String(i).padStart(3,'0'),text:'entry',timestamp:Date.now()},Date.now());};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.showInactive();win.webContents.setBackgroundThrottling(false);win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  win.setContentSize(mode==='198'?1240:900,mode==='198'?950:650);await call('raffle-name-size-set',{size:mode==='198'?18:28});
  engine.audience.startRaffle({title:'Roster layout',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false});add(mode==='198'?121:245,mode!=='198');await call('state');await js(()=>window.assist.workspace('open',{id:'raffle'}));await waitFor(()=>js(()=>document.querySelectorAll('main:not([hidden]) .raffle-participant-button').length>0),'roster names');await settleUI(win);
  if(mode==='286'){
   phase='direction-independent roster height';engine.audience.stopRaffle();engine.audience.startRaffle({title:'Same height from both directions',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false});await new Promise(resolve=>setTimeout(resolve,10));const labels=Array.from({length:27},(_,i)=>'검증시청자'+String(i).padStart(3,'0')+'가나다');for(const [i,name]of labels.entries())engine.ingest({platform:'chzzk',id:'height-'+i,userId:'height-'+i,name,text:'Entry',timestamp:Date.now()});assert.equal(engine.audience.candidates.size,27);await call('state');await call('raffle-name-size-set',{size:28});
   const height=async target=>{for(let i=0;i<2;i++){const actual=await js(()=>document.querySelector('.raffle-participants').clientHeight);win.setContentSize(1240,win.getContentSize()[1]+target-actual);await settleUI(win);}await waitFor(()=>js(target=>document.querySelector('.raffle-participants').clientHeight===target,target),'target roster height');await settleUI(win);};
   const read=()=>js(()=>({count:document.querySelectorAll('.raffle-participant-button').length,area:document.querySelector('.raffle-roster-area').clientHeight,total:document.querySelector('.raffle-participants').clientHeight,controls:!!document.querySelector('.raffle-roster-controls')}));
   await height(300);await height(490);const grown=await read();await height(550);await height(490);const shrunk=await read();console.log('Same-height roster directions: '+JSON.stringify({grown,shrunk,raw:engine.audience.candidates.size}));assert.equal(grown.total,shrunk.total);assert.equal(grown.count,27);assert.equal(shrunk.count,27);assert.equal(grown.area,shrunk.area);console.log('PASS #286: all 27 names fit the same full height regardless of the previous pagination controls or resize direction.');
  }else if(mode==='flow'){
   phase='complete mixed-name pages at multiple sizes';const labels=Array.from({length:180},(_,i)=>['민','하늘','별빛시청자','밤하늘다람쥐','🌙달빛'][i%5]+String(i).padStart(3,'0'));
   for(const [width,height,size,scale]of [[900,650,48,100],[900,650,48,150],[1240,950,18,100]]){
    win.setContentSize(width,height);await call('text-scale-set',{scale});await call('raffle-name-size-set',{size});engine.audience.stopRaffle();engine.audience.startRaffle({title:'Mixed names',platforms:['chzzk','youtube','twitch'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false});
    labels.forEach((name,i)=>engine.ingest({platform:['chzzk','youtube','twitch'][i%3],kind:'chat',id:'mixed-'+i,userId:'mixed-'+i,name,subscriber:i%4===0,text:'entry',timestamp:Date.now()},Date.now()));assert.equal(engine.audience.candidates.size,180,'all fixture candidates must exist before checking pagination');await call('state');
    await waitFor(async()=>{const list=await names();return list[0]===labels[0];},'new mixed roster');await settleUI(win);
    const seen=new Set();let pages=0,lastFirst='';
    while(pages++<labels.length){
     const current=await names();assert.ok(current.length);lastFirst=current[0];for(const name of current){assert.ok(!seen.has(name),'no duplicate across pages: '+name);seen.add(name);}
     const bounds=await js(()=>{const area=document.querySelector('main:not([hidden]) .raffle-roster-area').getBoundingClientRect();return[...document.querySelectorAll('main:not([hidden]) .raffle-participants li')].every(node=>{const r=node.getBoundingClientRect();return r.left>=area.left-.5&&r.right<=area.right+.5&&r.top>=area.top-.5&&r.bottom<=area.bottom+.5;});});assert.equal(bounds,true,'every rendered name is inside the roster');
     if(current.includes(labels.at(-1)))break;
     await waitFor(ready,'next page ready');await js(s=>document.querySelector(s).click(),next);await waitFor(async()=>await ready()&&(await names())[0]!==lastFirst,'next mixed page');
    }
    assert.deepEqual([...seen].sort(),[...labels].sort());
    if(await js(s=>!!document.querySelector(s),next)){
     await js(s=>document.querySelector(s).click(),next);await waitFor(async()=>(await names())[0]===labels[0],'wrap to first mixed page');
     await js(s=>document.querySelector(s).click(),previous);await waitFor(async()=>(await names())[0]===lastFirst,'wrap backward to last mixed page');
    }
    await assertLayout(win,'mixed roster '+width+' '+scale);if(scale===150)fs.writeFileSync(path.join(__dirname,'../release/bug-fix-roster-layout-mixed-150.png'),(await win.webContents.capturePage()).toPNG());
    console.log('PASS roster flow '+width+'x'+height+' font '+size+' scale '+scale+': all 180 mixed names exactly once across '+pages+' pages; bounds and both wraps verified.');
   }
  }else if(mode==='198'){
   phase='room for the 121st name';const actual=await js(()=>{const area=document.querySelector('main:not([hidden]) .raffle-roster-area').getBoundingClientRect(),rows=[...document.querySelectorAll('main:not([hidden]) .raffle-participants li')],last=rows.at(-1)?.getBoundingClientRect();return{count:rows.length,last:rows.at(-1)?.textContent,spareRight:Math.round(area.right-last.right),spareBelow:Math.round(area.bottom-last.bottom),hasNext:!!document.querySelector('[aria-label="다음 참여자 명단"]')};});
   console.log('Roster 121 compact names: '+JSON.stringify(actual));fs.writeFileSync(path.join(__dirname,'../release/bug-fix-roster-layout-198-'+(process.env.STREAMER_ASSIST_ROSTER_PROOF||'after')+'.png'),(await win.webContents.capturePage()).toPNG());
   assert.equal(actual.count,121);assert.equal(actual.last,'P120');assert.equal(actual.hasNext,false);await assertLayout(win,'roster compact 121');console.log('PASS #198: all 121 names fill the available viewport while every IPC request stays bounded to 120.');
  }else{
   phase='consecutive native keyboard pagination';await waitFor(ready,'first page ready');const first=(await names())[0];await js(s=>document.querySelector(s).focus(),next);await space();
   if(mode==='199-held'){
    await entered.promise;const during=await js(()=>document.activeElement.getAttribute('aria-label'));console.log('Held roster focus: '+during);
    const calls=pageCalls;await space();assert.equal(pageCalls,calls,'loading does not dispatch another page');gate.resolve();assert.equal(during,'다음 참여자 명단');
   }
   await waitFor(async()=>await ready()&&(await names())[0]!==first,'second page');const second=(await names())[0],focus=await js(()=>document.activeElement.getAttribute('aria-label'));console.log('Ready second-page focus: '+focus);assert.equal(focus,'다음 참여자 명단');
   await space();await waitFor(async()=>await ready()&&(await names())[0]!==second,'third page without refocusing');const third=(await names())[0];assert.notEqual(third,first);assert.equal(await js(()=>document.activeElement.getAttribute('aria-label')),'다음 참여자 명단');
   await js(s=>document.querySelector(s).click(),previous);await waitFor(async()=>await ready()&&(await names())[0]===second,'previous exact page');console.log('PASS #199 '+mode+': native Space repeatedly advances without refocusing; delayed input is guarded and previous returns to the exact visible page.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){gate.resolve();clearTimeout(timeout);console.error('FAIL '+mode+' '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
