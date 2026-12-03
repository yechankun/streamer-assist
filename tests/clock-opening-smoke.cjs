// Actual platform ingress, durable participation, IPC, renderer and round clock.
// Only clock sampling and fixture receipt timestamps are injected; OS time is untouched.
const {app}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,platforms;const modulePlatforms=require('../electron/platforms.cjs');modulePlatforms.Platforms=class extends modulePlatforms.Platforms{constructor(...args){super(...args);engine=this.engine;platforms=this;this.status.chzzk='연결됨';}pollConfiguration(targets){assert.deepEqual(targets,['chzzk']);return{mode:'chat',platforms:['chzzk']};}};
const timeout=setTimeout(()=>{console.error('Clock opening timeout');app.exit(1);},20000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const reply=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(reply.ok,reply.error);return reply.data;};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  if(process.env.STREAMER_ASSIST_WORKSPACE_RESTART==='receipt'){
   const {RoundClocks}=require('../electron/round-clocks.cjs');
   for(const kind of ['poll','raffle','donation']){
    const opened=Date.now();let sampleWall=opened,mono=0;const clock=new RoundClocks(null,{wall:()=>sampleWall,mono:()=>mono});engine.roundClocks=clock;engine.audience.roundClocks=clock;
    const config={title:'Receipt boundary',question:'Receipt boundary',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:false,entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:1};
    const round=kind==='poll'?engine.createPoll(config.question,config.options,'chat',config.platforms,'!',1,opened):kind==='raffle'?engine.audience.startRaffle(config,opened):engine.audience.startDonation(config,opened);
    const count=()=>kind==='raffle'?engine.audience.getRaffleParticipants({id:round.id}).total:round.counts[0];
    const send=async(label,receivedAt,timestamp)=>{sampleWall=receivedAt+1;mono=receivedAt-opened+0.1;const realNow=Date.now;try{Date.now=()=>receivedAt;platforms.receive({platform:'chzzk',id:kind+'-'+label,userId:kind+'-'+label,name:kind+' '+label,text:'!1',timestamp,...(kind==='donation'?{kind:'donation',currency:'KRW',amountMicros:1000000}:{})});}finally{Date.now=realNow;}await platforms.drain();};
    await send('before',opened,opened-1);assert.equal(count(),0);await send('opening',opened,opened);console.log('Actual receipt boundary '+kind+': '+JSON.stringify({opened,receipt:clock.at(round,opened),count:count()}));assert.equal(count(),1,'opening-millisecond receipt must survive actual ingress and durable participation');await send('last',opened+999,opened+999);assert.equal(count(),2);await send('late',opened+1000,opened+999);assert.equal(count(),2,'at-deadline delivery must not enter the round');if(kind==='poll')engine.endPoll();else if(kind==='raffle')engine.audience.stopRaffle();else engine.audience.stopDonation();
   }
  }else for(const fraction of [-0.9,-0.1,0.1,0.9]){
   await call('poll-start',{question:'Opening millisecond '+fraction,options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});const poll=engine.poll,clock=engine.roundClocks,entry=clock.entries.get(poll.id);clock.reference=entry.time-entry.mono+clock.referenceMono+fraction;
   platforms.receive({platform:'chzzk',id:'before-'+poll.id,userId:'before',name:'Before',text:'!1',timestamp:poll.openedAt-1});await platforms.drain();assert.equal(poll.counts[0],0,'pre-opening original must stay excluded');
   platforms.receive({platform:'chzzk',id:'opening-'+poll.id,userId:'opening',name:'At opening',text:'!1',timestamp:poll.openedAt});await platforms.drain();assert.equal(poll.counts[0],1,'opening-millisecond original must count');console.log('PASS #591 native offset '+fraction+': pre-opening 0, opening 1 through actual platform ingress.');
   await call('poll-stop');
  }
  await call('state');await js(()=>window.assist.workspace('open',{id:'poll'}));await settleUI(win);await assertLayout(win,'opening-clock');fs.writeFileSync(path.join(__dirname,'../release/bug-fix-opening-clock.png'),(await win.webContents.capturePage()).toPNG());clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error(error.stack);app.exit(1);}
}));require('../electron/main.cjs');
