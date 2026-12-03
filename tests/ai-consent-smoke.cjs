// Real Electron/IPC/encrypted records; adapter, model discovery and provider outputs are local fixtures.
const {app,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const {loadTestAdapters,fakeComponentManager}=require('./ai-test-adapters.cjs');
const {buildAiContext}=require('../electron/ai-context.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,service,holdBuild=null,onDialog=()=>Promise.resolve({response:0}),dialogs=0,apiCalls=0,sentPrompt;
dialog.showMessageBox=async(_win,options)=>{
  if(options.title==='AI 분석 자료 전송 확인'){dialogs++;return onDialog(options);}
  if(options.title==='선택 날짜 기록 삭제')return{response:1};
  return{response:0};
};
const platforms=require('../electron/platforms.cjs');
platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const failures=[];let phase='startup';
const timeout=setTimeout(()=>{console.error('AI consent timed out at '+phase);app.exit(1);},45000);
async function check(label,fn){phase=label;try{await fn();console.log('PASS: '+label);}catch(error){failures.push(label+': '+error.message);console.error('FAIL: '+label+': '+error.stack);}}
(async()=>{
  const adapters=await loadTestAdapters(),module=require('../electron/ai-service.cjs'),Actual=module.CommonAiService;
  module.CommonAiService=class extends Actual{constructor(options){
    super({...options,components:fakeComponentManager(adapters),
      runtime:{snapshot:()=>({components:[],byId:{}}),pin:async()=>path.join(profile,'fixture.exe'),release:()=>{}},
      cliModelReader:async()=>({models:[{id:'fixture-cli',effortsReported:true,efforts:['default']}]}),
      contextBuilder:async options=>{if(holdBuild){const held=holdBuild;holdBuild=null;held.entered.resolve();await held.release.promise;}return buildAiContext(options);},
      api:{listModels:async()=>[{id:'fixture-api'}],runApi:async({prompt,onText})=>{apiCalls++;sentPrompt=prompt;onText('fixture result');return{text:'fixture result'};}}
    });service=this;
  }};
  app.once('browser-window-created',(_,win)=>{
    win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load',async()=>{
      const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
      const raw=(action,payload={})=>js((a,p)=>window.assist.call(a,p),action,payload);
      const call=async(action,payload={})=>{const reply=await raw(action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
      const configure=mode=>call('ai-save',{providerId:'openai',enabled:true,mode,model:mode==='api'?'fixture-api':'fixture-cli',effort:'default'});
      const create=async(title,recording=false)=>{await call('start',{title,offset:180});const session=engine.current;engine.ingest({id:title,platform:'chzzk',userId:'fixture',text:'original '+title,timestamp:session.startedAt+70000});if(!recording)await call('stop',{sessionId:session.id});return session;};
      const request=session=>({providerId:'openai',prompt:'방송을 요약해 주세요',scope:{sessionId:session.id,platform:'chzzk',from:60000,to:120000}});
      try{
        await call('ai-state');await service.componentsReady;
        await call('ai-provider-add',{providerId:'openai'});await call('ai-key-save',{providerId:'openai',key:'fixture-not-a-real-key'});
        await call('ai-models',{providerId:'openai',mode:'api'});await call('ai-models',{providerId:'openai',mode:'cli'});await configure('api');
        let session=await create('범위 확인');
        await check('confirmation displays the selected broadcast-relative time range',async()=>{
          let detail;onDialog=async options=>{detail=options.detail;return{response:0};};await call('ai-run',request(session));
          assert.match(detail,/00:01:00\s*~\s*00:02:00/);assert.equal(apiCalls,0);
        });
        await check('changing CLI to API while preview is built requires a new confirmation',async()=>{
          await configure('cli');const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};holdBuild=gate;
          onDialog=async()=>({response:0});const before=dialogs,pending=raw('ai-run',request(session));
          await gate.entered.promise;await configure('api');gate.release.resolve();const reply=await pending;
          assert.equal(reply.ok,false);assert.match(reply.error,/변경/);assert.equal(dialogs,before);assert.equal(apiCalls,0);
        });
        await check('deleting raw records while confirmation is open blocks the provider request',async()=>{
          const ready=Promise.withResolvers(),answer=Promise.withResolvers();onDialog=options=>{ready.resolve(options);return answer.promise;};
          const pending=raw('ai-run',request(session));await ready.promise;
          const date=new Date(session.startedAt+70000).toLocaleDateString('sv-SE'),catalog=await call('timeline-calendar',{sessionId:session.id,dates:[date]});
          try{await call('timeline-delete-dates',{sessionId:session.id,dates:[date],token:catalog.token});}finally{answer.resolve({response:1});}
          const reply=await pending;if(reply.data?.id)await service.jobs.get(reply.data.id).completion;
          assert.equal(reply.ok,false);assert.match(reply.error,/변경|기록/);assert.equal(apiCalls,0);
        });
        await check('newly arriving records remain allowed by the confirmation disclosure',async()=>{
          session=await create('수신 중 확인',true);const ready=Promise.withResolvers(),answer=Promise.withResolvers();onDialog=()=>{ready.resolve();return answer.promise;};
          const before=apiCalls,pending=raw('ai-run',request(session));await ready.promise;
          engine.ingest({id:'arrival',platform:'chzzk',userId:'fixture',text:'new arrival',timestamp:session.startedAt+80000});
          answer.resolve({response:1});const reply=await pending;assert.ok(reply.ok,reply.error);await service.jobs.get(reply.data.id).completion;
          assert.equal(apiCalls,before+1);assert.match(sentPrompt.user,/new arrival/);assert.match(sentPrompt.user,/original/);
          await call('stop',{sessionId:session.id});
        });
        if(failures.length)throw Error(failures.join('\n'));
        clearTimeout(timeout);console.log('PASS: exact scope, immutable target selection, deletion revalidation and permitted live arrivals; no external provider was contacted.');app.quit();
      }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
    });
  });
  require('../electron/main.cjs');
})().catch(error=>{console.error(error.stack);clearTimeout(timeout);app.exit(1);});
