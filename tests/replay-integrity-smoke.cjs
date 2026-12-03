// Actual provider parsing, replay ingestion, encrypted archives, renderer and export IPC.
// Only public API responses are fixture data; no external service is contacted.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['84','112'].includes(stage));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
global.fetch=async()=>{throw Error('External HTTP is disabled in this fixture');};
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const requests=[];let engine,manager,metadataAt;
const providers=require('../electron/replay-providers.cjs');providers.ReplayProviders=class extends providers.ReplayProviders{
 constructor(options){super({...options,requestsPerSecond:1000,fetcher:async url=>{requests.push(url);return{ok:true,json:async()=>({code:200,content:url.includes('/service/v3/')?{liveOpenDate:new Date(metadataAt).toISOString()}:{videoChats:stage==='112'?[
  {messageId:'anon-paid',userIdHash:'PRIVATE-account',profile:JSON.stringify({nickname:'PRIVATE-nickname',subscriptionMonths:12}),extras:JSON.stringify({isAnonymous:true,payAmount:2000}),messageTime:metadataAt+1000,playerMessageTime:1000,content:'Public anonymous message'},
  {messageId:'public-paid',userIdHash:'public-account',profile:{nickname:'Visible donor',subscriptionMonths:4},extras:{payAmount:3000},messageTime:metadataAt+2000,playerMessageTime:2000,content:'Public identifiable message'},
 ]:[{messageId:'derived-origin',userIdHash:'public-account',profile:{nickname:'Visible viewer'},playerMessageTime:1000,content:'Edited video origin'},{messageId:'absolute-origin',userIdHash:'public-account',profile:{nickname:'Visible viewer'},messageTime:metadataAt+2000,playerMessageTime:2000,content:'Actual platform timestamp'}],nextPlayerMessageTime:null}})};}});}
};
const rm=require('../electron/replay-manager.cjs');rm.ReplayManager=class extends rm.ReplayManager{constructor(...args){super(...args);manager=this;}};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('Replay integrity timeout #'+stage);app.exit(1);},40000);
app.once('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 try{
  await call('capture-mode-set',{mode:'replay',autoAnalyze:false});await call('start',{title:'Replay integrity '+stage,offset:10});const session=engine.current;metadataAt=session.startedAt;await call('stop',{sessionId:session.id});
  if(stage==='84'){
   await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('.telemetry-tabs')),'timeline');await js(()=>[...document.querySelectorAll('.telemetry-tabs button')].find(button=>button.textContent.trim()==='다시보기 수집').click());
   await waitFor(()=>js(()=>!!document.querySelector('[aria-label="다시보기 영상 주소"]')),'replay controls');
   await js(()=>{const input=document.querySelector('[aria-label="다시보기 영상 주소"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'https://chzzk.naver.com/video/456');input.dispatchEvent(new Event('input',{bubbles:true}));});await waitFor(()=>js(()=>!document.querySelector('.replay-add button').disabled),'typed URL');await js(()=>document.querySelector('.replay-add button').click());
   await waitFor(()=>js(()=>!!document.querySelector('[aria-label="영상 1 시작 시각"]')),'video origin input');const desired=metadataAt+60000;
   const local=new Date(desired-new Date(desired).getTimezoneOffset()*60000).toISOString().slice(0,-1);
   // datetime-local canonicalizes fractional seconds (for example .120 to .12).
   // Compare the browser's value form, then verify the exact epoch after import.
   const canonical=await js(value=>{const input=document.createElement('input');input.type='datetime-local';input.value=value;return input.value;},local);
   await js(value=>{const input=document.querySelector('[aria-label="영상 1 시작 시각"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));},local);
   console.log('Native datetime value: '+JSON.stringify({supplied:local,canonical}));
   await waitFor(()=>js(value=>document.querySelector('[aria-label="영상 1 시작 시각"]').value===value,canonical),'edited origin');await js(()=>[...document.querySelectorAll('.replay-controls button')].find(button=>button.textContent.trim()==='채팅 가져오기').click());
   await waitFor(()=>manager.jobs.get(session.id)?.status==='completed','import with edited origin');const source=manager.jobs.get(session.id).sources[0];assert.equal(source.startedAt,desired);assert.equal(source.startTimeEdited,true);
   const rows=(await call('timeline-history',{sessionId:session.id})).events;assert.equal(rows.find(row=>row.sourceMessageId==='derived-origin').timestamp,desired+1000);assert.equal(rows.find(row=>row.sourceMessageId==='absolute-origin').timestamp,metadataAt+2000);
   assert.equal(session.replay.sources[0].startedAt,desired);console.log('PASS #84: a real datetime edit survives the first provider metadata response, saved source and exported manifest; relative chat uses the edit while absolute platform time stays unchanged.');
  }else{
   await call('replay-start',{sessionId:session.id,sources:[{url:'https://chzzk.naver.com/video/123',startedAt:metadataAt}],analyze:true});await waitFor(()=>manager.jobs.get(session.id)?.status==='completed','anonymous import');
   const rows=(await call('timeline-history',{sessionId:session.id})).events,anonymous=rows.find(row=>row.sourceMessageId==='anon-paid'),publicDonation=rows.find(row=>row.sourceMessageId==='public-paid');
   assert.equal(rows.length,2);assert.equal(anonymous.participantKey,null);assert.equal(anonymous.displayName,'익명 후원');assert.equal(anonymous.subscriber,false);assert.ok(publicDonation.participantKey);assert.equal(publicDonation.displayName,'Visible donor');
   const analysis=await call('timeline-analysis',{sessionId:session.id});assert.equal(analysis.uniqueParticipants,1);assert.equal(analysis.donations,2);assert.equal(analysis.money.KRW,5000000000);
   assert.doesNotMatch(JSON.stringify(analysis),/PRIVATE-/);console.log('PASS #112: actual provider anonymous flags remove identity before encrypted capture, participant statistics and original queries; public donors and both amounts remain intact.');
  }
  for(const includeIdentity of [false,true]){const file=path.join(profile,'proof-'+stage+'-'+includeIdentity+'.jsonl');dialog.showSaveDialog=async()=>({canceled:false,filePath:file});await call('timeline-export',{sessionId:session.id,includeIdentity});const text=fs.readFileSync(file,'utf8'),manifest=JSON.parse(text.split('\n')[0]);assert.doesNotMatch(text,/PRIVATE-/);if(stage==='84')assert.equal(manifest.session.replay.sources[0].startedAt,metadataAt+60000);else{const rows=text.trim().split('\n').map(line=>JSON.parse(line));assert.equal(rows.filter(row=>row.type==='donation').length,2);assert.ok(text.includes('Public anonymous message'));}}
  assert.equal(requests.length,2);console.log('PASS: both actual JSONL export modes preserve public text, amounts and source metadata without fixture private identities.');clearTimeout(timeout);app.quit();
 }catch(error){console.error('FAIL #'+stage+': '+error.stack);clearTimeout(timeout);app.exit(1);}
});});require('../electron/main.cjs');
