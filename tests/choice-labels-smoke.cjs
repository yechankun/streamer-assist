const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,rendered}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,selected=process.env.STREAMER_ASSIST_CHOICE_CASE||process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['276','324','302','302-restart'].includes(selected));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];require('node:crypto').randomInt=()=>0;
let manager,phase='startup';const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(...args){super(...args);manager=this;}};
const timeout=setTimeout(()=>{console.error('Choice labels timed out: '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_event,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const request=(action,payload={})=>js((a,p)=>window.assist.call(a,p),action,payload);
 const call=async(a,p={})=>{const r=await request(a,p);assert.ok(r.ok,r.error);return r.data;};
 const open=async id=>{const r=await js(id=>window.assist.workspace('open',{id}),id);assert.ok(r.ok,r.error);await settleUI(win);};
 const input=async(label,value)=>{await js((label,value)=>{const e=document.querySelector('main:not([hidden]) [aria-label="'+label+'"]');assertElement(e);function assertElement(e){if(!e)throw Error('Missing '+label);}Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));},label,value);await settleUI(win);};
 const click=async selector=>{await js(s=>document.querySelector(s).click(),selector);await settleUI(win);};
 const startDisabled=()=>js(()=>document.querySelector('main:not([hidden]) .primary:not(.icon-button)')?.disabled);
 const settled=()=>waitFor(()=>js(()=>document.querySelector('.roulette-setup-preview .wheel-frame')?.dataset.morphing==='false'),'settled wheel');
 const picture=()=>js(()=>[...document.querySelectorAll('.roulette-setup-preview g[data-segment-key]')].map(g=>({key:g.dataset.segmentKey,index:g.dataset.segment,retiring:g.dataset.retiring==='true',text:g.querySelector('text')?.textContent||'',fill:getComputedStyle(g.querySelector('path,circle')).fill})));
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  if(selected==='276'){
   phase='same Korean labels in number, donation and roulette forms';await call('demo');
   await open('poll');await input('투표 질문','Normalization');await input('선택지 1','가');await input('선택지 2','나');assert.equal(await startDisabled(),false,'distinct choices can start');
   await input('선택지 2','가'.normalize('NFD'));const duplicate=await startDisabled();console.log('Number poll canonical duplicate disabled: '+duplicate);assert.equal(duplicate,true);
   const rejected=await request('poll-start',{question:'Q',options:['가','가'.normalize('NFD')],platforms:['demo'],youtubeMethod:'chat',chatPrefix:'!'});assert.equal(rejected.ok,false);
   await open('donation');await input('도네 투표 질문','Donation');await input('도네 선택지 1','가');await input('도네 선택지 2','나');assert.equal(await startDisabled(),false);
   await input('도네 선택지 2','가'.normalize('NFD'));assert.equal(await startDisabled(),true);
   await open('roulette');await input('룰렛 항목 1','가');await input('룰렛 항목 2','나');assert.equal(await startDisabled(),false);
   await input('룰렛 항목 2','가'.normalize('NFD'));assert.equal(await startDisabled(),true);
   await input('룰렛 항목 1','가'.normalize('NFD'));await input('룰렛 항목 2','나');await call('draw-animations-set',{enabled:false});await click('.roulette-form-bottom .primary');await click('.roulette-spin');
   await waitFor(()=>js(()=>document.querySelector('.roulette-outcome strong')?.textContent==='가'),'canonical accepted winner');
   console.log('PASS #276: canonical Korean duplicates are blocked in real number, donation and roulette preparation.');
  }else if(selected==='324'){
   phase='format-only roulette candidate';await open('roulette');await input('룰렛 항목 1','Normal');await input('룰렛 항목 2','Other');assert.equal(await startDisabled(),false);
   await input('룰렛 항목 1','\u200b');await settled();const observed={disabled:await startDisabled(),visibleSlice:await js(()=>!!document.querySelector('.roulette-setup-preview [data-segment="0"]'))};console.log('Format-only candidate: '+JSON.stringify(observed));assert.equal(observed.disabled,true);assert.equal(observed.visibleSlice,false);
   const rejected=await request('roulette-spin',{instanceId:'roulette',requestId:'invisible',items:[{name:'\u200b',weight:1},{name:'Other',weight:1}]});assert.equal(rejected.ok,false);assert.equal(manager.rouletteRuns?.snapshot('roulette')??null,null);
   await input('룰렛 항목 1','👩‍💻');assert.equal(await startDisabled(),false,'a meaningful joined emoji remains a valid candidate');
   console.log('PASS #324: an invisible-only label cannot start, occupy a preview slice or select a winner.');
  }else if(selected==='302-restart'){
   phase='retained colours after restarting the app';await settleUI(win);
   const expected=JSON.parse(fs.readFileSync(path.join(profile,'choice-colours-proof.json'),'utf8'));
   const current=await js(()=>[...document.querySelectorAll('.roulette-stage [data-segment-key]')].map(g=>getComputedStyle(g.querySelector('path,circle')).fill));
   assert.deepEqual(current,expected);assert.deepEqual(manager.draft('roulette')['roulette.items'].map(item=>item.colorSlot),[1,2]);
   console.log('PASS #302 restart: canonical item renumbering retains the same colours after a full process restart.');
  }else{
   phase='slice identity while deleting the first entry';win.showInactive();win.setContentSize(1100,800);await open('roulette');
   await click('[aria-label="룰렛 항목 추가"]');
   for(let index=1;index<=3;index++)await input('룰렛 항목 '+index,'후보의이름을아주아주길게표시합니다'+index);
   await settled();const before=await picture(),retired=before[0].key;
   await js(()=>document.querySelector('[aria-label="룰렛 항목 1 삭제"]').click());await rendered(win);const during=await picture();
   console.log('Deleting first slice: '+JSON.stringify(during));assert.ok(during.some(row=>row.key===retired),'retiring slice is animated');
   const active=during.filter(row=>!row.retiring);assert.equal(new Set(active.map(row=>row.index)).size,active.length);assert.equal(new Set(active.map(row=>row.fill)).size,active.length);
   assert.deepEqual(active.map(row=>row.text),['1','2']);
   if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1'){const directory=path.join(__dirname,'../release/bug-fix-choice-labels');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'removing-first.png'),(await win.webContents.capturePage()).toPNG());}
   assert.equal(during.find(row=>row.key===retired).text,'');await settled();
   const after=await picture();assert.deepEqual(after.map(row=>row.fill),before.slice(1).map(row=>row.fill),'remaining choices keep their colours');
   assert.deepEqual(await js(()=>[...document.querySelectorAll('.roulette-item-color')].map(element=>getComputedStyle(element).backgroundColor)),after.map(row=>row.fill),'form swatches match the wheel');
   await call('draw-animations-set',{enabled:false});await click('.roulette-form-bottom .primary');await click('.roulette-spin');
   await waitFor(()=>js(()=>!!document.querySelector('.roulette-outcome.revealed')),'winner');
   const stageColours=await js(()=>[...document.querySelectorAll('.roulette-stage [data-segment-key]')].map(g=>getComputedStyle(g.querySelector('path,circle')).fill));assert.deepEqual(stageColours,after.map(row=>row.fill));
   win.webContents.reload();await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'reloaded workspace');await settleUI(win);
   assert.deepEqual(await js(()=>[...document.querySelectorAll('.roulette-stage [data-segment-key]')].map(g=>getComputedStyle(g.querySelector('path,circle')).fill)),stageColours);
   fs.writeFileSync(path.join(profile,'choice-colours-proof.json'),JSON.stringify(stageColours));
   console.log('PASS #302: deleted slices retire without duplicate labels/colours and remaining colours survive a spin and renderer reload.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
