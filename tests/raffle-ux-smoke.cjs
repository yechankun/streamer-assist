// Actual renderer, IPC and tab/window lifecycle; participant/account data are fixtures.
const {app,BrowserWindow,clipboard}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F23';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,collector,main,guide='';const failures=[];
clipboard.writeText=text=>{guide=text;};
const platforms=require('../electron/platforms.cjs');
platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);collector=this;engine=this.engine;}};
const timer=setTimeout(()=>{console.error('Raffle UX timed out');app.exit(1);},60000);
const run=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
async function call(win,action,payload={}){const reply=await run(win,(a,p)=>window.assist.call(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;}
async function workspace(win,action,payload={}){const reply=await run(win,(a,p)=>window.assist.workspace(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;}
async function open(win,id){await workspace(win,'open',{id});await waitFor(()=>run(win,id=>!!document.querySelector('[data-workspace-instance="'+id+'"]:not([hidden])'),id),'open '+id);await settleUI(win);}
async function click(win,selector){await run(win,selector=>{const el=document.querySelector(selector);if(!el||el.disabled)throw Error('Missing or disabled '+selector);el.focus();el.click();},selector);await settleUI(win);}
async function input(win,selector,value){await run(win,(selector,value)=>{const el=document.querySelector(selector);if(!el)throw Error('Missing '+selector);el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));},selector,value);await settleUI(win);}
const active='main:not([hidden]) ';
const raffle={title:'원래 추첨 제목',entryMode:'any',keyword:'!참여',platforms:['chzzk'],subscribersOnly:false,excludeWinners:false,timerSeconds:null};
const donation={question:'이전 도네 투표',options:['사과','배'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1e9,plural:false,timerSeconds:null};
async function check(label,fn){try{await fn();console.log('PASS: '+label);}catch(error){failures.push(label+': '+error.message);console.error('FAIL: '+label+': '+error.stack);}}
app.on('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  const web=win.webContents,send=web.send.bind(web);
  web.send=(channel,...args)=>{
    if(channel==='assist:state')args[0]={...args[0],auth:{...args[0].auth,accounts:{chzzk:{configured:true,connected:true,name:'테스트 채널'}}},connections:{chzzk:'연결됨',youtube:'미연결',twitch:'미연결'},livePlatforms:{chzzk:true}};
    return send(channel,...args);
  };
  if(main)return;main=win;
  win.webContents.once('did-finish-load',async()=>{
    try{
      win.setContentSize(1100,800);win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await waitFor(()=>run(win,()=>!!document.querySelector('[data-workspace-ready="true"] main:not([hidden])')),'workspace');
      await check('IME Enter keeps the title editor open until composition is committed',async()=>{
        engine.audience.startRaffle(raffle);await call(win,'state');await open(win,'raffle');
        await click(win,'.raffle-title-edit');await input(win,'.raffle-inline-title','한ㄱ');
        await run(win,()=>{document.querySelector('.raffle-inline-title').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true}));});await settleUI(win);
        assert.equal(await run(win,()=>document.activeElement?.classList.contains('raffle-inline-title')),true);
        assert.equal(engine.audience.raffle.title,raffle.title);
        await run(win,()=>{document.querySelector('.raffle-inline-title').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:229,isComposing:true,bubbles:true}));});await settleUI(win);
        assert.equal(await run(win,()=>document.activeElement?.classList.contains('raffle-inline-title')),true,'composing Escape must remain in the editor');
        await input(win,'.raffle-inline-title','한글 제목');
        await run(win,()=>{document.querySelector('.raffle-inline-title').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));});
        await waitFor(()=>engine.audience.raffle.title==='한글 제목','complete title saved');
      });
      await check('turning all visible platforms off excludes disconnected targets and preserves recent chats',async()=>{
        engine.audience.stopRaffle();engine.audience.startRaffle({...raffle,platforms:['chzzk','youtube','twitch']});
        for(const platform of ['chzzk','youtube','twitch'])engine.ingest({platform,id:'target-'+platform,userId:platform,name:platform,text:'첫 인사'});
        await call(win,'state');await open(win,'raffle');
        assert.equal(await run(win,()=>document.querySelectorAll('main:not([hidden]) .raffle-platform-toggles button').length),1);
        await click(win,'.raffle-platform-toggles .chzzk');
        assert.deepEqual(engine.audience.raffle.config.platforms,[]);assert.equal(engine.audience.snapshot().raffle.eligibleCount,0);assert.equal(engine.audience.candidates.size,3);
        assert.equal(await run(win,()=>document.querySelector('.raffle-primary-controls .primary')?.disabled),true);
        engine.ingest({platform:'chzzk',id:'excluded-chat',userId:'chzzk',name:'chzzk',text:'플랫폼을 꺼둔 사이의 마지막 채팅'});
        await click(win,'.raffle-platform-toggles .chzzk');engine.audience.drawRaffle(true,Date.now(),()=>0);await call(win,'state');
        assert.equal(engine.audience.winnerChat.lastMessage.text,'플랫폼을 꺼둔 사이의 마지막 채팅');
        await waitFor(()=>run(win,()=>document.querySelector('.raffle-winner-dialog')?.textContent.includes('플랫폼을 꺼둔 사이의 마지막 채팅')),'latest message in winner dialog');
        await call(win,'raffle-winner-close',{id:engine.audience.raffle.latestDraw.id});
      });
      await check('automatic roster pagination advances while new viewers keep joining',async()=>{
        engine.audience.stopRaffle();engine.audience.startRaffle({...raffle,title:'자동 명단 넘김'});
        let next=0;const add=()=>{const index=next++;engine.ingest({platform:'chzzk',userId:'flow-'+index,id:'flow-'+index,name:'시청자_하늘빛산책'+String(index).padStart(3,'0'),text:'참여'});};
        for(let i=0;i<180;i++)add();await call(win,'state');await open(win,'raffle');
        await waitFor(()=>run(win,()=>!!document.querySelector('[aria-label="명단 자동 넘김 끄기"]')),'multiple roster pages');
        const first=await run(win,()=>document.querySelector('.raffle-participants .participant-display-name')?.textContent);
        const arrivals=setInterval(()=>{add();void call(win,'state');},450);
        try{await waitFor(()=>run(win,first=>{const current=document.querySelector('.raffle-participants .participant-display-name')?.textContent;return !!current&&current!==first;},first),'automatic rotation despite arrivals',10500);}
        finally{clearInterval(arrivals);}
        assert.ok(next>190,'new participants were received throughout the timer');
      });
      await check('keyboard focus pauses roster rotation and keeps the focused viewer present',async()=>{
        // In a background desktop run, focus() alone sets activeElement but
        // Chromium defers focus events until the OS activates the window.
        if(process.argv.includes('--hidden'))await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
        await run(win,()=>{document.querySelector('.raffle-participant-button').focus();});await settleUI(win);
        assert.ok(await run(win,()=>document.hasFocus()&&document.activeElement?.matches('.raffle-participant-button')));
        assert.equal(await run(win,()=>document.querySelector('[aria-label="명단 자동 넘김 켜기"]')?.getAttribute('aria-pressed')),'false');
        const first=await run(win,()=>document.activeElement?.textContent);
        await new Promise(resolve=>setTimeout(resolve,8300));
        assert.equal(await run(win,()=>document.activeElement?.textContent),first);
      });
      await check('roster offset and paused rotation survive closing a detached window',async()=>{
        await click(win,'[aria-label="다음 참여자 명단"]');
        const first=await run(win,()=>document.querySelector('.raffle-participants .participant-display-name')?.textContent);
        const cloned=await workspace(win,'new-window',{id:'raffle'});let auxiliary;
        await waitFor(()=>{auxiliary=BrowserWindow.getAllWindows().find(row=>row!==win&&row.webContents.getURL()&&new URL(row.webContents.getURL()).searchParams.get('workspace')===cloned.windowId);return!!auxiliary;},'detached raffle window');
        await waitFor(()=>run(auxiliary,()=>!!document.querySelector('[data-workspace-ready="true"] .raffle-participant-button')),'detached roster');await settleUI(auxiliary);
        auxiliary.close();await waitFor(()=>auxiliary.isDestroyed(),'raffle window merged');await open(win,cloned.id);
        await waitFor(()=>run(win,()=>!!document.querySelector('main:not([hidden]) .raffle-participant-button')),'merged roster');
        assert.equal(await run(win,()=>document.querySelector('main:not([hidden]) .raffle-participants .participant-display-name')?.textContent),first);
        assert.equal(await run(win,()=>document.querySelector('main:not([hidden]) [aria-label="명단 자동 넘김 켜기"]')?.getAttribute('aria-pressed')),'false');
      });
      await check('cloned next-poll draft retains edited question, options and timer',async()=>{
        const old=engine.createPoll('이전 수정된 질문',['이전 A','이전 B'],'chat',['chzzk'],'!',60);old.settingsRevision=1;engine.endPoll();
        await call(win,'state');await open(win,'poll');
        await input(win,active+'[aria-label="투표 질문"]','다음 숫자 투표 초안');
        await input(win,active+'[aria-label="선택지 1"]','새 A');await input(win,active+'[aria-label="선택지 2"]','새 B');
        // The next draft starts with its own timer off; an older live round
        // must no longer enable it as a side effect of mounting this tab.
        await run(win,()=>{const box=document.querySelector('main:not([hidden]) .poll-timer-settings input[type="checkbox"]');if(!box.checked)box.click();});await settleUI(win);
        await input(win,active+'[aria-label="자동 종료 분"]','7');await input(win,active+'[aria-label="자동 종료 초"]','13');
        const clone=(await workspace(win,'new-tab',{id:'poll'})).id;await open(win,clone);
        assert.deepEqual(await run(win,()=>['투표 질문','선택지 1','선택지 2','자동 종료 분','자동 종료 초'].map(label=>document.querySelector('main:not([hidden]) [aria-label="'+label+'"]')?.value)),['다음 숫자 투표 초안','새 A','새 B','7','13']);
      });
      await check('closing an auxiliary window retains the moved poll timer draft',async()=>{
        await open(win,'poll');const cloned=await workspace(win,'new-window',{id:'poll'});
        let auxiliary;
        await waitFor(()=>{auxiliary=BrowserWindow.getAllWindows().find(row=>row!==win&&row.webContents.getURL()&&new URL(row.webContents.getURL()).searchParams.get('workspace')===cloned.windowId);return!!auxiliary;},'auxiliary window URL');
        assert.ok(auxiliary);await waitFor(()=>run(auxiliary,()=>!!document.querySelector('[data-workspace-ready="true"] main:not([hidden])')),'auxiliary page');await settleUI(auxiliary);
        await input(auxiliary,active+'[aria-label="자동 종료 분"]','9');await input(auxiliary,active+'[aria-label="자동 종료 초"]','17');
        auxiliary.close();await waitFor(()=>auxiliary.isDestroyed(),'auxiliary window merged');await open(win,cloned.id);
        assert.deepEqual(await run(win,()=>['자동 종료 분','자동 종료 초'].map(label=>document.querySelector('main:not([hidden]) [aria-label="'+label+'"]')?.value)),['9','17']);
      });
      await check('cloned donation draft stays in setup and retains all next-round fields',async()=>{
        engine.audience.startDonation(donation);engine.audience.stopDonation();await call(win,'state');await open(win,'donation');
        await waitFor(()=>run(win,()=>!!document.querySelector('main:not([hidden]) .broadcast-poll')),'donation presentation');
        await run(win,()=>{[...document.querySelectorAll('main:not([hidden]) .broadcast-controls button')].find(button=>button.textContent.trim()==='새 투표').click();});await settleUI(win);
        await input(win,active+'[aria-label="도네 투표 질문"]','다음 도네 초안');
        await input(win,active+'[aria-label="도네 선택지 1"]','새 도네 A');await input(win,active+'[aria-label="도네 선택지 2"]','새 도네 B');
        await input(win,active+'[aria-label="도네 투표 접두어"]','#');await input(win,active+'[aria-label="도네 투표 금액"]','2500');
        const clone=(await workspace(win,'new-tab',{id:'donation'})).id;await open(win,clone);
        assert.equal(await run(win,()=>document.querySelector('main:not([hidden]) [aria-label="도네 투표 질문"]')?.value),'다음 도네 초안');
        assert.deepEqual(await run(win,()=>['도네 선택지 1','도네 선택지 2','도네 투표 접두어','도네 투표 금액'].map(label=>document.querySelector('main:not([hidden]) [aria-label="'+label+'"]')?.value)),['새 도네 A','새 도네 B','#','2500']);
        assert.equal(await run(win,()=>!!document.querySelector('main:not([hidden]) .broadcast-poll')),false);
      });
      await check('legacy first-vote policy is displayed and matches actual vote acceptance',async()=>{
        collector.status.chzzk='연결됨';
        engine.poll=null;const poll=engine.createPoll('이전 버전의 첫 선택 투표',['A','B'],'chat',['chzzk'],'!');poll.votePolicy='first';
        for(const text of ['!1','!2'])engine.ingest({platform:'chzzk',userId:'legacy',text});
        await call(win,'state');await open(win,'poll');await waitFor(()=>run(win,()=>!!document.querySelector('main:not([hidden]) .broadcast-poll')),'legacy presentation');
        assert.deepEqual(engine.poll.counts,[1,0]);
        assert.doesNotMatch(await run(win,()=>document.querySelector('main:not([hidden]) .stage-rule-tags').textContent),/변경 가능/);
        assert.match(await run(win,()=>document.querySelector('main:not([hidden]) .stage-rule-tags').textContent),/첫 선택/);
        await call(win,'poll-copy');assert.doesNotMatch(guide,/다시 입력하면 선택 변경/);
        engine.endPoll();
      });
      if(failures.length)throw Error(failures.join('\n'));
      clearTimeout(timer);console.log('PASS: IME, continuous arrivals, cloned/moved poll drafts, donation drafts and legacy voting instructions.');app.quit();
    }catch(error){clearTimeout(timer);console.error(error.stack);app.exit(1);}
  });
});
require('../electron/main.cjs');
