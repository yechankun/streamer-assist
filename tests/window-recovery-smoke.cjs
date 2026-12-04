// Real hidden starts, native tray callbacks, native close and process restarts.
// The small display exists only in this process's injected display reader.
const {app,Menu}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['109','111','111-settings','111-home','108-0','108-1'].includes(stage));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:stage.startsWith('108-')}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';global.fetch=async()=>{throw Error('External HTTP disabled in window fixture');};require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const {WorkspaceLayout,makeTab}=require('../electron/workspace-layout.cjs');
if(stage!=='108-1'){const layout=new WorkspaceLayout(path.join(profile,'workspace-layout.json'));layout.update(next=>{next.windows[0].active='home';next.windows.push({id:'fixture-child',tabs:[makeTab('timeline','child-timeline'),makeTab('poll','child-poll'),makeTab('raffle','child-raffle')],active:stage==='111-settings'?'settings':stage==='111-home'?'home':'child-poll',hideInactive:false,hideTopbar:false});if(stage==='109')for(const row of next.windows)row.bounds={x:-2000,y:-2000,width:3500,height:2000};});}
let manager,main,trayMenu;const buildMenu=Menu.buildFromTemplate;Menu.buildFromTemplate=function(template){if(template.some(item=>item.label==='Streamer Assist 열기'))trayMenu=template;return buildMenu.call(this,template);};
const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(options){if(stage==='109'){const original=options.screen,reader=Object.create(original),display=original.getAllDisplays()[0];Object.defineProperty(reader,'getAllDisplays',{value:()=>[{...display,workArea:{x:0,y:0,width:800,height:600}}]});options={...options,screen:reader};}super(options);manager=this;main=options.main;}};
// These stages exercise a background launch even when the full runner is visible.
if(stage.startsWith('108-')&&!process.argv.includes('--hidden'))process.argv.push('--hidden');
const timeout=setTimeout(()=>{console.error('Window recovery timeout '+stage);app.exit(1);},35000);
const readyWindows=new WeakSet();app.on('browser-window-created',(_,target)=>target.once('ready-to-show',()=>readyWindows.add(target)));
app.once('browser-window-created',(_,win)=>{win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',async()=>{
 const js=(target,fn,...args)=>target.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js(main,(a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 try{
  await waitFor(()=>manager?.windows.has('fixture-child'),'restored secondary');const child=manager.windows.get('fixture-child');await waitFor(()=>js(child,()=>!!document.querySelector('[data-workspace-ready="true"]')),'secondary renderer');await waitFor(()=>js(main,()=>!!document.querySelector('[data-workspace-ready="true"]')),'primary renderer');await waitFor(()=>readyWindows.has(main)&&readyWindows.has(child),'both native ready-to-show events');
  if(stage==='109'){
   for(const target of [main,child]){const bounds=target.getBounds();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=800&&bounds.y+bounds.height<=600,JSON.stringify(bounds));const controls=await js(target,()=>[...document.querySelectorAll('.window-controls button')].map(node=>{const rect=node.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width};}));assert.ok(controls.length>=3);for(const rect of controls)assert.ok(rect.left>=0&&rect.right<=801&&rect.top>=0&&rect.bottom<=601&&rect.width>0);}
   console.log('PASS #109: both oversized offscreen saved windows restore inside an injected 800x600 work area, with actual native window controls visible. The OS display is unchanged.');
  }else if(stage.startsWith('111')){
   const expected=manager.layout.window('fixture-child').active;assert.notEqual(expected,manager.layout.window('fixture-child').tabs.find(tab=>tab.mode==='loaded').id);child.close();await waitFor(()=>!manager.windows.has('fixture-child'),'native secondary close');assert.equal(manager.layout.window('main').active,expected);
   const state=await js(main,()=>window.assist.workspace('state'));assert.equal(state.data.active,expected);assert.equal(state.data.tabs.filter(tab=>tab.mode==='loaded').length,3);await waitFor(()=>js(main,id=>id==='settings'?!!document.querySelector('.settings-tabs'):id==='home'?!!document.querySelector('[data-workspace-ready="true"] main:not([hidden])'):!!document.querySelector('[data-workspace-instance="'+id+'"]:not([hidden])'),expected),'returned active screen');
   console.log('PASS #111 '+stage+': native close keeps all three loaded tools and activates the actual working screen in the primary window.');
  }else{
   assert.equal(main.isVisible(),false);assert.equal(child.isVisible(),false);
   if(stage==='108-0')console.log('PASS #108 setup: actual hidden startup keeps the saved primary and secondary windows hidden before normal exit.');
   else{assert.ok(trayMenu);trayMenu.find(item=>item.label==='Streamer Assist 열기').click();await waitFor(()=>main.isVisible()&&child.isVisible(),'tray opens saved secondary too');
    for(const target of [main,child])target.hide();await call('tray-set',{enabled:false});await waitFor(()=>main.isVisible()&&child.isVisible(),'disabling tray reveals hidden workspace');console.log('PASS #108: actual hidden restart then native tray-open restores both windows; disabling tray while all windows are hidden restores an accessible workspace.');}
  }
  clearTimeout(timeout);app.quit();
 }catch(error){console.error('FAIL '+stage+': '+error.stack);clearTimeout(timeout);app.exit(1);}
});});require('../electron/main.cjs');
