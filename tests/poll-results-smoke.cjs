// Real renderer, IPC, encrypted records and export; platform events are fixtures.
const {app,clipboard,dialog,safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE||path.join(__dirname,'../release/poll-results-profile-'+Date.now());
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F21';
clipboard.writeText=()=>{};
const platforms=require('../electron/platforms.cjs'),Original=platforms.Platforms;
let engine,main,phase='startup';
platforms.Platforms=class extends Original{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('Poll results timed out at '+phase);app.exit(1);},45000);
app.on('browser-window-created',(_,win)=>{
  if(main)return;main=win;win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const web=win.webContents;
    const js=(fn,...args)=>web.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const call=async(action,payload={})=>{const reply=await js((action,payload)=>window.assist.call(action,payload),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
    const click=async selector=>{await js(selector=>{const button=document.querySelector(selector);button.focus();button.click();},selector);await settleUI(win);};
    const tab=async text=>{await call('state');await js(text=>[...document.querySelectorAll('nav button')].find(button=>button.textContent.includes(text)).click(),text);await settleUI(win);};
    const paid=(id,text,amount)=>({id,platform:'chzzk',userId:id,text,kind:'donation',currency:'KRW',amountMicros:amount});
    const donation={question:'지난 후원 투표',options:['사과','배'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1e9,plural:false,timerSeconds:null};
    const preview='.poll-result-preview',closeArchive='[aria-label="지난 투표 결과 닫기"]';
    const detail=()=>js(()=>{
      const box=document.querySelector('.poll-result-detail');
      return box && {
        question:box.querySelector('h3').textContent, label:box.querySelector('.poll-result-preview').textContent.trim(),
        status:box.querySelector('[role="status"]').textContent, total:box.querySelector('.poll-result-total strong').textContent,
        values:[...box.querySelectorAll('li>strong')].map(el=>el.textContent),bars:box.querySelectorAll('.poll-result-track').length,
      };
    });
    const masked=async question=>{
      await waitFor(async()=>{const row=await detail();return row?.question===question&&row.total==='비공개';},'masked '+question);
      const row=await detail();
      assert.deepEqual(row.values,['—','—']);assert.equal(row.bars,0);assert.equal(row.label,'여기서만 보기');
    };
    const viewPrivately=async values=>{
      await click(preview);
      const row=await detail();assert.deepEqual(row.values,values);assert.equal(row.bars,2);
      assert.match(row.status,/이 창에서만 보는 중/);assert.equal(row.label,'다시 가리기');
    };
    try{
      win.setContentSize(1100,780);web.debugger.attach('1.3');
      await web.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
      phase='donation archive and original recording export';
      await call('start',{title:'첫 방송'});const owner=engine.current.id;
      const first=engine.audience.startDonation(donation);
      engine.ingest(paid('first','!1',1e9));
      await call('donation-update',{id:first.id,revision:0,question:first.question,options:first.options,optionIndices:[0,1],platforms:first.platforms,chatPrefix:'!',currency:'KRW',minimumMicros:2e9,plural:false});
      engine.ingest(paid('too-small','!2',1e9));engine.ingest(paid('second','!2',2e9));
      await call('donation-stop');await call('stop',{sessionId:owner});
      const saveDialog=dialog.showSaveDialog,file=path.join(profile,'first-session.json');
      dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
      await call('export',{sessionId:owner,format:'json'});dialog.showSaveDialog=saveDialog;
      assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).polls[0].counts,[1,1]);
      phase='standalone pending tally in an open result dialog';
      const native=engine.createPoll('이전 YouTube 투표',['노래','게임'],'native',['youtube']);
      native.youtubeId='fixture-native';engine.endPoll();
      const current=engine.createPoll('현재 투표',['C','D'],'chat',['chzzk']);
      // Persist fixture results through their own state action. Entry-copy is
      // unavailable without a ready chat and is covered by the availability suite.
      await call('poll-results-visibility',{kind:'poll',id:current.id,hidden:false});await tab('숫자 투표');
      await click('[aria-label="숫자 투표 지난 결과"]');
      await waitFor(()=>js(()=>document.querySelector('.poll-result-detail h3')?.textContent==='이전 YouTube 투표'),'previous native result');
      assert.match(await js(()=>document.querySelector('.poll-result-detail').innerText),/최종 집계 대기/);
      engine.updateYoutubePoll({id:native.youtubeId,snippet:{pollDetails:{status:'closed',metadata:{options:[{tally:'3'},{tally:'1'}]}}}});
      await call('poll-results-visibility',{kind:'poll',id:current.id,hidden:false});
      await waitFor(()=>js(()=>document.querySelector('.poll-result-total')?.textContent.includes('4표')),'late final tally refresh');
      assert.ok(engine.poll.active);assert.equal(engine.poll.id,current.id);
      phase='private history preview while a different round is running';
      await call('poll-results-visibility',{kind:'poll',id:native.id,hidden:true});
      await masked(native.question);await viewPrivately(['3표','1표']);
      assert.equal(engine.listPollResults({id:native.id}).items[0].resultsHidden,true);
      assert.equal(engine.poll.id,current.id);assert.ok(engine.poll.active);assert.notEqual(engine.poll.resultsHidden,true);
      await click(preview);await masked(native.question);await viewPrivately(['3표','1표']);
      await js(()=>document.querySelector('.poll-results-dialog').dispatchEvent(new Event('cancel',{cancelable:true})));
      await settleUI(win);
      assert.equal(await js(()=>document.activeElement?.getAttribute('aria-label')),'숫자 투표 지난 결과');
      await click('[aria-label="숫자 투표 지난 결과"]');await masked(native.question);await click(closeArchive);
      phase='previous donation result after starting another recording and donation';
      await call('start',{title:'다음 방송'});engine.audience.startDonation({...donation,question:'새 도네 투표'});
      await tab('도네 투표');await click('[aria-label="도네 투표 지난 결과"]');
      await waitFor(()=>js(()=>document.querySelector('.poll-result-detail h3')?.textContent==='지난 후원 투표'),'previous donation result');
      assert.deepEqual(await js(()=>[...document.querySelectorAll('.poll-result-detail li>strong')].map(el=>el.textContent)),['1표','1표']);
      const stored=new(require('../electron/record-store.cjs').RecordStore)(profile,safeStorage).load();
      const restored=new(require('../electron/engine.cjs').Engine)(stored);
      assert.deepEqual(restored.listPollResults({id:first.id}).items[0].counts,[1,1]);
      assert.deepEqual(restored.listPollResults({id:native.id}).items[0].youtubeCounts,[3,1]);
      assert.equal(restored.listPollResults({id:native.id}).items[0].resultsHidden,true);
      await assertLayout(win,'poll result archive');
      assert.equal(await js(()=>document.querySelectorAll('.poll-results-body nav').length),0,'a single completed poll needs no list');
      assert.equal(await js(()=>document.querySelectorAll('.poll-results-body time').length),1,'show the date once');
      if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1')fs.writeFileSync(path.join(__dirname,'../release/poll-results-preview.png'),(await web.capturePage()).toPNG());
      win.setContentSize(900,650);await call('text-scale-set',{scale:150});await settleUI(win);await assertLayout(win,'poll result archive 900px/150%');
      phase='local mask on a public row, private preview of the current donation round and selection reset';
      await click(preview);assert.equal((await detail()).total,'비공개');
      assert.notEqual(engine.listPollResults({id:first.id}).items[0].resultsHidden,true);
      await click(closeArchive);
      const latest=engine.audience.donationPoll;
      engine.ingest(paid('new-vote','!2',1e9));
      await call('poll-results-visibility',{kind:'donation',id:first.id,hidden:true});
      await call('poll-results-visibility',{kind:'donation',id:latest.id,hidden:true});
      await call('donation-stop',{id:latest.id});await settleUI(win);
      await click('[aria-label="도네 투표 지난 결과"]');await masked(latest.question);
      await viewPrivately(['0표','1표']);await assertLayout(win,'private donation preview 900px/150%');
      assert.equal(engine.audience.donationPoll.resultsHidden,true);
      assert.equal(await js(()=>document.querySelector('main:not([hidden]) .broadcast-stats strong')?.textContent),'비공개');
      await click('.poll-results-body nav button:nth-child(2)');await masked(first.question);
      await viewPrivately(['1표','1표']);await click('.poll-results-body nav button:first-child');
      await masked(latest.question);await viewPrivately(['0표','1표']);
      await click(closeArchive);await click('[aria-label="도네 투표 지난 결과"]');await masked(latest.question);
      assert.equal(engine.audience.donationPoll.resultsHidden,true);
      assert.equal(engine.listPollResults({id:first.id}).items[0].resultsHidden,true);
      assert.equal(engine.listPollResults({id:latest.id}).items[0].resultsHidden,true);
      await viewPrivately(['0표','1표']);
      phase='clearing records removes results from an already open history dialog';
      await call('poll-stop');await call('stop');
      await call('history-clear',{confirm:true});
      await waitFor(()=>js(()=>!document.querySelector('.poll-result-detail')),'cleared history removes stale results');
      assert.equal((await call('poll-results')).total,0);
      if(!await js(()=>!!document.querySelector('.poll-results-dialog[open]')))await click('[aria-label="도네 투표 지난 결과"]');
      await waitFor(()=>js(()=>document.querySelector('.poll-results-empty')?.textContent.includes('없습니다')),'reopened history is empty');
      console.log('PASS: donation results and original recording export, standalone late native tally, restored encrypted results, read-only history dialog, focus return, 900px/150% layout and clearing stale results.');
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
