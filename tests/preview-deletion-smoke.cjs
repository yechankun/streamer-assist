// Real IPC, renderer and encrypted originals; native output is a local fixture.
const {app,dialog,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:true}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F15';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,speech,phase='startup';const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const spoken=[],writes=[],moduleSpeech=require('../electron/local-speech.cjs');moduleSpeech.LocalSpeech=class extends moduleSpeech.LocalSpeech{
  constructor(...args){super(...args);speech=this;}
  worker(){this.child||={stdin:{writable:true,write:line=>{const row=JSON.parse(line);writes.push(row);if(row.action==='speak')spoken.push(row.text);},end(){}},kill(){}};return Promise.resolve({voice:'Fixture Korean',voices:[{name:'Fixture Korean',lang:'ko-KR'}]});}
};
dialog.showMessageBox=async()=>({response:1});
const timeout=setTimeout(()=>{console.error('Preview deletion timeout: '+phase);app.exit(1);},30000);
app.once('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const result=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(result.ok,result.error);return result.data;};
  try{
    await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'main workspace');
    await js(()=>window.assist.workspace('open',{id:'timeline'}));
    const existing=new Set(BrowserWindow.getAllWindows().map(window=>window.id));await js(()=>window.assist.workspace('new-window',{id:'timeline'}));
    await waitFor(()=>BrowserWindow.getAllWindows().some(window=>!existing.has(window.id)),'second workspace');
    const second=BrowserWindow.getAllWindows().find(window=>!existing.has(window.id));second.setOpacity(0);second.webContents.setBackgroundThrottling(false);
    const secondCall=async(a,p={})=>{const result=await second.webContents.executeJavaScript('window.assist.call('+JSON.stringify(a)+','+JSON.stringify(p)+')');assert.ok(result.ok,result.error);return result.data;};
    await waitFor(()=>second.webContents.executeJavaScript('!!document.querySelector(\'[data-workspace-ready="true"]\')'),'second renderer');
    const target={platform:'chzzk',userId:'deleted',name:'Deleted Viewer'},other={platform:'chzzk',userId:'retained',name:'Retained Viewer'},unrecorded={platform:'chzzk',userId:'unrecorded',name:'Unrecorded Viewer'};
    const ingest=(id,text,person=target)=>engine.ingest({...person,id,text,timestamp:Date.now()},Date.now());
    const otherSession=engine.start('other same-day recording',0,Date.now()-1000);ingest('other-source','retained other recording',other);await call('stop',{sessionId:otherSession.id});
    engine.audience.startRaffle({title:'preview deletion',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},Date.now()-2000);
    const session=engine.start('deleted preview source',0,Date.now()-1000);ingest('private-original','deleted original must disappear');
    await call('stop',{sessionId:session.id});
    engine.audience.drawRaffle(true,Date.now(),()=>0);
    ingest('unrecorded-source','retained unrecorded chat',unrecorded);await secondCall('viewer-chat-open',unrecorded);
    await waitFor(()=>spoken.includes('retained unrecorded chat'),'other window opening audio');
    const room=await call('viewer-chat-open',target),deletedOpening=room.lastMessage;
    await waitFor(()=>speech.currentRequest?.owner.channel==='viewer:'+room.id&&!speech.currentRequest.ready,'opening delay');
    const remove=async session=>{
      const calendar=await secondCall('timeline-calendar',{sessionId:session.id}),dates=calendar.days.map(day=>day.date),preview=await secondCall('timeline-calendar',{sessionId:session.id,dates});
      await secondCall('timeline-delete-dates',{sessionId:session.id,dates,token:preview.token});
    };
    phase='delete during opening delay';await remove(session);
    assert.equal(engine.viewerChats.snapshot(win.id).lastMessage,null);assert.equal(engine.audience.winnerChat.lastMessage,null);
    const stale=await js(payload=>window.assist.speech('speak',payload),{channel:'viewer:'+room.id,session:speech.owner.session,text:deletedOpening.text,token:deletedOpening.token});assert.ok(stale.ok);assert.equal(stale.data.skipped,true);
    await waitFor(()=>speech.currentRequest?.ready&&speech.owner?.windowId===win.id,'empty opening finishes preparation');
    assert.ok(!spoken.includes(deletedOpening.text));assert.equal(await js(()=>document.querySelector('.viewer-chat-dialog .winner-chat-before')),null);
    await call('viewer-chat-close',{id:room.id});const reopened=await call('viewer-chat-open',target);assert.equal(reopened.lastMessage,null);
    await call('viewer-chat-close',{id:reopened.id});
    const retained=await call('viewer-chat-open',other);assert.equal(retained.lastMessage.text,'retained other recording');await call('viewer-chat-close',{id:retained.id});
    assert.equal(engine.viewerChats.snapshot(second.id).lastMessage.text,'retained unrecorded chat');
    const newDraw=engine.audience.drawRaffle(true,Date.now(),()=>0);assert.equal(engine.audience.winnerChat.lastMessage,null);
    await js(()=>window.assist.workspace('open',{id:'raffle'}));await call('state');
    await waitFor(()=>js(()=>!!document.querySelector('.raffle-winner-dialog[open]')),'winner after deletion');
    await waitFor(()=>speech.currentRequest?.ready&&speech.owner?.channel==='winner:'+newDraw.id,'new winner opening completes without old text');
    assert.ok(!spoken.includes(deletedOpening.text));
    assert.equal(await js(()=>document.querySelector('.raffle-winner-dialog .winner-chat-before')),null);assert.equal(engine.audience.raffle.latestDraw.winner.userId,target.userId);
    await call('raffle-winner-close',{id:engine.audience.raffle.latestDraw.id});
    console.log('PASS: two real windows purge open/reopened viewer and winner previews before delayed speech, reject a stale speak request, and keep same-day unrelated sources.');
    const active=engine.start('active native queue',0,Date.now()-1000);ingest('native-deleted-opening','native deleted active');
    const nativeDraw=engine.audience.drawRaffle(true,Date.now(),()=>0);await call('state');await waitFor(()=>speech.active?.text==='native deleted active','active native winner original');
    ingest('native-deleted-queued','native deleted queued');await call('state');await waitFor(()=>speech.queue.some(row=>row.text==='native deleted queued'),'queued native original');
    await call('stop',{sessionId:active.id});ingest('native-retained','native retained live');await call('state');
    await waitFor(()=>speech.queue.some(row=>row.text==='native retained live'),'retained message behind deleted audio');const cancelledBefore=writes.filter(row=>row.action==='cancel').length;
    phase='delete active native queue';await remove(active);
    await waitFor(()=>speech.active?.text==='native retained live','retained native audio continues');
    assert.ok(writes.filter(row=>row.action==='cancel').length>cancelledBefore);assert.ok(!spoken.includes('native deleted queued'));
    assert.equal(engine.audience.winnerChat.lastMessage,null);assert.deepEqual(engine.audience.winnerChat.messages.map(row=>row.text),['native retained live']);
    assert.equal(speech.owner.windowId,win.id);assert.ok(writes.every(row=>!row.source));await call('raffle-winner-close',{id:nativeDraw.id});
    console.log('PASS: deletion cancels active/queued native originals while keeping current unrecorded audio and the enabled reader.');
    await secondCall('viewer-chat-close',{id:engine.viewerChats.snapshot(second.id).id});
    await js(()=>{
      window.__browserAudio=[];window.__browserCancels=0;
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
      const synth=new EventTarget();Object.assign(synth,{getVoices:()=>[{voiceURI:'fixture-browser',name:'Fixture Browser',lang:'ko-KR',localService:true}],speak:prompt=>{window.__browserAudio.push(prompt.text);window.__browserPrompt=prompt;},cancel:()=>{window.__browserCancels++;window.__browserPrompt?.onerror?.({error:'canceled'});}});
      Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synth});
    });
    const selected=await js(()=>window.assist.speech('select',{channel:'fixture-selection',choice:{backend:'browser',voice:'fixture-browser',lang:'ko-KR',local:true}}));assert.ok(selected.ok);
    const browser=engine.start('active browser queue',0,Date.now()-1000);ingest('browser-deleted-opening','browser deleted active');
    const browserRoom=await call('viewer-chat-open',target);await waitFor(()=>js(()=>window.__browserAudio.includes('browser deleted active')),'active browser original');
    ingest('browser-deleted-queued','browser deleted queued');await call('state');await waitFor(()=>speech.queue.some(row=>row.text==='browser deleted queued'),'queued browser original');
    await call('stop',{sessionId:browser.id});ingest('browser-retained','browser retained live');await call('state');
    await waitFor(()=>speech.queue.some(row=>row.text==='browser retained live'),'retained browser queue');const browserCancels=await js(()=>window.__browserCancels);
    phase='delete active browser queue';await remove(browser);await waitFor(()=>js(()=>window.__browserAudio.includes('browser retained live')),'retained browser audio continues');
    assert.ok(await js(count=>window.__browserCancels>count,browserCancels));assert.equal(await js(()=>window.__browserAudio.includes('browser deleted queued')),false);
    assert.equal(speech.owner.windowId,win.id);assert.equal(speech.active.text,'browser retained live');assert.deepEqual(engine.viewerChats.snapshot(win.id).messages.map(row=>row.text),['browser retained live']);
    await call('viewer-chat-close',{id:browserRoom.id});second.destroy();
    console.log('PASS: the actual renderer cancels deleted browser audio, ignores its late completion and continues retained speech without muting.');
    clearTimeout(timeout);app.quit();
  }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
});});
require('../electron/main.cjs');
