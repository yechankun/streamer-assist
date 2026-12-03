// Actual IPC exports and archive workers, concurrent with live capture and marks.
// The native save dialog selects only paths inside this temporary test profile.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';global.fetch=async()=>{throw Error('External HTTP disabled in export boundary fixture');};require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine;const em=require('../electron/engine.cjs');em.Engine=class extends em.Engine{constructor(...args){super(...args);engine=this;}};
const timeout=setTimeout(()=>{console.error('Export boundary timeout');app.exit(1);},40000);
app.once('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',async()=>{
 const raw=(action,payload={})=>win.webContents.executeJavaScript('window.assist.call('+JSON.stringify(action)+','+JSON.stringify(payload)+')'),call=async(action,payload={})=>{const result=await raw(action,payload);assert.ok(result.ok,result.error);return result.data;};
 let release;
 try{
  await call('start',{title:'Native boundary recording',offset:10});const session=engine.current,store=engine.journal,at=Date.now();
  const chat=(id,donation=false)=>engine.ingest({platform:'chzzk',id,userId:'fixture-viewer',name:'Fixture viewer',text:'native-boundary '+id,timestamp:at,...(donation?{kind:'donation',currency:'KRW',amountMicros:1e9}:{})},at);
  chat('before');await call('mark',{sessionId:session.id,label:'before marker'});engine.sampleViewers([{platform:'chzzk',live:true,viewers:10}],at);
  const entered=Promise.withResolvers(),held=Promise.withResolvers(),analysis=store.analysisCall.bind(store);release=held.resolve;let first=true;
  store.analysisCall=async(action,...args)=>{if(action==='exportSnapshot'&&first){first=false;entered.resolve();await held.promise;}return analysis(action,...args);};
  const oldFile=path.join(profile,'before.jsonl'),newFile=path.join(profile,'after.jsonl');dialog.showSaveDialog=async()=>({canceled:false,filePath:oldFile});const old=raw('timeline-export',{sessionId:session.id,includeIdentity:true});await entered.promise;
  chat('after');chat('paid',true);await call('mark',{sessionId:session.id,label:'after marker'});engine.sampleViewers([{platform:'chzzk',live:true,viewers:20}],at);await store.flush(session);
  const live=await call('timeline-history',{sessionId:session.id});assert.equal(live.events.length,3,'live originals remain queryable before the older export resumes');const latest=await call('timeline-analysis',{sessionId:session.id});assert.equal(latest.chats,2);assert.equal(latest.donations,1);
  dialog.showSaveDialog=async()=>({canceled:false,filePath:newFile});await call('timeline-export',{sessionId:session.id,includeIdentity:true,text:'native-boundary'});release();const saved=await old;assert.ok(saved.ok,saved.error);
  const read=file=>fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse),older=read(oldFile),newer=read(newFile);
  assert.deepEqual(older.filter(row=>row.type==='chat').map(row=>row.text),['native-boundary before']);assert.equal(older.filter(row=>row.type==='donation').length,0);assert.equal(older.filter(row=>row.type==='viewers').length,1);assert.deepEqual(older.find(row=>row.type==='markers').markers.map(marker=>marker.label),['before marker']);assert.equal(older.at(-1).chats,1);assert.equal(older.at(-1).donations,0);assert.equal(older.at(-1).viewers.length,1);
  assert.equal(newer.at(-1).chats,2);assert.equal(newer.at(-1).donations,1);assert.deepEqual(newer.find(row=>row.type==='markers').markers.map(marker=>marker.label),['before marker','after marker']);assert.ok(older[0].snapshotSeq<newer[0].snapshotSeq);for(const rows of [older,newer])assert.ok(rows.filter(row=>Number.isFinite(row.seq)).every(row=>row.seq<=rows[0].snapshotSeq));
  const resumed=await call('timeline-analysis',{sessionId:session.id});assert.equal(resumed.chats,2);assert.equal(resumed.donations,1);assert.equal(resumed.viewers.length,2);await call('stop',{sessionId:session.id});assert.equal((await call('timeline-history',{sessionId:session.id})).events.length,3);
  console.log('PASS #115: actual concurrent IPC exports retain separate chat/donation/viewer/marker/summary boundaries and manifest sequence limits. Capture and newer analysis continue before the held export resumes; afterward the latest records remain intact.');clearTimeout(timeout);app.quit();
 }catch(error){release?.();clearTimeout(timeout);console.error(error.stack);app.exit(1);}
});});require('../electron/main.cjs');
