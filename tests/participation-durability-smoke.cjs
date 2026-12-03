// Crash after a small ordinary batch was delivered to the real renderer, then
// check real encrypted archives/metadata in a second Electron process.
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs'),{RecordStore}=require('../electron/record-store.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
const [mode,step]=(process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'recorded-0').split('-');
assert.ok(['recorded','standalone','checkpoint','burst'].includes(mode));
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let platforms,engine,phase='startup';const pm=require('../electron/platforms.cjs');
pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;this.status.chzzk='연결됨';}pollConfiguration(){return{mode:'chat',platforms:['chzzk']};}};
const proofFile=path.join(profile,'durability-proof.json'),timeout=setTimeout(()=>{console.error('Participation durability timeout '+mode+': '+phase);app.exit(1);},25000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const counts=()=>({poll:engine.poll.counts,donation:engine.audience.donationPoll.counts,participants:engine.audience.candidates.size});
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  if(step==='0'){
   phase='ordinary small batches';if(mode!=='standalone')await call('start',{title:'Small batch durability'});
   await call('poll-start',{question:'Number',options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});
   await call('raffle-start',{title:'Raffle',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});
   await call('donation-start',{question:'Donation',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:true,timerSeconds:null});
   if(mode==='burst'){
    phase='real encrypted 6000-message burst';const started=performance.now();let last=started,maxGap=0;
    const ticker=setInterval(()=>{const now=performance.now();maxGap=Math.max(maxGap,now-last);last=now;},10);
    try{
     for(let i=0;i<3000;i++)for(const kind of ['chat','donation'])platforms.receive({platform:'chzzk',kind,userId:kind+'-'+i,name:'Viewer '+i,id:kind+'-'+i,text:'!'+(i%2+1),timestamp:Date.now(),...(kind==='donation'?{currency:'KRW',amountMicros:1000000}:{})});
     const requested=performance.now();await call('state');const ipc=performance.now()-requested;await platforms.drain();
     assert.deepEqual(counts(),{poll:[1500,1500],donation:[1500,1500],participants:3000});
     const raw=await platforms.ingress.store.refreshCounts(engine.current);assert.equal(raw.chats,3000);assert.equal(raw.donations,3000);
     const saved=new RecordStore(profile,safeStorage).load();assert.deepEqual(saved.poll.counts,[1500,1500]);assert.equal(saved.audience.raffle.candidates.length,3000);
     console.log('PASS #207 burst: 6000 inputs, exact 1500/1500 in each poll, 3000 entrants and 6000 durable originals in '+Math.round(performance.now()-started)+'ms; state IPC '+Math.round(ipc)+'ms; maximum main-loop tick gap '+Math.round(maxGap)+'ms.');
    }finally{clearInterval(ticker);}
    clearTimeout(timeout);app.quit();return;
   }
   const send=(suffix,option)=>{for(const kind of ['chat','donation'])platforms.receive({platform:'chzzk',kind,userId:kind+'-'+suffix,name:kind+' '+suffix,id:kind+'-'+suffix,text:'!'+option,timestamp:Date.now(),...(kind==='donation'?{currency:'KRW',amountMicros:1000000}:{})});};
   send('a',1);await platforms.drain();
   await call('poll-results-visibility',{kind:'poll',id:engine.poll.id,hidden:false});
   await js(()=>{window.__durabilityState=null;window.assist.subscribe(state=>window.__durabilityState={poll:state.poll?.counts,donation:state.audience.donationPoll?.counts,participants:state.audience.raffle?.candidateCount});});
   if(mode==='checkpoint')platforms.ingress.commit=()=>{throw Error('fixture checkpoint temporarily locked');};
   send('b',2);
   await waitFor(()=>engine.poll.counts[1]===1&&engine.audience.donationPoll.counts[1]===1,'second input batch');
   if(engine.current){const raw=await platforms.ingress.store.refreshCounts(engine.current);assert.equal(raw.chats,2);assert.equal(raw.donations,2);}
   await call('state');await waitFor(()=>js(()=>window.__durabilityState?.participants===2),'delivered renderer snapshot');
   assert.deepEqual(await js(()=>window.__durabilityState),{poll:[1,1],donation:[1,1],participants:2});
   if(mode==='checkpoint')await waitFor(()=>!!platforms.ingress.error,'checkpoint failure after durable receipt');
   assert.ok(platforms.ingress.bytes<platforms.ingress.maxMemoryBytes,'does not depend on memory-pressure spilling');
   fs.writeFileSync(proofFile,JSON.stringify({ids:engine.roundTools().map(row=>row.id),sessionId:engine.current?.id??null}));
   console.log('PASS #207 '+mode+' phase 0: displayed 1/1, donation 1/1 and two entrants'+(engine.current?' with all four originals on disk':' without a recording')+'; interrupted without quit cleanup.');
   clearTimeout(timeout);app.exit(0);return;
  }
  phase='real restart recovery';const proof=JSON.parse(fs.readFileSync(proofFile,'utf8'));await platforms.drain();
  assert.deepEqual(engine.roundTools().map(row=>row.id),proof.ids);assert.ok(engine.roundTools().every(row=>row.active));
  const actual=counts();console.log('Restored '+mode+': '+JSON.stringify(actual));assert.deepEqual(actual,{poll:[1,1],donation:[1,1],participants:2});
  if(proof.sessionId){const raw=await platforms.ingress.store.refreshCounts(engine.current);assert.equal(raw.chats,2);assert.equal(raw.donations,2);}else assert.equal(engine.current,null);
  const saved=new RecordStore(profile,safeStorage).load();assert.deepEqual(saved.poll.counts,[1,1]);assert.deepEqual(saved.audience.donationPoll.counts,[1,1]);assert.equal(saved.audience.raffle.candidates.length,2);
  if(fs.existsSync(platforms.ingress.spoolDirectory))assert.deepEqual(await platforms.ingress.rpc('list'),[]);
  console.log('PASS #207 '+mode+' phase 1: same live rounds and displayed counts survive forced exit, with no duplicate votes or originals.');clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL #207 '+mode+' '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
