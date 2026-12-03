const {app,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,selected=process.env.STREAMER_ASSIST_ROULETTE_NAV_CASE||process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['488','489','545'].includes(selected));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];require('node:crypto').randomInt=()=>0;
let engine,manager,holdSpinReply=false,releaseSpinReply,phase='startup';const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{const result=await callback(event,action,...args);if(action==='roulette-spin'&&holdSpinReply){holdSpinReply=false;return new Promise(resolve=>{releaseSpinReply=()=>resolve(result);});}return result;}:callback);
const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(...args){super(...args);manager=this;}};
const timeout=setTimeout(()=>{console.error('Roulette navigation timed out: '+phase);app.exit(1);},50000);
app.once('browser-window-created',(_event,win)=>win.webContents.once('did-finish-load',async()=>{
 const web=win.webContents,js=(fn,...args)=>web.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const open=async id=>{const r=await js(id=>window.assist.workspace('open',{id}),id);assert.ok(r.ok,r.error);await settleUI(win);};
 const key=async(key,code,virtual)=>{await web.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:virtual,...(key==='Enter'?{text:'\r'}:{})});await web.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:virtual});};
 const focus=()=>js(()=>({tag:document.activeElement?.tagName,text:document.activeElement===document.body?'':document.activeElement?.textContent?.trim().slice(0,100),label:document.activeElement?.getAttribute('aria-label'),inStage:!!document.activeElement?.closest('.roulette-stage'),spin:document.activeElement?.classList.contains('roulette-spin')}));
 let demoStarted=false;
 const importPoll=async(question,keyboard=false)=>{
  if(!demoStarted){await call('demo');demoStarted=true;}await open('poll');await call('poll-start',{question,options:['A','B'],platforms:['demo'],youtubeMethod:'chat',chatPrefix:'!'});
  engine.ingest({platform:'demo',id:question,userId:question,text:'!1',timestamp:Date.now()});await call('poll-stop');await settleUI(win);
  await js(keyboard=>{const button=[...document.querySelectorAll('main:not([hidden]) button')].find(button=>button.textContent.includes('결과로 룰렛'));if(keyboard)button.focus();else button.click();},keyboard);
  if(keyboard)await key('Enter','Enter',13);
  await waitFor(()=>js(question=>document.querySelector('main:not([hidden]) .roulette-stage h2')?.textContent===question,question),'imported stage');await settleUI(win);
  return manager.snapshot(win).active;
 };
 const screenshot=async name=>{if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS!=='1')return;const directory=path.join(__dirname,'../release/bug-fix-roulette-navigation');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,name+'-'+(process.env.STREAMER_ASSIST_ROULETTE_NAV_PHASE||'current')+'.png'),(await web.capturePage()).toPNG());};
 const measureTitle=()=>js(()=>{const node=document.querySelector('main:not([hidden]) .roulette-stage h2'),text=node.firstChild,box=node.getBoundingClientRect(),range=document.createRange();range.setStart(text,Math.max(0,text.textContent.length-5));range.setEnd(text,text.textContent.length);const end=range.getBoundingClientRect();return{text:node.textContent,width:node.clientWidth,scrollWidth:node.scrollWidth,whiteSpace:getComputedStyle(node).whiteSpace,box:{left:box.left,right:box.right,bottom:box.bottom},end:{left:end.left,right:end.right,bottom:end.bottom},viewport:{width:innerWidth,height:innerHeight}};});
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');web.debugger.attach('1.3');await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  if(selected==='488'){
   phase='keyboard import and first Tab';const id=await importPoll('Keyboard route',true);const imported=await focus();await key('Tab','Tab',9);await settleUI(win);const next=await focus();
   console.log('Keyboard import focus: '+JSON.stringify({imported,next}));assert.equal(next.inStage,true);assert.match(next.text,/항목 수정/);
   await key('Enter','Enter',13);await settleUI(win);assert.equal(await js(()=>document.activeElement?.getAttribute('aria-label')),'룰렛 제목','keyboard editing starts in the title input');
   await js(()=>document.querySelector('main:not([hidden]) .roulette-form-bottom .primary').focus());await key('Enter','Enter',13);await settleUI(win);assert.equal((await focus()).tag,'H2');
   await js(()=>document.querySelector('[data-tab="poll"]').focus());await key('Enter','Enter',13);await settleUI(win);await js(id=>document.querySelector('[data-tab="'+id+'"]').focus(),id);await key('Enter','Enter',13);await settleUI(win);
   assert.equal(await js(()=>!!document.activeElement?.closest('header')),true,'returning to an old tab keeps the tab navigation focus');
   assert.equal(manager.draft(id).imported.focus,null);web.reload();await new Promise(resolve=>web.once('did-finish-load',resolve));await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'reloaded workspace');await settleUI(win);
   assert.equal((await focus()).tag==='H2',false,'a consumed focus request does not replay on reload');
   console.log('PASS #488: the first real Tab after keyboard import stays in the roulette actions.');
  }else if(selected==='489'){
   phase='keyboard spin and retained redraw focus';const id=await importPoll('Keyboard draw');await call('draw-animations-set',{enabled:true});
   await js(()=>document.querySelector('main:not([hidden]) .roulette-spin').focus());await key('Enter','Enter',13);
   await waitFor(()=>manager.rouletteRuns?.snapshot(id)?.phase==='finished','first draw finishes',7000);await waitFor(()=>js(()=>!!document.querySelector('.roulette-outcome.revealed')),'first visible result');await settleUI(win);
   const restored=await focus();console.log('Completed draw focus: '+JSON.stringify(restored));assert.equal(restored.spin,true);
   const first=manager.rouletteRuns.snapshot(id).id;await call('draw-animations-set',{enabled:false});await key('Enter','Enter',13);await waitFor(()=>manager.rouletteRuns.snapshot(id)?.id!==first,'keyboard redraw without tabbing');
   await waitFor(()=>manager.rouletteRuns.snapshot(id)?.phase==='finished','instant redraw finishes');await settleUI(win);
   const second=manager.rouletteRuns.snapshot(id).id;await web.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',autoRepeat:true});await web.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await settleUI(win);assert.equal(manager.rouletteRuns.snapshot(id).id,second,'holding Enter cannot trigger another completed draw');
   await call('draw-animations-set',{enabled:true});await js(()=>document.querySelector('.roulette-spin').focus());await key('Enter','Enter',13);await waitFor(()=>manager.rouletteRuns.snapshot(id)?.phase==='running','guarded draw is running');
   await key('Tab','Tab',9);await js(()=>{window.fixtureFocusDuringSpin=document.activeElement;});assert.equal((await focus()).inStage,false,'Tab explicitly leaves the draw controls');
   await waitFor(()=>manager.rouletteRuns.snapshot(id)?.phase==='finished','guarded draw finishes',7000);await settleUI(win);assert.equal(await js(()=>document.activeElement===window.fixtureFocusDuringSpin),true,'finishing cannot steal focus from the user-selected control');
   await call('draw-animations-set',{enabled:false});holdSpinReply=true;await js(()=>document.querySelector('.roulette-spin').focus());await key('Enter','Enter',13);await waitFor(()=>typeof releaseSpinReply==='function','held real draw response');
   const point=await js(()=>{const box=document.querySelector('.roulette-stage').getBoundingClientRect();return{x:box.left+2,y:box.top+box.height/2};});
   await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});assert.equal((await focus()).tag,'BODY');
   releaseSpinReply();await waitFor(()=>manager.rouletteRuns.snapshot(id)?.phase==='finished','pointer-guarded draw finishes');await settleUI(win);assert.equal((await focus()).tag,'BODY','an intervening pointer click cancels automatic focus restoration');
   console.log('PASS #489: completing the draw leaves keyboard focus on redraw, so Enter immediately draws again.');
   console.log('PASS: tab changes, explicit focus movement, pointer clicks and repeated Enter do not replay or steal roulette focus.');
  }else{
   phase='full round title at minimum size and 150 percent';win.setContentSize(900,650);await call('text-scale-set',{scale:150});
   const title=('시청자와 함께하는 다음 게임 선택 투표 '.repeat(5)).slice(0,90)+' · 37회차';await importPoll(title);
   assert.notEqual((await focus()).tag,'H2','a pointer import does not request a keyboard heading focus');
   const measure=await measureTitle();
   console.log('Long imported title: '+JSON.stringify(measure));await screenshot('long-title');assert.equal(measure.text,title);assert.ok(measure.end.right<=measure.box.right+1);assert.ok(measure.end.bottom<=measure.viewport.height);assert.ok(measure.scrollWidth<=measure.width+1);
   await assertLayout(win,'full roulette title at minimum size and 150 percent');console.log('PASS #545: the complete round suffix is visible at minimum size and 150 percent.');
   const unbroken='경품추첨'.repeat(24)+'99회차';await importPoll(unbroken);const second=await measureTitle();assert.equal(second.text,unbroken);assert.ok(second.end.right<=second.box.right+1);assert.ok(second.end.bottom<=second.viewport.height);assert.ok(second.scrollWidth<=second.width+1);await assertLayout(win,'unbroken 100-character roulette title');await screenshot('unbroken-title');
   console.log('PASS: an unbroken 100-character title also keeps its final round suffix visible.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
