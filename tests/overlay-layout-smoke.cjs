// Real resize/pointer events, popover layout and timer IPC. Broadcaster/account
// snapshots are synthetic; no external service, credential or audio is used.
const {app,nativeImage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['415','422'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false,broadcastProfile:'chzzk'}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
const avatar='data:image/png;base64,'+nativeImage.createFromBitmap(Buffer.from([80,170,130,255]),{width:1,height:1}).toPNG().toString('base64');
const account={configured:true,connected:true,channelId:'a'.repeat(32),name:'별빛 방송',avatar};let engine,phase='startup';
const am=require('../electron/oauth.cjs');am.AuthManager=class extends am.AuthManager{monitoringChannels(){return [];}async refreshProfiles(){}snapshot(){const state=super.snapshot();state.accounts.chzzk={...state.accounts.chzzk,...account};return state;}};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;this.status.chzzk='연결됨';}async ensureConnected(){}async connect(){}};
global.fetch=async()=>{throw Error('No external requests in layout fixture');};
const timeout=setTimeout(()=>{console.error('Overlay layout timeout '+mode+': '+phase);app.exit(1);},35000);
app.once('browser-window-created',(_,win)=>{
 const send=win.webContents.send.bind(win.webContents);win.webContents.send=(channel,...args)=>{if(channel==='assist:state')args[0]={...args[0],connections:{chzzk:'연결됨'},livePlatforms:{chzzk:true}};return send(channel,...args);};
 win.webContents.once('did-finish-load',async()=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);const web=win.webContents;web.debugger.attach('1.3');await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  const js=(fn,...args)=>web.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const result=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(result.ok,result.error);return result.data;};
  const point=selector=>js(s=>{const box=document.querySelector(s).getBoundingClientRect();return{x:box.x+box.width/2,y:box.y+box.height/2};},selector);
  const hover=async selector=>{await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...await point(selector)});await settleUI(win);};
  const click=async selector=>{await hover(selector);const p=await point(selector);await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',clickCount:1});await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1});await settleUI(win);};
  const capture=async suffix=>fs.writeFileSync(path.join(__dirname,'../release/bug-fix-overlay-layout-'+mode+'-'+suffix+'.png'),(await web.capturePage()).toPNG());
  try {
   await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');await js(()=>window.assist.workspace('open',{id:'timeline'}));
   if(mode==='415'){
    phase='profile remains anchored after real resize';
    for(const scale of [100,150]){
     await call('broadcast-profile-set',{platform:'chzzk'});await call('text-scale-set',{scale});win.setContentSize(900,650);win.maximize();await waitFor(()=>win.isMaximized(),'native maximize');await settleUI(win);await click('.broadcast-profile-trigger');await waitFor(()=>js(()=>!!document.querySelector('.broadcast-profile-menu:popover-open')),'open profile');
     const focused=await js(()=>document.activeElement.textContent);win.unmaximize();await waitFor(()=>!win.isMaximized(),'native restore');await settleUI(win);
     const box=await js(()=>{const menu=document.querySelector('.broadcast-profile-menu'),rect=menu.getBoundingClientRect();return{open:menu.matches(':popover-open'),left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:innerWidth,height:innerHeight,focus:document.activeElement.textContent,reachable:[...menu.querySelectorAll('button')].every(button=>{const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===button||button.contains(hit);})};});console.log('Resized profile '+scale+': '+JSON.stringify(box));assert.ok(box.open);assert.ok(box.left>=0&&box.right<=box.width&&box.top>=0&&box.bottom<=box.height);assert.equal(box.focus,focused);assert.ok(box.reachable);await capture(String(scale));
     await click('.profile-auto');await waitFor(()=>JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).broadcastProfile===null,'automatic preference');await click('.broadcast-profile-trigger');await click('.broadcast-profile-menu [role="menuitemradio"]');await waitFor(()=>JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).broadcastProfile==='chzzk','selected preference');assert.equal(await js(()=>document.querySelector('.broadcast-profile-trigger img').src),avatar);
    }
    await click('.broadcast-profile-trigger');await click('.profile-manage');await waitFor(()=>js(()=>document.querySelector('main:not([hidden])')?.dataset.workspaceInstance==='settings'),'connection settings');
   }else{
    phase='timer versus visible keyword';const keyword='가나다라마바사아자차카타파하가나다라마바사아자차카타파하가나';assert.equal(keyword.length,30);engine.audience.startRaffle({title:'긴 키워드 모집',platforms:['chzzk'],entryMode:'keyword',keyword,subscribersOnly:false,excludeWinners:false,timerSeconds:null});for(let i=0;i<20;i++)engine.ingest({platform:'chzzk',id:'overlay-'+i,userId:'viewer-'+i,name:'테스트 시청자 '+i,text:keyword,timestamp:Date.now()},Date.now());await call('state');await js(()=>window.assist.workspace('open',{id:'raffle'}));await waitFor(()=>js(()=>!!document.querySelector('.raffle-guidance strong')),'participation keyword');
    for(const [width,scale]of [[900,100],[900,150],[1024,150]]){
     await hover('.brand');await waitFor(()=>js(()=>!document.querySelector('.raffle-timer-control').classList.contains('expanded')),'collapsed clock');win.setContentSize(width,650);await call('text-scale-set',{scale});await settleUI(win);const endsAt=engine.audience.raffle.endsAt;await hover('.raffle-timer-trigger');await waitFor(()=>js(()=>document.querySelector('.raffle-timer-control').classList.contains('expanded')),'hovered clock');await new Promise(resolve=>setTimeout(resolve,350));
     const result=await js(()=>{const el=document.querySelector('.raffle-guidance strong'),text=el.firstChild;let visible=0;for(let i=0;i<text.length;i++){const range=document.createRange();range.setStart(text,i);range.setEnd(text,i+1);const box=range.getBoundingClientRect(),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);if(hit===el||el.contains(hit))visible++;}const guide=el.getBoundingClientRect(),panel=document.querySelector('.raffle-timer-panel').getBoundingClientRect();return{visible,total:text.length,guide:[guide.top,guide.bottom],panel:[panel.left,panel.top,panel.right,panel.bottom],viewport:[innerWidth,innerHeight]};});console.log('Timer keyword '+width+'/'+scale+': '+JSON.stringify(result));assert.equal(result.visible,30);assert.equal(engine.audience.raffle.endsAt,endsAt);await capture(width+'-'+scale);
     await assertLayout(win,'expanded timer '+width+'/'+scale);
     if(width===900&&scale===150){await js(()=>{const input=document.querySelector('[aria-label="모집 타이머 초"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'90');input.dispatchEvent(new Event('input',{bubbles:true}));});await click('.raffle-timer-inputs .primary');await waitFor(()=>engine.audience.raffle.endsAt>Date.now()+85000&&engine.audience.raffle.endsAt<Date.now()+92000,'applied 90-second timer');}
     await hover('.brand');await waitFor(()=>js(()=>!document.querySelector('.raffle-timer-control').classList.contains('expanded')),'hover exit without stale editor');
    }
    await assertLayout(win,'keyword and timer at 150%');
   }
   console.log('PASS #'+mode+': real viewport changes retain visible reachable controls and their state.');clearTimeout(timeout);app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL #'+mode+' '+phase+': '+error.stack);app.exit(1);}
 });
});require('../electron/main.cjs');
