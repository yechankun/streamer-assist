// Interrupt real draws with clean application restarts, then dismiss durably.
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0';assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup';const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const proof=path.join(profile,'pending-draw-proof.json'),timeout=setTimeout(()=>{console.error('Raffle recovery timeout: '+phase);app.exit(1);},25000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 async function begin(recorded){
  const now=Date.now();engine.audience.startRaffle({title:recorded?'recorded pending result':'unrecorded pending result',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:true},now-20);
  if(recorded)engine.start('recorded source',0,now-10);
  engine.ingest({platform:'chzzk',userId:recorded?'recorded':'unrecorded',name:'Recovery winner',id:recorded?'recorded-entry':'unrecorded-entry',text:recorded?'기록한 당첨자 채팅':'기록하지 않은 당첨자 채팅',timestamp:now},now);
  if(recorded)await call('stop',{sessionId:engine.current.id});
  const draw=await call('raffle-draw');await waitFor(()=>js(()=>document.querySelector('.raffle-stage')?.dataset.drawState==='drawing'),'actual running reel');assert.ok(draw.endsAt>Date.now());const saved=new(require('../electron/record-store.cjs').RecordStore)(profile,safeStorage).load();assert.equal(saved.audience.raffle.pendingDrawId,draw.id);assert.equal(saved.audience.raffle.latestDraw.id,draw.id);engine.ingest({platform:'chzzk',userId:draw.winner.userId,name:'Recovery winner',id:'after-draw',text:'추첨이 시작된 뒤의 새 채팅',timestamp:Date.now()},Date.now());fs.writeFileSync(proof,JSON.stringify({id:draw.id,key:draw.winner.key,endsAt:draw.endsAt}));console.log('PASS: quitting during the real '+(recorded?'recorded':'unrecorded')+' draw, after its result is checkpointed.');
 }
 async function resumed(){
  const saved=JSON.parse(fs.readFileSync(proof,'utf8')),draw=engine.audience.raffle.latestDraw;assert.equal(draw.id,saved.id);assert.equal(draw.winner.key,saved.key);assert.equal(draw.endsAt,saved.endsAt);assert.equal(engine.audience.eligible().length,0);
  await waitFor(()=>js(()=>!!document.querySelector('.raffle-winner-dialog[open]')),'same interrupted draw is presented after restart',5000);
  assert.equal(await js(()=>document.querySelector('.raffle-winner-dialog .winner-chat-before p')?.textContent),stage==='1'?'기록하지 않은 당첨자 채팅':'기록한 당첨자 채팅');assert.equal(engine.audience.raffle.draws.length,1);console.log('PASS #401: restart presents the original '+(stage==='1'?'unrecorded':'recorded')+' winner and opening; no redraw or silent exclusion.');
  await call('raffle-winner-close',{id:draw.id});assert.equal(engine.audience.winnerChat,null);
 }
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.showInactive();await js(()=>window.assist.workspace('open',{id:'raffle'}));
  if(stage==='0'){await begin(false);}
  else if(stage==='1'){phase='unrecorded draw after restart';await resumed();await begin(true);}
  else if(stage==='2'){phase='recorded draw after restart';await resumed();}
  else{phase='durable dismissal';assert.equal(engine.audience.winnerChat,null);assert.equal(engine.audience.raffle.draws.length,1);assert.equal(await js(()=>!!document.querySelector('.raffle-winner-dialog[open]')),false);console.log('PASS: a dismissed winner stays dismissed after another real restart, while its draw and exclusion remain.');}
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
