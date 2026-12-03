// Real encrypted archives, renderer searches, worker cancellation and recording
// stop. Only account/transport input and seeded old originals are synthetic.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['580','581','582'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const traces=[],wt=require('node:worker_threads'),NativeWorker=wt.Worker;
wt.Worker=class extends NativeWorker{constructor(file,options){
 if(['capture-store-worker.cjs','history-reader-worker.cjs'].includes(path.basename(String(file)))){
  const bootstrap=`const {parentPort}=require('node:worker_threads'),{TimelineStore}=require(${JSON.stringify(path.resolve(__dirname,'../electron/timeline-store.cjs'))});const query=TimelineStore.prototype.queryAll;TimelineStore.prototype.queryAll=async function(sessions,filters,...args){const active=filters.text||'',decode=this.decode;this.decode=function(file){if(/[0-9]{12}[.]enc$/.test(file))parentPort.postMessage({type:'historyTrace',kind:'chunk',text:active,file,at:Date.now()});return decode.call(this,file);};parentPort.postMessage({type:'historyTrace',kind:'begin',text:active,at:Date.now()});try{return await query.call(this,sessions,filters,...args);}finally{this.decode=decode;parentPort.postMessage({type:'historyTrace',kind:'end',text:active,at:Date.now()});}};require(${JSON.stringify(String(file))});`;
  super(bootstrap,{...options,eval:true});this.on('message',packet=>{if(packet.type==='historyTrace')traces.push(packet);});
 }else super(file,options);
}};
let engine,platforms,phase='startup';const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;}async ensureConnected(){}};
global.fetch=async()=>{throw Error('No external requests in history fixture');};
const timeout=setTimeout(()=>{console.error('History search timeout '+mode+': '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const reply=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(reply.ok,reply.error);return reply.data;};
 const field=async(label,value)=>{await waitFor(()=>js(label=>!!document.querySelector('[aria-label="'+label+'"]'),label),'field '+label);await js((label,value)=>{const el=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));},label,value);};
 const chunks=text=>traces.filter(row=>row.kind==='chunk'&&row.text===text);
 const ended=text=>traces.some(row=>row.kind==='end'&&row.text===text);
 const seed=(session,chunks,count)=>{const reader=engine.journal.reader;fs.mkdirSync(reader.folder(session.id),{recursive:true});for(let chunk=0;chunk<chunks;chunk++){
  const events=Array.from({length:count},(_,i)=>({seq:chunk*count+i+1,type:'chat',id:'old-'+chunk+'-'+i,platform:'chzzk',participantKey:'old-viewer',displayName:'Old viewer',text:chunk===chunks-1&&i>=count-100?'latest result':'archived original '+i,timestamp:session.startedAt+chunk*count+i}));
  reader.atomic(path.join(reader.folder(session.id),String(chunk+1).padStart(12,'0')+'.enc'),{startedAt:session.startedAt,events});
 }reader.indexes.delete(session.id);reader.index(session);reader.saveIndex(session);};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.setContentSize(1000,700);win.webContents.setBackgroundThrottling(false);
  phase='seed original encrypted history';
  const sessions=[];for(let i=0;i<(mode==='580'?6:1);i++){const session=engine.start('Old archive '+i,0,Date.now()-86400000*(i+1));session.endedAt=session.startedAt+900000;engine.current=null;engine.sessions.unshift(session);seed(session,mode==='580'?2:40,mode==='580'?12000:18000);sessions.push(session);}
  await call('start',{title:'Live search isolation'});const current=engine.current;
  const receive=(id,text)=>platforms.receive({platform:'chzzk',id,userId:'viewer-'+id,name:'Viewer '+id,text,timestamp:Date.now()});receive('before','current original');await platforms.drain();await engine.journal.flush(current);await call('state');
  const open=async()=>{await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline');await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(el=>el.textContent==='채팅·후원').click());await field('채팅 기록 방송 범위','');await field('전체 기록 검색','absent-search');};
  if(mode==='580'){
   phase='empty search refresh';await open();await waitFor(()=>ended('absent-search'),'first full search');const initial=chunks('absent-search').filter(row=>!row.file.includes(current.id)).length;assert.equal(initial,12);await new Promise(resolve=>setTimeout(resolve,10500));
   assert.equal(chunks('absent-search').filter(row=>!row.file.includes(current.id)).length,12,'empty refresh must not reread old archives');assert.ok(traces.filter(row=>row.kind==='begin'&&row.text==='absent-search').length>=3);assert.equal(await js(()=>document.querySelector('.history-records').dataset.loadedCount),'0');
   receive('new-match','absent-search late matching chat');await platforms.drain();await waitFor(()=>js(()=>document.querySelector('.history-records').dataset.loadedCount==='1'),'new matching original',6500);assert.ok(!await js(()=>!!document.querySelector('.history-record-error')));console.log('PASS #580: 144000 old originals / 12 chunks read once; two real refreshes read only the active archive; late matching input appears.');
  }else if(mode==='581'){
   phase='superseded search';await open();await waitFor(()=>chunks('absent-search').length>0,'old search starts');await field('전체 기록 검색','latest result');await waitFor(()=>js(()=>document.querySelector('.history-records').dataset.loadedCount==='100'),'latest search results');await waitFor(()=>ended('absent-search'),'canceled scan acknowledgment');const old=chunks('absent-search').length;assert.ok(old<40,'obsolete search must stop before all 40 chunks');assert.ok(await js(()=>[...document.querySelectorAll('.history-chat-row .chat-body')].every(el=>el.textContent==='latest result')));
   await field('전체 기록 검색','hidden-search');await waitFor(()=>chunks('hidden-search').length>0,'second old search starts');await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(el=>el.textContent==='타임라인').click());await waitFor(()=>ended('hidden-search'),'hidden search stops');assert.ok(chunks('hidden-search').length<40);console.log('PASS #581: superseded query decoded '+old+'/40 chunks; newest 100 results remain correct, hidden query canceled at '+chunks('hidden-search').length+'/40.');
  }else{
   phase='stop while an uncancelled full archive scan runs';engine.audience.startRaffle({title:'Continued raffle',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});let finished=false;const searching=call('timeline-history',{text:'uncancelled-search',limit:100}).then(value=>{finished=true;return value;});await waitFor(()=>chunks('uncancelled-search').length>0,'full search starts');
   const began=Date.now(),stop=call('stop',{sessionId:current.id});const delayed=new Promise(resolve=>{setTimeout(()=>receive('late-130','after stop 130'),130);setTimeout(()=>{receive('late-250','after stop 250');resolve();},250);});await stop;const stopMs=Date.now()-began,searchPending=!finished;await delayed;await platforms.drain();await searching;
   const original=await call('timeline-history',{sessionId:current.id,limit:100});assert.deepEqual(original.events.map(row=>row.text),['current original']);assert.equal(engine.current,null);assert.ok(engine.audience.candidates.size>=2);assert.ok(searchPending,'stop completes while independent history search is still running');assert.ok(stopMs<130,'the audited +130ms receipt must fall after completed stop');console.log('PASS #582: stop '+stopMs+'ms while uncancelled search continues; +130/+250ms chats join raffle and stay out of ended recording.');
  }
  await settleUI(win);fs.writeFileSync(path.join(__dirname,'../release/bug-fix-history-search-'+mode+'.png'),(await win.webContents.capturePage()).toPNG());clearTimeout(timeout);app.quit();
 }catch(error){console.error('FAIL #'+mode+' '+phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
}));require('../electron/main.cjs');
