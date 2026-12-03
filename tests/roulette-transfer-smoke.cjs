const {app,BrowserWindow,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('node:crypto').randomInt=()=>0;require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let workspace,main,hold=null,waiting=false,phase='startup',requests=0;
const windows=require('../electron/workspace-windows.cjs');windows.WorkspaceWindows=class extends windows.WorkspaceWindows{constructor(...args){super(...args);workspace=this;}};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,callback)=>handle(channel,channel==='assist:call'?async(event,action,...args)=>{if(event.sender.isDestroyed())return{ok:false,error:'closed test sender'};if(action==='roulette-spin')requests++;const result=await callback(event,action,...args);if(action==='roulette-spin'&&hold){waiting=true;await hold.promise;waiting=false;}return result;}:callback);
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
const call=async(win,action,payload={})=>{const r=await js(win,(a,p)=>window.assist.call(a,p),action,payload);assert.ok(r.ok,r.error);return r.data;};
const ws=async(win,action,payload={})=>{const r=await js(win,(a,p)=>window.assist.workspace(a,p),action,payload);assert.ok(r.ok,r.error);return r.data;};
const loaded=win=>waitFor(()=>js(win,()=>!!document.querySelector('[data-workspace-ready="true"]')),'window ready');
const open=async(win,id)=>{await ws(win,'open',{id});await settleUI(win);};
const root=id=>'[data-workspace-instance="'+id+'"] ';
const click=async(win,id,selector)=>{await js(win,s=>document.querySelector(s).click(),root(id)+selector);await settleUI(win);};
async function setup(win,id){await open(win,id);if(await js(win,s=>!!document.querySelector(s),root(id)+'.roulette-stage'))await click(win,id,'.roulette-stage-heading button');for(let i=1;i<=2;i++)await js(win,(s,v)=>{const e=document.querySelector(s);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));},root(id)+'[aria-label="룰렛 항목 '+i+'"]','원래 항목 '+i);await settleUI(win);await click(win,id,'.roulette-form-bottom .primary');}
async function pending(win,id){hold=Promise.withResolvers();await click(win,id,'.roulette-spin');await waitFor(()=>waiting,'real spin reply held');}
async function release(){hold.resolve();hold=null;await waitFor(()=>!waiting,'reply released');}
const winner=(win,id)=>js(win,s=>document.querySelector(s+'.roulette-outcome strong')?.innerText,root(id));
const timeout=setTimeout(()=>{console.error('Roulette transfer timeout: '+phase);app.exit(1);},60000);
app.on('browser-window-created',(_event,win)=>{if(main)return;main=win;win.webContents.once('did-finish-load',async()=>{
 try{
  await loaded(main);main.setContentSize(1280,850);const selected=process.env.STREAMER_ASSIST_ROULETTE_TRANSFER_CASE;
  if(!selected||selected==='185'){
   phase='pending spin is locked against list reset';await call(main,'draw-animations-set',{enabled:false});await setup(main,'roulette');await pending(main,'roulette');const snapshot=workspace.snapshot(main),reply=await js(main,()=>window.assist.workspace('roulette-reset'));console.log('Pending reset observation: '+JSON.stringify({spinning:snapshot.rouletteSpinning.roulette,resetAccepted:reply.ok}));assert.equal(reply.ok,false,'reset must not discard a pending draw');assert.equal(snapshot.rouletteSpinning.roulette,true);await release();await waitFor(async()=>await winner(main,'roulette')==='원래 항목 1','the same pending winner survives');console.log('PASS #185: reset cannot discard a pending weighted draw.');
  }
  if(!selected||selected==='150'){
   phase='import during a pending draw preserves the original roulette';await call(main,'draw-animations-set',{enabled:false});await setup(main,'roulette');await pending(main,'roulette');await open(main,'poll');await ws(main,'roulette-import',{source:'poll',title:'별도 투표 결과',items:[{name:'새 항목 A',weight:3},{name:'새 항목 B',weight:1}]});const snapshot=workspace.snapshot(main),target=snapshot.active;console.log('Pending import observation: '+JSON.stringify({target,original:snapshot.drafts.roulette?.imported?.title||null}));assert.notEqual(target,'roulette','import creates a separate roulette rather than replacing the pending one');await release();await open(main,'roulette');await waitFor(async()=>await winner(main,'roulette')==='원래 항목 1','original winner preserved after import');await open(main,target);assert.deepEqual(await js(main,s=>[...document.querySelectorAll(s+'.roulette-legend li > span')].map(e=>e.innerText),root(target)),['새 항목 A','새 항목 B']);console.log('PASS #150: importing a different result cannot replace a pending draw or its winner.');
  }
  if(!selected||selected==='149'){
   phase='sending poll results never overwrites a different saved roulette';await setup(main,'roulette');await open(main,'poll');await ws(main,'roulette-import',{source:'poll',title:'추가 투표 결과',items:[{name:'추가 A',weight:2},{name:'추가 B',weight:1}]});const snapshot=workspace.snapshot(main);console.log('Idle import observation: '+JSON.stringify({target:snapshot.active,original:snapshot.drafts.roulette?.imported?.title||null}));assert.notEqual(snapshot.active,'roulette');await open(main,'roulette');assert.deepEqual(await js(main,s=>[...document.querySelectorAll(s+'.roulette-legend li > span')].map(e=>e.innerText),root('roulette')),['원래 항목 1','원래 항목 2']);console.log('PASS #149: sending results creates a separate roulette and preserves the existing saved list.');
  }
  if(!selected||selected==='258'){
   phase='a cloned pending roulette shares the original operation';await call(main,'draw-animations-set',{enabled:true});await setup(main,'roulette');const before=requests;await pending(main,'roulette');const clone=await ws(main,'new-window',{id:'roulette'}),child=workspace.windows.get(clone.windowId);await loaded(child);await settleUI(child);const disabled=await js(child,s=>document.querySelector(s+'.roulette-spin').disabled,root(clone.id));console.log('Pending clone observation: '+JSON.stringify({disabled,spinning:workspace.snapshot(child).rouletteSpinning[clone.id]}));assert.equal(disabled,true,'the new window must not offer a second draw while the first is pending');await release();await waitFor(async()=>await winner(main,'roulette')==='원래 항목 1'&&await winner(child,clone.id)==='원래 항목 1','both windows show the same original result',8500);assert.equal(requests-before,1,'cloning must not select another winner');child.close();await waitFor(()=>child.isDestroyed(),'clone closed');console.log('PASS #258: a pending clone shares one draw and both copies receive its result.');
  }
  if(!selected||selected==='97'){
   phase='closing the requesting window preserves its pending result in the destination';await call(main,'draw-animations-set',{enabled:false});await setup(main,'roulette');const clone=await ws(main,'new-window',{id:'roulette'}),child=workspace.windows.get(clone.windowId);await loaded(child);await setup(child,clone.id);await pending(child,clone.id);child.close();await waitFor(()=>child.isDestroyed(),'requesting window closed');await open(main,clone.id);await release();await waitFor(async()=>await winner(main,clone.id)==='원래 항목 1','destination receives the pending winner after source destruction',1500);console.log('PASS #97: the original result survives source destruction and tab transfer.');
  }
  clearTimeout(timeout);console.log('PASS: pending roulette ownership, cloning, imports and reset protection.');app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
});});
require('../electron/main.cjs');
