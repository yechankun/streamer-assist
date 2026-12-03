// Real capture, archive queries, stop/clear IPC and exports; all data is fixture-only.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['74','75','76','146'].includes(stage));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let platforms,phase='startup',saves=[];const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;}};
dialog.showMessageBox=async()=>({response:1});dialog.showSaveDialog=async(_win,options)=>{const file=path.join(profile,'export-'+saves.length+path.extname(options.defaultPath));saves.push(file);return{canceled:false,filePath:file};};
const timeout=setTimeout(()=>{console.error('History integrity timeout '+phase);app.exit(1);},60000);
app.once('browser-window-created',(_,win)=>{
 win.setOpacity(0);win.setSize(1240,850);win.webContents.setBackgroundThrottling(false);
 win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
  const click=async(s,t)=>{await waitFor(()=>js((s,t)=>[...document.querySelectorAll(s)].some(e=>e.textContent.trim()===t&&!e.disabled),s,t),'button '+t);await js((s,t)=>[...document.querySelectorAll(s)].find(e=>e.textContent.trim()===t).click(),s,t);await settleUI(win);};
  const field=async(label,value)=>{await waitFor(()=>js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');return e&&(e.tagName!=='SELECT'||[...e.options].some(o=>o.value===String(v)));},label,value),'field '+label);await js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));},label,value);await settleUI(win);};
  const open=async()=>{await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline');};
  const pane=name=>click('.telemetry-tabs [role="tab"]',name);
  const send=(id,text,kind)=>platforms.engine.ingest({platform:'chzzk',userId:'fixture',name:'Fixture',id,text,kind,...(kind==='donation'?{amountMicros:1000000,currency:'KRW'}:{}),timestamp:Date.now()});
  const seed=async(title,texts=['Fixture original'])=>{await call('start',{title});const session=platforms.engine.current;for(let i=0;i<texts.length;i++)send(session.id+'-'+i,texts[i]);await call('stop',{sessionId:session.id});return session;};
  const loaded=()=>js(()=>Number(document.querySelector('.history-records')?.dataset.loadedCount));
  const texts=()=>js(()=>[...document.querySelectorAll('.history-chat-row .chat-body')].map(e=>e.textContent));
  const read=async session=>{await open();await pane('채팅·후원');await field('채팅 기록 방송 범위',session.id);await waitFor(()=>js(()=>document.querySelector('.history-records')?.getAttribute('aria-busy')==='false'&&!!document.querySelector('.history-chat-row')),'history rows');};
  try{
   phase='case '+stage;
   if(stage==='74'){
    for(const mode of ['top','busy','hidden','scrolled']){
     phase='final recording messages '+mode;await call('start',{title:'Final messages '+mode});const session=platforms.engine.current,initial=mode==='scrolled'?150:2;
     for(let i=0;i<initial;i++)send(session.id+'-'+i,'Original '+i);await call('state');await read(session);await waitFor(async()=>await loaded()===Math.min(100,initial),'initial rows');
     let release,queryAll;const store=platforms.engine.journal;
     try{
      if(mode==='busy'){
       const entered=Promise.withResolvers(),held=Promise.withResolvers();release=held.resolve;queryAll=store.queryAll.bind(store);let hold=true;
       store.queryAll=async(sessions,filters)=>{const result=await queryAll(sessions,filters);if(hold&&filters.sessionId===session.id&&!filters.before){hold=false;entered.resolve();await held.promise;}return result;};
       await pane('채팅 통계');await pane('채팅·후원');await entered.promise;
      }else if(mode==='hidden')await pane('채팅 통계');
      else if(mode==='scrolled'){await js(()=>{const e=document.querySelector('.history-records');e.scrollTop=1800;e.dispatchEvent(new Event('scroll'));});await settleUI(win);}
      send(session.id+'-final-chat','FINAL CHAT '+mode);send(session.id+'-final-tip','FINAL TIP '+mode,'donation');await call('stop',{sessionId:session.id});release?.();
      if(mode==='hidden')await pane('채팅·후원');
      if(mode==='scrolled'){assert.ok(await js(()=>document.querySelector('.history-records').scrollTop>=1700),'stopping must preserve the reader below the head');await js(()=>{const e=document.querySelector('.history-records');e.scrollTop=0;e.dispatchEvent(new Event('scroll'));});}
      await waitFor(async()=>(await texts()).some(text=>text.includes('FINAL CHAT '+mode))&&(await texts()).some(text=>text.includes('FINAL TIP '+mode)),'final chat and donation '+mode);
      console.log('Final recording read: '+JSON.stringify({mode,loaded:await loaded(),visible:await texts()}));
     }finally{release?.();if(queryAll)store.queryAll=queryAll;}
    }
    console.log('PASS #74: final chat and donation reach the open list after stop, including an older in-flight head response, hidden views and a reader returning from below.');
   }else if(stage==='75'){
    const session=await seed('Repeated normalized expressions',['ＡＬＰＨＡ alpha','가나 가나','alphabet only']);await open();await field('방송 기록 선택',session.id);
    for(const [word,expected]of[['alpha','ＡＬＰＨＡ alpha'],['가나','가나 가나']]){
     await pane('채팅 통계');await waitFor(()=>js(word=>[...document.querySelectorAll('.keyword-cloud button')].some(e=>e.querySelector('span')?.textContent===word&&!e.disabled),word),'expression '+word);
     const count=await js(word=>[...document.querySelectorAll('.keyword-cloud button')].find(e=>e.querySelector('span')?.textContent===word).querySelector('b').textContent,word);assert.equal(count,'2');
     await js(word=>[...document.querySelectorAll('.keyword-cloud button')].find(e=>e.querySelector('span')?.textContent===word).click(),word);await waitFor(async()=>await loaded()===1,'matching expression source');assert.deepEqual(await texts(),[expected]);
    }
    console.log('PASS #75: both occurrences of normalized Latin/Hangul expressions count twice and drill down to the one original that supplied them, excluding a prefix-only token.');
   }else if(stage==='76'){
    const old=await seed('Removed archive',['OLD ORIGINAL']);await read(old);assert.equal(await js(()=>document.querySelector('[aria-label="채팅 기록 방송 범위"]').value),old.id);
    await call('history-clear',{confirm:true});const next=await seed('New archive after clearing',['NEW ORIGINAL']);await call('state');
    await waitFor(()=>js(()=>document.querySelector('.history-records')?.getAttribute('aria-busy')==='false'),'post-clear query');
    console.log('Deleted scope observation: '+JSON.stringify({oldExists:platforms.engine.sessions.some(s=>s.id===old.id),newId:next.id,scope:await js(()=>document.querySelector('[aria-label="채팅 기록 방송 범위"]').value),error:await js(()=>document.querySelector('.history-record-error')?.textContent||''),texts:await texts()}));
    await waitFor(async()=>(await texts()).includes('NEW ORIGINAL'),'all-recordings query after the selected archive was deleted');assert.equal(await js(()=>document.querySelector('[aria-label="채팅 기록 방송 범위"]').value),'');assert.equal(await js(()=>!!document.querySelector('.history-record-error')),false);
    console.log('PASS #76: deleting a selected archive resets both the shown broadcast scope and the actual query, so a newly recorded original appears without changing filters.');
   }else{
    const session=await seed('Explicit export target');await open();await pane('타임라인');await field('방송 기록 선택','');
    const buttons=()=>js(()=>[...document.querySelectorAll('main:not([hidden]) .export-actions button')].map(e=>({text:e.textContent.trim(),disabled:e.disabled,title:e.title})));
    console.log('Preparation export controls: '+JSON.stringify(await buttons()));assert.equal((await buttons()).length,2);assert.ok((await buttons()).every(e=>e.disabled),'preparation has no implicit export target');
    await js(()=>document.querySelectorAll('main:not([hidden]) .export-actions button').forEach(e=>e.click()));await settleUI(win);assert.equal(saves.length,0);
    await field('방송 기록 선택',session.id);await click('main:not([hidden]) .export-actions button','JSON');await waitFor(()=>saves.length===1&&fs.existsSync(saves[0]),'chosen JSON saved');assert.equal(JSON.parse(fs.readFileSync(saves[0],'utf8')).id,session.id);
    await call('start',{title:'Current export target'});const current=platforms.engine.current;await field('방송 기록 선택','');await click('main:not([hidden]) .export-actions button','JSON');await waitFor(()=>saves.length===2&&fs.existsSync(saves[1]),'current JSON saved');assert.equal(JSON.parse(fs.readFileSync(saves[1],'utf8')).id,current.id);
    await call('stop',{sessionId:current.id});console.log('PASS #146: preparation keeps both export controls disabled and opens no save dialog; explicit archived and current-recording targets still export their exact IDs.');
   }
   clearTimeout(timeout);app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL #'+stage+' '+phase+': '+error.stack);app.exit(1);}
 });
});require('../electron/main.cjs');
