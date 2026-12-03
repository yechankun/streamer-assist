// Actual saved markers, keyboard input and window resize; no external sources.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['278','328'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F18';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup';const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('Marker reading timeout '+mode+': '+phase);app.exit(1);},30000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 win.setOpacity(0);win.webContents.setBackgroundThrottling(false);const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const result=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(result.ok,result.error);return result.data;};
 const press=async()=>{await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await settleUI(win);};
 const page=()=>js(()=>document.querySelector('.telemetry-marker-area .telemetry-pagination span').textContent.split('/').map(s=>Number(s.trim())));
 try {
  const start=Date.now()-60000,session=engine.start('마커 읽기 '+mode,0,start),memo='한글 마커의 긴 메모를 끝까지 읽습니다. '.repeat(10)+'마지막 확인 번호 7642';
  if(mode==='278')engine.mark('짧은 메모','manual',null,start-1);
  for(let i=0;i<(mode==='278'?1:37);i++)engine.mark(mode==='278'?memo:'Marker '+i,'manual',null,start+i);
  await call('stop',{sessionId:session.id});await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('[aria-label="방송 기록 선택"]')),'timeline');await js(id=>{const el=document.querySelector('[aria-label="방송 기록 선택"]');el.value=id;el.dispatchEvent(new Event('change',{bubbles:true}));},session.id);await waitFor(()=>js(()=>!!document.querySelector('.telemetry-marker')),'saved markers');
  if(mode==='278'){
   win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
   phase='keyboard access to full marker note';win.setContentSize(900,650);await call('text-scale-set',{scale:150});await settleUI(win);
   const original=await js(()=>{const text=document.querySelector('.telemetry-marker strong');return{width:text.clientWidth,full:text.scrollWidth,focusable:!!document.querySelector('.marker-note'),text:text.textContent};});console.log('Long marker observation: '+JSON.stringify(original));assert.equal(original.text,memo);assert.ok(original.focusable,'long marker needs a keyboard disclosure');
   const notePages=await page();
   if(notePages[1]>1){await js(()=>[...document.querySelectorAll('.telemetry-marker-area .telemetry-pagination button')].find(b=>b.textContent==='다음').click());await settleUI(win);}
   assert.ok(await js(()=>[...document.querySelectorAll('.telemetry-marker strong')].some(node=>node.textContent==='짧은 메모'&&!node.closest('button'))),'short notes remain plain text');
   if(notePages[1]>1){await js(()=>[...document.querySelectorAll('.telemetry-marker-area .telemetry-pagination button')].find(b=>b.textContent==='이전').click());await settleUI(win);}
   await js(()=>document.querySelector('.marker-note').focus());await press('Return');assert.equal(await js(()=>document.querySelector('.marker-note').getAttribute('aria-expanded')),'true');
   const full=await js(()=>{const area=document.querySelector('.telemetry-marker-area'),el=document.querySelector('.marker-note strong');area.scrollTop=area.scrollHeight;const range=document.createRange();range.selectNodeContents(el);range.setStart(el.firstChild,el.textContent.length-14);const tail=range.getBoundingClientRect(),box=area.getBoundingClientRect();return{text:el.textContent,wrap:getComputedStyle(el).whiteSpace,inside:tail.top>=box.top&&tail.bottom<=box.bottom,visible:tail.top>=0&&tail.bottom<=innerHeight,tail:[tail.top,tail.bottom],height:el.getBoundingClientRect().height};});console.log('Expanded marker tail: '+JSON.stringify(full));assert.equal(full.text,memo);assert.notEqual(full.wrap,'nowrap');assert.ok(full.inside,'the last characters remain in the scrollable marker area');assert.ok(full.visible,'the note tail is visible inside the actual viewport');await settleUI(win);
   fs.writeFileSync(path.join(__dirname,'../release/bug-fix-marker-reading-278-expanded.png'),(await win.webContents.capturePage()).toPNG());await press('Return');assert.equal(await js(()=>document.querySelector('.marker-note').getAttribute('aria-expanded')),'false');assert.ok(await js(()=>document.activeElement===document.querySelector('.marker-note')));
  }else{
   phase='resized last marker page';win.setContentSize(1260,650);await settleUI(win);
   for(let i=0;i<60;i++){const [current,total]=await page();if(current===total)break;await js(()=>[...document.querySelectorAll('.telemetry-marker-area .telemetry-pagination button')].find(b=>b.textContent==='다음').click());await settleUI(win);}
   const small=await page();assert.equal(small[0],small[1]);win.setContentSize(1260,1050);await settleUI(win);const large=await page();assert.ok(large[1]<small[1]);
   await js(()=>[...document.querySelectorAll('.telemetry-marker-area .telemetry-pagination button')].find(b=>b.textContent==='이전').click());await settleUI(win);const moved=await page();console.log('Resized marker pages: '+JSON.stringify({small,large,moved}));assert.equal(moved[0],large[0]-1);
   const state=await js(()=>window.assist.workspace('state'));assert.equal(state.data.drafts.timeline['timeline.markerPage'],moved[0]-1);
  }
  const file=path.join(profile,'markers.json');dialog.showSaveDialog=async()=>({canceled:false,filePath:file});await call('export',{sessionId:session.id,format:'json'});const saved=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(saved.markers.length,mode==='278'?2:37);if(mode==='278')assert.deepEqual(saved.markers.map(row=>row.label),['짧은 메모',memo]);
  console.log('PASS #'+mode+': keyboard/window controls and saved originals agree.');clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL #'+mode+' '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
