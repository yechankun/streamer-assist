const {app,BrowserWindow,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,main,phase='startup';const engineModule=require('../electron/engine.cjs');engineModule.Engine=class extends engineModule.Engine{constructor(...args){super(...args);engine=this;}};
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
const reply=(win,action,payload={})=>js(win,(a,p)=>window.assist.call(a,p),action,payload);
const call=async(win,action,payload={})=>{const value=await reply(win,action,payload);assert.ok(value.ok,value.error);return value.data;};
const click=async(win,text)=>{await waitFor(()=>js(win,t=>[...document.querySelectorAll('main:not([hidden]) button')].some(button=>button.textContent.trim()===t&&!button.disabled),text),text);await js(win,t=>[...document.querySelectorAll('main:not([hidden]) button')].find(button=>button.textContent.trim()===t).click(),text);await settleUI(win);};
const timeout=setTimeout(()=>{console.error('Export test timed out: '+phase);app.exit(1);},45000);
async function seed(win,title){
  const start=Date.now()-180000,session=engine.start(title,0,start,{chatCaptureMode:'live'});
  for(const [id,at,platform,text]of [['before',1000,'chzzk','목표 이전'],['included',65000,'chzzk','목표 한 건'],['text',66000,'chzzk','다른 내용'],['platform',67000,'twitch','목표 다른 플랫폼'],['after',121000,'chzzk','목표 이후']])
    engine.ingest({id:session.id+id,platform,userId:'viewer',name:'검수 시청자',text,timestamp:start+at},start+at);
  session.markers=[{id:'export-marker',kind:'manual',at:65000,label:'삭제될 마커'}];await call(win,'stop',{sessionId:session.id});return session;
}
app.on('browser-window-created',(_event,win)=>{
  if(main)return;main=win;win.webContents.once('did-finish-load',async()=>{
    try{
      const session=await seed(main,'범위 내보내기');await js(main,()=>window.assist.workspace('open',{id:'timeline'}));
      await waitFor(()=>js(main,id=>!!document.querySelector('[aria-label="방송 기록 선택"] option[value="'+id+'"]'),session.id),'recording selector');
      await js(main,id=>{const select=document.querySelector('[aria-label="방송 기록 선택"]');select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));},session.id);await settleUI(main);
      await click(main,'채팅 통계');
      for(const [label,value]of [['분석 시작 분','1'],['분석 종료 분','2'],['채팅 검색','목표']])await js(main,(label,value)=>{const field=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));},label,value);
      await js(main,()=>{const select=document.querySelector('[aria-label="기록 플랫폼"]');select.value='chzzk';select.dispatchEvent(new Event('change',{bubbles:true}));});
      await waitFor(()=>js(main,()=>document.querySelector('.export-scope')?.textContent.includes('1~2분')&&document.querySelector('.export-scope')?.textContent.includes('목표')),'visible export scope');
      const file=path.join(profile,'selected-scope.jsonl');let saveOptions;
      dialog.showSaveDialog=async(_caller,options)=>{saveOptions=options;return{canceled:false,filePath:file};};
      phase='the actual filtered UI saves only its selected scope';await click(main,'분석 데이터 내보내기');await waitFor(()=>fs.existsSync(file),'filtered export');
      const rows=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
      assert.deepEqual(rows.filter(row=>row.type==='chat').map(row=>row.text),['목표 한 건']);assert.equal(rows.at(-1).chats,1);assert.equal(rows[0].scope.platform,'chzzk');
      assert.ok(saveOptions.title.includes('1~2분')&&saveOptions.title.includes('치지직')&&saveOptions.title.includes('검색 조건 적용'),'the native save dialog identifies a filtered range');
      assert.ok(!saveOptions.title.includes('목표'));
      assert.equal(rows[0].scope.textFiltered,true);assert.equal(rows.at(-1).scope.text,'');
      await assertLayout(main,'scoped export');
      if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==='1')fs.writeFileSync(path.join(__dirname,'../release/export-scope-fixed.png'),(await main.webContents.capturePage()).toPNG());
      phase='editing timeline from the marker panel';
      await click(main,'타임라인');
      const timelineFile=path.join(profile,'timeline.md');
      dialog.showSaveDialog=async(_caller,options)=>{saveOptions=options;return{canceled:false,filePath:timelineFile};};
      await click(main,'시간표만 저장');
      await waitFor(()=>fs.existsSync(timelineFile),'editing timeline exported');
      assert.match(saveOptions.defaultPath,/^edit-timeline-\d{4}-\d\d-\d\d-\d{6}\.md$/);
      const timeline=fs.readFileSync(timelineFile,'utf8');
      assert.match(timeline,/00:01:05 \| 00:00:50/);
      for(const privateValue of [session.id,session.title,'삭제될 마커','검수 시청자','목표','export-marker'])
        assert.ok(!(timeline+JSON.stringify(saveOptions)).includes(privateValue));
      await assertLayout(main,'marker panel with editing timeline');
      phase='a pending save cannot revive metadata after another window clears history';
      const before=new Set(BrowserWindow.getAllWindows().map(win=>win.id));await js(main,()=>window.assist.workspace('new-window',{id:'timeline'}));
      await waitFor(()=>BrowserWindow.getAllWindows().some(win=>!before.has(win.id)),'second window');const second=BrowserWindow.getAllWindows().find(win=>!before.has(win.id));
      await waitFor(()=>js(second,()=>!!document.querySelector('[data-workspace-ready="true"]')),'second workspace');
      for(const format of ['json','md','jsonl','editor-timeline']){
        const current=format==='json'?session:await seed(main,'삭제될 '+format),entered=Promise.withResolvers(),answer=Promise.withResolvers(),output=path.join(profile,'deleted-'+format+'.'+format);
        dialog.showSaveDialog=async()=>{entered.resolve();return answer.promise;};
        const saving=reply(main,format==='jsonl'?'timeline-export':'export',{sessionId:current.id,format});await entered.promise;
        await call(second,'history-clear',{confirm:true});answer.resolve({canceled:false,filePath:output});
        const result=await saving;assert.equal(result.ok,false,'removed metadata invalidates '+format+' saving');assert.ok(!fs.existsSync(output));
        assert.equal(engine.sessions.length,0);
      }
      console.log('PASS: pseudonymous filters, editor-only timeline and pending exports respect the selected scope and history deletion.');clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
