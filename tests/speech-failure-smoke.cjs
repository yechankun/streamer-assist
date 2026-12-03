const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const {waitFor,settleUI}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:true,speechVoice:null}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F21';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,speech,platforms,main,phase='startup',nativeFails=true,failPreferences=false,holdNative=false;
const nativeSpoken=[],children=[];
const originalRename=fs.renameSync;fs.renameSync=(from,to)=>{if(failPreferences&&to===path.join(profile,'preferences.json'))throw Error('Simulated preference replacement failure');return originalRename(from,to);};
const platformsModule=require('../electron/platforms.cjs');platformsModule.Platforms=class extends platformsModule.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;}};
const speechModule=require('../electron/local-speech.cjs');speechModule.LocalSpeech=class extends speechModule.LocalSpeech{
  constructor(options){super({...options,spawnProcess:()=>{
    const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new EventEmitter();child.stdin.writable=true;
    child.stdin.write=line=>{const row=JSON.parse(line);if(row.action==='speak'){nativeSpoken.push(row.text);if(!holdNative)queueMicrotask(()=>child.stdout.write(JSON.stringify({event:'done',id:row.id})+'\n'));}return true;};
    child.stdin.end=()=>{};child.kill=()=>{child.stdin.writable=false;queueMicrotask(()=>child.emit('exit',0));};children.push(child);
    queueMicrotask(()=>nativeFails?child.emit('error',Error('Simulated Windows voice initialization failure')):child.stdout.write(JSON.stringify({event:'ready',voice:'Mock Windows',voices:[{name:'Mock Windows',lang:'ko-KR'}]})+'\n'));return child;
  }});speech=this;}
};
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
const call=async(win,action,payload={})=>{const reply=await js(win,(a,p)=>window.assist.call(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
const select=async(win,choice)=>{const reply=await js(win,p=>window.assist.speech('select',p),{channel:'test-selection',choice});assert.ok(reply.ok,reply.error);};
const click=async(win,selector)=>{await waitFor(()=>js(win,s=>!!document.querySelector(s)&&!document.querySelector(s).disabled,selector),selector);await js(win,s=>document.querySelector(s).click(),selector);await settleUI(win);};
const logs=win=>js(win,()=>window.__speechLog);
async function ready(win){await waitFor(()=>js(win,()=>!!document.querySelector('[data-workspace-ready="true"]')),'window workspace');await waitFor(()=>win.isVisible(),'visible window');}
async function mockBrowser(win){await js(win,()=>{
  window.__speechLog=[];window.__speechCancels=0;window.__speechVoices=[
    {voiceURI:'local-ko',name:'Local Korean',lang:'ko-KR',localService:true},{voiceURI:'online-ko',name:'Online Korean',lang:'ko-KR',localService:false}];
  class Utterance{constructor(text){this.text=text;}}
  const synth=new EventTarget();Object.assign(synth,{getVoices:()=>window.__speechVoices,speak:prompt=>{window.__speechLog.push({text:prompt.text,voice:prompt.voice.voiceURI});window.__currentSpeech=prompt;if(!window.__holdSpeech)queueMicrotask(()=>prompt.onend?.());},cancel:()=>{window.__speechCancels++;}});
  Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:Utterance});Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synth});
});}
const target=name=>({platform:'chzzk',userId:name,name});let sequence=0;
function ingest(name,text){engine.ingest({...target(name),id:'failure-'+(++sequence),text,timestamp:Date.now()},Date.now());platforms.notify();}
const speaker='.viewer-chat-dialog .chat-speech-toggle';
const close=win=>click(win,'[aria-label="시청자 채팅 닫기"]');
const timeout=setTimeout(()=>{console.error('Speech failure timeout: '+phase);app.exit(1);},60000);
process.on('uncaughtException',error=>{console.error(phase+': '+error.stack);app.exit(1);});
app.on('browser-window-created',(_event,win)=>{
  if(main)return;main=win;
  win.webContents.once('did-finish-load',async()=>{
    try{
      await ready(main);await mockBrowser(main);await js(main,()=>window.assist.workspace('open',{id:'timeline'}));
      const selected=process.env.STREAMER_ASSIST_SPEECH_CASE;
      if(!selected||selected==='131'){
        phase='automatic selection falls back to an available local browser voice after real worker initialization failure';
        ingest('fallback','브라우저 기기 내 음성으로 읽습니다');const opened=performance.now();await call(main,'viewer-chat-open',target('fallback'));
        try{await waitFor(async()=>(await logs(main)).some(row=>row.text==='브라우저 기기 내 음성으로 읽습니다'),'local browser fallback opening');}
        catch(error){console.log('Automatic fallback observation: '+JSON.stringify({browser:await logs(main),native:nativeSpoken,owner:speech.owner?.windowId??null}));throw error;}
        assert.equal((await logs(main)).at(-1).voice,'local-ko');assert.ok(performance.now()-opened>=790);assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).speechVoice,null,'fallback does not change the saved automatic choice');
        await waitFor(()=>js(main,()=>!document.querySelector('.viewer-chat-dialog .chat-speech-error')),'successful fallback clears the native error');
        ingest('fallback','대체 음성의 실시간 채팅');await waitFor(async()=>(await logs(main)).at(-1)?.text==='대체 음성의 실시간 채팅','fallback live chat');assert.equal((await logs(main)).at(-1).voice,'local-ko');await close(main);
        console.log('PASS #131: actual worker startup failure falls back to a local browser voice, preserving automatic selection and opening delay.');
      }
      if(!selected||selected==='526'){
        phase='online consent can be revoked and saved without any local Windows or browser voice';
        await call(main,'chat-speech-set',{enabled:false});await select(main,{backend:'browser',voice:'online-ko',lang:'ko-KR',local:false});
        await js(main,()=>{window.__speechVoices=window.__speechVoices.filter(voice=>!voice.localService);window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));});
        ingest('consent','온라인으로 보내면 안 되는 채팅');await call(main,'viewer-chat-open',target('consent'));await click(main,'.viewer-chat-dialog .chat-voice-settings');
        await waitFor(()=>js(main,()=>document.querySelector('.speech-voice-dialog')?.dataset.loading==='false'),'failed Windows inventory settled');
        await waitFor(()=>js(main,()=>document.querySelector('.speech-online-notice input')?.checked),'saved online consent');await click(main,'.speech-online-notice input');
        const canSave=await js(main,()=>!document.querySelector('.speech-voice-dialog .primary').disabled);console.log('Consent opt-out observation: '+JSON.stringify({canSave,automaticSelectable:!await js(main,()=>document.querySelector('input[aria-label="자동 선택 · 한국어 우선"]').disabled)}));
        assert.equal(canSave,true,'online consent withdrawal must remain saveable when no local voice is installed');await click(main,'.speech-voice-dialog .primary');
        assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).speechVoice,null);const count=(await logs(main)).length;await click(main,speaker);
        await waitFor(()=>js(main,()=>!!document.querySelector('.viewer-chat-dialog .chat-speech-error')),'no local voice available error');await waitFor(()=>js(main,s=>document.querySelector(s)?.getAttribute('aria-busy')==='false',speaker),'automatic attempt settled');
        assert.equal((await logs(main)).length,count,'automatic fallback must not silently send text to the only remaining online voice');await call(main,'chat-speech-set',{enabled:false});await close(main);
        await js(main,()=>{window.__speechVoices.push({voiceURI:'local-ko',name:'Local Korean',lang:'ko-KR',localService:true});window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));});
        console.log('PASS #526: consent withdrawal saves without local voices; automatic selection never falls back to an unapproved online voice.');
      }
      if(!selected||selected==='354'){
        phase='failed mute persistence keeps the active reader, queue and saved preference in both windows';
        await select(main,{backend:'browser',voice:'local-ko',lang:'ko-KR',local:true});await call(main,'chat-speech-set',{enabled:true});
        const prior=new Set(BrowserWindow.getAllWindows().map(win=>win.id));await js(main,()=>window.assist.workspace('new-window',{id:'timeline'}));await waitFor(()=>BrowserWindow.getAllWindows().some(win=>!prior.has(win.id)),'second window');
        const second=BrowserWindow.getAllWindows().find(win=>!prior.has(win.id));await ready(second);await mockBrowser(second);await js(second,()=>{window.__holdSpeech=true;});await js(main,()=>{window.__holdSpeech=true;});
        ingest('previous','다른 창의 대기 중 읽기');await call(second,'viewer-chat-open',target('previous'));await waitFor(()=>speech.active&&speech.owner?.windowId===second.id,'earlier reader');
        ingest('current','현재 창의 읽기');await call(main,'viewer-chat-open',target('current'));await waitFor(()=>speech.active&&speech.owner?.windowId===main.id,'current reader');ingest('current','현재 창의 대기 채팅');await call(main,'state');await waitFor(()=>speech.queue.length===1,'current queued speech');
        const active=speech.active.id,cancels=await js(main,()=>window.__speechCancels);failPreferences=true;await click(main,speaker);
        await waitFor(()=>js(main,()=>!!document.querySelector('.viewer-chat-dialog .chat-speech-error')),'save failure surfaced');failPreferences=false;
        console.log('Failed mute observation: '+JSON.stringify({expected:main.id,actual:speech.owner?.windowId??null,sameAudio:speech.active?.id===active,queued:speech.queue.length,pressed:await js(main,s=>document.querySelector(s).getAttribute('aria-pressed'),speaker)}));
        assert.equal(speech.owner?.windowId,main.id);assert.equal(speech.active?.id,active);assert.equal(speech.queue.length,1);assert.equal(await js(main,()=>window.__speechCancels),cancels);assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).chatSpeechEnabled,true);
        assert.equal(await js(main,s=>document.querySelector(s).getAttribute('aria-pressed'),speaker),'true');await click(main,speaker);
        await waitFor(()=>!speech.owner&&speech.suspended.length===0,'successful mute stops all readers');assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'preferences.json'),'utf8')).chatSpeechEnabled,false);await close(main);await close(second);
        console.log('PASS #354: failed mute leaves the same active audio/queue and enabled UI; successful retry mutes both windows.');
      }
      if(!selected||selected==='500'){
        phase='an exited native speech worker preserves the unfinished opening and queued chat for explicit retry';
        nativeFails=false;holdNative=true;await select(main,{backend:'native',voice:'Mock Windows',lang:'ko-KR',local:true});await call(main,'chat-speech-set',{enabled:true});
        ingest('worker-exit','종료 전에 읽던 채팅');const room=await call(main,'viewer-chat-open',target('worker-exit'));await waitFor(()=>speech.active?.text==='종료 전에 읽던 채팅','held native opening');
        ingest('worker-exit','종료 전에 대기하던 첫 채팅');ingest('worker-exit','종료 전에 대기하던 둘째 채팅');await call(main,'state');await waitFor(()=>speech.queue.length===2,'native queue before exit');
        const offset=nativeSpoken.length-1;children.at(-1).emit('exit',1);await waitFor(()=>js(main,()=>!!document.querySelector('.viewer-chat-dialog .chat-speech-error')),'worker failure shown');holdNative=false;
        const retryUi=await js(main,()=>!!document.querySelector('[aria-label="채팅 음성 다시 시도"]'));
        if(retryUi)await click(main,'[aria-label="채팅 음성 다시 시도"]');
        else{const reply=await js(main,p=>window.assist.speech('start',p),{channel:'viewer:'+room.id,session:'worker-retry',choice:{backend:'native',voice:'Mock Windows',lang:'ko-KR',local:true}});assert.ok(reply.ok,reply.error);}
        await waitFor(()=>nativeSpoken.length>=offset+2&&!speech.active&&!speech.queue.length,'retry speech settled');await settleUI(main);
        const spoken=nativeSpoken.slice(offset);console.log('Worker restart observation: '+JSON.stringify({retryUi,spoken}));
        assert.deepEqual(spoken,['종료 전에 읽던 채팅','종료 전에 읽던 채팅','종료 전에 대기하던 첫 채팅','종료 전에 대기하던 둘째 채팅'],'explicit retry must restore unfinished audio followed by both queued messages exactly once');assert.equal(retryUi,true,'failed playback offers a visible retry action');
        await close(main);console.log('PASS #500: the retry action restores unfinished native audio and its pending messages once, in order.');
      }
      fs.renameSync=originalRename;clearTimeout(timeout);console.log('PASS: speech initialization and persistence failure recovery.');app.quit();
    }catch(error){fs.renameSync=originalRename;clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
  });
});
require('../electron/main.cjs');
