// Original encrypted records and the real renderer/IPC/context builder. Only
// external provider output and the transmission confirmation are fixtures.
const {app,dialog,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const {loadTestAdapters,fakeComponentManager}=require('./ai-test-adapters.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,service,phase='startup',destination,requests=[],sent=[];
const platformModule=require('../electron/platforms.cjs');platformModule.Platforms=class extends platformModule.Platforms{constructor(...args){super(...args);engine=this.engine;}};
dialog.showSaveDialog=async()=>({canceled:false,filePath:destination});dialog.showMessageBox=async(_win,options)=>{assert.equal(options.title,'AI 분석 자료 전송 확인');return{response:1};};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{const result=await callback(event,action,...args);requests.push({action,input:args[0],result});return result;}:callback);
const timeout=setTimeout(()=>{console.error('Elapsed scope timeout: '+phase);app.exit(1);},60000);
(async()=>{
 const adapters=await loadTestAdapters(),module=require('../electron/ai-service.cjs');module.CommonAiService=class extends module.CommonAiService{constructor(options){super({...options,components:fakeComponentManager(adapters),api:{listModels:async()=>[{id:'range-fixture'}],runApi:async({prompt,onText})=>{sent.push(JSON.parse(prompt.user.split('## Selected timeline data\n')[1]));onText('범위 검사 완료');return{text:'범위 검사 완료'};}}});service=this;}};
 app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(action,input={})=>{const result=await js((a,p)=>window.assist.call(a,p),action,input);assert.ok(result.ok,result.error);return result.data;};
  const fields=async(values)=>{await waitFor(()=>js(values=>Object.keys(values).every(label=>!!document.querySelector('[aria-label="'+label+'"]')),values),'range fields');await js(values=>{for(const[label,value]of Object.entries(values)){const node=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(node.tagName==='SELECT'?HTMLSelectElement.prototype:node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));}},values);};
  const tab=async name=>{await js(name=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(button=>button.textContent===name).click(),name);await settleUI(win);};
  const near=(left,right)=>left!=null&&Math.abs(left-right)<.001;
  const response=async(action,session,from,to)=>{let found;await waitFor(()=>{found=requests.findLast(row=>row.action===action&&row.input?.sessionId===session.id&&row.input.platform==='chzzk'&&near(row.input.from,Number(from)*60000)&&near(row.input.to,Number(to)*60000)&&row.result.ok);return!!found;},action+' scope response');return found;};
  try{
   await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.setContentSize(1240,850);
   const startedAt=Date.now()-600000;engine.start('소수 분 경계',0,startedAt);const session=engine.current;
   const offsets=[245999,246000,246001,269999,270000,270001,497999,498000,498001,503999,504000,504001];
   for(const platform of ['chzzk','twitch'])for(const at of offsets)engine.ingest({platform,kind:'chat',id:platform+'-'+at,userId:platform+'-'+at,name:'Viewer '+at,text:'boundary '+at,timestamp:startedAt+at},Date.now());
   await call('stop',{sessionId:session.id});await call('ai-state');await service.componentsReady;await call('ai-provider-add',{providerId:'openai'});await call('ai-key-save',{providerId:'openai',key:'range-fixture-not-a-real-key'});await call('ai-models',{providerId:'openai',mode:'api'});
   const binding={providerId:'openai',mode:'api',model:'range-fixture',effort:'default'};await call('ai-save',{...binding,enabled:true});await call('ai-assignment-save',{scope:'default',binding});
   await js(()=>window.assist.workspace('open',{id:'timeline'}));await fields({'방송 기록 선택':session.id});
   const cases=[['4','4.1'],['4.1','4.1'],['4.1','4.2'],['4.49','4.5'],['8.3','8.4']],observations=[];
   for(const[from,to]of cases){
    phase='statistics/history/export '+from+'–'+to;const low=Math.round(Number(from)*60000),high=Math.round(Number(to)*60000),expected=offsets.filter(at=>at>=low&&at<=high);
    await tab('채팅 통계');requests=[];await fields({'기록 플랫폼':'chzzk','분석 시작 분':from,'분석 종료 분':to});
    const analysis=await response('timeline-analysis',session,from,to),participants=await response('timeline-participants',session,from,to);
    await waitFor(()=>js(count=>document.querySelector('.chat-volume-chart small')?.textContent.includes(count+'개'),analysis.result.data.chats),'rendered scoped statistics');
    await waitFor(()=>js(()=>document.querySelector('.participant-area')?.getAttribute('aria-busy')==='false'),'scoped roster ready');
    destination=path.join(profile,'scope-'+from+'-'+to+'.jsonl');await js(()=>document.querySelector('.ai-data-panel button.primary').click());await waitFor(()=>fs.existsSync(destination),'scope export');
    const exported=fs.readFileSync(destination,'utf8').trim().split('\n').map(JSON.parse).filter(row=>row.type==='chat').map(row=>row.at).sort((a,b)=>a-b);
    await tab('채팅·후원');await fields({'채팅 기록 방송 범위':session.id});requests=[];await fields({'전체 기록 플랫폼':'chzzk','기록 시작 분':from,'기록 종료 분':to});
    const history=await response('timeline-history',session,from,to);await waitFor(()=>js(count=>document.querySelector('.history-records')?.getAttribute('aria-busy')==='false'&&Number(document.querySelector('.history-records')?.dataset.loadedCount)===count,history.result.data.events.length),'rendered scoped originals');
    observations.push({from,to,expected,statistics:analysis.result.data.chats,participants:participants.result.data.total,history:history.result.data.events.map(row=>row.at).sort((a,b)=>a-b),exported,request:[analysis.input.from,analysis.input.to]});
   }
   console.log('Decimal timeline observations: '+JSON.stringify(observations));
   phase='AI single-point range and submitted evidence';await tab('AI 분석');await fields({'AI 분석 요청':'경계 채팅을 정리하세요'});const ai=[];
   for(const[from,to]of cases){
    phase='AI scope '+from+'–'+to;
    // The service finishes before the renderer receives the completed job.
    // Check readiness and click in the same renderer turn.
    await waitFor(()=>js(()=>{
      const edit=document.querySelector('[aria-label="AI 분석 범위 변경"]:enabled');
      if (!edit) return false;
      edit.click();
      return true;
    }),'enabled scope editor for '+phase);
    await fields({'AI 분석 플랫폼':'chzzk','AI 분석 시작 시점':from,'AI 분석 종료 시점':to});requests=[];await js(()=>[...document.querySelectorAll('.ai-scope-dialog button,dialog button')].find(button=>button.textContent==='범위 적용').click());
    let preview;await waitFor(()=>{preview=requests.findLast(row=>row.action==='ai-preview'&&near(row.input?.scope?.from,Number(from)*60000)&&near(row.input?.scope?.to,Number(to)*60000)&&row.result.ok);return!!preview;},'decimal AI preview');
    await waitFor(()=>js(total=>document.querySelector('.ai-preview strong')?.textContent===total+' / '+total+'건',preview.result.data.totalEvents),'rendered AI preview');
    const runEnabled=await js(()=>![...document.querySelectorAll('.ai-analysis-workspace button')].find(button=>button.textContent.includes('분석 실행')).disabled);let evidence=[];
    if(runEnabled){const count=sent.length;await js(()=>[...document.querySelectorAll('.ai-analysis-workspace button')].find(button=>button.textContent.includes('분석 실행')).click());await waitFor(()=>sent.length>count,'fixture provider evidence');await waitFor(()=>!['preparing','running'].includes(service.snapshot().job?.status),'AI run completes');evidence=sent.at(-1).sampledEvents.map(row=>row.relativeMs).sort((a,b)=>a-b);}
    ai.push({from,to,preview:preview.result.data.totalEvents,runEnabled,evidence,request:[preview.input.scope.from,preview.input.scope.to]});
   }
   console.log('Decimal AI observations: '+JSON.stringify(ai));
   fs.writeFileSync(path.join(__dirname,'../release/bug-fix-elapsed-scope-'+(process.env.STREAMER_ASSIST_ELAPSED_PROOF||'after')+'.png'),(await win.webContents.capturePage()).toPNG());await assertLayout(win,'fractional scope');
   for(const row of observations){assert.equal(row.statistics,row.expected.length,'statistics includes exact millisecond boundaries');assert.equal(row.participants,row.expected.length);assert.deepEqual(row.history,row.expected);assert.deepEqual(row.exported,row.expected);assert.deepEqual(row.request,[Math.round(Number(row.from)*60000),Math.round(Number(row.to)*60000)]);}
   for(let i=0;i<ai.length;i++){const row=ai[i];assert.equal(row.preview,observations[i].expected.length);assert.equal(row.runEnabled,true);assert.deepEqual(row.evidence,observations[i].expected);}
   console.log('PASS #288: fractional start/end and a single-point range select identical original records, statistics, viewers, JSONL, AI preview and submitted evidence; the other platform stays excluded.');clearTimeout(timeout);app.quit();
  }catch(error){console.error('FAIL #288 '+phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
 }));require('../electron/main.cjs');
})().catch(error=>{console.error(error.stack);clearTimeout(timeout);app.exit(1);});
