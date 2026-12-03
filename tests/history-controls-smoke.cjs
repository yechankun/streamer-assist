// Actual archive IPC, native keyboard scrolling and confirmed date deletion.
const {app,dialog,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['52','127','128'].includes(stage));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];dialog.showMessageBox=async()=>({response:1});
let engine,phase='startup';const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('History controls timeout '+phase);app.exit(1);},60000);
app.once('browser-window-created',(_,win)=>{
 win.setOpacity(0);win.setSize(1240,850);win.webContents.setBackgroundThrottling(false);
 win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
  const click=async(selector,text)=>{await waitFor(()=>js((s,t)=>[...document.querySelectorAll(s)].some(e=>e.textContent.trim()===t&&!e.disabled),selector,text),'button '+text);await js((s,t)=>[...document.querySelectorAll(s)].find(e=>e.textContent.trim()===t).click(),selector,text);await settleUI(win);};
  const field=async(label,value)=>{await waitFor(()=>js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');return e&&(e.tagName!=='SELECT'||[...e.options].some(o=>o.value===String(v)));},label,value),'field '+label);await js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));},label,value);await settleUI(win);};
  const open=async session=>{await js(()=>[...document.querySelectorAll('nav button')].find(e=>e.textContent.includes('방송 타임라인')).click());await click('.telemetry-tabs [role="tab"]','채팅·후원');await field('채팅 기록 방송 범위',session.id);await waitFor(()=>js(()=>document.querySelector('.history-records')?.getAttribute('aria-busy')==='false'&&!!document.querySelector('.history-chat-row')),'recorded chat');};
  const remove=async(session,dates)=>{const catalog=await call('timeline-calendar',{sessionId:session.id,dates});return call('timeline-delete-dates',{sessionId:session.id,dates,token:catalog.token});};
  const page=()=>js(()=>document.querySelector('.history-area .telemetry-pagination span')?.textContent);
  try{
   phase='case '+stage;
   const base=Date.now()-300*86400000,session=engine.start('Fixture archive '+stage,0,base);
   const send=(i,timestamp)=>engine.ingest({platform:'chzzk',userId:'fixture',name:'Fixture Viewer',id:'fixture-'+i,text:'recorded message '+i,timestamp},timestamp);
   const total=stage==='52'?350:stage==='127'?220:3;
   for(let i=0;i<total;i++)send(i,base+i*(stage==='52'?1:86400000));await call('stop',{sessionId:session.id});await open(session);
   if(stage==='52'){
    win.webContents.debugger.attach('1.3');const key=async(key,code)=>{await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:code});await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:code});await new Promise(resolve=>setTimeout(resolve,250));};
    const position=()=>js(()=>({top:document.querySelector('.history-records').scrollTop,focus:document.activeElement?.className,rows:document.querySelectorAll('.history-chat-row').length}));
    await js(()=>document.querySelector('.history-chat-row .chat-author button').focus());const positions=[];
    for(let i=0;i<3;i++){await key('PageDown',34);positions.push(await position());}
    console.log('PageDown from viewer: '+JSON.stringify(positions));assert.ok(positions[0].top>0);assert.ok(positions[1].top>positions[0].top+100);assert.ok(positions[2].top>positions[1].top+100);
    assert.equal(positions[2].focus,'history-records');await key('PageUp',33);assert.ok((await position()).top<positions[2].top-100);
    await key('Home',36);assert.equal((await position()).top,0);assert.equal((await position()).focus,'history-records');assert.ok((await position()).rows<30);
    console.log('PASS #52: native PageDown from a viewer button keeps scrolling after row virtualization; PageUp/Home retain feed focus and the DOM stays bounded.');
   }else if(stage==='127'){
    await click('.history-modes button','날짜·용량 관리');await waitFor(()=>js(()=>document.querySelector('.history-area')?.getAttribute('aria-busy')==='false'&&document.querySelectorAll('.history-date').length>0),'calendar ready');
    const capacity=await js(()=>document.querySelectorAll('.history-date').length);assert.ok(total>capacity*3);
    while(await js(()=>[...document.querySelectorAll('.history-area .telemetry-pagination button')].some(e=>e.textContent==='다음'&&!e.disabled)))await click('.history-area .telemetry-pagination button','다음');
    const before=await page(),catalog=await call('timeline-calendar',{sessionId:session.id});const deleted=catalog.days.slice(capacity*2).map(day=>day.date);
    assert.ok(deleted.length);await remove(session,deleted);const oldPages=Number(before.split('/')[1]);await waitFor(async()=>Number((await page()).split('/')[1])<oldPages,'calendar shrinks after deletion');
    const shrunk=(await page()).split('/').map(Number);assert.ok(shrunk[0]>1);assert.equal(shrunk[0],shrunk[1]);
    await click('.history-area .telemetry-pagination button','이전');const after=await page();console.log('Shrunk calendar navigation: '+JSON.stringify({before,shrunk,after,capacity,remainingDays:capacity*2}));assert.deepEqual(after.split('/').map(Number),[shrunk[0]-1,shrunk[1]]);
    await click('.history-area .telemetry-pagination button','다음');assert.deepEqual((await page()).split('/').map(Number),shrunk);await click('.history-area .telemetry-pagination button','이전');assert.deepEqual((await page()).split('/').map(Number),[shrunk[0]-1,shrunk[1]]);
    const childReady=new Promise(resolve=>app.once('browser-window-created',(_,child)=>child.webContents.once('did-finish-load',()=>resolve(child))));
    const cloned=await js(()=>window.assist.workspace('new-window',{id:'timeline'}));assert.ok(cloned.ok,cloned.error);const child=await childReady;assert.ok(BrowserWindow.getAllWindows().includes(child));child.setOpacity(0);child.webContents.setBackgroundThrottling(false);
    const childJs=fn=>child.webContents.executeJavaScript('('+fn+')()');await waitFor(()=>childJs(()=>document.querySelector('.history-area')?.getAttribute('aria-busy')==='false'&&document.querySelectorAll('.history-date').length>0),'cloned calendar loaded');
    assert.equal(Number((await childJs(()=>document.querySelector('.history-area .telemetry-pagination span').textContent)).split('/')[0]),shrunk[0]-1,'catalog loading in a new renderer must not reset its retained page');
    await childJs(()=>{const e=document.querySelector('[aria-label="채팅 기록 방송 범위"]');e.value='';e.dispatchEvent(new Event('change',{bubbles:true}));});
    await waitFor(()=>childJs(()=>document.querySelector('.history-area')?.getAttribute('aria-busy')==='false'&&Number(document.querySelector('.history-area .telemetry-pagination span').textContent.split('/')[0])===1),'a real scope change resets the calendar page');
    assert.equal(Number((await page()).split('/')[0]),shrunk[0]-1,'the original window retains its own page');
    console.log('PASS #127: actual date deletion reduces a many-page calendar; each Previous/Next click moves exactly one visible page, and loading a cloned calendar retains that page.');
   }else{
    await click('.history-modes button','날짜·용량 관리');await waitFor(()=>js(()=>document.querySelectorAll('.history-date').length===3),'three calendar days');
    const date=await js(()=>{const e=document.querySelector('.history-date');e.click();return e.dataset.date;});await click('.history-modes button','채팅 기록');await field('전체 기록 검색','NO MATCH');
    const empty=async()=>{await waitFor(()=>js(()=>document.querySelector('.history-records')?.getAttribute('aria-busy')==='false'&&!document.querySelector('.history-chat-row')&&!!document.querySelector('.history-records .telemetry-empty')),'empty query settled');return js(()=>document.querySelector('.history-records .telemetry-empty span').textContent);};
    const selected=await empty();console.log('Selected-date empty message: '+selected);assert.match(selected,/선택한 날짜/);assert.doesNotMatch(selected,/전체 날짜/);
    await remove(session,[date]);await waitFor(()=>js(()=>[...document.querySelectorAll('.history-filters button')].some(e=>e.textContent==='선택 날짜 없음')),'deleted date remains an empty scope');
    assert.match(await empty(),/날짜가 선택되지/);await click('.history-modes button','날짜·용량 관리');await click('.history-selection button','선택 해제');await click('.history-modes button','채팅 기록');assert.match(await empty(),/전체 날짜/);
    console.log('PASS #128: empty results distinguish selected dates, no remaining selected date, and explicitly cleared all-date queries.');
   }
   clearTimeout(timeout);app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL #'+stage+' '+phase+': '+error.stack);app.exit(1);}
 });
});require('../electron/main.cjs');
