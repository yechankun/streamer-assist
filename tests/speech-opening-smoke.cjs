const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});
const choice={backend:'browser',voice:'opening-online',lang:'ko-KR',local:false};
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:true,speechVoice:choice}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F21';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,speech,platforms,main,phase='startup';
const platformsModule=require('../electron/platforms.cjs');platformsModule.Platforms=class extends platformsModule.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;}};
const speechModule=require('../electron/local-speech.cjs');speechModule.LocalSpeech=class extends speechModule.LocalSpeech{
  constructor(...args){super(...args);speech=this;}
  worker(){return Promise.resolve({voice:'Mock Windows',voices:[{name:'Mock Windows',lang:'ko-KR'}]});}
};
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
const call=async(win,action,payload={})=>{const reply=await js(win,(a,p)=>window.assist.call(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
const click=async(win,selector)=>{await waitFor(()=>js(win,s=>!!document.querySelector(s)&&!document.querySelector(s).disabled,selector),selector);await js(win,s=>document.querySelector(s).click(),selector);await settleUI(win);};
const logs=win=>js(win,()=>window.__speechLog);
async function ready(win){await waitFor(()=>js(win,()=>!!document.querySelector('[data-workspace-ready="true"]')),'window workspace');await waitFor(()=>win.isVisible(),'visible window');}
async function mockBrowser(win){await js(win,()=>{
  window.__speechLog=[];window.__speechCancels=0;
  class Utterance{constructor(text){this.text=text;}}
  const synth=new EventTarget();Object.assign(synth,{getVoices:()=>[{voiceURI:'opening-online',name:'Online Korean',lang:'ko-KR',localService:false}],
    speak:prompt=>{window.__speechLog.push(prompt.text);window.__currentSpeech=prompt;queueMicrotask(()=>{if(window.__failNextSpeech){window.__failNextSpeech=false;prompt.onerror?.();}else if(!window.__holdSpeech)prompt.onend?.();});},
    cancel:()=>{window.__speechCancels++;}});
  Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:Utterance});
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synth});
});}
const target=name=>({platform:'chzzk',userId:name,name});
let sequence=0;
function ingest(name,text){engine.ingest({...target(name),id:'opening-'+(++sequence),text,timestamp:Date.now()},Date.now());platforms.notify();}
const speaker='.viewer-chat-dialog .chat-speech-toggle';
const close=win=>click(win,'[aria-label="시청자 채팅 닫기"]');
const timeout=setTimeout(()=>{console.error('Opening speech timeout: '+phase);app.exit(1);},60000);
process.on('uncaughtException',error=>{console.error(phase+': '+error.message);app.exit(1);});
app.on('browser-window-created',(_event,win)=>{
  if(main)return;main=win;
  win.webContents.once('did-finish-load',async()=>{
    try{
      await ready(main);await mockBrowser(main);await js(main,()=>window.assist.workspace('open',{id:'raffle'}));
      const selected=process.env.STREAMER_ASSIST_SPEECH_CASE;
      if(!selected||selected==='369'){
        phase='a room opened muted never sends its pre-open chat to an online voice on first enable';
        await call(main,'chat-speech-set',{enabled:false});ingest('muted','켜기 전 직전 채팅');await call(main,'viewer-chat-open',target('muted'));
        await waitFor(()=>js(main,s=>document.querySelector(s)?.getAttribute('aria-pressed')==='false',speaker),'muted dialog');
        ingest('muted','음소거 중 새 채팅');await call(main,'state');
        await waitFor(()=>js(main,()=>document.querySelector('.viewer-chat-dialog')?.textContent.includes('음소거 중 새 채팅')),'muted message visible');
        await click(main,speaker);await waitFor(()=>js(main,s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true',speaker),'enabled reader');await settleUI(main);
        console.log('Measured muted-open voice requests: '+JSON.stringify(await logs(main)));
        assert.deepEqual(await logs(main),[],'enabling a muted-open conversation must not send its previous or muted messages to the online voice');
        ingest('muted','켜진 후 새 채팅');await waitFor(async()=>(await logs(main)).at(-1)==='켜진 후 새 채팅','new message after enable');
        assert.equal((await logs(main)).filter(text=>text==='켜진 후 새 채팅').length,1);await close(main);
        console.log('PASS #369: muted-open and muted-period bodies stay out of the online voice; future chat reads once.');
      }
      if(!selected||selected==='229'){
        phase='a failed opening browser utterance can be retried after toggling the speaker off and on';
        await call(main,'chat-speech-set',{enabled:true});ingest('retry','실패한 직전 채팅 재시도');
        await js(main,()=>{window.__failNextSpeech=true;});const opened=performance.now();await call(main,'viewer-chat-open',target('retry'));
        await waitFor(()=>js(main,()=>document.querySelector('.chat-speech-error')?.textContent.includes('재생하지 못했습니다')),'browser error surfaced');
        assert.ok(performance.now()-opened>=790,'saved automatic reading waits 0.8 seconds before trying the opening chat');
        await click(main,speaker);await waitFor(()=>JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).chatSpeechEnabled===false,'saved mute after failure');
        await click(main,speaker);await waitFor(()=>js(main,s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true',speaker),'retry reader ready');await settleUI(main);
        const attempts=(await logs(main)).filter(text=>text==='실패한 직전 채팅 재시도').length;
        console.log('Measured opening playback attempts after error and retry: '+attempts);
        assert.equal(attempts,2,'the failed opening body must be attempted once again on explicit retry');
        await call(main,'chat-speech-set',{enabled:false});await call(main,'chat-speech-set',{enabled:true});
        await waitFor(()=>speech.currentRequest?.ready&&speech.owner?.windowId===main.id,'reader after a later toggle');
        assert.equal((await logs(main)).filter(text=>text==='실패한 직전 채팅 재시도').length,2,'successful retry is not replayed by subsequent toggles');
        ingest('retry','재시도 후 실시간 채팅');await waitFor(async()=>(await logs(main)).at(-1)==='재시도 후 실시간 채팅','retry reads future messages');await close(main);
        console.log('PASS #229: failed opening retries once; a successful opening is not duplicated by later toggles.');
      }
      if(!selected||selected==='260'){
        phase='opening voice settings before the first read preserves displayed unread messages';
        await call(main,'chat-speech-set',{enabled:true});ingest('settings-before-read','설정 전 직전 채팅');await call(main,'viewer-chat-open',target('settings-before-read'));
        await waitFor(()=>speech.currentRequest?.owner.windowId===main.id&&!speech.currentRequest.ready,'initial delay before settings');
        ingest('settings-before-read','첫 읽기 전에 보인 실시간 채팅');await call(main,'state');
        await waitFor(()=>js(main,()=>document.querySelector('.viewer-chat-dialog')?.textContent.includes('첫 읽기 전에 보인 실시간 채팅')),'new message visible before settings');
        await click(main,'.viewer-chat-dialog .chat-voice-settings');await waitFor(()=>js(main,()=>!!document.querySelector('.speech-voice-dialog')),'settings opened');
        await click(main,'[aria-label="음성 설정 닫기"]');
        await waitFor(()=>speech.currentRequest?.ready&&speech.owner?.windowId===main.id,'reader ready after settings close');await settleUI(main);
        const sent=(await logs(main)).filter(text=>['설정 전 직전 채팅','첫 읽기 전에 보인 실시간 채팅'].includes(text));
        console.log('Measured unread chat after initial settings visit: '+JSON.stringify(sent));
        assert.deepEqual(sent,['설정 전 직전 채팅','첫 읽기 전에 보인 실시간 채팅'],'visiting settings must preserve both unplayed opening and displayed unread live chat');
        await close(main);console.log('PASS #260: a settings visit during the first delay preserves opening and displayed new chat once.');
      }
      const winnerSpeaker='.raffle-winner-dialog .chat-speech-toggle';
      const drawWinner=async(name,text)=>{
        engine.audience.startRaffle({title:'Opening speech',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});
        ingest(name,text);const draw=engine.audience.drawRaffle(true,Date.now(),()=>0);await call(main,'state');
        await waitFor(()=>js(main,()=>!!document.querySelector('.raffle-winner-dialog[open]')),'winner dialog');return draw;
      };
      if(!selected||selected==='369'){
        phase='muted-open winner keeps its pre-draw chat out of the online voice';
        await call(main,'chat-speech-set',{enabled:false});const draw=await drawWinner('muted-winner','켜기 전 당첨자 채팅');
        await click(main,winnerSpeaker);await waitFor(()=>js(main,s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true',winnerSpeaker),'winner reader enabled');await settleUI(main);
        assert.ok(!(await logs(main)).includes('켜기 전 당첨자 채팅'),'a winner opened muted must not transmit its pre-draw body on later enable');
        ingest('muted-winner','켜진 후 당첨자 채팅');await waitFor(async()=>(await logs(main)).at(-1)==='켜진 후 당첨자 채팅','future winner chat');
        await call(main,'raffle-winner-close',{id:draw.id});console.log('PASS #369 winner: only future chat reads after enabling a muted-open winner.');
      }
      if(!selected||selected==='229'){
        phase='failed winner opening retries after explicit speaker toggle';
        await call(main,'chat-speech-set',{enabled:true});await js(main,()=>{window.__failNextSpeech=true;});
        const draw=await drawWinner('retry-winner','실패한 당첨자 채팅 재시도');
        await waitFor(()=>js(main,()=>document.querySelector('.raffle-winner-dialog .chat-speech-error')?.textContent.includes('재생하지 못했습니다')),'winner browser error');
        await click(main,winnerSpeaker);await waitFor(()=>JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).chatSpeechEnabled===false,'winner saved mute');
        await click(main,winnerSpeaker);await waitFor(()=>js(main,s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true',winnerSpeaker),'winner reader retried');await settleUI(main);
        assert.equal((await logs(main)).filter(text=>text==='실패한 당첨자 채팅 재시도').length,2,'the failed pre-draw body is retried exactly once');
        await call(main,'chat-speech-set',{enabled:false});await call(main,'chat-speech-set',{enabled:true});
        await waitFor(()=>speech.currentRequest?.ready&&speech.owner?.channel==='winner:'+draw.id,'successful winner read is not replayed');
        assert.equal((await logs(main)).filter(text=>text==='실패한 당첨자 채팅 재시도').length,2);await call(main,'raffle-winner-close',{id:draw.id});
        console.log('PASS #229 winner: failed opening retries once and successful reads stay consumed.');
      }
      clearTimeout(timeout);console.log('PASS: opening speech lifecycle through the actual renderer and IPC with mocked online speech.');app.quit();
    }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
  });
});
require('../electron/main.cjs');
