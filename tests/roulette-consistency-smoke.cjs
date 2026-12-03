// Final-tally, explicit source choice and wall-clock-corrected tab transfer.
// All platform responses and clock changes stay inside isolated test processes.
const {app,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,rendered,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,selected=process.env.STREAMER_ASSIST_ROULETTE_CONSISTENCY_CASE||process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['297','461','559-forward','559-backward'].includes(selected));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('node:crypto').randomInt=()=>0;
let engine,platforms,workspace,phase='startup',closeMode='held',server,closeEntered=false,releaseClose,spins=0;
const realDateNow=Date.now;
const auth=require('../electron/oauth.cjs'),authSnapshot=auth.AuthManager.prototype.snapshot;auth.AuthManager.prototype.monitoringChannels=()=>[];
if(selected==='297'){
 auth.AuthManager.prototype.snapshot=function(){const value=authSnapshot.call(this);for(const platform of ['youtube','chzzk'])value.accounts[platform]={connected:true,configured:true,name:'Fixture'};return value;};
 auth.AuthManager.prototype.chatConfig=async()=>({youtube:true,liveChatId:'fixture-chat',chzzkChannelId:'a'.repeat(32)});
}
function resource(includeCounts=true){return{id:server.id,snippet:{liveChatId:'fixture-chat',type:'pollEvent',pollDetails:{metadata:{questionText:server.question,status:server.active?'active':'closed',options:server.options.map((optionText,index)=>({optionText,...(includeCounts?{tally:String(server.counts[index])}:{})}))}}}};}
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{
 constructor(...args){super(...args);platforms=this;engine=this.engine;}
 async ensureConnected(config){if(selected!=='297')return super.ensureConnected(config);this.config=config;this.status.youtube=this.status.chzzk='연결됨';this.live.youtube=this.live.chzzk=true;}
 pollConfiguration(targets,options){return super.pollConfiguration(targets,selected==='297'?{...options,livePlatforms:{youtube:true,chzzk:true}}:options);}
 async api(platform,url,options={}){
  assert.equal(selected,'297');assert.equal(platform,'youtube');const uri=new URL(url);assert.equal(uri.hostname,'www.googleapis.com');
  if(options.method==='POST'&&!uri.pathname.endsWith('/transition')){const snippet=JSON.parse(options.body).snippet;server={id:'fixture-'+engine.revision,question:snippet.pollDetails.metadata.questionText,options:snippet.pollDetails.metadata.options.map(option=>option.optionText),active:true,counts:[4,1]};return resource();}
  assert.ok(server);
  if(uri.pathname.endsWith('/transition')){
   assert.equal(uri.searchParams.get('id'),server.id);closeEntered=true;server.active=false;
   if(closeMode==='held'){server.counts=[11,7];await new Promise(resolve=>{releaseClose=resolve;});}
   return resource(closeMode!=='incomplete');
  }
  return{items:[resource()],...server.active?{activePollItem:resource()}:{}};
 }
};
const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(...args){super(...args);workspace=this;}};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{if(action==='roulette-spin')spins++;return callback(event,action,...args);}:callback);
const timer=setTimeout(()=>{console.error('Roulette consistency timeout: '+phase);app.exit(1);},60000);
app.once('browser-window-created',(_event,main)=>main.webContents.once('did-finish-load',async()=>{
 const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const raw=(a,p={})=>js(main,(a,p)=>window.assist.call(a,p),a,p),call=async(a,p={})=>{const r=await raw(a,p);assert.ok(r.ok,r.error);return r.data;};
 const rawWs=(win,a,p={})=>js(win,(a,p)=>window.assist.workspace(a,p),a,p),ws=async(win,a,p={})=>{const r=await rawWs(win,a,p);assert.ok(r.ok,r.error);return r.data;};
 const open=async(win,id)=>{await ws(win,'open',{id});await settleUI(win);};
 const click=async(win,selector)=>{await js(win,selector=>{const e=document.querySelector(selector);if(!e||e.disabled)throw Error('Missing/enabled control '+selector);e.click();},selector);await settleUI(win);};
 const input=async(win,label,value)=>{await js(win,(label,value)=>{const e=document.querySelector('main:not([hidden]) [aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));},label,value);await settleUI(win);};
 const loaded=win=>waitFor(()=>js(win,()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
 const docCount=()=>Object.keys(workspace.library().documents).length;
 const imported=async(question,expected)=>{
  await waitFor(()=>js(main,question=>document.querySelector('main:not([hidden]) .roulette-stage h2')?.textContent===question,question),'imported result');await settleUI(main);
  const id=workspace.snapshot(main).active;assert.deepEqual(workspace.draft(id)['roulette.items'].map(item=>item.weight),expected);return id;
 };
 const key=async(key,code,virtual)=>{await main.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:virtual,...(key==='Enter'?{text:'\r'}:{})});await main.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:virtual});};
 try{
  await loaded(main);
  if(selected==='297'){
   phase='held real YouTube transition response';await waitFor(()=>platforms.status.youtube==='연결됨','fixture connection');await open(main,'poll');
   await call('poll-start',{question:'Held native final tally',options:['A','B'],platforms:['youtube','chzzk'],youtubeMethod:'native',chatPrefix:'!'});
   engine.ingest({platform:'chzzk',id:'chat-first',userId:'chat-first',text:'!1',timestamp:Date.now()});const poll=engine.poll;
   const ending=raw('poll-stop',{id:poll.id});await waitFor(()=>closeEntered&&typeof releaseClose==='function','actual transition is held');
   await open(main,'roulette');assert.equal(await js(main,()=>document.querySelector('main:not([hidden]) .roulette-import').disabled),true);
   const count=docCount(),stale=await rawWs(main,'roulette-import',{source:'poll',result:{kind:'poll',id:poll.id},title:'stale',items:[{name:'A',weight:4},{name:'B',weight:1}]});assert.equal(stale.ok,false);assert.equal(docCount(),count);
   releaseClose();assert.equal((await ending).ok,true);await settleUI(main);assert.equal(poll.youtubeTallyFinal,true);assert.deepEqual(poll.youtubeCounts,[11,7]);
   await click(main,'main:not([hidden]) .roulette-import');await imported(poll.question,[12,7]);
   console.log('PASS #297 transition: no roulette is created from the old 4/1 snapshot while closing; after the held response, real import uses final 12/7 including chat.');

   phase='closed poll still waiting for its final YouTube tally';await open(main,'poll');closeMode='incomplete';closeEntered=false;
   await call('poll-start',{question:'Late native final tally',options:['A','B'],platforms:['youtube','chzzk'],youtubeMethod:'native',chatPrefix:'!'});
   engine.ingest({platform:'chzzk',id:'chat-late',userId:'chat-late',text:'!2',timestamp:Date.now()});const late=engine.poll;await call('poll-stop',{id:late.id});assert.equal(late.active,false);assert.notEqual(late.youtubeTallyFinal,true);
   await open(main,'roulette');if(await js(main,()=>!!document.querySelector('main:not([hidden]) .roulette-stage')))await click(main,'main:not([hidden]) .roulette-stage-heading button');
   assert.equal(await js(main,()=>document.querySelector('main:not([hidden]) .roulette-import').disabled),true);
   const waiting=await rawWs(main,'roulette-import',{source:'poll',result:{kind:'poll',id:late.id},title:'old active tally',items:[{name:'A',weight:4},{name:'B',weight:1}]});assert.equal(waiting.ok,false);assert.match(waiting.error,/집계/);
   server.counts=[20,9];await platforms.updateYoutubePoll(resource());await call('state');assert.equal(late.youtubeTallyFinal,true);
   await ws(main,'roulette-import',{source:'poll',result:{kind:'poll',id:late.id},title:'old active tally',items:[{name:'A',weight:4},{name:'B',weight:1}]});await imported(late.question,[20,10]);
   console.log('PASS #297 late final: incomplete closure is blocked; even a stale renderer payload resolves to final 20/10 after the real final resource arrives.');
  }else if(selected==='461'){
   phase='older number result and newer donation source';main.webContents.debugger.attach('1.3');await call('demo');
   const number=await call('poll-start',{question:'Older number result',options:['Number A','Number B'],platforms:['demo'],youtubeMethod:'chat',chatPrefix:'!'});engine.ingest({platform:'demo',id:'number-extra',userId:'number-extra',text:'!1',timestamp:Date.now()});await call('poll-stop');const numberWeights=[...engine.poll.counts];
   await call('donation-start',{question:'Newer donation result',options:['Donation A','Donation B'],platforms:['demo'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:false,timerSeconds:null});engine.ingest({platform:'demo',kind:'donation',id:'donation-extra',userId:'donation-extra',text:'!2',currency:'KRW',amountMicros:1000000,timestamp:Date.now()});await call('donation-stop');const donation=engine.audience.donationPoll,donationWeights=[...donation.counts];
   assert.ok(donation.closedAt>=engine.poll.closedAt);await open(main,'roulette');await click(main,'main:not([hidden]) .roulette-import');
   const choices=await js(main,()=>[...document.querySelectorAll('.roulette-import-menu [role="menuitem"]')].map(e=>({kind:e.dataset.pollKind,text:e.textContent})));console.log('Explicit import choices: '+JSON.stringify(choices));assert.deepEqual(choices.map(row=>row.kind),['poll','donation']);assert.match(choices[0].text,/Older number result/);assert.match(choices[1].text,/Newer donation result/);
   await assertLayout(main,'explicit result-source picker');await key('ArrowDown','ArrowDown',40);assert.equal(await js(main,()=>document.activeElement.dataset.pollKind),'donation');await key('Enter','Enter',13);
   const donationTool=await imported(donation.question,donationWeights);assert.equal(workspace.draft(donationTool)['roulette.origin'].id,donation.id);assert.equal(workspace.draft(donationTool)['roulette.origin'].kind,'donation');
   await click(main,'main:not([hidden]) .roulette-stage-heading button');await click(main,'main:not([hidden]) .roulette-import');await key('Enter','Enter',13);
   const numberTool=await imported(engine.poll.question,numberWeights);assert.equal(workspace.draft(numberTool)['roulette.origin'].id,engine.poll.id);assert.equal(workspace.draft(numberTool)['roulette.origin'].kind,'poll');
   console.log('PASS #461: the picker identifies both sources; real keyboard selection imports the newer donation and the older number result independently with exact weights and IDs.');
  }else{
   phase='wall-clock correction while moving the running tab';main.showInactive();main.setBounds({x:60,y:60,width:1100,height:800});await open(main,'poll');await open(main,'roulette');
   await input(main,'룰렛 항목 1','Clock A');await input(main,'룰렛 항목 2','Clock B');await click(main,'main:not([hidden]) .roulette-form-bottom .primary');
   const destination=await ws(main,'new-window',{id:'timeline'}),child=workspace.windows.get(destination.windowId);await loaded(child);child.setBounds({x:500,y:220,width:1000,height:800});child.showInactive();await rendered(child);await waitFor(()=>workspace.strips.has(destination.windowId),'destination tab strip');
   await click(main,'main:not([hidden]) .roulette-spin');await waitFor(()=>workspace.rouletteRuns.snapshot('roulette')?.phase==='running','running draw');const operation=workspace.rouletteRuns.runs.get('roulette'),started=operation.startedMono,duration=operation.durationMs,runId=operation.id;
   await new Promise(resolve=>setTimeout(resolve,1000));const offset=selected==='559-forward'?3600000:-3600000;Date.now=()=>realDateNow()+offset;
   for(const win of [main,child])await js(win,offset=>{window.fixtureDateNow=Date.now;Date.now=()=>window.fixtureDateNow()+offset;},offset);
   const source=await js(main,()=>{const r=document.querySelector('[data-tab="roulette"]').getBoundingClientRect();return{x:screenX+r.left+r.width/2,y:screenY+r.top+r.height/2};}),strip=workspace.strips.get(destination.windowId),origin=child.getContentBounds(),point={x:origin.x+strip.rect.x+12,y:origin.y+strip.rect.y+strip.rect.height/2};
   await ws(main,'drag-start',{id:'roulette',point:source,token:'clock-move'});await ws(main,'drag-end',{id:'roulette',point,token:'clock-move'});await waitFor(()=>workspace.layout.tab('roulette')?.window.id===destination.windowId,'same tab moved by the real drag protocol');await rendered(child);
   const before=workspace.rouletteRuns.snapshot('roulette'),sample=await js(child,()=>{const root=document.querySelector('[data-workspace-instance="roulette"]'),svg=root.querySelector('.roulette-disc');return{currentTime:svg.getAnimations().find(animation=>animation.effect.target===svg)?.currentTime,visibleWinner:!!root.querySelector('.roulette-outcome.revealed'),wall:Date.now()};}),after=workspace.rouletteRuns.snapshot('roulette');
   console.log('Corrected clock transfer: '+JSON.stringify({offset,elapsedBefore:before.elapsedMs,animation:sample.currentTime,elapsedAfter:after.elapsedMs,winnerVisible:sample.visibleWinner}));assert.equal(before.id,runId);assert.equal(before.phase,'running');assert.equal(sample.visibleWinner,false);assert.ok(sample.currentTime>=before.elapsedMs-180&&sample.currentTime<=after.elapsedMs+180);
   await waitFor(()=>js(child,()=>!!document.querySelector('[data-workspace-instance="roulette"] .roulette-outcome.revealed')),'same draw completes after its monotonic remaining time',6000);
   const elapsed=performance.now()-started;assert.ok(elapsed>=duration-80&&elapsed<=duration+1200,'completion follows the original duration: '+elapsed);assert.equal(workspace.rouletteRuns.snapshot('roulette').id,runId);assert.equal(spins,1);assert.equal(await js(child,()=>document.querySelector('[data-workspace-instance="roulette"] .roulette-outcome strong').textContent),'Clock A');
   console.log('PASS #559 '+offset+': same ID/winner, one random draw and completion after '+Math.round(elapsed)+'ms of the original '+duration+'ms.');
  }
  Date.now=realDateNow;clearTimeout(timer);app.quit();
 }catch(error){Date.now=realDateNow;clearTimeout(timer);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
