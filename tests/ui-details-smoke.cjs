// Real UI/IPC with fixture accounts and transports; no external API or audio.
const {app,safeStorage,nativeImage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,selected=process.env.STREAMER_ASSIST_UI_DETAIL_CASE||process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['520','51','56','56-restart','409','241','242','191'].includes(selected));
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
let engine,platforms,auth,monitor,phase='startup';
const profileHeld=Promise.withResolvers(),profileEntered=Promise.withResolvers(),png=nativeImage.createFromBitmap(Buffer.from([96,160,96,255]),{width:1,height:1}).toPNG();
const profileReads=[];
const profileFetch=async url=>{
 profileReads.push(new URL(url).pathname);
 if(url.startsWith('https://api.chzzk.naver.com/')){profileEntered.resolve();await profileHeld.promise;return {ok:true,json:async()=>({code:200,content:{channelId:'a'.repeat(32),channelName:'Fixture CHZZK'}})};}
 if(url==='https://api.twitch.tv/helix/users')return {ok:true,json:async()=>({data:[{id:'fixture-user',display_name:'Fixture Twitch',profile_image_url:'https://static-cdn.jtvnw.net/avatar.png'}]})};
 if(url==='https://id.twitch.tv/oauth2/validate')return {ok:true,json:async()=>({client_id:'fixture-client',user_id:'fixture-user',login:'fixture',scopes:['user:read:chat','user:bot'],expires_in:3600})};
 if(url==='https://static-cdn.jtvnw.net/avatar.png')return new Response(png,{headers:{'Content-Type':'image/png'}});
 throw Error('Unexpected fixture profile request');
};
const am=require('../electron/oauth.cjs');am.AuthManager=class extends am.AuthManager{constructor(options){super(selected==='191'?{...options,fetcher:profileFetch,config:{twitchClientId:'fixture-client'}}:options);auth=this;if(['241','242','191'].includes(selected))this.chzzk={channelId:'a'.repeat(32),name:'Fixture CHZZK'};}monitoringChannels(){return [];}async chatConfig(){return {};}async refreshProfiles(){if(selected==='191')return super.refreshProfiles();}};
if(selected.startsWith('56'))app.whenReady().then(()=>{
 const file=path.join(profile,'accounts.enc');if(fs.existsSync(file))return;
 const vault=new am.CredentialVault(file,safeStorage),consent=require('../electron/youtube-consent.cjs');vault.accounts={youtube:{channelId:'fixture-youtube',name:'Fixture YouTube',accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:Date.now()+3600000,authorizationCheckedAt:Date.now(),profileCheckedAt:Date.now()},youtubeConsent:consent.acceptance({version:consent.version,terms:true,privacy:true,retention:true})};vault.save();
});
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;this.status.chzzk='연결됨';}pollConfiguration(){return {mode:'chat',platforms:['chzzk']};}async connect(){}async ensureConnected(){}};
const bm=require('../electron/broadcast-monitor.cjs');bm.BroadcastMonitor=class extends bm.BroadcastMonitor{constructor(...args){super(...args);monitor=this;}};
let windows;const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(...args){super(...args);windows=this;}};
const timeout=setTimeout(()=>{console.error('UI details timeout: '+phase);app.exit(1);},40000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const web=win.webContents,js=(fn,...args)=>web.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const workspace=async(a,p={})=>{const r=await js((a,p)=>window.assist.workspace(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const open=async id=>{await workspace('open',{id});await waitFor(()=>js(id=>!!document.querySelector('main:not([hidden])[data-workspace-instance="'+id+'"]'),id),'tab '+id);await settleUI(win);};
 const click=async selector=>{await js(s=>{const e=document.querySelector(s);if(!e||e.disabled)throw Error('Missing or disabled '+s);e.focus();e.click();},selector);await settleUI(win);};
 const key=async(key,code,virtual,modifiers=0)=>{await web.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:virtual,modifiers,...(key==='Enter'?{text:'\r'}:{})});await web.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:virtual,modifiers});await settleUI(win);};
 const pointer=async selector=>{const point=await js(s=>{const r=document.querySelector(s).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};},selector);await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...point});await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});await settleUI(win);};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace ready');win.showInactive();web.setBackgroundThrottling(false);web.debugger.attach('1.3');await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  if(selected==='520'){
   for(const kind of ['poll','donation']){
    phase=kind+' hidden closed result settings round trip';await open(kind);const config={question:kind+' hidden result',options:['Alpha','Beta'],platforms:['chzzk'],chatPrefix:'!',timerSeconds:null};await call(kind==='poll'?'poll-start':'donation-start',{...config,...(kind==='poll'?{youtubeMethod:'chat'}:{currency:'KRW',minimumMicros:1000000,plural:true})});
    for(let i=0;i<3;i++)platforms.receive({platform:'chzzk',kind:kind==='poll'?'chat':'donation',userId:kind+i,id:kind+i,text:'!'+(i===2?2:1),timestamp:Date.now(),...(kind==='donation'?{currency:'KRW',amountMicros:1000000}:{})});await platforms.drain();await call(kind==='poll'?'poll-stop':'donation-stop');
    await waitFor(()=>js(()=>!!document.querySelector('main:not([hidden]) .broadcast-poll')),'closed result');await click('main:not([hidden]) .hide-results');
    const assertHidden=async()=>{await waitFor(()=>js(()=>!!document.querySelector('main:not([hidden]) .broadcast-poll.results-hidden')),'hidden result');const facts=await js(()=>{const root=document.querySelector('main:not([hidden]) .broadcast-poll');return{total:root.querySelector('.broadcast-stats strong').textContent,tallies:[...root.querySelectorAll('.broadcast-tally')].map(e=>e.textContent.trim()),ranks:root.querySelectorAll('.poll-rank').length,meters:root.querySelectorAll('[role="meter"]').length,widths:[...root.querySelectorAll('.broadcast-fill')].map(e=>e.style.width)};});assert.equal(facts.total,'비공개');assert.deepEqual(facts.tallies,['—','—']);assert.equal(facts.ranks,0);assert.equal(facts.meters,0);assert.deepEqual(facts.widths,['0%','0%']);};
    await assertHidden();for(let cycle=0;cycle<2;cycle++){await click('main:not([hidden]) [aria-label="투표 설정"]');await waitFor(()=>js(()=>!document.querySelector('main:not([hidden]) .broadcast-poll')),'setup view');await js(()=>{const button=[...document.querySelectorAll('main:not([hidden]) button')].find(e=>e.textContent.includes('현황 보기')||e.textContent.includes('이전 투표 현황'));if(!button)throw Error('Missing return to result');button.click();});await assertHidden();}
    const poll=kind==='poll'?engine.poll:engine.audience.donationPoll;assert.equal(poll.resultsHidden,true);assert.equal(engine.pollResults.find(row=>row.id===poll.id).resultsHidden,true);await click('main:not([hidden]) .hide-results');await waitFor(()=>js(()=>document.querySelector('main:not([hidden]) .broadcast-stats strong')?.textContent!=='비공개'),'explicit reveal');assert.equal(poll.resultsHidden,false);assert.equal(await js(()=>document.querySelectorAll('main:not([hidden]) .poll-rank').length),2);console.log('PASS #520 '+kind+': two setup/result round trips keep counts, ranks, bars and accessibility meters hidden; only explicit reveal exposes them.');
   }
  }else if(selected==='51'){
   phase='add-menu Escape and following Tab';await open('poll');await js(()=>document.querySelector('.workspace-add-tab').focus());await key('Enter','Enter',13);await waitFor(()=>js(()=>!!document.querySelector('.tab-context-menu')),'add menu');await key('Escape','Escape',27);await waitFor(()=>js(()=>!document.querySelector('.tab-context-menu')),'menu closed');const focus=await js(()=>({tag:document.activeElement.tagName,className:document.activeElement.className}));console.log('Add-menu Escape focus: '+JSON.stringify(focus));assert.equal(await js(()=>document.activeElement.matches('.workspace-add-tab')),true);await key('Tab','Tab',9);assert.equal(await js(()=>document.activeElement.matches('.settings-tab')),true);
   await key('Tab','Tab',9,8);assert.equal(await js(()=>document.activeElement.matches('.workspace-add-tab')),true);await key('Enter','Enter',13);await pointer('.settings-tab');assert.equal(await js(()=>!!document.querySelector('.tab-context-menu')),false);assert.equal(await js(()=>document.activeElement.matches('.settings-tab')),true);
   await open('poll');await js(()=>document.querySelector('[data-tab="poll"]').focus());await key('F10','F10',121,8);await waitFor(()=>js(()=>!!document.querySelector('.tab-context-menu')),'tab context menu');await key('Escape','Escape',27);assert.equal(await js(()=>document.activeElement.matches('[data-tab="poll"]')),true);console.log('PASS #51: real Enter/Escape returns focus to add-tab, next Tab reaches settings; pointer dismissal and tab-context Escape keep their own target.');
  }else if(selected==='409'){
   phase='native fullscreen flag and immediate Escape';await open('poll');win.once('enter-full-screen',()=>{console.log('Native fullscreen in event: '+win.isFullScreen());setImmediate(()=>console.log('Native fullscreen after setter: '+win.isFullScreen()));});await click('.fullscreen-toggle');console.log('Fullscreen after button: '+JSON.stringify({native:win.isFullScreen(),label:await js(()=>document.querySelector('.fullscreen-toggle')?.getAttribute('aria-label'))}));assert.equal(win.isFullScreen(),true);await waitFor(()=>js(()=>document.querySelector('.fullscreen-toggle')?.getAttribute('aria-label')==='전체화면 종료'),'fullscreen label without extra state request');await key('Escape','Escape',27);await waitFor(()=>!win.isFullScreen(),'immediate Escape leaves fullscreen');await waitFor(()=>js(()=>document.querySelector('.fullscreen-toggle')?.getAttribute('aria-label')==='전체화면'),'exit label');
   await click('.fullscreen-toggle');await waitFor(()=>js(()=>document.querySelector('.fullscreen-toggle')?.getAttribute('aria-label')==='전체화면 종료'),'fullscreen restored');await js(()=>document.querySelector('.workspace-add-tab').focus());await key('Enter','Enter',13);await waitFor(()=>js(()=>!!document.querySelector('.tab-context-menu')),'fullscreen menu');await key('Escape','Escape',27);assert.equal(win.isFullScreen(),true);assert.equal(await js(()=>document.activeElement.matches('.workspace-add-tab')),true);await key('Escape','Escape',27);await waitFor(()=>!win.isFullScreen(),'unhandled Escape leaves fullscreen');
   const detached=await workspace('new-window',{id:'poll'}),child=windows.windows.get(detached.windowId),childJs=fn=>child.webContents.executeJavaScript('('+fn+')()');await waitFor(()=>childJs(()=>!!document.querySelector('[data-workspace-ready="true"]')),'child ready');child.showInactive();child.webContents.setBackgroundThrottling(false);await childJs(()=>document.querySelector('.fullscreen-toggle').click());await waitFor(()=>childJs(()=>document.querySelector('.fullscreen-toggle')?.getAttribute('aria-label')==='전체화면 종료'),'child fullscreen label');assert.equal(child.isFullScreen(),true);assert.equal(win.isFullScreen(),false);assert.equal(await js(()=>document.querySelector('.fullscreen-toggle').getAttribute('aria-label')),'전체화면');await childJs(()=>document.querySelector('.fullscreen-toggle').click());await waitFor(()=>!child.isFullScreen(),'child leaves fullscreen');await waitFor(()=>childJs(()=>document.querySelector('.fullscreen-toggle')?.getAttribute('aria-label')==='전체화면'),'child exit label');console.log('PASS #409: real fullscreen buttons update main/child state without a read request; immediate Escape exits and a consumed menu Escape preserves fullscreen.');
  }else if(selected==='191'){
   phase='new profile during a pending profile read';await open('poll');await profileEntered.promise;
   const account={userId:'fixture-user',name:'Twitch',clientId:'fixture-client',accessToken:'fixture-access',expiresAt:Date.now()+3600000,authorizationCheckedAt:Date.now(),profileCheckedAt:Date.now()};
   auth.twitchValidation={account,at:Date.now()};auth.saveAccount('twitch',account);await call('state');
   await waitFor(()=>js(()=>document.querySelector('.broadcast-profile-menu .broadcast-avatar.twitch img')?.naturalWidth===64),'automatically loaded Twitch avatar').catch(async error=>{
    console.log('Profile diagnostics: '+JSON.stringify({reads:profileReads,fixtureImageValid:!nativeImage.createFromBuffer(png).isEmpty(),twitchConnected:auth.snapshot().accounts.twitch.connected,avatarBytes:auth.snapshot().accounts.twitch.avatar.length,tasks:[...auth.profileTasks.keys()],rendered:await js(()=>[...document.querySelectorAll('.broadcast-profile-menu .broadcast-avatar.twitch')].map(row=>({image:!!row.querySelector('img'),width:row.querySelector('img')?.naturalWidth,text:row.parentElement.querySelector('strong')?.textContent})))}));throw error;
   });
   assert.ok(auth.profileTasks.has('chzzk'),'CHZZK response remains held');
   await click('.broadcast-profile-trigger');await waitFor(()=>js(()=>document.querySelector('.broadcast-profile-menu')?.matches(':popover-open')),'profile menu');
   const rendered=await js(()=>{const row=[...document.querySelectorAll('.broadcast-profile-menu [role="menuitemradio"]')].find(e=>e.textContent.includes('Fixture Twitch'));return {name:row?.querySelector('strong').textContent,avatar:row?.querySelector('img').src};});
   assert.equal(rendered.name,'Fixture Twitch');assert.equal(rendered.avatar,auth.snapshot().accounts.twitch.avatar);assert.deepEqual(nativeImage.createFromDataURL(rendered.avatar).getSize(),{width:64,height:64});
   profileHeld.resolve();await auth.refreshProfiles();console.log('PASS #191: connecting Twitch during an actual held CHZZK profile request automatically renders its new name and avatar in the open profile menu, without manual refresh.');
  }else if(['241','242'].includes(selected)){
   phase='representative profile broadcast observation';await open('poll');
   const status=()=>js(()=>document.querySelector('.broadcast-profile-trigger small')?.textContent);
   const assertStatus=async expected=>{
    await settleUI(win);const trigger=await status();
    await click('.broadcast-profile-trigger');await waitFor(()=>js(()=>document.querySelector('.broadcast-profile-menu')?.matches(':popover-open')),'profile menu');
    const row=await js(()=>[...document.querySelectorAll('.broadcast-profile-menu [role="menuitemradio"]')].find(e=>e.textContent.includes('Fixture CHZZK'))?.querySelector('small').textContent);
    await js(()=>document.querySelector('.broadcast-profile-menu').hidePopover());console.log('Profile statuses: '+JSON.stringify({expected,trigger,row}));
    assert.ok(trigger?.endsWith(' · '+expected),'trigger: '+trigger);assert.ok(row?.endsWith(' · '+expected),'menu: '+row);
   };
   monitor.active=true;monitor.status.chzzk={platform:'chzzk',live:true};await call('state');await assertStatus('방송 중');
   if(selected==='241'){
    await call('disconnect');assert.equal(monitor.active,false);assert.equal(monitor.status.chzzk.live,true);
    await assertStatus('연결됨');console.log('PASS #241: actual disconnect stops observation without presenting the retained last-live sample as a current broadcast.');
   }else{
    for(const sample of [{live:null,error:'Fixture request failed'},{live:null},{live:false},{live:true}]){
     monitor.status.chzzk={platform:'chzzk',...sample};await call('state');await assertStatus(sample.live===null?'방송 미확인':sample.live?'방송 중':'방송 대기');
    }
    console.log('PASS #242: trigger and menu distinguish lookup failure/unobserved status from confirmed offline, then reflect recovery.');
   }
  }else{
   phase='paused YouTube representative profile';await open('poll');await waitFor(()=>js(()=>document.querySelector('.broadcast-profile-trigger')?.textContent.includes('Fixture YouTube')),'fixture profile');
   if(selected==='56')await call('auth-youtube-pause',{paused:true});assert.equal(auth.vault.accounts.youtube.paused,true);await call('state');await settleUI(win);const status=await js(()=>document.querySelector('.broadcast-profile-trigger small').textContent);console.log('Paused profile status: '+status);assert.match(status,/일시 중지/);
   await click('.broadcast-profile-trigger');await waitFor(()=>js(()=>document.querySelector('.broadcast-profile-menu')?.matches(':popover-open')),'profile menu');const rowStatus=await js(()=>[...document.querySelectorAll('.broadcast-profile-menu [role="menuitemradio"]')].find(e=>e.textContent.includes('Fixture YouTube'))?.querySelector('small').textContent);assert.match(rowStatus,/일시 중지/);await js(()=>document.querySelector('.broadcast-profile-menu').hidePopover());
   monitor.status.youtube={platform:'youtube',live:true};platforms.notify();await settleUI(win);assert.match(await js(()=>document.querySelector('.broadcast-profile-trigger small').textContent),/일시 중지/);
   await call('auth-youtube-pause',{paused:false});await waitFor(()=>js(()=>!document.querySelector('.broadcast-profile-trigger small').textContent.includes('일시 중지')),'resumed profile');await call('auth-youtube-pause',{paused:true});await waitFor(()=>js(()=>document.querySelector('.broadcast-profile-trigger small').textContent.includes('일시 중지')),'paused profile again');console.log('PASS #56 '+selected+': real pause/resume and encrypted restoration keep trigger and picker status accurate, even with cached live status.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+selected+' '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
