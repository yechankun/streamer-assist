// Real Electron restarts, IPC, renderer and encrypted archives. Platform pages
// and confirmation responses are fixtures; no accounts or network requests.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
const stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0',proof=path.join(profile,'replay-recovery-proof.json'),base=new Date(2026,10,2).getTime();
let engine,manager;const calls=[];
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const providers=require('../electron/replay-providers.cjs');
providers.ReplayProviders=class extends providers.ReplayProviders{
  async *collect(source,{cursor}){
    calls.push([source.videoId,cursor]);
    const message=(suffix,time)=>({platform:'chzzk',id:source.videoId+'-'+suffix,userId:'viewer',name:'검증 시청자',text:suffix,timestamp:time});
    if(source.videoId==='333'){
      if(!cursor)yield{cursor:1,messages:[message('first',base+1000)]};
      if(stage==='0')throw Error('fixture pause A');
      yield{cursor:2,messages:[message('next',base+2000)]};return;
    }
    if(source.videoId==='444'){yield{cursor:1,messages:[message('other',base+1000)]};return;}
    if(source.videoId==='555'){
      if(!cursor)yield{cursor:1,messages:[message('deleted day',base-1000),message('kept day',base+1000)]};
      if(stage==='0')throw Error('fixture pause before overlap');
      yield{cursor:2,messages:[message('deleted day',base-1000),message('kept day',base+1000),message('next day',base+2000)]};return;
    }
    if(!cursor)yield{cursor:1,messages:[message('first',base+1000),message('overlap',base+2000)]};
    if(stage==='0')throw Error('fixture pause before second page');
    yield{cursor:2,messages:[message('overlap',base+2000),message('next',base+3000)]};
  }
};
const replayModule=require('../electron/replay-manager.cjs');replayModule.ReplayManager=class extends replayModule.ReplayManager{constructor(options){super(options);manager=this;}};
const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
dialog.showMessageBox=async(_window,options)=>{assert.equal(options.title,'선택 날짜 기록 삭제');return{response:1};};
const timeout=setTimeout(()=>{console.error('Replay recovery stage '+stage+' timed out');app.exit(1);},60000);
app.once('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const raw=(action,payload={})=>js((a,p)=>window.assist.call(a,p),action,payload);
    const call=async(action,payload={})=>{const result=await raw(action,payload);assert.ok(result.ok,result.error);return result.data;};
    const waitJob=id=>waitFor(()=>!manager.active&&['failed','completed'].includes(manager.jobs.get(id)?.status),'replay job settled',10000);
    const collect=async(id,video)=>{await call('replay-start',{sessionId:id,...(video?{sources:[{url:'https://chzzk.naver.com/video/'+video,startedAt:base-10000,startTimeEdited:true}]}:{}),analyze:false});await waitJob(id);};
    const show=async id=>{
      await js(()=>window.assist.workspace('open',{id:'timeline'}));
      await waitFor(()=>js(()=>!!document.querySelector('[aria-label="방송 기록 선택"]')),'timeline selector');
      await js(id=>{const select=document.querySelector('[aria-label="방송 기록 선택"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,id);select.dispatchEvent(new Event('change',{bubbles:true}));},id);
      await js(()=>[...document.querySelectorAll('.telemetry-tabs button')].find(button=>button.textContent==='다시보기 수집').click());
      await waitFor(()=>js(()=>!!document.querySelector('.replay-workspace')),'replay renderer');await settleUI(win);
    };
    try{
      if(stage==='0'){
        await call('capture-mode-set',{mode:'replay',autoAnalyze:false});const ids=[];
        for(const [title,video]of [['커밋 후 중단','111'],['일시 중지 재개','222'],['영상별 위치','333'],['삭제 날짜 유지','555']]){
          await call('start',{title});const session=engine.current;await call('stop',{sessionId:session.id});session.startedAt=base-10000;session.endedAt=base+10000;engine.revision++;
          await collect(session.id,video);ids.push(session.id);
        }
        const checkpoint=manager.jobs.get(ids[0]);checkpoint.saved=0;checkpoint.sources[0].saved=0;checkpoint.sources[0].cursor=0;checkpoint.sources[0].completed=false;checkpoint.status='running';
        manager.save();await collect(ids[2],'444');
        const dates=[manager.store.dayOf({timestamp:base-1000})];
        const calendar=await call('timeline-calendar',{sessionId:ids[3],dates});await call('timeline-delete-dates',{sessionId:ids[3],dates,token:calendar.token});
        await call('state');fs.writeFileSync(proof,JSON.stringify({ids}));
        console.log('PASS: saved interrupted page checkpoints, alternate-video history and an actual IPC date deletion before exiting.');
      }else if(stage==='1'){
        const {ids}=JSON.parse(fs.readFileSync(proof,'utf8'));
        assert.equal(manager.jobs.get(ids[0]).saved,2,'startup counts durable originals before publishing the UI');
        await show(ids[0]);assert.equal(await js(()=>document.querySelector('.replay-numbers strong').textContent),'2');
        await collect(ids[0]);assert.equal(manager.jobs.get(ids[0]).saved,3);assert.equal((await call('timeline-history',{sessionId:ids[0]})).events.length,3);
        await collect(ids[1]);assert.equal(manager.jobs.get(ids[1]).saved,3);assert.equal(manager.jobs.get(ids[1]).sources[0].saved,3);
        await collect(ids[2],'333');assert.deepEqual(calls.find(row=>row[0]==='333'),['333',1]);
        console.log('PASS: real restart displays the two durable chats, resumes overlapping pages to exactly three, and restores video A at cursor 1 after collecting B.');
        await show(ids[3]);assert.equal(await js(()=>[...document.querySelectorAll('.replay-controls button')].filter(button=>button.textContent==='삭제 날짜 재수집').length),1);
        await js(()=>[...document.querySelectorAll('.replay-controls button')].find(button=>button.textContent==='채팅 가져오기').click());await waitJob(ids[3]);
        assert.deepEqual(calls.find(row=>row[0]==='555'),['555',1]);
        let rows=(await call('timeline-history',{sessionId:ids[3]})).events;assert.equal(rows.length,2);assert.ok(rows.every(row=>row.text!=='deleted day'));
        await call('state');await settleUI(win);win.setSize(900,650);await settleUI(win);await assertLayout(win,'replay-deleted-date-controls');
        await js(()=>[...document.querySelectorAll('.replay-controls button')].find(button=>button.textContent==='삭제 날짜 재수집').click());await waitJob(ids[3]);
        rows=(await call('timeline-history',{sessionId:ids[3]})).events;assert.equal(rows.length,3);assert.ok(rows.some(row=>row.text==='deleted day'));
        console.log('PASS: rendered ordinary resume excludes the deleted day across a restart; only the explicit restoration button reacquires it, with bounded controls at 900x650.');
        const blocked=path.resolve(manager.file+'.tmp');assert.ok(blocked.startsWith(path.resolve(profile)+path.sep));fs.mkdirSync(blocked);
        const oldJobs=fs.readFileSync(manager.file);
        try{const result=await raw('history-clear',{confirm:true});assert.equal(result.ok,false,'the invalid recovery-file path blocks deletion before commit');}
        finally{assert.ok(fs.lstatSync(blocked).isDirectory()&&!fs.lstatSync(blocked).isSymbolicLink());fs.rmdirSync(blocked);}
        assert.ok(manager.engine.sessions.length>0);assert.deepEqual(fs.readFileSync(manager.file),oldJobs);await call('history-clear',{confirm:true});assert.equal(manager.engine.sessions.length,0);
        // Simulate residue from the older nontransactional deletion path.
        fs.writeFileSync(manager.file,oldJobs);
        console.log('PASS: invalid recovery file preserves records before commit; after successful deletion, recreated legacy residue for restart compatibility.');
      }else{
        assert.equal(engine.sessions.length,0);assert.equal(manager.snapshot().jobs.length,0);assert.equal(calls.length,0);
        const {decode}=require('../electron/capture-codec.cjs');assert.deepEqual(decode(fs.readFileSync(manager.file),manager.store.key),[]);
        assert.equal((await call('replay-state')).jobs.length,0);
        console.log('PASS: a second real restart prunes stale video URLs from the encrypted job file and the IPC state without network collection.');
      }
      clearTimeout(timeout);app.quit();
    }catch(error){console.error('stage '+stage+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
