// Real winner/viewer dialogs and shared speech queue; playback is a silent browser fixture.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['99','100','129'].includes(stage));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
const choice={backend:'browser',voice:'continuity-ko',lang:'ko-KR',local:true};
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:stage==='129',speechVoice:choice}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,platforms,speech,phase='startup',sequence=0;
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;}};
const sm=require('../electron/local-speech.cjs');sm.LocalSpeech=class extends sm.LocalSpeech{constructor(...args){super(...args);speech=this;}worker(){return Promise.resolve({voice:'Fixture Windows',voices:[]});}};
const timeout=setTimeout(()=>{console.error('Chat continuity timeout '+phase);app.exit(1);},50000);
app.once('browser-window-created',(_,win)=>{
 win.setOpacity(0);win.setContentSize(1280,850);win.webContents.setBackgroundThrottling(false);
 win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
  const click=async selector=>{await waitFor(()=>js(s=>!!document.querySelector(s)&&!document.querySelector(s).disabled,selector),selector);await js(s=>document.querySelector(s).click(),selector);await settleUI(win);};
  const target={platform:'chzzk',userId:'fixture',name:'Fixture Viewer'};
  const send=text=>engine.ingest({...target,id:'continuity-'+(++sequence),text,timestamp:Date.now()});
  const winner=async enabled=>{await js(()=>window.assist.workspace('open',{id:'raffle'}));await call('raffle-character-set',{enabled});engine.audience.startRaffle({title:'Fixture draw',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});send('Opening winner');const draw=engine.audience.drawRaffle(true,Date.now(),()=>0);await call('state');await waitFor(()=>js(()=>!!document.querySelector('.raffle-winner-dialog[open]')),'winner');return draw;};
  const geometry=()=>js(()=>{const e=document.querySelector('.raffle-winner-dialog .winner-chat-messages');return{top:e.scrollTop,height:e.scrollHeight,viewport:e.clientHeight,gap:e.scrollHeight-e.scrollTop-e.clientHeight,following:!document.querySelector('.winner-chat-follow')};});
  const toggle=async enabled=>{await click('.winner-character-toggle');await waitFor(()=>js(enabled=>!!document.querySelector('.winner-character-stage')===enabled,enabled),'character toggle');await settleUI(win);};
  try{
   await js(()=>{window.__speechLog=[];window.__speechCurrent=null;window.__reactions=[];class Utterance{constructor(text){this.text=text;}}const synth=new EventTarget();Object.assign(synth,{getVoices:()=>[{voiceURI:'continuity-ko',name:'Continuity Korean',lang:'ko-KR',localService:true}],speak:prompt=>{window.__speechLog.push(prompt.text);window.__speechCurrent=prompt;},cancel:()=>{window.__speechCurrent=null;}});Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:Utterance});Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synth});document.addEventListener('animationstart',event=>{if(event.target.closest?.('.raffle-winner-dialog')&&['character-respond','dialogue-arrive'].includes(event.animationName))window.__reactions.push(event.animationName);},true);});
   phase='case '+stage;
   if(stage==='99'){
    const draw=await winner(false);for(let i=0;i<18;i++)send('Message '+i+' '+('최근 채팅의 위치를 확인하는 문장입니다. '.repeat(8)));await call('state');
    await waitFor(async()=>(await geometry()).gap<2,'tail before toggling');const before=await geometry();await toggle(true);const after=await geometry();console.log('Avatar tail position: '+JSON.stringify({before,after}));assert.ok(after.gap<2,'enabling the avatar must retain the latest message');
    await js(()=>{const e=document.querySelector('.raffle-winner-dialog .winner-chat-messages');e.scrollTop=e.scrollHeight/2;e.dispatchEvent(new Event('scroll'));});await settleUI(win);await toggle(false);assert.ok((await geometry()).gap>100,'manual reading must not jump to the bottom');await toggle(true);assert.ok((await geometry()).gap>100);
    await click('.winner-chat-follow');assert.ok((await geometry()).gap<2);await call('raffle-winner-close',{id:draw.id});
    console.log('PASS #99: avatar layout changes retain the tail for a following reader and keep a manual reader above it until they explicitly follow again.');
   }else if(stage==='100'){
    const draw=await winner(true);send('A fresh reaction');await call('state');await waitFor(()=>js(()=>window.__reactions.includes('character-respond')),'fresh character reaction');await new Promise(resolve=>setTimeout(resolve,750));
    await toggle(false);await js(()=>{window.__reactions=[];});await toggle(true);await new Promise(resolve=>setTimeout(resolve,100));const repeated=await js(()=>window.__reactions);console.log('Reactions after showing old chat: '+JSON.stringify(repeated));assert.deepEqual(repeated,[],'old chat must not replay either the character or bubble reaction');
    await toggle(false);send('Already displayed while the avatar was off');await call('state');await new Promise(resolve=>setTimeout(resolve,250));await js(()=>{window.__reactions=[];});await toggle(true);await new Promise(resolve=>setTimeout(resolve,100));assert.deepEqual(await js(()=>window.__reactions),[]);
    send('A genuinely new visible reaction');await call('state');await waitFor(()=>js(()=>window.__reactions.includes('character-respond')&&window.__reactions.includes('dialogue-arrive')),'both fresh reactions');assert.equal((await js(()=>window.__reactions)).filter(name=>name==='character-respond').length,1);await call('raffle-winner-close',{id:draw.id});
    console.log('PASS #100: showing the avatar does not replay old or off-mode chat reactions; the next new visible message reacts exactly once.');
   }else{
    const finish=async()=>{await js(()=>{const current=window.__speechCurrent;window.__speechCurrent=null;current?.onend?.();});};
    for(const kind of ['viewer','winner']){
     phase='six-message speech burst '+kind;let draw,room;
     if(kind==='winner')draw=await winner(false);else{send('Opening viewer');room=await call('viewer-chat-open',target);}
     await waitFor(()=>js(()=>window.__speechLog.length>0),'opening read');await finish();await waitFor(()=>!speech.active&&!speech.queue.length,'idle shared queue');await js(()=>{window.__speechLog=[];});
     const expected=Array.from({length:6},(_,i)=>kind+' burst '+i);for(const text of expected)send(text);platforms.notify();await call('state');await waitFor(()=>js(()=>window.__speechLog.length===1),'first burst read');
     await waitFor(()=>speech.queue.length===5&&speech.queue.at(-1)?.text===expected.at(-1),'six-message batch fully admitted');
     const first=await js(()=>window.__speechLog[0]);console.log('Burst queue: '+JSON.stringify({kind,first,waiting:speech.queue.map(row=>row.text)}));assert.equal(first,expected[0]);assert.equal(speech.queue.length,5);
     for(let i=1;i<6;i++){await finish();await waitFor(()=>js(i=>window.__speechLog.length===i+1,i),'burst continuation '+i);}
     assert.deepEqual(await js(()=>window.__speechLog),expected);await finish();await waitFor(()=>!speech.active&&!speech.queue.length,'burst completed');
     await js(()=>{window.__speechLog=[];});const overflow=Array.from({length:9},(_,i)=>kind+' overload '+i);for(const text of overflow)send(text);platforms.notify();await call('state');await waitFor(()=>speech.queue.length===5&&speech.queue.at(-1)?.text===overflow.at(-1),'bounded overloaded queue');assert.equal(speech.active.text,overflow[0]);assert.deepEqual(speech.queue.map(row=>row.text),overflow.slice(-5));
     if(draw)await call('raffle-winner-close',{id:draw.id});else await call('viewer-chat-close',{id:room.id});await waitFor(()=>!speech.owner,'conversation speech closed');await js(()=>{window.__speechLog=[];});
    }
    console.log('PASS #129: both viewer and winner read all six batched chats in order from an empty queue; overload keeps the first active chat and only five fresh pending chats.');
   }
   clearTimeout(timeout);app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL #'+stage+' '+phase+': '+error.stack);app.exit(1);}
 });
});require('../electron/main.cjs');
