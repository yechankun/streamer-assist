// Real renderer, IPC and weighted draws in a temporary profile; no live accounts.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('node:crypto').randomInt=()=>0; // First positive entry, real minimum draw duration.
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let phase='startup';const timeout=setTimeout(()=>{console.error('Roulette display timeout: '+phase);app.exit(1);},60000);
app.once('browser-window-created',(_event,win)=>win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const click=async s=>{await js(s=>document.querySelector(s).click(),s);await settleUI(win);};
  const input=async(s,value)=>{await js((s,v)=>{const e=document.querySelector(s);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));},s,String(value));await settleUI(win);};
  const setup=async(items)=>{
    if(await js(()=>!!document.querySelector('.roulette-stage')))await click('.roulette-stage-heading button');
    while(await js(()=>document.querySelectorAll('.roulette-item-list li').length)>2)await click('.roulette-item-list li:last-child button[aria-label$="삭제"]');
    for(let i=2;i<items.length;i++)await click('[aria-label="룰렛 항목 추가"]');
    for(let i=0;i<items.length;i++){await input('[aria-label="룰렛 항목 '+(i+1)+'"]',items[i].name);await input('[aria-label="룰렛 가중치 '+(i+1)+'"]',items[i].weight);}
    await waitFor(()=>js(()=>document.querySelector('.roulette-setup-preview .wheel-frame')?.dataset.morphing==='false'),'settled preview');
  };
  const start=()=>click('.roulette-form-bottom .primary');
  const checkCaptions=async()=>{
    const labels=await js(()=>[...document.querySelectorAll('.roulette-stage [data-segment] text')].map(e=>{
      const {a,b}=e.getScreenCTM();
      return [e.textContent,Math.atan2(b,a)*180/Math.PI];
    }));
    assert.ok(labels.length>0 && labels.every(([,degrees])=>Math.abs(degrees)<0.01),'stationary labels read left to right '+JSON.stringify(labels));
  };
  const shot=async name=>{if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS!=='1')return;const directory=path.join(__dirname,'../release/bug-fix-roulette-display');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,name+'.png'),(await win.webContents.capturePage()).toPNG());};
  const hit=()=>js(()=>{
    const group=document.querySelector('.roulette-stage [data-segment="0"]'),svg=group.ownerSVGElement,middle=Number(group.dataset.middleAngle),p=new DOMPoint(200+170*Math.cos((middle-90)*Math.PI/180),200+170*Math.sin((middle-90)*Math.PI/180)).matrixTransform(svg.getScreenCTM());
    const element=document.elementFromPoint(p.x,p.y),rect=svg.getBoundingClientRect(),neighbour=document.querySelector('.roulette-stage [data-segment="1"]'),angle=Number(neighbour.dataset.middleAngle),q=new DOMPoint(200+170*Math.cos((angle-90)*Math.PI/180),200+170*Math.sin((angle-90)*Math.PI/180)).matrixTransform(svg.getScreenCTM());
    return{target:element?.closest('[data-segment]')?.dataset.segment,tag:element?.tagName,span:Number(group.dataset.endAngle)-Number(group.dataset.startAngle),shape:group.querySelector('path,circle')?.tagName,neighbourShape:neighbour.querySelector('path,circle')?.tagName,neighbourHit:document.elementFromPoint(q.x,q.y)?.closest('[data-segment]')?.dataset.segment,wheelWidth:rect.width};
  });
  try{
    await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');win.setContentSize(1280,850);win.showInactive();await waitFor(()=>win.isVisible(),'visible animation surface');await js(()=>window.assist.workspace('open',{id:'roulette'}));await settleUI(win);
    const selected=process.env.STREAMER_ASSIST_ROULETTE_DISPLAY_CASE;
    if(!selected||selected==='73'){
      phase='positive winning probability is never displayed as zero';await setup([{name:'작은 확률',weight:1},{name:'큰 확률',weight:1000000000}]);await start();const chance=await js(()=>document.querySelector('.roulette-legend li b').innerText);console.log('Small positive chance: '+chance);await shot('small-chance');assert.equal(chance,'<0.1%');console.log('PASS #73: the positive minimum probability is distinguished from zero.');
    }
    if(!selected||selected==='295'){
      phase='setup and stage use identical probability formatting';await setup([{name:'첫 항목',weight:3},{name:'둘째 항목',weight:7}]);const before=await js(()=>[...document.querySelectorAll('.roulette-item-chance')].map(e=>e.innerText));await start();const after=await js(()=>[...document.querySelectorAll('.roulette-legend li b')].map(e=>e.innerText));console.log('Probability comparison: '+JSON.stringify({before,after}));assert.deepEqual(after,before);console.log('PASS #295: editor and broadcast use the same probability labels.');
    }
    for(const [id,weight] of [['98',999],['385',1000000000]])if(!selected||selected===id){
      phase='a positive narrow segment is not covered by neighbouring artwork #'+id;await setup([{name:'가느다란 칸',weight:1},{name:'넓은 칸',weight}]);await start();const observed=await hit();console.log('Narrow segment #'+id+': '+JSON.stringify(observed));await shot('segment-'+id);
      if(id==='98')assert.equal(observed.target,'0','the pointer inside a 0.1 percent slice must hit that slice, not its neighbour');
      else{assert.ok(observed.span>0&&observed.span<.000001);assert.equal(observed.neighbourShape,'path','a near-full segment must not become a full circle over its subpixel neighbour');}
      assert.equal(observed.neighbourHit,'1','the broad neighbouring slice is still actually filled');
      await click('.roulette-spin');await waitFor(()=>js(()=>document.querySelector('.roulette-outcome')?.dataset.winnerIndex==='0'&&!document.querySelector('.roulette-spin').disabled),'real weighted result #'+id,8500);
      await settleUI(win);const winner=await js(()=>{const e=document.querySelector('[data-winner-segment="0"]');if(!e)return null;const p=new DOMPoint(e.cx.baseVal.value,e.cy.baseVal.value).matrixTransform(e.getScreenCTM());return{fill:getComputedStyle(e).fill,visible:!!e.getBoundingClientRect().width,x:p.x,y:p.y,width:innerWidth,height:innerHeight};});assert.ok(winner?.visible,'the winning narrow slice has a visible colour indicator without changing its weight');
      const frame=await win.webContents.capturePage(),size=frame.getSize(),bitmap=frame.toBitmap(),x=Math.round(winner.x*size.width/winner.width),y=Math.round(winner.y*size.height/winner.height),offset=(y*size.width+x)*4,pixel=[bitmap[offset+2],bitmap[offset+1],bitmap[offset]],expected=winner.fill.match(/[\d.]+/g).slice(0,3).map(Number);console.log('Rendered winner colour #'+id+': '+JSON.stringify({pixel,expected}));assert.ok(pixel.every((value,index)=>Math.abs(value-expected[index])<=2),'the native screenshot actually contains the winner marker colour');
      assert.equal(await js(()=>document.querySelector('.roulette-outcome strong').innerText),'가느다란 칸');await shot('winner-'+id);console.log('PASS #'+id+': narrow positive geometry and its actual winner remain identifiable.');
    }
    if(!selected||selected==='397'){
      phase='wheel labels remain legible on all twelve segment colours';await setup(Array.from({length:12},(_,i)=>({name:String(i+1),weight:1})));await start();const contrasts=await js(()=>{
        const rgb=value=>value.match(/[\d.]+/g).slice(0,3).map(Number),luminance=color=>rgb(color).map(c=>{const v=c/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
        return[...document.querySelectorAll('.roulette-stage [data-segment]')].map(group=>{const foreground=luminance(getComputedStyle(group.querySelector('text')).fill),background=luminance(getComputedStyle(group.querySelector('path,circle')).fill);return{index:group.dataset.segment,contrast:(Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05)};});
      });console.log('Wheel text contrast: '+JSON.stringify(contrasts));await shot('all-colours');assert.equal(contrasts.length,12);for(const row of contrasts)assert.ok(row.contrast>=4.5,'segment '+row.index+' contrast '+row.contrast);console.log('PASS #397: all actual SVG labels have at least 4.5:1 contrast with their slice.');
    }
    if(!selected||selected==='568'){
      phase='names differing by interior spaces remain visually distinct';await setup([{name:'노란  우산',weight:1},{name:'노란 우산',weight:1}]);await start();const names=await js(()=>[...document.querySelectorAll('.roulette-legend li > span')].map(e=>e.innerText));console.log('Displayed distinct names: '+JSON.stringify(names));assert.deepEqual(names,['노란  우산','노란 우산']);
      const labels=await js(()=>[...document.querySelectorAll('.roulette-stage [data-segment] text')].map(e=>({characters:e.getNumberOfChars(),width:e.getComputedTextLength()})));assert.deepEqual(labels.map(e=>e.characters),[6,5]);assert.ok(labels[0].width>labels[1].width,'the wheel visibly renders the additional space too');
      await click('.roulette-spin');await waitFor(()=>js(()=>document.querySelector('.roulette-outcome')?.dataset.winnerIndex==='0'),'spaced winner',8500);const name=await js(()=>document.querySelector('.roulette-outcome strong').innerText);assert.equal(name,'노란  우산');await checkCaptions();await shot('spaced-winner');console.log('PASS #568: legend and winning name preserve meaningful consecutive spaces.');
    }
    const scale=await js(()=>window.assist.call('text-scale-set',{scale:150}));assert.ok(scale.ok,scale.error);win.setContentSize(900,650);await setup([{name:'가느다란 칸',weight:1},{name:'넓은 칸',weight:1000000000}]);await assertLayout(win,'roulette editor at 900px and 150 percent');await start();await assertLayout(win,'roulette display at 900px and 150 percent');await checkCaptions();
    assert.equal(await js(()=>[...document.querySelectorAll('.roulette-legend li > span')].every(e=>e.clientHeight>=e.scrollHeight-1&&e.clientWidth>=e.scrollWidth-1)),true,"short names fit next to odds at 150%");
    await shot('minimum-150');clearTimeout(timeout);console.log('PASS: roulette probability, slice visibility, contrast and exact displayed names.');app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
