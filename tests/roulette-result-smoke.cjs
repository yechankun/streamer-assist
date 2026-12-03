// Actual editor, weighted draw, result glyphs and scroll viewport at 150%.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let ticket=0;require('node:crypto').randomInt=max=>max===12?ticket:0;
let phase='startup';const timeout=setTimeout(()=>{console.error('Roulette result timeout '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 win.setOpacity(0);win.setContentSize(900,650);win.webContents.setBackgroundThrottling(false);
 const before=process.env.STREAMER_ASSIST_ROULETTE_RESULT_BEFORE==='1',stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART,animate=stage==='1';
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
 const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const click=async selector=>{await waitFor(()=>js(s=>!!document.querySelector(s)&&!document.querySelector(s).disabled,selector),'click '+selector);await js(s=>document.querySelector(s).click(),selector);await settleUI(win);};
 const input=async(label,value)=>{await js((l,v)=>{const e=document.querySelector('[aria-label="'+l+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));},label,value);await settleUI(win);};
 const measure=()=>js(()=>{
  const name=document.querySelector('.roulette-outcome strong'),bounds=name.getBoundingClientRect(),label=name.firstChild,range=document.createRange();range.setStart(label,label.length-2);range.setEnd(label,label.length);const glyphs=[...range.getClientRects()].filter(r=>r.width>0),ol=document.querySelector('.roulette-legend'),row=ol.querySelector('.chosen'),viewport=ol.getBoundingClientRect(),chosen=row.getBoundingClientRect();
  const inside=(r,p)=>r.left>=p.left-1&&r.right<=p.right+1&&r.top>=p.top-1&&r.bottom<=p.bottom+1;
  // Font glyph bounds can extend past a line box. Test actual clipping ancestors,
  // rather than treating visible font overhang as clipped text.
  const clip={left:0,top:0,right:innerWidth,bottom:innerHeight};
  for(let node=name;node;node=node.parentElement){const style=getComputedStyle(node),box=node.getBoundingClientRect();if(style.overflowX!=='visible'){clip.left=Math.max(clip.left,box.left);clip.right=Math.min(clip.right,box.right);}if(style.overflowY!=='visible'){clip.top=Math.max(clip.top,box.top);clip.bottom=Math.min(clip.bottom,box.bottom);}}
  const all=document.createRange();all.selectNodeContents(name);const full=[...all.getClientRects()].filter(r=>r.width>0);
  return{name:name.textContent,fullVisible:full.every(r=>inside(r,clip)),suffixVisible:glyphs.every(r=>inside(r,clip)),legendVisible:inside(chosen,viewport),scrollTop:ol.scrollTop,lines:full.length,width:bounds.width,selected:Number(row.dataset.itemIndex),angle:Number(document.querySelector('.roulette-disc').dataset.wheelAngle),middle:Number(document.querySelector('.roulette-stage [data-segment="'+row.dataset.itemIndex+'"]').dataset.middleAngle),focus:document.activeElement?.className};
 });
 const shot=async suffix=>{const directory=path.join(__dirname,'../release/bug-fix-roulette-result');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,(before?'before':'after')+'-'+stage+'-'+suffix+'.png'),(await win.webContents.capturePage()).toPNG());};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');await js(()=>window.assist.workspace('open',{id:'roulette'}));await settleUI(win);await call('text-scale-set',{scale:150});await call('draw-animations-set',{enabled:animate});
  for(let i=2;i<12;i++)await click('[aria-label="룰렛 항목 추가"]');const prefix='선택된모든사람들이함께확인할수있도록충분히길게표시하는같은이름'.repeat(2).slice(0,47),names=Array.from({length:12},(_,i)=>i===0?prefix+'A팀':i===11?prefix+'B팀':'후보 '+(i+1));
  for(let i=0;i<12;i++)await input('룰렛 항목 '+(i+1),names[i]);await click('.roulette-form-bottom .primary');
  for(const selected of [0,11]){
   phase='winner '+selected+' animation '+animate;ticket=selected;await js(()=>{document.querySelector('.roulette-legend').scrollTop=0;document.querySelector('.roulette-spin').focus();});await click('.roulette-spin');await waitFor(()=>js(i=>document.querySelector('.roulette-outcome')?.dataset.winnerIndex===String(i)&&!document.querySelector('.roulette-spin').disabled,selected),'finished weighted draw',9000);await waitFor(()=>js(()=>document.querySelector('.roulette-outcome').getAnimations().every(a=>a.playState==='finished'||a.playState==='idle')),'settled reveal');await settleUI(win);
   const result=await measure();console.log('Winning label '+JSON.stringify({before,stage,animate,...result}));assert.equal(result.name,names[selected]);assert.equal(result.selected,selected);assert.ok(Math.min((result.angle+result.middle)%360,360-(result.angle+result.middle)%360)<.01,'unchanged pointer/result agreement');await shot(selected);
   if(before){assert.equal(result.fullVisible,false);if(selected===11)assert.equal(result.legendVisible,false);}
   else{assert.equal(result.fullVisible,true,'the complete name is painted inside its actual box and viewport');assert.equal(result.suffixVisible,true,'A/B team suffix is visible');assert.equal(result.legendVisible,true,'the highlighted winner is within the legend viewport');assert.equal(result.focus.includes('roulette-spin'),true,'result reveal preserves spin-button focus');await assertLayout(win,'roulette result 900x650 at 150 percent');}
  }
  if(!before){
   await call('text-scale-set',{scale:100});await call('text-scale-set',{scale:150});win.setContentSize(1100,800);await settleUI(win);win.setContentSize(900,650);await settleUI(win);assert.equal((await measure()).legendVisible,true,'resizing and scaling preserve winner visibility');
   win.webContents.reload();await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));await waitFor(()=>js(()=>!!document.querySelector('.roulette-outcome strong')),'restored result');await settleUI(win);const restored=await measure();assert.equal(restored.fullVisible,true);assert.equal(restored.legendVisible,true);assert.equal(restored.name,names[11]);
  }
  clearTimeout(timeout);console.log((before?'REPRODUCED':'PASS')+' #234: complete A/B team names and selected legend row, animation '+animate);app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL roulette result '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
