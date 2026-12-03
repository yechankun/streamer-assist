// Actual Electron/IPC, provider adapters, API transport and encrypted results;
// HTTP and CLI outputs are local fixtures. No account or external AI access.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const {loadTestAdapters,fakeComponentManager}=require('./ai-test-adapters.cjs');
const actualApi=require('../electron/ai-api.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F24';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
dialog.showMessageBox=async(_win,options)=>{assert.equal(options.title,'AI 분석 자료 전송 확인');return{response:1};};
let engine,service,phase='startup',canceled=false,cliArgs;
const timeout=setTimeout(()=>{console.error('AI protocol timeout: '+phase);app.exit(1);},45000);
const platformModule=require('../electron/platforms.cjs');platformModule.Platforms=class extends platformModule.Platforms{constructor(...args){super(...args);engine=this.engine;}};
(async()=>{
  const adapters=await loadTestAdapters(),module=require('../electron/ai-service.cjs'),Actual=module.CommonAiService;
  const {ComponentManager}=require('../electron/ai-components.cjs');
  const {buildPack}=require('../ai-connectors/scripts/build-pack.cjs');
  const manager=new ComponentManager({root:path.join(profile,'packed-adapters')});
  for(const id of Object.keys(adapters)){
    const pack=buildPack(id),checked=manager._verifyPackage(pack.envelopeBytes,id,pack.metadata.version);
    const directory=await manager._publishFiles(id,pack.metadata.version,pack.envelopeBytes,checked);
    adapters[id]=require(path.join(directory,checked.entry));
  }
  module.CommonAiService=class extends Actual{
    constructor(options){super({...options,components:fakeComponentManager(adapters),
      runtime:{snapshot:()=>({components:[],byId:{}}),pin:async()=>path.join(profile,'fixture.exe'),release(){}},
      cliModelReader:async()=>({models:[{id:'new-live-cli',efforts:['high','ultra'],effortsReported:true}]}),
      api:{listModels:async()=>[{id:'gemini-3.8-flash'}],runApi:options=>actualApi.runApi({...options,fetchImpl:async()=>new Response(new ReadableStream({start(controller){
        controller.enqueue(new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"Gemini billing fixture result"}]}}]}\n\ndata: {"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":100,"cachedContentTokenCount":40,"candidatesTokenCount":10,"thoughtsTokenCount":6,"totalTokenCount":116}}\n\n'));
      },cancel(){canceled=true;}}))})}
    });service=this;}
    async readQuota(){return null;}
    async runCli(options){cliArgs=options.args;options.onText('CLI advertised effort fixture result');return 'CLI advertised effort fixture result';}
  };
  app.once('browser-window-created',(_,win)=>{
    win.setOpacity(0);win.setSize(1240,850);win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load',async()=>{
      const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
      const call=async(a,p={})=>{const reply=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(reply.ok,reply.error);return reply.data;};
      const click=async selector=>{await waitFor(()=>js(s=>!!document.querySelector(s)&&!document.querySelector(s).disabled,selector),'enabled '+selector);await js(s=>document.querySelector(s).click(),selector);await settleUI(win);};
      const select=async(selector,value)=>{await waitFor(()=>js((s,v)=>[...document.querySelector(s)?.options||[]].some(row=>row.value===v),selector,value),'option '+value);await js((s,v)=>{const el=document.querySelector(s);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('change',{bubbles:true}));},selector,value);await settleUI(win);};
      const analysis=async()=>{await js(()=>window.assist.workspace('open',{id:'timeline'}));await waitFor(()=>js(()=>!!document.querySelector('[aria-label="타임라인 화면"]')),'timeline');await js(()=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(row=>row.textContent==='AI 분석').click());await waitFor(()=>js(()=>!!document.querySelector('.ai-analysis-workspace')),'analysis');};
      try{
        await call('ai-state');await service.componentsReady;await call('ai-provider-add',{providerId:'google'});await call('ai-key-save',{providerId:'google',key:'fixture-not-a-real-key'});
        await call('ai-models',{providerId:'google',mode:'api'});const binding={providerId:'google',mode:'api',model:'gemini-3.8-flash',effort:'high'};
        await call('ai-save',{...binding,enabled:true});await call('ai-assignment-save',{scope:'default',binding});
        await call('start',{title:'사용량 검증',offset:60});const source=engine.current;engine.ingest({platform:'chzzk',userId:'fixture',id:'source',text:'source transcript',timestamp:Date.now()});await call('stop',{sessionId:source.id});
        await analysis();await select('[aria-label="AI 분석 기능"]','broadcast.summary');
        phase='Gemini HTTP completion and billed token/cached cost UI';const before=service.latestJobId;
        await click('.ai-submit-row .primary');await waitFor(()=>service.latestJobId!==before,'API started');const id=service.latestJobId;await service.jobs.get(id).completion;
        const completed=service.getJob(id);assert.equal(completed.status,'completed',completed.error);assert.equal(canceled,true,'completion cancels the open HTTP stream');
        assert.equal(completed.usage.outputTokens,16);assert.equal(completed.usage.thinkingTokens,6);assert.equal(completed.cost.amount,.000108);
        await waitFor(()=>js(()=>document.querySelector('.ai-result-reader')?.textContent.includes('Gemini billing fixture result')),'API result');await click('.ai-result-details summary');
        const strip=await js(()=>document.querySelector('.ai-usage-strip').textContent);assert.match(strip,/100 \/ 16/);assert.match(strip,/40 \/ 6/);assert.match(strip,/\$0\.000108/);
        const encrypted=fs.readFileSync(service.resultsFile,'utf8');assert.equal(encrypted.includes('Gemini billing fixture result'),false,'results are encrypted');
        phase='CLI advertised effort can be selected, saved and executed';
        await call('ai-provider-add',{providerId:'openai'});await call('ai-models',{providerId:'openai',mode:'cli'});
        await js(()=>window.assist.workspace('open',{id:'settings',section:'ai'}));await waitFor(()=>js(()=>!!document.querySelector('.ai-settings')),'AI settings');
        await js(()=>[...document.querySelectorAll('.ai-provider')].find(row=>row.querySelector('strong')?.textContent==='OpenAI').click());
        await waitFor(()=>js(()=>document.querySelector('.ai-connection-heading h2')?.textContent==='OpenAI'),'OpenAI panel');
        await click('.ai-mode-switch button:first-child');await select('[aria-label="AI 모델"]','new-live-cli');await select('[aria-label="AI 추론 정도"]','ultra');
        await click('.ai-settings-footer .primary');
        const config=service.config(service.provider('openai'));assert.equal(config.effort,'ultra');
        await call('ai-assignment-save',{scope:'default',binding:{providerId:'openai',mode:'cli',model:'new-live-cli',effort:'ultra'}});
        await analysis();const previous=service.latestJobId;await click('.ai-submit-row .primary');await waitFor(()=>service.latestJobId!==previous,'CLI started');await service.jobs.get(service.latestJobId).completion;
        const cli=service.getJob(service.latestJobId);assert.equal(cli.status,'completed',cli.error);assert.ok(cliArgs.includes('model_reasoning_effort="ultra"'));
        await waitFor(()=>js(()=>document.querySelector('.ai-result-reader')?.textContent.includes('CLI advertised effort fixture result')),'CLI result');
        await assertLayout(win,'AI token cost and advertised effort');
        console.log('PASS: actual API transport completes an open stream; Gemini thinking/cache cost shown and encrypted; advertised CLI Ultra selected/saved/executed with actual adapter planning.');clearTimeout(timeout);app.quit();
      }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
    });
  });require('../electron/main.cjs');
})().catch(error=>{console.error(error.stack);clearTimeout(timeout);app.exit(1);});
