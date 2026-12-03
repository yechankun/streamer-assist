// Actual encrypted records, chart DOM and IPC; no live accounts or transports.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['81','105','113','166','167'].includes(stage));
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup';const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('Telemetry chart timeout: '+phase);app.exit(1);},45000);
const tc=ms=>{const s=Math.floor(ms/1000);return[Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,'0')).join(':');};
app.once('browser-window-created',(_,win)=>{
 win.setOpacity(0);win.setSize(1240,850);win.webContents.setBackgroundThrottling(false);
 win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
  const field=async(label,value)=>{await waitFor(()=>js((label,value)=>{const e=document.querySelector('[aria-label="'+label+'"]');return e&&(e.tagName!=='SELECT'||[...e.options].some(o=>o.value===String(value)));},label,value),'field '+label);await js((label,value)=>{const e=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));},label,value);await settleUI(win);};
  const pane=async name=>{await js(name=>[...document.querySelectorAll('.telemetry-tabs [role="tab"]')].find(e=>e.textContent===name).click(),name);await settleUI(win);};
  const open=async session=>{await js(()=>[...document.querySelectorAll('nav button')].find(e=>e.textContent.includes('방송 타임라인')).click());await field('방송 기록 선택',engine.current?.id===session.id?'':session.id);await pane('타임라인');await waitFor(()=>js(()=>!!document.querySelector('.viewer-line')),'rendered viewer graph');};
  const create=async(offset,values)=>{await call('start',{title:'Fixture '+stage,offset});const session=engine.current;for(const [at,count]of values)engine.sampleViewers([{platform:'chzzk',live:count===null?null:true,viewers:count}],session.startedAt+at);await call('stop',{sessionId:session.id});return engine.sessions.find(row=>row.id===session.id);};
  const axes=()=>js(()=>({labels:[...document.querySelectorAll('.viewer-y-axis span')].map(e=>e.textContent),end:document.querySelector('.viewer-x-axis span:last-child')?.textContent,path:document.querySelector('.viewer-line')?.getAttribute('d')}));
  try{
   phase='case '+stage;
   if(stage==='81'){
    const single=await create(60,[[10000,7]]);await open(single);
    const markers=()=>js(()=>[...document.querySelectorAll('.viewer-sample')].map(e=>({x:+e.getAttribute('x1'),y:+e.getAttribute('y1'),width:parseFloat(getComputedStyle(e).strokeWidth),stroke:getComputedStyle(e).stroke,linecap:getComputedStyle(e).strokeLinecap,vector:getComputedStyle(e).vectorEffect})));
    console.log('Single-point geometry: '+JSON.stringify({...(await axes()),markers:await markers()}));
    assert.equal((await markers()).length,1,'a single valid sample must have a painted point');
    const separated=await create(60,[[0,3],[15000,null],[30000,7],[45000,null],[55000,5]]);await field('방송 기록 선택',separated.id);
    await waitFor(()=>js(()=>document.querySelector('.viewer-kpis strong')?.textContent==='5명'),'separated samples');
    const dots=await markers(),graph=await axes();assert.equal(dots.length,3);assert.equal((graph.path.match(/M/g)||[]).length,3);assert.equal((graph.path.match(/L/g)||[]).length,0);
    assert.ok(dots.every(dot=>dot.width>0&&dot.stroke!=='none'&&dot.linecap==='round'&&dot.vector==='non-scaling-stroke'&&dot.x>=38&&dot.x<=548&&dot.y>=28&&dot.y<=148));
    fs.writeFileSync(path.join(__dirname,'../release/telemetry-chart-isolated.png'),(await win.webContents.capturePage()).toPNG());
    const zero=await create(20,[[10000,0]]);await field('방송 기록 선택',zero.id);await waitFor(()=>js(()=>document.querySelector('.viewer-kpis strong')?.textContent==='0명'),'a real zero viewer sample');
    assert.equal((await markers()).length,1);assert.equal((await markers())[0].y,148);
    console.log('PASS #81: singleton samples, a real zero and each known point separated by failed lookups are painted without joining across missing data.');
   }else if(stage==='166'){
    for(const [seconds,lastAt]of[[20,10000],[180,60000]]){
     const session=await create(seconds,[[0,4],[lastAt,8]]);await open(session);const graph=await axes(),expected=tc(session.endedAt-session.startedAt);
     console.log('Elapsed chart domain: '+JSON.stringify({seconds,lastAt,actual:graph.end,expected}));assert.equal(graph.end,expected);
     const positions=[...graph.path.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map(m=>+m[1]);
     assert.ok(Math.abs(positions[1]-(38+lastAt/(session.endedAt-session.startedAt)*510))<.11,'the last sample uses the actual broadcast duration');
    }
    await call('start',{title:'Live elapsed axis',offset:45});const live=engine.current;
    engine.sampleViewers([{platform:'chzzk',live:true,viewers:4}],live.startedAt);await call('state');await open(live);await waitFor(()=>js(()=>document.querySelector('.viewer-kpis strong')?.textContent==='4명'),'live viewer sample');
    const before=(await axes()).end;await waitFor(async()=>(await axes()).end!==before,'live elapsed axis advances');
    const after=(await axes()).end,seconds=after.split(':').reduce((total,value)=>total*60+Number(value),0);
    assert.ok(Math.abs(seconds-(Date.now()-live.startedAt)/1000)<=1.1);await call('stop',{sessionId:live.id});
    console.log('PASS #166: short/long ended broadcasts and the advancing live axis use actual elapsed duration, including the unsampled tail.');
   }else if(stage==='167'){
    const session=await create(70,[[0,21],[30000,11],[60000,1]]);await open(session);const graph=await axes();
    const ys=[...graph.path.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map(m=>+m[2]);console.log('Odd-peak chart geometry: '+JSON.stringify({labels:graph.labels,ys}));
    assert.equal(graph.labels[1],'11');assert.ok(Math.abs(ys[1]-88)<.11,'eleven viewers must coincide with the middle grid labelled eleven');
    assert.deepEqual(graph.labels,['22','11','0']);console.log('PASS #167: an odd real peak uses an even scale ceiling so the integer midpoint label and the plotted value share a grid line.');
   }else if(stage==='113'){
    const session=await create(120,Array.from({length:10001},(_,i)=>[i*10,i===0?777:7]));
    const summary=await call('timeline-analysis',{sessionId:session.id});console.log('Long viewer history: '+JSON.stringify({samples:summary.viewers.length,peak:Math.max(...summary.viewers.map(p=>p.sources[0].count))}));
    assert.equal(summary.viewers.length,10001);await open(session);await waitFor(()=>js(()=>document.querySelectorAll('.viewer-kpis strong')[2]?.textContent==='777명'),'retained exact peak');
    assert.equal((await axes()).path.includes('NaN'),false);console.log('PASS #113: the first real peak survives sample 10,001 in encrypted analysis, IPC and the rendered peak KPI.');
   }else{
    await call('start',{title:'Sparse chat minutes',offset:240*60});const session=engine.current;
    for(const [minute,count]of[[0,500],[141,4],[143,8],[239,4]])for(let i=0;i<count;i++)engine.ingest({platform:'chzzk',id:minute+'-'+i,userId:'fixture',name:'Fixture',text:'fixture chat',timestamp:session.startedAt+minute*60000+i});
    await call('stop',{sessionId:session.id});await js(()=>[...document.querySelectorAll('nav button')].find(e=>e.textContent.includes('방송 타임라인')).click());await field('방송 기록 선택',session.id);await pane('채팅 통계');
    const bars=()=>js(()=>[...document.querySelectorAll('.chat-volume-chart i')].map(e=>({title:e.title,height:e.style.height})));
    await waitFor(async()=>(await bars()).some(row=>row.title.startsWith('03:59:00')),'rendered last occupied minute');let rows=await bars();console.log('Chat window: '+JSON.stringify({length:rows.length,first:rows[0],last:rows.at(-1)}));assert.equal(rows.length,100);
    assert.ok(rows[0].title.startsWith('02:21:00'));assert.equal(rows.find(row=>row.title.startsWith('02:22:00')).height,'0%');assert.equal(rows.find(row=>row.title.startsWith('02:23:00')).height,'100%');assert.equal(rows.find(row=>row.title.startsWith('03:59:00')).height,'50%');
    await field('분석 시작 분','140');await field('분석 종료 분','145');await waitFor(async()=>(await bars()).length===6,'explicit time window');rows=await bars();assert.equal(rows.filter(row=>row.height==='0%').length,4);assert.equal(rows.find(row=>row.title.startsWith('02:23:00')).height,'100%');
    console.log('PASS #105: the last 100 real minutes retain silent gaps; only visible bins set the height scale, and explicit time bounds retain their empty minutes.');
   }
   clearTimeout(timeout);app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL #'+stage+' '+phase+': '+error.stack);app.exit(1);}
 });
});require('../electron/main.cjs');
