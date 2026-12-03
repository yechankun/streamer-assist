// Real old-engine state, encrypted metadata, IPC exports and an actual restart.
// Transport/status are local fixtures; no accounts or external services run.
const {app,safeStorage,dialog}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {waitFor}=require('./layout-check.cjs'),{RecordStore}=require('../electron/record-store.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0';
assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup';const pm=require('../electron/platforms.cjs');
pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;this.status.chzzk='연결됨';}};
if(stage==='0')app.once('ready',()=>new RecordStore(profile,safeStorage).save(structuredClone(require('./fixtures/poll-v0.4.12-recording-boundary.json').state)));
const timeout=setTimeout(()=>{console.error('Poll migration timeout: '+phase);app.exit(1);},25000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  if(stage==='0'){phase='finish restored v0.4.12 poll';assert.equal(engine.poll.active,true);await call('poll-stop',{id:engine.poll.id});}
  phase='encrypted archive ownership';
  const stored=new RecordStore(profile,safeStorage).load(),original=stored.sessions.find(row=>row.id==='11111111-1111-4111-8111-111111111111');
  assert.deepEqual(stored.poll.counts,[1,1]);assert.equal(stored.poll.active,false);
  assert.equal(stored.poll.recordingId,'11111111-1111-4111-8111-111111111111');assert.equal(original.polls.filter(row=>row.id==='33333333-3333-4333-8333-333333333333').length,1);
  assert.deepEqual(original.polls[0].counts,[1,1]);assert.equal(stored.current.id,'22222222-2222-4222-8222-222222222222');assert.equal(stored.current.polls,undefined);
  phase='real JSON export';const file=path.join(profile,'original-'+stage+'.json');
  dialog.showSaveDialog=async()=>({canceled:false,filePath:file});await call('export',{sessionId:original.id,format:'json'});
  const exported=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(exported.id,original.id);assert.deepEqual(exported.polls[0].counts,[1,1]);assert.equal(exported.polls[0].recordingId,original.id);
  const result=await call('poll-results',{id:'33333333-3333-4333-8333-333333333333'});assert.equal(result.total,1);assert.equal(result.items[0].recordingId,original.id);
  console.log('PASS #230 stage '+stage+': real v0.4.12 active poll ends in original A only; encrypted state, JSON export and results preserve 1/1 across '+(stage==='0'?'migration':'actual restart')+'.');
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL #230 '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
