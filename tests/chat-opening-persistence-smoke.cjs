// Real restarts and encrypted checkpoints, without a broadcast recording.
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0';assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:true}));
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup';const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const spoken=[],speechModule=require('../electron/local-speech.cjs');speechModule.LocalSpeech=class extends speechModule.LocalSpeech{
 worker(){this.child||={stdin:{writable:true,write:line=>{const row=JSON.parse(line),owner=this.owner;if(row.action==='speak'){spoken.push({text:row.text,at:performance.now()});queueMicrotask(()=>this.complete(owner,row.id));}},end(){}},kill(){}};return Promise.resolve({voice:'Fixture Korean',voices:[{name:'Fixture Korean',lang:'ko-KR'}]});}
};
const {participantKey}=require('../electron/chat-analysis.cjs'),{RecordStore}=require('../electron/record-store.cjs');
const people=[['chzzk','a','6분 전 기록 없이 받은 참여자 A 채팅',true],['chzzk','b','동명 참여자 B의 다른 채팅',false],['youtube','a','같은 ID의 YouTube 채팅',false],['twitch','a','같은 ID의 Twitch 채팅',false]];
const timeout=setTimeout(()=>{console.error('Unrecorded opening timeout: '+phase);app.exit(1);},40000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(action,payload={})=>{const reply=await js((a,p)=>window.assist.call(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
 const click=async selector=>{await js(s=>document.querySelector(s).click(),selector);await settleUI(win);};
 const checkNoRecording=()=>{assert.equal(engine.current,null);assert.equal(engine.sessions.length,0);};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.showInactive();win.webContents.setBackgroundThrottling(false);await js(()=>window.assist.workspace('open',{id:'raffle'}));checkNoRecording();
  if(stage==='0'){
   phase='unrecorded original checkpoint';const now=Date.now();engine.audience.startRaffle({title:'기록 없는 모집',platforms:['chzzk','youtube','twitch'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},now-400000);
   people.forEach(([platform,userId,text,subscriber],index)=>engine.ingest({platform,userId,name:'Same name',text,subscriber,id:'unrecorded-'+index,timestamp:now-360000+index},now-360000+index));
   engine.audience.configureRaffle({id:engine.audience.raffle.id,changes:{subscribersOnly:true}});await call('raffle-stop');assert.equal(engine.audience.lastChats.size,4);checkNoRecording();
   const file=fs.readFileSync(path.join(profile,'records.enc'),'utf8');for(const person of people)assert.ok(!file.includes(person[2]));console.log('PASS: four exact-account openings received with recording off; real encrypted checkpoint and clean quit.');
  }else if(stage==='1'){
   phase='unrecorded opening after real restart';console.log('Unrecorded restored chat count: '+engine.audience.lastChats.size);assert.equal(engine.audience.lastChats.size,4);
   for(const [platform,userId,text]of people){
    const before=spoken.length,started=performance.now(),room=await call('viewer-chat-open',{platform,participantKey:participantKey(engine.identitySalt,platform,userId),name:'Same name'});assert.equal(room.lastMessage?.text,text);await waitFor(()=>js(()=>!!document.querySelector('.viewer-chat-dialog[open]')),'viewer');assert.equal(await js(()=>document.querySelector('.viewer-chat-dialog .winner-chat-before p').textContent),text);
    await waitFor(()=>spoken.length>before,'delayed restored opening');assert.equal(spoken[before].text,text);assert.ok(spoken[before].at-started>=700,'opening retains its 0.8s delay');assert.equal(spoken.length,before+1);await call('viewer-chat-close',{id:room.id});
   }
   await call('draw-animations-set',{enabled:false});const before=spoken.length,started=performance.now(),draw=await call('raffle-draw',{reducedMotion:true});assert.equal(draw.winner.key,'chzzk:a');assert.equal(engine.audience.winnerChat.lastMessage.text,people[0][2]);await waitFor(()=>js(()=>!!document.querySelector('.raffle-winner-dialog[open]')),'winner');assert.equal(await js(()=>document.querySelector('.raffle-winner-dialog .winner-chat-before p').textContent),people[0][2]);await waitFor(()=>spoken.length>before,'delayed restored winner opening');assert.equal(spoken[before].text,people[0][2]);assert.ok(spoken[before].at-started>=700);await call('raffle-winner-close',{id:draw.id});
   engine.ingest({platform:'chzzk',userId:'a',name:'Same name',text:'재실행 후 받은 최신 채팅',subscriber:true,id:'updated-unrecorded',timestamp:Date.now()},Date.now());await call('raffle-stop');checkNoRecording();console.log('PASS #457: actual restart restores every unrecorded participant opening; exact platform/account dialogs and winner read once after the opening delay.');
  }else{
   phase='updated opening and new recruitment';assert.equal(engine.audience.lastChats.get('chzzk:a')?.text,'재실행 후 받은 최신 채팅');const room=await call('viewer-chat-open',{platform:'chzzk',userId:'a',name:'Same name'});assert.equal(room.lastMessage.text,'재실행 후 받은 최신 채팅');await call('viewer-chat-close',{id:room.id});
   engine.audience.startRaffle({title:'새 회차',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false});await call('raffle-stop');assert.equal(engine.audience.lastChats.size,0);const saved=new RecordStore(profile,safeStorage).load();assert.equal(new(require('../electron/engine.cjs').Engine)(saved).audience.lastChats.size,0);assert.ok(!JSON.stringify(saved.liveChatOpenings).includes(people[0][2]));checkNoRecording();console.log('PASS: a second actual restart keeps the newer chat; a new recruitment checkpoint removes the previous round openings.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
