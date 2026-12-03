const {app,BrowserWindow,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});
const first={backend:'browser',voice:'first-ko',lang:'ko-KR',local:true},latest={...first,voice:'latest-ko'};
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:true,speechVoice:first}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F21';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,speech,platforms,main,second,nativeGate,selectionGate,selectionHeld=false,phase='startup';
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,callback)=>handle(channel,channel!=='assist:speech'?callback:async(event,action,payload)=>{
  const reply=await callback(event,action,payload);
  if(selectionGate&&second&&event.sender===second.webContents&&action==='selection'){
    selectionHeld=true;const gate=selectionGate;await gate.promise;
  }
  return reply;
});
const platformsModule=require('../electron/platforms.cjs');platformsModule.Platforms=class extends platformsModule.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;}};
const speechModule=require('../electron/local-speech.cjs');speechModule.LocalSpeech=class extends speechModule.LocalSpeech{
  constructor(...args){super(...args);speech=this;}
  worker(){return nativeGate?nativeGate.promise:Promise.resolve({voice:'Mock Windows',voices:[{name:'Mock Windows',lang:'ko-KR'}]});}
};
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
const call=async(win,action,payload={})=>{const reply=await js(win,(a,p)=>window.assist.call(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
const select=async(win,choice)=>{const reply=await js(win,p=>window.assist.speech('select',p),{channel:'test-selection',choice});assert.ok(reply.ok,reply.error);};
const click=async(win,selector)=>{await waitFor(()=>js(win,s=>!!document.querySelector(s)&&!document.querySelector(s).disabled,selector),selector);await js(win,s=>document.querySelector(s).click(),selector);await settleUI(win);};
const logs=win=>js(win,()=>window.__speechLog);
async function ready(win){await waitFor(()=>js(win,()=>!!document.querySelector('[data-workspace-ready="true"]')),'window workspace');await waitFor(()=>win.isVisible(),'visible window');}
async function mockBrowser(win){await js(win,()=>{
  window.__speechLog=[];window.__speechCancels=0;
  class Utterance{constructor(text){this.text=text;}}
  window.__speechVoices=[{voiceURI:'first-ko',name:'First Korean',lang:'ko-KR',localService:true},{voiceURI:'latest-ko',name:'Latest Korean',lang:'ko-KR',localService:true}];
  const synth=new EventTarget();Object.assign(synth,{getVoices:()=>window.__speechVoices,
    speak:prompt=>{window.__speechLog.push({text:prompt.text,voice:prompt.voice.voiceURI});window.__currentSpeech=prompt;if(!window.__holdSpeech)queueMicrotask(()=>prompt.onend?.());},
    cancel:()=>{window.__speechCancels++;}});
  Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:Utterance});
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synth});
});}
const target=name=>({platform:'chzzk',userId:name,name});let sequence=0;
function ingest(name,text){engine.ingest({...target(name),id:'windows-'+(++sequence),text,timestamp:Date.now()},Date.now());platforms.notify();}
const speaker='.viewer-chat-dialog .chat-speech-toggle';
const close=win=>click(win,'[aria-label="시청자 채팅 닫기"]');
const timeout=setTimeout(()=>{console.error('Window speech timeout: '+phase);app.exit(1);},65000);
process.on('uncaughtException',error=>{console.error(phase+': '+error.stack);app.exit(1);});
app.on('browser-window-created',(_event,win)=>{
  if(main)return;main=win;
  win.webContents.once('did-finish-load',async()=>{
    try{
      await ready(main);await mockBrowser(main);await js(main,()=>window.assist.workspace('open',{id:'timeline'}));
      const prior=new Set(BrowserWindow.getAllWindows().map(win=>win.id));await js(main,()=>window.assist.workspace('new-window',{id:'timeline'}));
      await waitFor(()=>BrowserWindow.getAllWindows().some(win=>!prior.has(win.id)),'second window');second=BrowserWindow.getAllWindows().find(win=>!prior.has(win.id));await ready(second);await mockBrowser(second);
      const selected=process.env.STREAMER_ASSIST_SPEECH_CASE;
      if(!selected||selected==='309'){
        phase='applying the unchanged voice does not stop another window preview';
        ingest('a','main opening');await call(main,'viewer-chat-open',target('a'));await click(main,'.viewer-chat-dialog .chat-voice-settings');
        ingest('b','second opening');await call(second,'viewer-chat-open',target('b'));await click(second,'.viewer-chat-dialog .chat-voice-settings');
        await js(second,()=>{window.__holdSpeech=true;});await click(second,'[aria-label="First Korean 미리듣기"]');
        await waitFor(()=>speech.active&&speech.owner?.windowId===second.id&&speech.preview,'held preview');
        const active=speech.active.id,cancels=await js(second,()=>window.__speechCancels);
        await click(main,'.speech-voice-dialog .primary');await settleUI(second);
        console.log('Unchanged-save observation: '+JSON.stringify({samePreview:speech.active?.id===active,owner:speech.owner?.windowId??null,cancels:(await js(second,()=>window.__speechCancels))-cancels}));
        assert.equal(speech.active?.id,active,'saving the same voice must preserve a preview in the other window');assert.equal(await js(second,()=>window.__speechCancels),cancels);
        await click(second,'[aria-label="First Korean 미리듣기 중지"]');await js(second,()=>{window.__holdSpeech=false;});await click(second,'[aria-label="음성 설정 닫기"]');await close(main);await close(second);
        console.log('PASS #309: unchanged voice application preserves the other window preview and audio request.');
      }
      if(!selected||selected==='294'){
        phase='a saved replacement voice takes over a pending old Windows voice in an already open chat';
        await select(second,{backend:'native',voice:'Mock Windows',lang:'ko-KR',local:true});nativeGate=Promise.withResolvers();
        ingest('pending','새 목소리로 읽을 직전 채팅');await call(main,'viewer-chat-open',target('pending'));
        await waitFor(()=>speech.owner?.windowId===main.id&&!speech.currentRequest.ready,'old native voice inventory pending');
        await select(second,latest);nativeGate.resolve({voice:'Mock Windows',voices:[{name:'Mock Windows',lang:'ko-KR'}]});nativeGate=null;
        try{await waitFor(async()=>(await logs(main)).some(row=>row.text==='새 목소리로 읽을 직전 채팅'&&row.voice==='latest-ko'),'latest saved voice reads the pending opening');}
        catch(error){console.log('Pending-selection observation: '+JSON.stringify({owner:speech.owner?.windowId??null,choice:speech.choice,requests:await logs(main)}));throw error;}
        ingest('pending','새 목소리의 실시간 채팅');await waitFor(async()=>(await logs(main)).at(-1)?.text==='새 목소리의 실시간 채팅','latest voice live message');
        assert.equal((await logs(main)).at(-1).voice,'latest-ko');assert.equal((await logs(main)).filter(row=>row.text==='새 목소리로 읽을 직전 채팅').length,1);
        await select(second,first);await waitFor(()=>speech.currentRequest?.ready&&speech.owner?.windowId===main.id&&speech.choice.voice==='first-ko','active reader changes voice too');
        ingest('pending','기존 대화의 변경된 목소리');await waitFor(async()=>(await logs(main)).at(-1)?.text==='기존 대화의 변경된 목소리','existing chat after active voice change');assert.equal((await logs(main)).at(-1).voice,'first-ko');
        assert.equal((await logs(main)).filter(row=>row.text==='새 목소리로 읽을 직전 채팅').length,1,'changing an active voice does not replay the opening');await close(main);
        phase='a browser voice selection waiting before IPC is replaced by the new saved voice';
        await js(main,()=>{window.__speechVoices=window.__speechVoices.filter(voice=>voice.voiceURI!=='first-ko');});
        ingest('browser-pending','브라우저 목록 대기 중 바꾼 목소리');await call(main,'viewer-chat-open',target('browser-pending'));
        await waitFor(()=>js(main,s=>document.querySelector(s)?.getAttribute('aria-busy')==='true',speaker),'old browser voice discovery pending');assert.equal(speech.owner,null);
        await select(second,latest);await waitFor(async()=>(await logs(main)).some(row=>row.text==='브라우저 목록 대기 중 바꾼 목소리'&&row.voice==='latest-ko'),'latest browser voice supersedes local discovery');
        assert.equal((await logs(main)).filter(row=>row.text==='브라우저 목록 대기 중 바꾼 목소리').length,1);await close(main);
        await js(main,()=>{window.__speechVoices.push({voiceURI:'first-ko',name:'First Korean',lang:'ko-KR',localService:true});window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));});
        console.log('PASS #294: pending Windows/browser inventory and an active reader use the latest saved voice without replaying successful openings.');
      }
      if(!selected||selected==='383'){
        phase='enabling the main room does not activate a background room after its delayed selection reply';
        await select(main,first);await call(main,'chat-speech-set',{enabled:false});
        ingest('foreground','main muted opening');ingest('background','background muted opening');await call(main,'viewer-chat-open',target('foreground'));await call(second,'viewer-chat-open',target('background'));
        selectionHeld=false;selectionGate=Promise.withResolvers();await click(main,speaker);
        await waitFor(()=>selectionHeld,'background selection request delayed');await waitFor(()=>speech.owner?.windowId===main.id&&speech.currentRequest.ready,'main room enabled');
        selectionGate.resolve();selectionGate=null;await waitFor(()=>js(second,s=>document.querySelector(s)?.getAttribute('aria-busy')==='false',speaker),'late background request settled');await settleUI(second);
        console.log('Enable-focus observation: '+JSON.stringify({expected:main.id,actual:speech.owner?.windowId??null}));assert.equal(speech.owner?.windowId,main.id,'the late background room must not steal the explicitly enabled main room');
        ingest('foreground','선택한 시청자의 현재 채팅');ingest('background','뒤에 있는 시청자의 현재 채팅');await call(main,'state');await call(second,'state');
        await waitFor(async()=>(await logs(main)).at(-1)?.text==='선택한 시청자의 현재 채팅','foreground reader');assert.ok(!(await logs(second)).some(row=>row.text==='뒤에 있는 시청자의 현재 채팅'));
        await click(second,speaker);await waitFor(()=>speech.owner?.windowId===second.id&&speech.currentRequest.ready,'explicitly choosing the other room is allowed');
        await click(second,'.viewer-chat-dialog .chat-voice-settings');await call(main,'chat-speech-set',{enabled:false});
        await js(second,()=>{window.__holdSpeech=true;});await click(second,'[aria-label="First Korean 미리듣기"]');await waitFor(()=>speech.preview&&speech.active,'background preview while global automatic reading is off');
        await click(main,speaker);
        try{await waitFor(()=>speech.owner?.windowId===main.id&&speech.currentRequest.ready&&!speech.preview,'explicit enable takes priority over another window preview');}
        catch(error){console.log('Explicit-enable preview observation: '+JSON.stringify({expected:main.id,actual:speech.owner?.windowId??null,preview:speech.preview}));throw error;}
        await js(second,()=>{window.__holdSpeech=false;});await click(second,'[aria-label="음성 설정 닫기"]');await close(second);await close(main);
        console.log('PASS #383: late automatic starts cannot override the enable action; explicit room selection still transfers speech.');
      }
      if(!selected||selected==='228'){
        phase='a second view of the same winner does not interrupt the active opening or queue';
        await select(main,first);await call(main,'chat-speech-set',{enabled:true});
        await js(main,()=>window.assist.workspace('open',{id:'raffle'}));
        engine.audience.startRaffle({title:'Shared winner',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});
        ingest('winner','한 번만 끝까지 읽을 당첨자 채팅');await js(main,()=>{window.__holdSpeech=true;});const draw=engine.audience.drawRaffle(true,Date.now(),()=>0);await call(main,'state');
        await waitFor(()=>speech.active?.text==='한 번만 끝까지 읽을 당첨자 채팅','held winner opening');const active=speech.active.id,cancels=await js(main,()=>window.__speechCancels);
        ingest('winner','첫 창에서 읽을 새 채팅');await call(main,'state');await waitFor(()=>speech.queue.some(row=>row.text==='첫 창에서 읽을 새 채팅'),'winner queued live chat');
        await js(second,()=>window.assist.workspace('open',{id:'raffle'}));await waitFor(()=>js(second,()=>!!document.querySelector('.raffle-winner-dialog[open]')),'same winner in second window');
        await waitFor(()=>js(second,()=>document.querySelector('.raffle-winner-dialog .chat-speech-toggle')?.getAttribute('aria-busy')==='false'),'second winner automatic request settled');await settleUI(main);
        console.log('Shared-winner observation: '+JSON.stringify({sameAudio:speech.active?.id===active,queue:speech.queue.length,cancels:(await js(main,()=>window.__speechCancels))-cancels}));
        assert.equal(speech.active?.id,active,'opening a second view must leave the original winner utterance running');assert.equal(speech.queue.length,1);assert.equal(await js(main,()=>window.__speechCancels),cancels);
        await js(main,()=>{window.__holdSpeech=false;window.__currentSpeech.onend?.();});await waitFor(async()=>(await logs(main)).at(-1)?.text==='첫 창에서 읽을 새 채팅','original queue completes');await waitFor(()=>!speech.active,'original speech complete');
        await js(main,()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>speech.owner?.windowId===second.id&&speech.currentRequest.ready,'the remaining same-winner view resumes');await settleUI(second);
        assert.equal((await logs(second)).filter(row=>['한 번만 끝까지 읽을 당첨자 채팅','첫 창에서 읽을 새 채팅'].includes(row.text)).length,0,'a resumed shared view does not repeat the prior opening or live messages');
        ingest('winner','둘째 창에서 읽을 다음 채팅');await call(second,'state');await waitFor(async()=>(await logs(second)).at(-1)?.text==='둘째 창에서 읽을 다음 채팅','resumed shared winner reads future chat');await call(second,'raffle-winner-close',{id:draw.id});
        console.log('PASS #228: a duplicate winner view preserves active/queued audio, then resumes without replay after the first view leaves.');
      }
      clearTimeout(timeout);console.log('PASS: two-window speech selection, focus and shared winner lifecycle.');app.quit();
    }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
  });
});
require('../electron/main.cjs');
