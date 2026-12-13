const {app,BrowserWindow,clipboard}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F21';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,platforms,main,copied='',phase='startup';clipboard.writeText=text=>{copied=text;};
const modulePlatforms=require('../electron/platforms.cjs');modulePlatforms.Platforms=class extends modulePlatforms.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;}};
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
const connections={chzzk:'연결됨',youtube:'연결됨',twitch:'미연결'};
const call=async(win,action,payload={})=>{platforms.status={...connections};platforms.live={chzzk:true,youtube:true,twitch:false};const reply=await js(win,(a,p)=>window.assist.call(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
const open=async(win,id)=>{const reply=await js(win,id=>window.assist.workspace('open',{id}),id);assert.ok(reply.ok,reply.error);await settleUI(win);};
const input=async(win,selector,value)=>{await js(win,(s,v)=>{const e=document.querySelector(s);e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));},selector,value);await settleUI(win);};
// Chromium does not emit native focusout when a hidden window lacks OS focus.
// Deliver the same event to React in that case; keep the real commit assertions.
const blur=async(win,selector)=>{await js(win,s=>{const e=document.querySelector(s);let emitted=false;const observe=()=>{emitted=true;};e.addEventListener('focusout',observe);e.blur();e.removeEventListener('focusout',observe);if(!emitted)e.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));},selector);await settleUI(win);};
const config={title:'참여 안내 점검',platforms:['chzzk','youtube'],entryMode:'any',keyword:'!참여',subscribersOnly:false,excludeWinners:false,timerSeconds:null};
async function raffle(changes={}){if(engine.audience.raffle?.active)engine.audience.stopRaffle();engine.audience.startRaffle({...config,...changes});await call(main,'state');await open(main,'raffle');await waitFor(()=>js(main,()=>!!document.querySelector('main:not([hidden]) .raffle-stage')),'raffle stage');}
const timeout=setTimeout(()=>{console.error('Participation guidance timeout: '+phase);app.exit(1);},60000);process.on('uncaughtException',error=>{console.error(phase+': '+error.stack);app.exit(1);});
app.on('browser-window-created',(_event,win)=>{
  const send=win.webContents.send.bind(win.webContents);win.webContents.send=(channel,...args)=>{if(channel==='assist:state')args[0]={...args[0],auth:{...args[0].auth,accounts:{chzzk:{connected:true,configured:true,name:'치지직 테스트'},youtube:{connected:true,configured:true,name:'YouTube 테스트'}}},connections:{...connections},livePlatforms:{chzzk:true,youtube:true}};return send(channel,...args);};
  if(main)return;main=win;win.webContents.once('did-finish-load',async()=>{
    try{
      await waitFor(()=>js(main,()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');main.setContentSize(1280,850);const selected=process.env.STREAMER_ASSIST_GUIDE_CASE;
      if(!selected||selected==='249'){
        phase='the rendered keyword preserves consecutive spaces and actually admits the viewer';const keyword='!참여  해요';await raffle({entryMode:'keyword',keyword});
        const shown=await js(main,()=>{const e=document.querySelector('.raffle-guidance strong'),node=e.firstChild,start=node.textContent.indexOf('  '),range=document.createRange();range.setStart(node,start+1);range.setEnd(node,start+2);return {text:e.innerText,secondSpaceWidth:range.getBoundingClientRect().width};});
        engine.ingest({platform:'chzzk',userId:'space-viewer',name:'공백 점검',id:'space-entry',text:shown.text,timestamp:Date.now()},Date.now());await call(main,'state');console.log('Rendered keyword observation: '+JSON.stringify({...shown,accepted:engine.audience.candidates.size}));
        assert.equal(shown.text,keyword);assert.ok(shown.secondSpaceWidth>0,'the second space is visible instead of collapsed');assert.equal(engine.audience.candidates.size,1,'typing the visible keyword enters the raffle');await call(main,'raffle-copy');assert.ok(copied.includes(keyword));console.log('PASS #249: displayed and copied multi-space keywords match the exact accepted command.');
      }
      if(!selected||selected==='571'){
        phase='a remote keyword save does not replace a locally edited focused keyword';await raffle({entryMode:'keyword',keyword:'!원래'});const prior=new Set(BrowserWindow.getAllWindows().map(win=>win.id));const response=await js(main,()=>window.assist.workspace('new-window',{id:'raffle'}));assert.ok(response.ok,response.error);await waitFor(()=>BrowserWindow.getAllWindows().some(win=>!prior.has(win.id)),'second window');const second=BrowserWindow.getAllWindows().find(win=>!prior.has(win.id));await waitFor(()=>js(second,()=>!!document.querySelector('[data-workspace-ready="true"]')),'second workspace');
        const selector='main:not([hidden]) [aria-label="실시간 참여 키워드"]';await input(main,selector,'!작성중');await call(second,'raffle-configure',{id:engine.audience.raffle.id,changes:{keyword:'!다른창'}});await call(main,'state');await settleUI(main);
        const current=await js(main,s=>({value:document.querySelector(s).value,focused:document.activeElement===document.querySelector(s)}),selector);console.log('Remote save during local edit: '+JSON.stringify({...current,saved:engine.audience.raffle.config.keyword}));assert.equal(current.value,'!작성중');assert.equal(current.focused,true);assert.equal(engine.audience.raffle.config.keyword,'!다른창');
        await blur(main,selector);await waitFor(()=>engine.audience.raffle.config.keyword==='!작성중','explicit local blur commits the retained edit');
        await input(main,selector,'!취소할초안');await call(second,'raffle-configure',{id:engine.audience.raffle.id,changes:{keyword:'!최신저장'}});await call(main,'state');await settleUI(main);const revision=engine.audience.raffle.settingsRevision;
        await js(main,s=>document.querySelector(s).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})),selector);await settleUI(main);await blur(main,selector);
        assert.equal(await js(main,s=>document.querySelector(s).value,selector),'!최신저장');assert.equal(engine.audience.raffle.settingsRevision,revision,'cancel does not overwrite the other window save');
        await call(second,'raffle-configure',{id:engine.audience.raffle.id,changes:{keyword:'!다음저장'}});await call(main,'state');await settleUI(main);assert.equal(await js(main,s=>document.querySelector(s).value,selector),'!다음저장','an unchanged draft follows a remote save');
        await input(main,selector,'!이전회차초안');await raffle({entryMode:'keyword',keyword:'!새라운드'});assert.equal(await js(main,s=>document.querySelector(s).value,selector),'!새라운드','a new round resets the previous round draft');second.close();await waitFor(()=>second.isDestroyed(),'second window closed');console.log('PASS #571: local edits survive remote saves; explicit commit/cancel use current saved values, clean inputs sync and new rounds reset.');
      }
      if(!selected||selected==='305'){
        phase='raffle guide and clipboard identify only the current selected platforms';await raffle();const selector='main:not([hidden]) .raffle-guidance [aria-label="참여 가능한 채팅 플랫폼"] [data-platform]';const targets=await js(main,s=>[...document.querySelectorAll(s)].map(e=>e.dataset.platform),selector);console.log('Raffle guide target platforms: '+JSON.stringify(targets));assert.deepEqual(targets,['chzzk','youtube']);await call(main,'raffle-copy');assert.match(copied,/치지직/);assert.match(copied,/YouTube/);
        connections.youtube='재연결 중';await call(main,'state');await settleUI(main);
        assert.deepEqual(await js(main,s=>[...document.querySelectorAll(s)].map(e=>e.dataset.platform),selector),['chzzk']);
        await call(main,'raffle-copy');assert.match(copied,/치지직/);assert.doesNotMatch(copied,/YouTube/);
        assert.deepEqual(engine.audience.raffle.config.platforms,['chzzk','youtube']);
        connections.youtube='연결됨';await call(main,'state');await settleUI(main);
        assert.deepEqual(await js(main,s=>[...document.querySelectorAll(s)].map(e=>e.dataset.platform),selector),targets);
        await call(main,'raffle-configure',{id:engine.audience.raffle.id,changes:{platforms:['youtube']}});await settleUI(main);assert.deepEqual(await js(main,s=>[...document.querySelectorAll(s)].map(e=>e.dataset.platform),selector),['youtube']);await call(main,'raffle-copy');assert.match(copied,/YouTube/);assert.doesNotMatch(copied,/치지직/);
        main.setContentSize(900,650);await call(main,'text-scale-set',{scale:150});await settleUI(main);await assertLayout(main,'participation platforms at 150 percent');if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1'){const directory=path.join(__dirname,'../release/bug-fix-participation-guide');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'guide-900-150.png'),(await main.webContents.capturePage()).toPNG());}await call(main,'text-scale-set',{scale:100});main.setContentSize(1280,850);
        await call(main,'raffle-configure',{id:engine.audience.raffle.id,changes:{platforms:[]}});await call(main,'raffle-copy');assert.ok(copied.endsWith('선택한 플랫폼 없음'));assert.equal(await js(main,()=>document.querySelectorAll('main:not([hidden]) .raffle-stage [role="alert"]').length),0);console.log('PASS #305: current raffle target icons/copy update immediately and an empty selection stays quiet.');
      }
      if(!selected||selected==='289'){
        phase='donation guide names the platforms accepting the donation';engine.audience.startDonation({question:'후원 안내 점검',options:['A','B'],platforms:['chzzk','youtube'],chatPrefix:'!',currency:'KRW',minimumMicros:1e6,plural:false,timerSeconds:null});await call(main,'donation-copy');console.log('Donation copied guide: '+copied);assert.match(copied,/치지직/);assert.match(copied,/YouTube/);
        const p=engine.audience.donationPoll;await call(main,'donation-update',{id:p.id,revision:p.settingsRevision||0,question:p.question,options:p.options,optionIndices:[0,1],platforms:['youtube'],chatPrefix:p.chatPrefix,...p.donation});await call(main,'donation-copy');assert.match(copied,/YouTube/);assert.doesNotMatch(copied,/치지직/);console.log('PASS #289: donation copies identify the currently selected payment platforms.');
      }
      if(!selected||selected==='573'){
        phase='numeric voting guide names only the current chat target platforms';if(engine.poll?.active)engine.endPoll();engine.createPoll('채팅 투표 안내',['A','B'],'chat',['chzzk','youtube'],'!');await call(main,'poll-copy');console.log('Numeric copied guide: '+copied);assert.match(copied,/치지직/);assert.match(copied,/YouTube/);
        const p=engine.poll;await call(main,'poll-update',{id:p.id,revision:p.settingsRevision||0,question:p.question,options:p.options,optionIndices:[0,1],platforms:['youtube'],chatPrefix:p.chatPrefix});await call(main,'poll-copy');assert.match(copied,/YouTube/);assert.doesNotMatch(copied,/치지직/);console.log('PASS #573: copied commands describe only the current numeric voting chat targets.');
      }
      if(!selected||selected==='135'){
        phase='anonymous donation exclusion in current participation guides';
        if(engine.audience.donationPoll?.active)await call(main,'donation-stop',{id:engine.audience.donationPoll.id});
        for(const plural of [false,true]){
          engine.audience.startDonation({question:'익명 후원 제외 안내',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1e9,plural,timerSeconds:null});const poll=engine.audience.donationPoll;
          for(const [id,userId] of [['anonymous',null],['public','visible-account']])engine.ingest({platform:'chzzk',id:'guide-'+plural+'-'+id,userId,name:id,text:'!1',kind:'donation',currency:'KRW',amountMicros:2e9,timestamp:Date.now()});
          assert.deepEqual(poll.counts,plural?[2,0]:[1,0]);await open(main,'donation');await call(main,'state');await waitFor(()=>js(main,()=>document.querySelector('main:not([hidden]) .broadcast-title h2')?.textContent==='익명 후원 제외 안내'),'donation stage');
          assert.match(await js(main,()=>document.querySelector('main:not([hidden]) .stage-participation').textContent),/익명 후원 제외/);await call(main,'donation-copy');assert.match(copied,/익명 후원 제외/);assert.match(copied,/1,000 KRW/);assert.match(copied,plural?/당 1표/:/1인 1표/);main.setSize(900,650);await call(main,'text-scale-set',{scale:150});await settleUI(main);await assertLayout(main,'anonymous-donation-live-guide-900-150');if(plural)fs.writeFileSync(path.join(__dirname,'../release/bug-fix-donation-anonymous-guide.png'),(await main.webContents.capturePage()).toPNG());await call(main,'text-scale-set',{scale:100});await call(main,'donation-stop',{id:poll.id});
        }
        main.setSize(900,650);await call(main,'text-scale-set',{scale:150});await settleUI(main);await assertLayout(main,'anonymous-donation-guide-900-150');console.log('PASS #135: ordinary and amount-based donation votes show/copy anonymous exclusion and the exact current amount; anonymous payments never change either tally.');
      }
      clearTimeout(timeout);console.log('PASS: participation keywords, local edits and platform-specific guidance.');app.quit();
    }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
  });
});
require('../electron/main.cjs');
