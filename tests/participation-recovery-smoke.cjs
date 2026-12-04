// Exercise real encrypted receipt recovery and app-owned automatic deadlines.
// The ended-recording case represents a saved recovery state, not a recording
// stop racing today's drain-before-stop IPC contract.
const {app,safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);const [mode,step]=stage.split('-');assert.ok(['active','ended','legacy','ack'].includes(mode));
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let platforms,engine,phase='startup',exiting=false;const pm=require('../electron/platforms.cjs');
pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;this.status.chzzk='연결됨';}pollConfiguration(){return{mode:'chat',platforms:['chzzk']};}};
const proof=path.join(profile,'receipt-proof.json'),timeout=setTimeout(()=>{console.error('Participation recovery timeout: '+phase);app.exit(1);},25000);
if(mode==='ack'&&step==='1'){
 const {IngressQueue}=require('../electron/ingress-queue.cjs'),rpc=IngressQueue.prototype.rpc;
 IngressQueue.prototype.rpc=function(action,...args){
  if(action==='remove-many'){
   try{const saved=new(require('../electron/record-store.cjs').RecordStore)(profile,safeStorage).load();assert.deepEqual(saved.poll.counts,[1,1]);assert.deepEqual(saved.audience.donationPoll.counts,[1,1]);assert.equal(saved.audience.raffle.candidates.length,2);for(const name of args[0])assert.ok(fs.existsSync(path.join(this.spoolDirectory,name)));console.log('PASS #208 ack phase 1: applied counts are in the real encrypted checkpoint before receipt removal; interrupted again.');clearTimeout(timeout);exiting=true;app.exit(0);}
   catch(error){console.error('FAIL ack checkpoint before removal: '+error.stack);app.exit(1);}
  }
  return rpc.call(this,action,...args);
 };
}
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 if(exiting)return;
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace ready');
  if(step==='0'){
   phase='durable pre-deadline receipts';await call('start',{title:'Receipt recovery '+mode});
   await call('poll-start',{question:'Receipt number',options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:2});
   await call('raffle-start',{title:'Receipt raffle',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:2});
   await call('donation-start',{question:'Receipt donation',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:true,timerSeconds:2});
   const queue=platforms.ingress;assert.ok(queue);queue.maxMemoryBytes=-1;queue.pause();
   const send=(suffix,option)=>{for(const kind of ['chat','donation'])platforms.receive({platform:'chzzk',kind,userId:kind+'-'+suffix,name:kind+' '+suffix,id:kind+'-'+suffix,text:'!'+option,timestamp:Date.now(),...(kind==='donation'?{currency:'KRW',amountMicros:1000000}:{})});};
   send('a',1);send('b',2);queue.flushSpill();await waitFor(()=>queue.pendingSpills===0,'encrypted first batch');
   const tools=engine.roundTools(),deadlines=tools.map(tool=>tool.endsAt),sessionId=engine.current.id;assert.equal(queue.pending,4);assert.deepEqual(engine.poll.counts,[0,0]);
   await waitFor(()=>Date.now()>Math.max(...deadlines)+100,'real deadlines pass while input is held',5000);
   send('late',2);queue.flushSpill();await waitFor(()=>queue.pendingSpills===0,'encrypted late batch');
   if(mode==='ended'||mode==='legacy')engine.stop(Date.now());
   if(mode==='legacy')for(const name of queue.diskBatches){const rows=await queue.rpc('read-many',[name]);rows.forEach(row=>delete row.options);await queue.rpc('write',name,rows);}
   const records=new(require('../electron/record-store.cjs').RecordStore)(profile,safeStorage);records.save({...engine.checkpoint(),monitorSuppression:[]});
   fs.writeFileSync(proof,JSON.stringify({ids:tools.map(tool=>tool.id),deadlines,sessionId}));
   const rows=await queue.rpc('read-many',queue.diskBatches);assert.equal(rows.length,6);assert.ok(rows.slice(0,4).every(row=>(row.options?.roundTimes?.[tools[0].id]??row.now)<deadlines[0]));
   for(const name of queue.diskBatches)assert.ok(!fs.readFileSync(path.join(queue.spoolDirectory,name)).includes(Buffer.from('"userId":"chat-a"')));
   console.log('PASS #208 '+mode+' phase 0: six encrypted pending receipts, four before the real deadline; interrupted without draining.');
   clearTimeout(timeout);exiting=true;app.exit(0);return;
  }
  phase='restored automatic closure';const saved=JSON.parse(fs.readFileSync(proof,'utf8'));
  await waitFor(()=>engine.roundTools().every(tool=>!tool.active),'recovered automatic closure',12000);await platforms.drain();
  const actual={poll:engine.poll.counts,donation:engine.audience.donationPoll.counts,participants:engine.audience.candidates.size};
  console.log('Recovered '+mode+' counts: '+JSON.stringify(actual));assert.deepEqual(actual,{poll:[1,1],donation:[1,1],participants:2});
  assert.equal(engine.checkpoint().liveChatOpenings.rows.length,0,'recorded openings keep archive provenance instead of entering the unrecorded cache');
  assert.deepEqual(engine.roundTools().map(tool=>tool.id),saved.ids);assert.deepEqual(engine.roundTools().map(tool=>tool.closedAt),saved.deadlines);
  const session=[engine.current,...engine.sessions].find(row=>row?.id===saved.sessionId),counts=await platforms.ingress.store.refreshCounts(session);assert.equal(counts.chats,3);assert.equal(counts.donations,3);
  assert.equal(engine.pollResults.filter(row=>row.id===engine.poll.id).length,1);assert.equal(engine.pollResults.filter(row=>row.id===engine.audience.donationPoll.id).length,1);
  assert.deepEqual(await platforms.ingress.rpc('list'),[]);const records=new(require('../electron/record-store.cjs').RecordStore)(profile,safeStorage);const checkpoint=records.load();assert.deepEqual(checkpoint.poll.counts,[1,1]);assert.deepEqual(checkpoint.audience.donationPoll.counts,[1,1]);
  console.log('PASS #208 '+mode+' phase '+step+': real restart counts only pre-deadline entries, archives once, preserves all six originals and removes acknowledged receipts.');clearTimeout(timeout);app.quit();
 }catch(error){if(exiting)return;clearTimeout(timeout);console.error('FAIL '+mode+' '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
