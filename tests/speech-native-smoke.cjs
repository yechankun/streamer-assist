// The packaged renderer/IPC and the real Windows synthesizer; only the audio
// destination is redirected to WAV so this test never plays desktop audio.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{once}=require('node:events');
const appModule=require('./app-under-test.cjs'),{waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:true,speechVoice:null,shortcut:'CommandOrControl+Alt+Shift+F21'}));
appModule('electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];global.fetch=async()=>{throw Error('External network disabled in native speech fixture');};
let engine,speech,platforms,phase='startup',sequence=0,waveNumber=0;const sent=[],completed=[],waves=[];
const pm=appModule('electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;}};
const sm=appModule('electron/local-speech.cjs');sm.LocalSpeech=class extends sm.LocalSpeech{
 constructor(options){super({...options,spawnProcess:(file,args,opts)=>{
  const index=args.indexOf('-EncodedCommand')+1,script=Buffer.from(args[index],'base64').toString('utf16le'),needle='synth.SetOutputToDefaultAudioDevice();';assert.equal(script.split(needle).length,2);
  const output=path.join(profile,'actual-native-'+(++waveNumber)+'.wav');waves.push(output);
  const copy=[...args];copy[index]=Buffer.from(script.replace(needle,'synth.SetOutputToWaveFile('+JSON.stringify(output)+');'),'utf16le').toString('base64');return spawn(file,copy,opts);
 }});speech=this;}
 write(value){if(value.action==='speak')sent.push({...value,at:performance.now()});super.write(value);}
 complete(owner,id,error){if(this.active?.id===id)completed.push({id,error:!!error,progress:{...this.playbackProgress}});super.complete(owner,id,error);}
};
async function finishWave(){
 const child=speech.child;assert.ok(child);speech.child=null;speech.ready=null;const exit=once(child,'exit');child.stdin.end();await exit;
 const bytes=fs.readFileSync(waves.at(-1));assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WAVE');
 let pcm,rate=0,channels=0,bits=0;for(let at=12;at+8<=bytes.length;){const size=bytes.readUInt32LE(at+4),end=at+8+size;assert.ok(end<=bytes.length);const name=bytes.toString('ascii',at,at+4);if(name==='fmt '){assert.equal(bytes.readUInt16LE(at+8),1);channels=bytes.readUInt16LE(at+10);rate=bytes.readUInt32LE(at+12);bits=bytes.readUInt16LE(at+22);}if(name==='data')pcm=bytes.subarray(at+8,end);at=end+(size%2);}
 assert.ok(pcm?.length>1000);assert.equal(bits,16);let square=0,peak=0;for(let at=0;at+2<=pcm.length;at+=2){const sample=pcm.readInt16LE(at);peak=Math.max(peak,Math.abs(sample));square+=sample*sample;}
 const rms=Math.sqrt(square/(pcm.length/2)),duration=pcm.length/(rate*channels*bits/8);assert.ok(rms>10&&peak>100&&duration>0.2,'real synthesized non-silent PCM');return{bytes:bytes.length,rms:Math.round(rms),peak,seconds:Number(duration.toFixed(2))};
}
const timeout=setTimeout(()=>{console.error('Native speech timeout: '+phase);speech?.close();app.exit(1);},60000);
app.on('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);});
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const reply=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(reply.ok,reply.error);return reply.data;};
 const target={platform:'chzzk',userId:'native-reader',name:'음성 검증 시청자'},ingest=text=>{engine.ingest({...target,id:'native-'+(++sequence),text,timestamp:Date.now()},Date.now());platforms.notify();};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'native speech workspace');await js(()=>window.assist.workspace('open',{id:'raffle'}));
  for(const mode of ['viewer','winner']){
   phase=mode+' actual opening speech';const text=mode==='viewer'?'시청자 창을 열기 전 채팅입니다.':'당첨되기 전 마지막 채팅입니다.';
   engine.audience.startRaffle({title:'Native opening',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});ingest(text);
   const began=performance.now(),initial=sent.length;let draw;
   if(mode==='viewer')await call('viewer-chat-open',target);else{draw=engine.audience.drawRaffle(true,Date.now(),()=>0);await call('state');}
   const selector=mode==='viewer'?'.viewer-chat-dialog':'.raffle-winner-dialog';
   await waitFor(()=>js((s,t)=>document.querySelector(s+'[open] .winner-chat-before p')?.textContent===t,selector,text),'displayed pre-open chat');
   await waitFor(()=>sent.length===initial+1,'native opening command');const latency=sent.at(-1).at-began;assert.ok(latency>=790,'opening keeps its 0.8-second delay');assert.equal(sent.at(-1).text,text);
   await waitFor(()=>completed.some(row=>row.id===sent.at(-1).id),'real opening synthesis completes',15000);assert.equal(completed.at(-1).error,false);assert.ok(completed.at(-1).progress.observed);
   // No new chat has been sent: the first waveform must contain the opening.
   const openingWave=await finishWave();assert.equal(sent.length,initial+1);assert.equal(await js(s=>document.querySelector(s+' .chat-speech-toggle')?.getAttribute('aria-pressed'),selector),'true');
   if(mode==='viewer'){await js(()=>document.querySelector('[aria-label="시청자 채팅 닫기"]').click());await call('raffle-stop');}else await call('raffle-winner-close',{id:draw.id});await settleUI(win);
   console.log('PASS #215 '+JSON.stringify({mode,packaged:app.isPackaged,openingOnly:true,latencyMs:Math.round(latency),...openingWave}));
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).chatSpeechEnabled,true);assert.equal(sent.length,2);assert.equal(completed.length,2);clearTimeout(timeout);speech.close();app.quit();
 }catch(error){clearTimeout(timeout);speech?.close();console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));appModule('electron/main.cjs');
