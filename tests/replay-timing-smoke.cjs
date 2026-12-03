const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
const restart=process.env.STREAMER_ASSIST_WORKSPACE_RESTART==='1',proof=path.join(profile,'timing-proof.json');
let engine,manager,collections=0;
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const providers=require('../electron/replay-providers.cjs'),{chzzkReplay}=require('../electron/replay-parsers.cjs');
providers.ReplayProviders=class extends providers.ReplayProviders{async *collect(source){collections++;yield{cursor:1,messages:[1000,2000].map((offset,index)=>chzzkReplay({messageId:'record-'+index,userIdHash:'viewer',content:'timing chat',playerMessageTime:offset},source))};}};
const replayModule=require('../electron/replay-manager.cjs');replayModule.ReplayManager=class extends replayModule.ReplayManager{constructor(...args){super(...args);manager=this;}};
const platforms=require('../electron/platforms.cjs');platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const timeout=setTimeout(()=>{console.error('Replay timing startup timed out');app.exit(1);},45000);
app.once('browser-window-created',(_event,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const call=async(action,payload={})=>{const result=await js((a,p)=>window.assist.call(a,p),action,payload);assert.ok(result.ok,result.error);return result.data;};
    try{
      if(!restart){
        await call('capture-mode-set',{mode:'replay',autoAnalyze:false});await call('start',{title:'재실행 시각 보정'});
        const session=engine.current;await call('stop',{sessionId:session.id});
        await call('replay-start',{sessionId:session.id,sources:[{url:'https://chzzk.naver.com/video/123',startedAt:session.startedAt}],analyze:false});
        await waitFor(()=>manager.jobs.get(session.id)?.status==='completed','initial replay import');
        const job=manager.jobs.get(session.id),source=job.sources[0],target=source.startedAt+60000;
        source.recordedStartedAt=source.startedAt;source.startedAt=target;source.startTimeEdited=true;job.status='running';manager.save();
        fs.writeFileSync(proof,JSON.stringify({id:session.id,target}));
        assert.equal(collections,1);console.log('PASS: persisted the desired video origin before archive rewriting, then exited normally.');
      }else{
        const expected=JSON.parse(fs.readFileSync(proof,'utf8')),session=engine.sessions.find(row=>row.id===expected.id),job=manager.jobs.get(expected.id);
        assert.ok(session);assert.equal(collections,0,'startup repairs local timing without collecting chat again');
        assert.equal(job.status,'paused');assert.equal(job.sources[0].recordedStartedAt,expected.target);
        const rows=(await call('timeline-history',{sessionId:session.id})).events;
        assert.deepEqual(rows.map(row=>row.timestamp).sort((a,b)=>a-b),[expected.target+1000,expected.target+2000]);
        assert.equal(session.replay.sources[0].startedAt,expected.target);assert.equal(rows.length,2);
        const file=path.join(profile,'recovered.jsonl');await require('../electron/timeline-export.cjs').exportTimeline(manager.store,session,file);
        assert.equal(JSON.parse(fs.readFileSync(file,'utf8').split('\n')[0]).session.replay.sources[0].startedAt,expected.target);
        console.log('PASS: actual Electron restart repairs the pending origin before opening its UI, keeps two originals and exports the applied source time without network collection.');
      }
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
