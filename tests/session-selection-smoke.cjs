// Real renderer selections, encrypted archives, save-dialog IPC and deletion
// confirmations. Only temporary files and synthetic broadcaster data are used.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['301','347','352'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F19';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];global.fetch=async()=>{throw Error('No external service in session selection fixture');};
let engine,phase='startup';const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('Session selection timeout #'+mode+': '+phase);app.exit(1);},35000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const result=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(result.ok,result.error);return result.data;};
 const click=(selector,text)=>js((selector,text)=>[...document.querySelectorAll(selector)].find(node=>node.textContent.trim()===text).click(),selector,text);
 const select=async(label,id)=>{await waitFor(()=>js((label,id)=>[...(document.querySelector('[aria-label="'+label+'"]')?.options||[])].some(o=>o.value===id),label,id),label);await js((label,id)=>{const el=document.querySelector('[aria-label="'+label+'"]');el.value=id;el.dispatchEvent(new Event('change',{bubbles:true}));},label,id);await settleUI(win);};
 const tab=async(name)=>{await click('.telemetry-tabs [role="tab"]',name);await settleUI(win);};
 try {
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  const seed=async(start,id)=>{const session=engine.start('새 방송',0,start);engine.ingest({platform:'chzzk',id,userId:'viewer',name:'시청자',text:id,timestamp:session.startedAt+1000},session.startedAt+1000);await call('stop',{sessionId:session.id});return session;};
  const morning=await seed(new Date(2026,10,20,10).getTime(),'morning'),evening=await seed(new Date(2026,10,20,19).getTime(),'evening'),tomorrow=await seed(new Date(2026,10,21,10).getTime(),'tomorrow');
  await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline');
  if(mode==='301'){
   phase='record selector labels';await tab('채팅 통계');
   const labels=await js(ids=>ids.map(id=>[...document.querySelector('[aria-label="방송 기록 선택"]').options].find(o=>o.value===id).textContent),[morning.id,evening.id,tomorrow.id]);console.log('Same-title broadcast labels: '+JSON.stringify(labels));assert.equal(new Set(labels).size,3);
   await tab('타임라인');await select('방송 기록 선택',morning.id);const first=await js(()=>document.querySelector('.session-top').textContent);await select('방송 기록 선택',tomorrow.id);const next=await js(()=>document.querySelector('.session-top').textContent);assert.notEqual(first,next);assert.match(first,/2026.*11.*20/);assert.match(next,/2026.*11.*21/);
  }else if(mode==='347'){
   phase='same-day deletion targets';await tab('채팅·후원');const confirmations=[];dialog.showMessageBox=async(_,options)=>{confirmations.push(options);return{response:0};};
   const day=engine.journal.dayOf({timestamp:morning.startedAt});
   for(const id of [morning.id,evening.id,'']){await select('채팅 기록 방송 범위',id);const preview=await call('timeline-calendar',{sessionId:id||undefined,dates:[day]});assert.equal((await call('timeline-delete-dates',{sessionId:id||undefined,dates:[day],token:preview.token})).canceled,true);}
   console.log('Same-day deletion confirmations: '+JSON.stringify(confirmations.map(row=>row.detail)));assert.notEqual(confirmations[0].detail,confirmations[1].detail);assert.match(confirmations[0].detail,/10:00/);assert.match(confirmations[1].detail,/19:00/);assert.match(confirmations[2].detail,/2개/);assert.match(confirmations[2].detail,/10:00/);assert.match(confirmations[2].detail,/19:00/);
   for(const session of [morning,evening,tomorrow])assert.equal((await call('timeline-history',{sessionId:session.id})).events.length,1);
  }else{
   phase='subview selection and actual exports';await tab('채팅 통계');await select('방송 기록 선택',evening.id);await tab('채팅·후원');await select('채팅 기록 방송 범위',morning.id);
   let serial=0;const saved=[],descriptions=[];dialog.showSaveDialog=async(_,options)=>{const file=path.join(profile,'selection-'+(++serial)+(options.defaultPath.endsWith('.jsonl')?'.jsonl':'.json'));saved.push(file);descriptions.push(options);return{canceled:false,filePath:file};};
   const json=async()=>{const count=saved.length;await js(()=>document.querySelector('[aria-label="JSON으로 내보내기"]').click());await waitFor(()=>saved.length>count&&fs.existsSync(saved.at(-1)),'actual exported JSON');return JSON.parse(fs.readFileSync(saved.at(-1),'utf8'));};
   const a=await json();await tab('채팅 통계');const b=await json();console.log('Subview export targets: '+JSON.stringify({records:a.startedAt,statistics:b.startedAt,expected:morning.startedAt,dialogs:descriptions.map(row=>row.defaultPath)}));assert.equal(a.id,morning.id);assert.equal(b.id,morning.id);
   await waitFor(()=>js(()=>{const el=document.querySelector('.ai-data-panel button.primary');return el&&!el.disabled;}),'analysis export');await js(()=>document.querySelector('.ai-data-panel button.primary').click());await waitFor(()=>saved.length===3&&fs.existsSync(saved[2]),'actual exported JSONL');const lines=fs.readFileSync(saved[2],'utf8').trim().split('\n').map(JSON.parse);assert.equal(lines[0].session.id,morning.id);assert.deepEqual(lines.filter(row=>row.type==='chat').map(row=>row.text),['morning']);
   await tab('채팅·후원');assert.equal((await json()).id,morning.id);assert.ok(descriptions.every(row=>/2026-11-20.*100000/.test(row.defaultPath)));assert.ok(descriptions.every(row=>/10:00/.test(row.title)));const title=await js(()=>document.querySelector('[aria-label="JSON으로 내보내기"]').title);assert.match(title,/10:00/);
  }
  win.setContentSize(900,650);await call('text-scale-set',{scale:150});await settleUI(win);fs.writeFileSync(path.join(__dirname,'../release/bug-fix-session-selection-'+mode+'.png'),(await win.webContents.capturePage()).toPNG());console.log('PASS #'+mode+': explicit broadcast selection and visible identity agree with native outputs.');clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL #'+mode+' '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
