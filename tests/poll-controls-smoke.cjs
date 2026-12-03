// Real renderer, IPC, encrypted state and restart; demo events use the real generator.
const {app,clipboard}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F24';
require('./demo-clock.cjs').installDemoClock();
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
clipboard.writeText=()=>{};
let engine,phase='startup';
const platforms=require('../electron/platforms.cjs');
platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const restart=process.env.STREAMER_ASSIST_WORKSPACE_RESTART==='1',proof=path.join(profile,'controls-proof.json');
const timeout=setTimeout(()=>{console.error('Poll controls timed out at '+phase);app.exit(1);},60000);
app.once('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const web=win.webContents,js=(fn,...args)=>web.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const call=async(action,payload={})=>{const reply=await js((action,payload)=>window.assist.call(action,payload),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
    const workspace=async(action,payload={})=>{const reply=await js((action,payload)=>window.assist.workspace(action,payload),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
    const open=async id=>{await workspace('open',{id});await waitFor(()=>js(id=>!!document.querySelector('[data-workspace-instance="'+id+'"]:not([hidden])'),id),'tab '+id);await settleUI(win);};
    const click=async selector=>{await js(selector=>{const button=document.querySelector(selector);if(!button||button.disabled)throw Error('Missing or disabled '+selector);button.focus();button.click();},selector);await settleUI(win);};
    const active='main:not([hidden]) ',picker=active+'.roulette-import';
    const pollConfig={question:'가린 숫자 투표',options:['첫 번째','두 번째'],platforms:['demo'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null};
    const donationConfig={...pollConfig,question:'종료된 후원 투표',currency:'KRW',minimumMicros:1e9,plural:false};
    const raffleConfig={title:'테스트 모집',platforms:['demo'],entryMode:'any',keyword:'!',subscribersOnly:false,excludeWinners:false,timerSeconds:null};
    const hidden=async()=>waitFor(()=>js(()=>!!document.querySelector('main:not([hidden]) .broadcast-poll.results-hidden')),'hidden result in current view');
    const imported=async(title,counts)=>{
      await waitFor(()=>js(title=>document.querySelector('main:not([hidden]) .roulette-stage h2')?.textContent===title,title),'imported stage');
      await js(()=>{[...document.querySelectorAll('main:not([hidden]) button')].find(button=>button.textContent.includes('항목 수정')).click();});await settleUI(win);
      await waitFor(()=>js(title=>document.querySelector('main:not([hidden]) [aria-label="룰렛 제목"]')?.value===title,title),'imported title');
      assert.deepEqual(await js(()=>[...document.querySelectorAll('main:not([hidden]) .roulette-item-list input[type="number"]')].map(input=>Number(input.value))),counts);
    };
    try{
      win.setContentSize(1100,800);web.debugger.attach('1.3');
      await web.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"] main:not([hidden])')),'workspace');
      await js(()=>{window.assist.subscribe(state=>{window.__pollControlsState=state;});});await call('state');
      if(restart){
        phase='restored hidden state and ended demo rounds';
        const expected=JSON.parse(fs.readFileSync(proof,'utf8'));
        assert.equal(engine.poll.id,expected.id);assert.equal(engine.poll.resultsHidden,true);
        assert.equal(engine.poll.active,false);assert.equal(engine.audience.raffle.active,false);assert.equal(engine.audience.donationPoll.active,false);
        assert.deepEqual(engine.poll.counts,expected.counts);assert.ok(engine.audience.candidates.size>0);
        await open(expected.clone);
        if(!await js(()=>!!document.querySelector('main:not([hidden]) .broadcast-poll'))){
          assert.match(await js(()=>document.querySelector('main:not([hidden]) .poll-total')?.textContent||''),/비공개/);
          await js(()=>{[...document.querySelectorAll('main:not([hidden]) button')].find(button=>button.textContent.includes('현황 보기')).click();});await settleUI(win);
        }
        await hidden();
        assert.equal(await js(()=>document.querySelector('main:not([hidden]) .broadcast-stats strong').textContent),'비공개');
        await call('demo');await waitFor(()=>js(()=>window.__pollControlsState?.demo===true),'demo can be enabled after restart');
        await call('demo');
        console.log('PASS: real restart retains hidden results and counts, ends only demo rounds and permits enabling test chat again.');
      }else{
        phase='donation-only import and invalid foreign messages';
        await call('demo');await call('donation-start',donationConfig);
        const donation=engine.audience.donationPoll;
        for(const [id,text] of [['sticker',''],['message','응원합니다'],['bad-command','!99']])
          engine.ingest({id,platform:'demo',userId:id,text,kind:'donation',currency:'USD',amountMicros:1e9});
        assert.equal(donation.ignoredCurrency,0);
        engine.ingest({id:'valid-foreign',platform:'demo',userId:'foreign',text:'!1',kind:'donation',currency:'USD',amountMicros:1e9});
        assert.equal(donation.ignoredCurrency,1);
        await call('donation-stop');assert.deepEqual(donation.counts,[1,1]);
        await open('roulette');await waitFor(()=>js(selector=>document.querySelector(selector)?.disabled===false,picker),'donation-only import enabled');
        await click(picker);await imported(donation.question,donation.counts);

        phase='hide, clone and hidden archive';
        await open('poll');await call('poll-start',pollConfig);
        await waitFor(()=>js(()=>!!document.querySelector('main:not([hidden]) .hide-results')),'poll presentation');
        await click(active+'.hide-results');await hidden();assert.equal(engine.poll.resultsHidden,true);
        const clone=(await workspace('new-tab',{id:'poll'})).id;await open(clone);await hidden();
        await call('poll-stop');await hidden();
        await click(active+'[aria-label="숫자 투표 지난 결과"]');
        await waitFor(()=>js(()=>document.querySelector('.poll-result-total strong')?.textContent==='비공개'),'archived hidden count');
        assert.equal(await js(()=>document.querySelectorAll('.poll-result-track').length),0);
        await click('.poll-result-detail button[aria-pressed="true"]');
        await waitFor(()=>js(()=>document.querySelector('.poll-result-total strong')?.textContent!=='비공개'),'explicit reveal in archive');
        await click('.poll-result-detail button[aria-pressed="false"]');
        await click('[aria-label="지난 투표 결과 닫기"]');

        phase='multiple source picker and keyboard controls';
        await open('roulette');await click(picker);
        await imported(donation.question,donation.counts);
        assert.equal(await js(()=>!!document.querySelector('.roulette-import-menu')),false,'the hidden poll is excluded and the sole visible donation result imports directly');
        await call('poll-results-visibility',{kind:'poll',id:engine.poll.id,hidden:false});await settleUI(win);await click(picker);
        assert.deepEqual(await js(()=>[...document.querySelectorAll('.roulette-import-menu [role="menuitem"]')].map(el=>el.dataset.pollKind)),['poll','donation']);
        assert.doesNotMatch(await js(()=>document.querySelector('[data-poll-kind="poll"]').innerText),/결과 가림/);
        await assertLayout(win,'poll import source picker');
        if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1')fs.writeFileSync(path.join(__dirname,'../release/poll-import-picker.png'),(await web.capturePage()).toPNG());
        await js(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})));
        assert.equal(await js(()=>document.activeElement.dataset.pollKind),'donation');
        await js(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
        assert.equal(await js(()=>!!document.querySelector('.roulette-import-menu')),false);
        assert.equal(await js(()=>document.activeElement.classList.contains('roulette-import')),true);
        await click(picker);await click('[data-poll-kind="donation"]');await imported(donation.question,donation.counts);
        await call('poll-results-visibility',{kind:'poll',id:engine.poll.id,hidden:true});

        phase='toggle test chat off while all three demo tools are running';
        await call('poll-start',pollConfig);await call('raffle-start',raffleConfig);await call('donation-start',donationConfig);
        const counts=[...engine.poll.counts];await call('demo');
        assert.equal(engine.poll.active,false);assert.equal(engine.audience.raffle.active,false);assert.equal(engine.audience.donationPoll.active,false);
        assert.deepEqual(engine.poll.counts,counts);assert.ok(engine.audience.candidates.size>0);
        await call('demo');await waitFor(()=>js(()=>window.__pollControlsState?.demo===true),'demo can be enabled after stopping');

        phase='persist an active demo for startup cleanup';
        await call('poll-start',pollConfig);await call('raffle-start',raffleConfig);await call('donation-start',donationConfig);
        await call('poll-results-visibility',{kind:'poll',id:engine.poll.id,hidden:true});await open(clone);await hidden();
        fs.writeFileSync(proof,JSON.stringify({id:engine.poll.id,counts:engine.poll.counts,clone}));
        console.log('PASS: donation-only import, multiple-source picker, keyboard dismissal, hidden cloned and archived results, foreign sticker filtering, demo stop and re-enable.');
      }
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);console.error(await js(()=>({active:[...document.querySelectorAll('main:not([hidden])')].map(el=>({instance:el.dataset.workspaceInstance,text:el.innerText.slice(0,900)})),titles:[...document.querySelectorAll('[aria-label="룰렛 제목"]')].map(el=>el.value)})).catch(()=>null));clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
