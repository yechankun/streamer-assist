// Real renderer, IPC and encrypted records. No external AI or account access.
const {passage}=require('./ai-reader-check.cjs');
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const {loadTestAdapters,fakeComponentManager}=require('./ai-test-adapters.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F24';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,service,main,phase='startup',consent=1,consentDetail='',deletion=null,stream=null,lastPreview,previewCalls=0;
const failures=[],longText=Array.from({length:180},(_,i)=>'결과 '+i+' — selected broadcast result contents.').join('\n');
let responseText=longText,stateGate=null,deleteGate=null;
dialog.showMessageBox=async(_win,options)=>{
  if(options.title==='AI 분석 자료 전송 확인'){consentDetail=options.detail;return{response:consent};}
  if(options.title==='선택 날짜 기록 삭제'){assert.ok(deletion);deletion.entered.resolve();return deletion.answer.promise;}
  return{response:0};
};
const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('AI analysis UX timeout at '+phase);app.exit(1);},90000);
async function check(label,run){phase=label;try{await run();console.log('PASS: '+label);}catch(error){failures.push(label+': '+error.message);console.error('FAIL: '+label+': '+error.stack);}}
(async()=>{
  const adapters=await loadTestAdapters(),module=require('../electron/ai-service.cjs'),Actual=module.CommonAiService;
  module.CommonAiService=class extends Actual{
    constructor(options){super({...options,components:fakeComponentManager(adapters),
      runtime:{snapshot:()=>({components:[],byId:{}}),pin:async()=>path.join(profile,'fixture.exe'),release:()=>{}},
      api:{listModels:async()=>[{id:'fixture-api'}],runApi:async({onText})=>{
        if(stream){const current=stream;current.onText=onText;onText('stream begins');current.entered.resolve();await current.finish.promise;return{text:current.answer || 'stream finished'};}
        onText(responseText);return{text:responseText};
      }}
    });service=this;}
    async handle(action,payload,context){
      if(action==='ai-preview'){previewCalls++;lastPreview=structuredClone(payload);}
      const gate=action==='ai-state'?stateGate:action==='ai-result-delete'?deleteGate:null;
      if(gate){if(action==='ai-state')stateGate=null;else deleteGate=null;const value=await super.handle(action,payload,context);gate.entered.resolve();await gate.release.promise;return value;}
      return super.handle(action,payload,context);
    }
  };
  app.once('browser-window-created',(_,win)=>{
    main=win;win.setOpacity(0);win.setSize(1240,850);win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load',async()=>{
      const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
      const raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p);
      const call=async(a,p={})=>{const r=await raw(a,p);assert.ok(r.ok,r.error);return r.data;};
      const click=async selector=>{await js(s=>{const button=document.querySelector(s);if(!button||button.disabled)throw Error('unavailable '+s);button.click();},selector);await settleUI(win);};
      const field=async(selector,value)=>{await waitFor(()=>js((s,v)=>{const el=document.querySelector(s);return !!el&&(el.tagName!=='SELECT'||[...el.options].some(option=>option.value===String(v)));},selector,value),'field '+selector);await js((s,v)=>{const el=document.querySelector(s);const type=el.tagName==='TEXTAREA'?HTMLTextAreaElement:el.tagName==='SELECT'?HTMLSelectElement:HTMLInputElement;Object.getOwnPropertyDescriptor(type.prototype,'value').set.call(el,v);if(el.tagName==='SELECT'&&el.value!==String(v))throw Error('option unavailable '+s);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));},selector,value);await settleUI(win);};
      const selectSession=async session=>{await field('[aria-label="방송 기록 선택"]',session.id);await call('state');};
      const create=async(title,withChat=false)=>{await call('start',{title,offset:180});const session=engine.current;if(withChat)engine.ingest({id:title,platform:'chzzk',userId:'fixture',text:'source '+title,timestamp:Date.now()});await call('stop',{sessionId:session.id});return session;};
      const request=session=>({functionId:'broadcast.summary',prompt:'방송을 요약해 주세요',scope:{sessionId:session.id,platform:'chzzk',from:0,to:180000}});
      const run=async session=>{const job=await call('ai-run',request(session));await service.jobs.get(job.id).completion;return job.id;};
      const beginDelete=async session=>{const date=new Date(session.startedAt+180000).toLocaleDateString('sv-SE');const catalog=await call('timeline-calendar',{sessionId:session.id,dates:[date]});deletion={entered:Promise.withResolvers(),answer:Promise.withResolvers()};const pending=raw('timeline-delete-dates',{sessionId:session.id,dates:[date],token:catalog.token});await deletion.entered.promise;return{pending,answer:deletion.answer};};
      const anchor=longText.indexOf('결과 52 ');
      const advance=async()=>{assert.equal(await js(passage,anchor,true),true);await settleUI(win);};
      const body=()=>js(()=>document.querySelector('.ai-result-reader')?.textContent);
      try{
        await call('ai-state');await service.componentsReady;await call('ai-provider-add',{providerId:'openai'});
        await call('ai-key-save',{providerId:'openai',key:'fixture-not-a-real-key'});await call('ai-models',{providerId:'openai',mode:'api'});
        const binding={providerId:'openai',mode:'api',model:'fixture-api',effort:'default'};
        await call('ai-save',{...binding,enabled:true});await call('ai-assignment-save',{scope:'default',binding});
        await call('start',{title:'기록 중 미리보기',offset:180});const first=engine.current;
        await js(()=>window.assist.workspace('open',{id:'timeline'}));
        await waitFor(()=>js(()=>!!document.querySelector('[aria-label="타임라인 화면"]')),'timeline');
        // The host intentionally skips AI notifications for hidden windows.
        // Keep the transparent fixture visible to the host without taking focus.
        if (!win.isVisible()) win.showInactive();
        await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(el=>el.textContent==='AI 분석').click());
        await waitFor(()=>js(()=>!!document.querySelector('.ai-analysis-workspace')),'AI analysis');
        await waitFor(()=>service.isObserved(),'AI reader subscribed to live results');
        await field('[aria-label="AI 분석 요청"]','방송의 반응을 요약해 주세요');
        await waitFor(()=>js(()=>document.querySelector('.ai-preview strong')?.textContent==='0 / 0건'),'empty preview');
        await check('newly recorded chat refreshes the already-open preview and enables analysis',async()=>{
          engine.ingest({id:'arrival',platform:'chzzk',userId:'fixture',text:'newly recorded source',timestamp:Date.now()});await call('state');
          await waitFor(()=>js(()=>document.querySelector('.ai-preview strong')?.textContent==='1 / 1건'),'new chat preview',5500);
          assert.equal(await js(()=>document.querySelector('.ai-submit-row .primary').disabled),false);
          const before=previewCalls;let refreshedDuringArrival=false;
          for(let i=0;i<20;i++){
            engine.ingest({id:'continuous-'+i,platform:'chzzk',userId:'fixture',text:'continuous source '+i,timestamp:Date.now()});await call('state');
            if(await js(()=>Number(document.querySelector('.ai-preview strong')?.textContent.split(' / ')[0])>1))refreshedDuringArrival=true;
            await new Promise(resolve=>setTimeout(resolve,80));
          }
          assert.ok(refreshedDuringArrival,'continuous arrivals do not postpone preview refresh forever');
          await waitFor(()=>js(()=>document.querySelector('.ai-preview strong')?.textContent==='21 / 21건'),'final continuous preview',5000);
          assert.ok(previewCalls-before<=5,'preview scans are bounded instead of scanning once per arrival');
        });
        await call('stop',{sessionId:first.id});
        await check('closing scope edits discards them and applying commits them',async()=>{
          await click('[aria-label="AI 분석 범위 변경"]');await field('[aria-label="AI 분석 플랫폼"]','twitch');
          await click('[aria-label="AI 분석 범위 닫기"]');const before=previewCalls;
          await field('[aria-label="AI 분석 요청"]','닫은 범위는 적용되지 않아야 합니다');await waitFor(()=>previewCalls>before,'new preview after scope close');
          assert.equal(lastPreview.scope.platform,undefined);
          await click('[aria-label="AI 분석 범위 변경"]');await field('[aria-label="AI 분석 플랫폼"]','youtube');
          win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
          await waitFor(()=>js(()=>!document.querySelector('.ai-scope-dialog')),'Escape discards scope editor');
          const closed=previewCalls;await field('[aria-label="AI 분석 요청"]','Escape로 닫은 범위도 적용되지 않아야 합니다');await waitFor(()=>previewCalls>closed,'preview after Escape');
          assert.equal(lastPreview.scope.platform,undefined);
          await click('[aria-label="AI 분석 범위 변경"]');await field('[aria-label="AI 분석 플랫폼"]','chzzk');
          await click('.ai-scope-options button');
          await field('[aria-label="AI 분석 시작 시점"]','1');await click('.ai-scope-dialog .primary');
          await waitFor(()=>lastPreview.scope.platform==='chzzk'&&lastPreview.scope.from===60000,'applied scope');
        });
        // Reset through Apply so the following checks also run on the old renderer.
        await click('[aria-label="AI 분석 범위 변경"]');await field('[aria-label="AI 분석 플랫폼"]','');await field('[aria-label="AI 분석 시작 시점"]','');await field('[aria-label="AI 분석 종료 시점"]','');await click('.ai-scope-dialog .primary');
        await call('start',{title:'마커만 있는 방송',offset:120});const marker=engine.current;await call('mark',{sessionId:marker.id,label:'중요한 메모'});await call('stop',{sessionId:marker.id});await selectSession(marker);
        await field('[aria-label="AI 분석 기능"]','broadcast.summary');
        await check('a marker-only broadcast can run its summary from the actual UI',async()=>{
          await waitFor(()=>js(()=>document.querySelector('.ai-preview')?.textContent.includes('마커 1 / 1개')),'marker preview');
          assert.equal(await js(()=>document.querySelector('.ai-submit-row .primary').disabled),false);
          const before=service.latestJobId;await click('.ai-submit-row .primary');await waitFor(()=>service.latestJobId!==before,'marker analysis started');await service.jobs.get(service.latestJobId).completion;
          await waitFor(async()=>(await body())?.includes('결과'),'marker summary body');
        });
        const a=await run(marker),b=await run(marker),createdAt=service.results.find(row=>row.id===a).createdAt;
        service.saveResults(service.results.map(row=>row.id===b?{...row,createdAt}:row));service.emit();await call('state');
        await field('[aria-label="저장된 AI 분석"]',a);
        await waitFor(async()=>!!(await body())?.includes('결과'),'saved result text');
        await check('same-time saved results have distinct labels and reveal their recorded scope',async()=>{
          await waitFor(()=>js(ids=>[...document.querySelector('[aria-label="저장된 AI 분석"]').options].filter(row=>ids.includes(row.value)).length===2,[a,b]),'both saved result options');
          const labels=await js(ids=>[...document.querySelector('[aria-label="저장된 AI 분석"]').options].filter(row=>ids.includes(row.value)).map(row=>row.textContent),[a,b]);
          assert.equal(new Set(labels).size,2);
          await click('.ai-result-details summary');
          assert.match(await js(()=>document.querySelector('.ai-result-details').textContent),/마커만 있는 방송/);
          assert.match(await js(()=>document.querySelector('.ai-result-details').textContent),/00:00:00.*00:03:00/);
        });
        await check('canceling another analysis keeps the scroll position and text currently being read',async()=>{
          await advance();const before=await js(()=>({scroll:document.querySelector('.ai-result-reader').scrollTop,text:document.querySelector('.ai-result-reader').textContent}));
          consent=0;await click('.ai-submit-row .primary');await waitFor(()=>js(()=>!document.querySelector('.ai-submit-row .primary').disabled),'consent canceled');consent=1;
          const after=await js(()=>({scroll:document.querySelector('.ai-result-reader').scrollTop,text:document.querySelector('.ai-result-reader').textContent}));assert.deepEqual(after,before);
        });
        const unrelated=await create('삭제를 취소할 다른 방송',true);await selectSession(marker);
        await check('canceling a different broadcast deletion does not stop streaming result updates',async()=>{
          stream={entered:Promise.withResolvers(),finish:Promise.withResolvers()};const id=await call('ai-run',request(marker));await stream.entered.promise;
          let deleting;
          try{
            await field('[aria-label="저장된 AI 분석"]',id.id);await waitFor(async()=>(await body())?.includes('stream begins'),'stream first text');
            deleting=await beginDelete(unrelated);
            await new Promise(resolve=>setTimeout(resolve,1000));stream.onText(' during deletion confirmation');
            await new Promise(resolve=>setTimeout(resolve,800));deleting.answer.resolve({response:0});await deleting.pending;
            stream.onText(' after canceled deletion');await waitFor(async()=>(await body())?.includes('after canceled deletion'),'stream continues after cancel');
          }finally{if(deleting){deleting.answer.resolve({response:0});await deleting.pending;}stream.finish.resolve();await service.jobs.get(id.id).completion;stream=null;}
        });
        await check('a saved result selected during deletion confirmation still loads after cancel',async()=>{
          const deleting=await beginDelete(unrelated);
          try{await field('[aria-label="저장된 AI 분석"]',b);await settleUI(win);deleting.answer.resolve({response:0});await deleting.pending;await waitFor(async()=>(await body())?.includes('결과'),'selected saved body restored');}
          finally{deleting.answer.resolve({response:0});await deleting.pending;}
        });
        await call('start',{title:'많은 수동 마커',offset:180});const many=engine.current;
        for(let i=0;i<65;i++)engine.mark('메모 '+i,many.startedAt+i*1000);await call('stop',{sessionId:many.id});await selectSession(many);
        await check('preview and consent disclose omitted manual markers',async()=>{
          await waitFor(()=>js(()=>document.querySelector('.ai-preview')?.textContent.includes('마커 60 / 65개')),'bounded marker preview');
          assert.match(await js(()=>document.querySelector('.ai-preview').textContent),/일부 원문 제외/);
          consent=0;await click('.ai-submit-row .primary');assert.match(consentDetail,/마커 60개 샘플 \/ 65개/);assert.match(consentDetail,/일부 원문 제외/);consent=1;
        });
        await check('resizing and expanding metadata retain the current passage',async()=>{
          await field('[aria-label="저장된 AI 분석"]',b);await waitFor(async()=>(await body())?.includes('결과'),'reader fixture');
          await advance();
          await click('.ai-result-details summary');win.setSize(1000,650);await settleUI(win);
          assert.ok(await js(passage,anchor),'the passage remains visible after reflow');
          win.setSize(1240,850);await settleUI(win);assert.ok(await js(passage,anchor),'restoring the size preserves the passage too');
        });
        await check('a delayed delete cannot reset a different saved result or its scroll position',async()=>{
          await field('[aria-label="저장된 AI 분석"]',a);await waitFor(async()=>(await body())?.includes('결과'),'delete fixture');
          const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};deleteGate=gate;
          await click('.ai-result-picker .text-button');await gate.entered.promise;
          try{await field('[aria-label="저장된 AI 분석"]',b);await waitFor(async()=>(await body())?.includes('결과'),'other saved result');await advance();
            const before=await js(()=>({id:document.querySelector('[aria-label="저장된 AI 분석"]').value,scroll:document.querySelector('.ai-result-reader').scrollTop,text:document.querySelector('.ai-result-reader').textContent}));
            gate.release.resolve();await settleUI(win);await new Promise(resolve=>setTimeout(resolve,180));
            const after=await js(()=>({id:document.querySelector('[aria-label="저장된 AI 분석"]').value,scroll:document.querySelector('.ai-result-reader').scrollTop,text:document.querySelector('.ai-result-reader').textContent}));assert.deepEqual(after,before);
          }finally{gate.release.resolve();}
        });
        await check('a late state response cannot hide the current stop action',async()=>{
          await js(()=>window.assist.workspace('open',{id:'poll'}));await settleUI(win);
          const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};stateGate=gate;
          await js(()=>window.assist.workspace('open',{id:'timeline'}));await gate.entered.promise;
          stream={entered:Promise.withResolvers(),finish:Promise.withResolvers()};const pending=await call('ai-run',request(marker));await stream.entered.promise;
          try{await waitFor(()=>js(()=>document.querySelector('.ai-submit-row .secondary')?.textContent.includes('분석 중지')),'new running state');gate.release.resolve();await settleUI(win);
            assert.ok(await js(()=>document.querySelector('.ai-submit-row .secondary')?.textContent.includes('분석 중지')),'stale refresh cannot replace the pushed state');
          }finally{gate.release.resolve();stream.finish.resolve();await service.jobs.get(pending.id).completion;stream=null;}
        });
        await check('the rendered result preserves table tabs and hard-break spaces',async()=>{
          responseText='이름\t내용  \n둘째 줄  \n';const id=await run(marker);
          await waitFor(()=>js(id=>[...document.querySelector('[aria-label="저장된 AI 분석"]').options].some(row=>row.value===id),id),'format result option');
          await field('[aria-label="저장된 AI 분석"]',id);await waitFor(async()=>(await body())?.includes('이름'),'formatted body');assert.equal(await body(),responseText);
          const selected=await js(()=>{const pre=document.querySelector('.ai-result-reader pre'),range=document.createRange(),selection=window.getSelection();range.selectNodeContents(pre);selection.removeAllRanges();selection.addRange(range);const clipboard=new DataTransfer();const event=new ClipboardEvent('copy',{clipboardData:clipboard,bubbles:true,cancelable:true});pre.dispatchEvent(event);const text=clipboard.getData('text/plain');selection.removeAllRanges();return text;});assert.equal(selected,responseText);responseText=longText;
        });
        await check('broadcast toggles select only the named recordings for preview, disclosure and execution',async()=>{
          const record=async(title,days,live=false)=>{
            const at=Date.now()-days*86400000-120000;
            const row=engine.start(title,0,at);
            engine.ingest({id:'event-'+days,platform:'chzzk',userId:'fixture',text:'sample-'+days,timestamp:at+1000},at+1000);
            if(!live)await call('stop',{sessionId:row.id});
            return row;
          };
          const old=await record('시청자 참여 게임 · 결승전',3);
          await record('주말 합동 방송',2);
          const previous=await record('신작 게임 첫인상',1);
          const live=await record('시청자와 함께하는 저녁 토크',0,true);
          await call('state');await selectSession(previous);
          const open='[aria-label="AI 분석 범위 변경"]',all='[aria-label="방송 전체 선택"]';
          const list='.ai-broadcast-list button',apply='.ai-scope-dialog .primary';
          await click(open);
          const rows=await js(()=>[...document.querySelectorAll('.ai-broadcast-list button')].map(b=>[
            b.querySelector('.ai-broadcast-title').textContent,b.querySelector('time').textContent,b.getAttribute('aria-checked')]));
          assert.deepEqual(rows.slice(0,2).map(([title,,checked])=>[title,checked]),[[live.title,'false'],[previous.title,'true']]);
          assert.ok(rows.every(([,date])=>/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(date)));
          await click(all);await click(all);
          assert.equal(await js(s=>document.querySelector(s).disabled,apply),true);
          await click(list+':first-child');await click(list+':nth-child(4)');
          const verifyLayout=async name=>{
            await settleUI(win);
            const rect=await js(()=>{
              const dialog=document.querySelector('.ai-scope-dialog'), box=dialog.getBoundingClientRect();
              return {x:Math.floor(box.x)-8,y:Math.floor(box.y)-8,width:Math.ceil(box.width)+16,height:Math.ceil(box.height)+16,
                clips:dialog.scrollWidth>dialog.clientWidth+1||dialog.querySelector('.primary').getBoundingClientRect().bottom>innerHeight};
            });
            assert.equal(rect.clips,false);
            if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1'){
              const {clips,...crop}=rect;
              fs.writeFileSync(path.join(__dirname,'../release/'+name+'.png'),(await win.webContents.capturePage(crop)).toPNG());
            }
          };
          await verifyLayout('ai-broadcast-toggles');
          win.setContentSize(900,650);await call('text-scale-set',{scale:150});
          await waitFor(()=>js(()=>document.documentElement.dataset.textScale==='150'),'enlarged scope dialog');
          await click('.ai-scope-options button');await verifyLayout('ai-broadcast-filters');
          await call('text-scale-set',{scale:100});win.setSize(1240,850);
          await click(apply);
          await waitFor(()=>js(()=>document.querySelector('.ai-preview strong')?.textContent==='2 / 2건'),'only two chat entries');
          assert.deepEqual(lastPreview.scope.sessionIds,[live.id,old.id]);
          await click(open);await click(all);await click('[aria-label="AI 분석 범위 닫기"]');
          const before=service.latestJobId;
          await click('.ai-submit-row .primary');await waitFor(()=>service.latestJobId!==before,'selected recordings job');
          const job=service.jobs.get(service.latestJobId);await job.completion;
          assert.equal(job.status,'completed');
          assert.deepEqual(job.scopeSessionIds,[live.id,old.id]);assert.deepEqual(job.preview.scope.sessionIds,[live.id,old.id]);
          assert.match(consentDetail,/선택한 방송 2개/);assert.ok(consentDetail.includes(live.title)&&consentDetail.includes(old.title));
          assert.ok(!consentDetail.includes(previous.title));
          await call('stop',{sessionId:live.id});
        });
        await check('Markdown, scrolling and the submitted analysis draft survive a pane switch',async()=>{
          win.setContentSize(1410,930);
          const prompt='두 방송의 주요 반응과 시간대별 채팅 변화를 표로 정리해 주세요. 다음 방송에 활용할 아이디어도 제안해 주세요.';
          await field('[aria-label="AI 분석 기능"]','chat.reactions');
          await field('[aria-label="AI 분석 요청"]',prompt);
          await click('[aria-label="AI 분석 범위 변경"]');
          await field('[aria-label="AI 분석 플랫폼"]','chzzk');
          if(!await js(()=>!!document.querySelector('[aria-label="AI 분석 종료 시점"]')))await click('.ai-scope-options button');
          await field('[aria-label="AI 분석 종료 시점"]','10');
          await click('.ai-scope-dialog .primary');
          const draft=()=>js(()=>({
            preset:document.querySelector('[aria-label="AI 분석 기능"]').value,
            prompt:document.querySelector('[aria-label="AI 분석 요청"]').value,
            scope:document.querySelector('.ai-scope-summary span').textContent,
            identity:document.querySelector('.ai-identity-control input').checked,
          }));
          const before=await draft();
          assert.equal(before.preset,'chat.reactions');assert.equal(before.prompt,prompt);
          assert.match(before.scope,/방송 2개.*치지직.*00:10:00/);
          responseText=require('./fixtures/ai-report.cjs');
          const pane=name=>js(name=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(b=>b.textContent===name).click(),name);
          await waitFor(()=>js(()=>document.querySelector('.ai-submit-row .primary')?.disabled===false),'report request ready');
          const previous=service.latestJobId;
          stream={entered:Promise.withResolvers(),finish:Promise.withResolvers(),answer:responseText};
          await click('.ai-submit-row .primary');
          await waitFor(()=>service.latestJobId!==previous,'report request');
          const id=service.latestJobId;
          try {
            await stream.entered.promise;
            await waitFor(async()=> (await body())?.includes('stream begins'),'report started');
            await pane('개요');await waitFor(()=>js(()=>!document.querySelector('.ai-analysis-workspace')),'leave during request');
            await pane('AI 분석');await waitFor(async()=> (await body())?.includes('stream begins'),'return during request');
            assert.deepEqual(await draft(),before);assert.equal(service.latestJobId,id);
            assert.ok(await js(()=>!!document.querySelector('.ai-submit-row .secondary')));
          } finally {
            stream.finish.resolve();
            await service.jobs.get(id).completion;
            stream=null;
          }
          const ready=()=>js(id=>document.querySelector('[aria-label="저장된 AI 분석"]')?.value===id&&
            document.querySelectorAll('.ai-markdown table').length===2,id);
          await waitFor(ready,'GFM tables');await settleUI(win);
          assert.deepEqual(await js(()=>{
            const el=document.querySelector('.ai-result-reader');
            return [el.querySelectorAll('h2').length, el.querySelector('strong').textContent,
              el.querySelectorAll('tbody tr').length, getComputedStyle(el.querySelector('tr td:last-child')).textAlign,
              el.scrollHeight>el.clientHeight,el.scrollWidth<=el.clientWidth+1,el.scrollTop];
          }),[3,'시청자가 직접 다음 행동을 정하는 순간',8,'right',true,true,0]);
          const capture=async name=>{
            if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1')
              fs.writeFileSync(path.join(__dirname,'../release/ai-markdown-'+name+'.png'),(await win.webContents.capturePage()).toPNG());
          };
          await capture('top');
          const jump=()=>js(()=>{
            const reader=document.querySelector('.ai-result-reader');
            reader.scrollTop+=reader.querySelectorAll('h2')[1].getBoundingClientRect().top-reader.getBoundingClientRect().top-16;
            return reader.scrollTop;
          });
          const scrolled=await jump();assert.ok(scrolled>0);await settleUI(win);
          await pane('채팅 통계');await waitFor(()=>js(()=>!document.querySelector('.ai-analysis-workspace')),'pane closed');
          await pane('AI 분석');await waitFor(ready,'submitted result selected');await settleUI(win);
          await waitFor(()=>js(()=>!!document.querySelector('.ai-preview strong')),'preview restored');
          assert.deepEqual(await draft(),before);
          assert.equal(service.latestJobId,id);
          const restored=await js(()=>document.querySelector('.ai-result-reader').scrollTop);
          assert.ok(Math.abs(restored-scrolled)<=2,'scroll position after returning: '+restored+' vs '+scrolled);
          await capture('restored');
          win.setContentSize(900,650);await call('text-scale-set',{scale:150});await settleUI(win);
          await assertLayout(win,'scrollable Markdown with enlarged text');
          await capture('compact');
          await call('text-scale-set',{scale:100});win.setSize(1240,850);await settleUI(win);
          await js(()=>{const el=document.querySelector('.ai-result-reader');el.scrollTop=el.scrollHeight;});
          await settleUI(win);
          assert.ok(await js(()=>{const r=document.querySelector('.ai-result-reader');return r.querySelector('li:last-of-type code').getBoundingClientRect().bottom<=r.getBoundingClientRect().bottom;}));
          await click('.ai-identity-control input');await field('[aria-label="AI 분석 요청"]','아직 전송하지 않은 질문');
          const unsent=await draft();assert.notEqual(unsent.identity,before.identity);
          await pane('개요');await waitFor(()=>js(()=>!document.querySelector('.ai-analysis-workspace')),'overview');
          await pane('AI 분석');await waitFor(ready,'result with unsent draft');
          assert.deepEqual(await draft(),unsent);assert.equal(service.latestJobId,id);
        });
        await assertLayout(win,'AI analysis metadata and scope');
        if(failures.length)throw Error(failures.join('\n'));
        console.log('PASS: live preview, marker-only analysis, applied scopes, saved result labels/scope/scroll, independent deletion cancellation and omission disclosure.');clearTimeout(timeout);app.quit();
      }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
    });
  });require('../electron/main.cjs');
})().catch(error=>{console.error(error.stack);clearTimeout(timeout);app.exit(1);});
