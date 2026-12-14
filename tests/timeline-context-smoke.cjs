// Current/archived recording identity and native export files. No service input.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['398','400'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F18';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup';const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('Timeline context timeout #'+mode+': '+phase);app.exit(1);},30000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 win.setOpacity(0);win.webContents.setBackgroundThrottling(false);const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const result=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(result.ok,result.error);return result.data;};
 const select=async id=>{await js(id=>{const el=document.querySelector('[aria-label="방송 기록 선택"]');el.value=id;el.dispatchEvent(new Event('change',{bubbles:true}));},id);await settleUI(win);};
 try {
  await call('start',{title:mode==='400'?'   ':'종료 방송 A',offset:60});const first=engine.current;await call('mark',{sessionId:first.id,label:mode==='400'?'   ':'방송 A 인트로'});await call('stop',{sessionId:first.id});
  await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('[aria-label="방송 기록 선택"]')),'timeline');await select(first.id);
  if(mode==='398'){
   phase='old title and markers with newer live chat';await call('start',{title:'현재 방송 B',offset:60});const live=engine.current;for(let i=0;i<3;i++)engine.ingest({platform:'chzzk',id:'current-'+i,userId:'viewer-'+i,name:'시청자 '+i,text:'현재 방송 채팅 '+i,timestamp:Date.now()},Date.now());await call('state');await select(first.id);
   const readContext=()=>js(()=>{
    const chat=[...document.querySelectorAll('.telemetry-stat-strip > div')].find(row=>row.querySelector('span')?.textContent==='채팅');
    return {title:document.querySelector('.session-top h2')?.textContent,recent:chat?.querySelector('strong + span')?.textContent||null,marker:document.querySelector('.telemetry-marker strong')?.textContent};
   });
   const archived=await readContext();console.log('Archived recording context: '+JSON.stringify(archived));assert.equal(archived.title,'종료 방송 A');assert.equal(archived.marker,'방송 A 인트로');assert.equal(archived.recent,null);
   assert.equal((await call('timeline-history',{sessionId:first.id})).events.length,0);assert.equal((await call('timeline-history',{sessionId:live.id})).events.length,3);await select(live.id);
   await waitFor(async()=>{const ctx=await readContext();return ctx.title==='현재 방송 B' && ctx.recent==='최근 10초 3건';},'live recording title and recent chat count');
  }else{
   phase='blank strings in actual JSON and Markdown';let file;dialog.showSaveDialog=async(_,options)=>{file=path.join(profile,'blank.'+options.filters[0].extensions[0]);return{canceled:false,filePath:file};};
   await call('export',{sessionId:first.id,format:'json'});const json=JSON.parse(fs.readFileSync(file,'utf8'));await call('export',{sessionId:first.id});const markdown=fs.readFileSync(file,'utf8');console.log('Whitespace export labels: '+JSON.stringify({title:json.title,label:json.markers[0].label,visible:await js(()=>({title:document.querySelector('.session-top h2').textContent,label:document.querySelector('.telemetry-marker strong').textContent}))}));assert.equal(json.title,'새 방송');assert.equal(json.markers[0].label,'하이라이트');assert.match(markdown,/새 방송/);assert.match(markdown,/하이라이트/);
   await call('start',{title:'  리허설 방송  '});const second=engine.current;await call('mark',{sessionId:second.id,label:'  인트로  시작  '});await call('stop',{sessionId:second.id});assert.equal(second.title,'리허설 방송');assert.equal(second.markers[0].label,'인트로  시작');
  }
  win.setContentSize(900,650);await call('text-scale-set',{scale:150});await settleUI(win);fs.writeFileSync(path.join(__dirname,'../release/bug-fix-timeline-context-'+mode+'.png'),(await win.webContents.capturePage()).toPNG());console.log('PASS #'+mode+': displayed recording and native original metadata agree.');clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL #'+mode+' '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
