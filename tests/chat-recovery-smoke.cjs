// Real IPC, ingress dispatch and an encrypted-profile restart. Speech is mocked.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs'),{participantKey}=require('../electron/chat-analysis.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:true}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F14';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
dialog.showMessageBox=async()=>({response:1});
let platforms,speech,phase='startup';const stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0',proof=path.join(profile,'chat-recovery-proof.json');
const platformModule=require('../electron/platforms.cjs');platformModule.Platforms=class extends platformModule.Platforms{constructor(...args){super(...args);platforms=this;}};
const spoken=[],speechModule=require('../electron/local-speech.cjs');speechModule.LocalSpeech=class extends speechModule.LocalSpeech{
  constructor(...args){super(...args);speech=this;}
  worker(){this.child||={stdin:{writable:true,write:line=>{const row=JSON.parse(line),owner=this.owner;if(row.action==='speak'){spoken.push(row.text);queueMicrotask(()=>this.complete(owner,row.id));}},end(){}},kill(){}};return Promise.resolve({voice:'Fixture Korean',voices:[{name:'Fixture Korean',lang:'ko-KR'}]});}
};
const timeout=setTimeout(()=>{console.error('Chat recovery timeout: '+phase);app.exit(1);},35000);
const target=(userId,name=userId)=>({platform:'chzzk',userId,name});
app.once('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const result=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(result.ok,result.error);return result.data;};
  try{
    const engine=platforms.engine;await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'renderer');
    if(stage==='0'){
      const base=Date.now(),raffle=engine.audience.startRaffle({title:'archive opening',platforms:['chzzk'],entryMode:'keyword',keyword:'!join',subscribersOnly:false,excludeWinners:false},base-400000),session=engine.start('encrypted chat source',0,base-390000);
      for(const [userId,subscriber,offset]of [['recorded-a',true,370000],['recorded-c',false,369000],['recorded-d',false,368000],['recorded-e',false,367000]])engine.ingest({...target(userId,'Same name'),subscriber,id:userId+'-original',text:'!join '+userId+' opening',timestamp:base-offset},base-offset);
      await call('stop',{sessionId:session.id});engine.audience.configureRaffle({id:raffle.id,changes:{subscribersOnly:true}});
      await js(()=>window.assist.workspace('open',{id:'timeline'}));
      const person=target('late-viewer'),openingAt=Date.now()-1500;engine.ingest({...person,id:'viewer-opening',text:'viewer opening',timestamp:openingAt},openingAt);
      const queue=platforms.ingress,schedule=queue.schedule;queue.schedule=()=>{};
      const beforeOpen=Date.now()-20;queue.push({...person,id:'viewer-queued',text:'viewer late queued',timestamp:beforeOpen-20},beforeOpen);
      const room=await call('viewer-chat-open',person);await waitFor(()=>speech.currentRequest?.owner.channel==='viewer:'+room.id&&!speech.currentRequest.ready,'viewer initial delay');
      queue.schedule=schedule;await queue.drain();queue.push({...person,id:'viewer-network',text:'viewer late network',timestamp:room.openedAt-10},Date.now());await queue.drain();await call('state');
      await waitFor(()=>spoken.includes('viewer late network'),'late viewer messages read');
      assert.deepEqual(spoken.filter(text=>text.startsWith('viewer ')),['viewer opening','viewer late queued','viewer late network']);
      assert.deepEqual(engine.viewerChats.snapshot(win.id).messages.map(row=>row.text),['viewer late queued','viewer late network']);assert.ok(engine.viewerChats.snapshot(win.id).messages.every(row=>row.timestamp<room.openedAt));
      await call('viewer-chat-close',{id:room.id});console.log('PASS: real pre-opening ingress receipts and delayed network chat appear and read once during the opening delay.');
      await js(()=>window.assist.workspace('open',{id:'raffle'}));const draw=await call('raffle-draw',{reducedMotion:true});assert.equal(draw.winner.userId,'recorded-a');
      await waitFor(()=>speech.currentRequest?.owner.channel==='winner:'+draw.id&&!speech.currentRequest.ready,'winner initial delay');
      queue.push({...target('recorded-a','Same name'),subscriber:true,id:'winner-network',text:'winner late network',timestamp:draw.startedAt-10},Date.now());await queue.drain();await call('state');
      await waitFor(()=>spoken.includes('winner late network'),'late winner message read');assert.equal(spoken.filter(text=>text==='winner late network').length,1);
      assert.equal(await js(()=>document.querySelector('.raffle-winner-dialog .winner-chat-current p')?.textContent),'winner late network');
      fs.writeFileSync(proof,JSON.stringify({id:session.id}));console.log('PASS: a fresh message sent before the real draw but received afterwards stays visible and reads once without changing the result.');
    }else{
      phase='restored opening';assert.equal(engine.audience.lastChats.size,1);assert.equal(engine.audience.lastChats.get('chzzk:recorded-a').text,'winner late network');assert.equal(engine.viewerChats.recent.size,0);
      const latest=await call('viewer-chat-open',target('recorded-a','Same name'));assert.equal(latest.lastMessage.text,'winner late network');await waitFor(()=>spoken.includes('winner late network'),'the newer unrecorded opening takes precedence');await call('viewer-chat-close',{id:latest.id});
      await call('raffle-configure',{id:engine.audience.raffle.id,changes:{subscribersOnly:false,excludeWinners:true}});
      await js(()=>window.assist.workspace('open',{id:'raffle'}));const draw=await call('raffle-draw',{reducedMotion:true});assert.ok(['recorded-c','recorded-d','recorded-e'].includes(draw.winner.userId));const expected='!join '+draw.winner.userId+' opening';
      assert.equal(engine.audience.winnerChat.lastMessage?.text,expected);await waitFor(()=>spoken.includes(expected),'restored winner opening read');await call('raffle-winner-close',{id:draw.id});
      const room=await call('viewer-chat-open',{platform:'chzzk',participantKey:participantKey(engine.identitySalt,'chzzk',draw.winner.userId),name:'Same name'});assert.equal(room.lastMessage?.text,expected);
      await waitFor(()=>spoken.filter(text=>text===expected).length===2,'restored history-key viewer opening read');await call('viewer-chat-close',{id:room.id});
      console.log('PASS: actual restart restores the exact participant opening from encrypted live originals for both roster and winner, with delayed speech.');
    }
    clearTimeout(timeout);app.quit();
  }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
});});
require('../electron/main.cjs');
