// Actual start/update/copy IPC and rendered copy buttons. Only transport and
// clipboard endpoints are fixtures; the user's clipboard is never touched.
const {app,clipboard}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,platforms,copied='',writes=0,phase='startup';clipboard.writeText=text=>{copied=text;writes++;};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;engine=this.engine;this.status.youtube='연결됨';}pollConfiguration(targets){return{mode:'chat',platforms:targets};}};
const timeout=setTimeout(()=>{console.error('Chat guide timeout: '+phase);app.exit(1);},25000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p),call=async(a,p={})=>{const r=await raw(a,p);assert.ok(r.ok,r.error);return r.data;};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');const lengths=[];
  const question='질'.repeat(100),options=[1,2,3,4].map(i=>'같'.repeat(49)+i),prefix='!'+'투'.repeat(11);
  for(const kind of ['poll','donation']){
   phase=kind+' long live settings';const base={question:'Short question',options:['A','B'],platforms:['youtube'],chatPrefix:'!',timerSeconds:null,currency:'KRW',minimumMicros:1000000000,plural:true,youtubeMethod:'chat'};
   await call(kind+'-start',base);const get=()=>kind==='poll'?engine.poll:engine.audience.donationPoll;
   await call(kind+'-update',{...base,id:get().id,revision:0,question,options,optionIndices:[0,1,null,null],chatPrefix:prefix});
   await js(id=>window.assist.workspace('open',{id}),kind);await call('state');
   await js(()=>{const root=document.querySelector('main:not([hidden])');if(!root?.querySelector('.broadcast-poll'))[...root?.querySelectorAll('button')||[]].find(b=>b.textContent.includes('현황 보기'))?.click();});
   await waitFor(()=>js(()=>!!document.querySelector('main:not([hidden]) .broadcast-poll')),'active guide stage');
   const before=writes;await js(()=>[...document.querySelectorAll('main:not([hidden]) .broadcast-poll button')].find(b=>b.textContent.includes('참여 안내 복사')).click());
   await waitFor(()=>writes>before,'actual copied guide');lengths.push({kind,length:copied.length});
   assert.equal(get().question,question);assert.deepEqual(get().options,options);assert.equal(get().chatPrefix,prefix);
   for(let i=1;i<=4;i++)assert.ok(copied.includes(prefix+i+':'),'exact command '+i+' retained');assert.ok(copied.isWellFormed());
   if(kind==='donation'){assert.match(copied,/1,000 KRW당 1표/);assert.match(copied,/건별 내림/);assert.match(copied,/익명 후원 제외/);}else assert.match(copied,/선택 변경/);
   for(let i=1;i<=4;i++)platforms.receive({platform:'youtube',kind:kind==='poll'?'chat':'donation',id:kind+'-'+i,userId:kind+'-'+i,text:prefix+i,timestamp:Date.now(),...(kind==='donation'?{currency:'KRW',amountMicros:1000000000}:{})});
   await platforms.drain();assert.deepEqual(get().counts,[1,1,1,1],'all four retained commands are accepted by the real collector/engine');
   platforms.status.youtube='재연결 중';const old=writes,result=await raw(kind+'-copy');assert.equal(result.ok,false);assert.equal(writes,old);platforms.status.youtube='연결됨';
   await call(kind+'-stop',{id:get().id});
  }
  console.log('Actual copied guide lengths: '+JSON.stringify(lengths));assert.ok(lengths.every(row=>row.length<=200),'each YouTube guide must fit one chat message');
  console.log('PASS #213: real long live settings copy through rendered buttons in <=200 UTF-16 units, retaining all four working commands and payment/selection rules without editing poll content; disconnected copy still rejects.');clearTimeout(timeout);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL #213 '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
