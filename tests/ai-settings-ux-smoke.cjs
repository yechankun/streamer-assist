const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const {loadTestAdapters,fakeComponentManager}=require('./ai-test-adapters.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F23';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const models=()=>['model-a','model-b'].map(id=>({id,efforts:['default','low','high'],effortsReported:true}));
let service,main,inventory=models(),hold=null,phase='startup';const failures=[];
const timer=setTimeout(()=>{console.error('AI settings UX timeout at '+phase);app.exit(1);},60000);
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
async function call(win,action,payload={}){const result=await js(win,(a,p)=>window.assist.call(a,p),action,payload);assert.ok(result.ok,result.error);return result.data;}
async function workspace(win,action,payload={}){const result=await js(win,(a,p)=>window.assist.workspace(a,p),action,payload);assert.ok(result.ok,result.error);return result.data;}
async function click(win,selector){
  const status=await js(win,s=>{const el=document.querySelector(s);if(!el||el.disabled)return el?'disabled':'missing';el.focus();el.click();return 'clicked';},selector);
  assert.equal(status,'clicked',selector+' was '+status);await settleUI(win);
}
async function select(win,selector,value){
  const status=await js(win,(s,v)=>{
    const el=document.querySelector(s);
    if(!el||el.disabled)return el?'disabled':'missing';
    if(![...el.options].some(option=>!option.disabled&&option.value===v))return 'option unavailable';
    el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}));return 'selected';
  },selector,value);
  assert.equal(status,'selected',selector+' was '+status);await settleUI(win);
}
async function settings(win){await workspace(win,'open',{id:'settings',section:'ai'});await waitFor(()=>js(win,()=>!!document.querySelector('.ai-settings .ai-model-controls')),'AI settings');await settleUI(win);}
async function check(label,fn){phase=label;try{await fn();console.log('PASS: '+label);}catch(error){console.error('FAIL: '+label+': '+error.stack);failures.push(label+': '+error.message);}}
(async()=>{
  const adapters=await loadTestAdapters(),module=require('../electron/ai-service.cjs'),Actual=module.CommonAiService;
  module.CommonAiService=class extends Actual{constructor(options){super({...options,components:fakeComponentManager(adapters),runtime:{snapshot:()=>({components:[],byId:{}})},api:{listModels:async()=>{if(hold){const gate=hold;hold=null;gate.entered.resolve();return gate.release.promise;}return inventory;}}});service=this;}};
  app.on('browser-window-created',(_,win)=>{
    win.setOpacity(0);win.webContents.setBackgroundThrottling(false);if(main)return;main=win;
    win.webContents.once('did-finish-load',async()=>{
      try{
        win.setContentSize(1180,900);await call(win,'ai-state');await service.componentsReady;
        await call(win,'ai-provider-add',{providerId:'openai'});await call(win,'ai-key-save',{providerId:'openai',key:'fixture-only-key'});
        const save=payload=>call(win,'ai-save',{providerId:'openai',...payload});
        const fresh=async()=>{inventory=models();await call(win,'ai-models',{providerId:'openai',mode:'api'});await save({mode:'api',model:'model-a',effort:'low',enabled:true});};
        await fresh();await settings(win);
        await workspace(win,'open',{id:'poll'});const clone=await workspace(win,'new-window',{id:'poll'});let other;
        await waitFor(()=>{other=BrowserWindow.getAllWindows().find(row=>row!==win&&row.webContents.getURL()&&new URL(row.webContents.getURL()).searchParams.get('workspace')===clone.windowId);return!!other;},'second window');
        await waitFor(()=>js(other,()=>!!document.querySelector('[data-workspace-ready="true"]')),'second workspace');await settings(other);await settings(win);
        await check('an effort-only edit in a second open settings page preserves the newest model',async()=>{
          await waitFor(()=>js(win,()=>!document.querySelector('[aria-label="AI 추론 정도"]')?.disabled),'initial effort choices');
          await js(win,()=>{
            // Observe the commit that changes the model, before the new model's
            // asynchronous options can arrive. A polling test may miss this frame.
            const controls=document.querySelector('.ai-model-controls');
            const observer=new MutationObserver(()=>{
              if(controls.querySelector('[aria-label="AI 모델"]').value!=='model-b')return;
              window.__previousEffortSelectable=!controls.querySelector('[aria-label="AI 추론 정도"]').disabled;
              observer.disconnect();
            });
            observer.observe(controls,{subtree:true,attributes:true,childList:true});
          });
          await select(other,'[aria-label="AI 모델"]','model-b');await click(other,'.ai-settings-footer button.primary');
          await waitFor(()=>service.config(service.provider('openai')).model==='model-b','model saved in other window');
          await waitFor(()=>js(win,()=>document.querySelector('[aria-label="AI 모델"]')?.value==='model-b'),'other settings reflects saved model');
          assert.equal(await js(win,()=>window.__previousEffortSelectable),false,'the previous model effort must not be selectable on the new model');
          await waitFor(()=>js(win,()=>{const el=document.querySelector('[aria-label="AI 추론 정도"]');return el&&!el.disabled&&!!el.querySelector('option[value="high"]');}),'updated model effort options');
          await select(win,'[aria-label="AI 추론 정도"]','high');await click(win,'.ai-settings-footer button.primary');
          await waitFor(()=>service.config(service.provider('openai')).effort==='high','effort saved');assert.equal(service.config(service.provider('openai')).model,'model-b');
        });
        const binding={providerId:'openai',mode:'api',model:'model-a',effort:'low'};
        await fresh();await call(win,'ai-assignment-save',{scope:'default',binding});
        await click(win,'.ai-settings-navigation button:last-child');await waitFor(()=>js(win,()=>!!document.querySelector('.ai-group-binding [aria-label="AI 모델 목록 조회"]')),'assignment settings');
        await check('refreshing an inherited model list does not change its saved model or create a group override',async()=>{
          inventory=models().filter(row=>row.id==='model-b');await click(win,'.ai-group-binding [aria-label="AI 모델 목록 조회"]');
          await waitFor(()=>js(win,()=>document.querySelector('.ai-assignments-settings')?.getAttribute('aria-busy')==='false'),'refresh finished');
          assert.equal(Object.hasOwn(service.settings.assignments.groups,'chat'),false);assert.equal(service.settings.assignments.default.model,'model-a');
        });
        await fresh();await call(win,'ai-assignment-save',{scope:'group',id:'chat',binding});
        await waitFor(()=>js(win,()=>document.querySelector('.ai-group-binding [aria-label="AI 모델"]')?.value==='model-a'),'group binding');
        await check('a late model refresh cannot re-enable a group disabled from another window',async()=>{
          const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};hold=gate;
          await click(win,'.ai-group-binding [aria-label="AI 모델 목록 조회"]');await gate.entered.promise;
          await call(other,'ai-assignment-save',{scope:'group',id:'chat',binding:null});gate.release.resolve(models().filter(row=>row.id==='model-b'));
          await waitFor(()=>js(win,()=>document.querySelector('.ai-assignments-settings')?.getAttribute('aria-busy')==='false'),'late refresh finished');
          assert.equal(service.settings.assignments.groups.chat,null);assert.equal(service.snapshot().resolvedFunctions['chat.questions'].binding,null);
        });
        await check('replacing an API key clears stale selection until new models are queried',async()=>{
          await fresh();await click(win,'.ai-settings-navigation button:first-child');
          await waitFor(()=>js(win,()=>document.querySelector('[aria-label="AI 모델"]')?.value==='model-a'),'configured model');
          await call(other,'ai-key-save',{providerId:'openai',key:'replacement-fixture-only-key'});
          await waitFor(()=>js(win,()=>document.querySelector('.ai-settings-footer button.primary')?.disabled===true),'stale selection cannot be saved');
          assert.equal(service.config(service.provider('openai')).enabled,false);assert.deepEqual(service.modelRows(service.provider('openai'),'api'),[]);
          inventory=models().filter(row=>row.id==='model-b');await click(win,'[aria-label="AI 모델 목록 조회"]');
          await waitFor(()=>js(win,()=>document.querySelector('[aria-label="AI 모델"]')?.value==='model-b'),'new credential models');
          await click(win,'.ai-settings-footer button.primary');await waitFor(()=>service.config(service.provider('openai')).enabled,'fresh model saved');
          assert.equal(service.config(service.provider('openai')).model,'model-b');
        });
        await assertLayout(win,'AI assignment refresh');
        if(failures.length)throw Error(failures.join('\n'));
        console.log('PASS: two real settings windows preserve model/effort edits, inherited assignments and explicit AI off during refresh.');clearTimeout(timer);app.quit();
      }catch(error){console.error(phase+': '+error.stack);clearTimeout(timer);app.exit(1);}
    });
  });require('../electron/main.cjs');
})().catch(error=>{console.error(error.stack);clearTimeout(timer);app.exit(1);});
