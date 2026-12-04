// Real IPC, encrypted archives and restarts; no accounts or network requests.
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F18';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let platforms,service,replay,cleaner,phase='startup';
const stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0',proof=path.join(profile,'history-clear-proof.json');
const conflict=path.join(profile,'ai','results.enc');
if(stage==='1')fs.writeFileSync(conflict,'fixture conflicting file');
const cleanModule=require('../electron/history-clear.cjs');cleanModule.HistoryClear=class extends cleanModule.HistoryClear{constructor(...args){super(...args);cleaner=this;}};
const replayModule=require('../electron/replay-manager.cjs');replayModule.ReplayManager=class extends replayModule.ReplayManager{constructor(...args){super(...args);replay=this;}};
const platformModule=require('../electron/platforms.cjs');platformModule.Platforms=class extends platformModule.Platforms{constructor(...args){super(...args);platforms=this;}};
const aiModule=require('../electron/ai-service.cjs');aiModule.CommonAiService=class extends aiModule.CommonAiService{constructor(...args){super(...args);service=this;}};
const {RecordStore}=require('../electron/record-store.cjs');
const timeout=setTimeout(()=>{console.error('History clear timeout: '+phase);app.exit(1);},35000);
app.once('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const raw=(action,payload={})=>js((a,p)=>window.assist.call(a,p),action,payload),call=async(a,p={})=>{const result=await raw(a,p);assert.ok(result.ok,result.error);return result.data;};
    try{
      const seed=async title=>{
        await call('start',{title});const session=platforms.engine.current;
        platforms.engine.ingest({platform:'chzzk',id:title,userId:'viewer',name:'Viewer',text:title,timestamp:Date.now()},Date.now());await call('stop',{sessionId:session.id});
        await call('ai-state');service.saveResults([{id:title,mode:'api',text:'saved analysis '+title}]);
        replay.jobs.set(session.id,{sessionId:session.id,status:'completed',sources:[{platform:'chzzk',videoId:'123',url:'https://chzzk.naver.com/video/123',completed:true,saved:0}],analyze:false,saved:0});replay.save();
        return session.id;
      };
      const verify=async(id,resultId)=>{
        assert.equal((await call('timeline-history',{sessionId:id})).events.length,1,'retained original');
        await call('ai-state');assert.ok(service.results.some(row=>row.id===resultId),'retained AI result');
        assert.ok(replay.jobs.has(id),'retained replay source');
      };
      if(stage==='0'){
        const id=await seed('original before clear'),before=fs.readFileSync(path.join(profile,'records.enc')),rename=fs.renameSync;
        const name=String(Date.now()*1000).padStart(16,'0')+'-'+require('node:crypto').randomUUID()+'.enc',receipt=path.join(platforms.ingress.spoolDirectory,'unmatched',name);
        platforms.ingress.unmatched=await platforms.ingress.rpc('quarantine',name,[{sessionId:require('node:crypto').randomUUID(),message:{platform:'chzzk',id:'unmatched',text:'unmatched original'},now:Date.now()}]);const receiptBytes=fs.readFileSync(receipt);
        phase='failed metadata commit';fs.renameSync=(from,to)=>{if(to===path.join(profile,'records.enc'))throw Error('fixture metadata locked');return rename(from,to);};
        let result;try{result=await raw('history-clear',{confirm:true});}finally{fs.renameSync=rename;}
        assert.equal(result.ok,false);assert.deepEqual(fs.readFileSync(path.join(profile,'records.enc')),before);await verify(id,'original before clear');assert.equal(platforms.ingress.unmatched,1);assert.deepEqual(fs.readFileSync(receipt),receiptBytes);
        console.log('PASS: real metadata commit failure rolls back original chat, AI result and replay source without changing the primary checkpoint.');
        // Windows runners may use a short TEMP path; the AI service resolves
        // its storage root to the canonical long path before opening files.
        phase='partial staging failure';const resultsPath=fs.realpathSync.native(service.resultsFile);fs.renameSync=(from,to)=>{if(fs.existsSync(from)&&fs.realpathSync.native(from)===resultsPath)throw Error('fixture result locked');return rename(from,to);};
        try{result=await raw('history-clear',{confirm:true});}finally{fs.renameSync=rename;}
        assert.equal(result.ok,false);await verify(id,'original before clear');
        console.log('PASS: failure midway through staging restores already moved originals and the remaining results.');
        phase='crash before commit';fs.writeFileSync(proof,JSON.stringify({id}));
        const actualStage=cleaner.stage.bind(cleaner);cleaner.stage=async plan=>{await actualStage(plan);console.log('PASS: staged encrypted originals and intent, then intentionally exited before metadata commit.');clearTimeout(timeout);app.exit(0);await new Promise(()=>{});};
        await raw('history-clear',{confirm:true});throw Error('fixture crash did not occur');
      }else if(stage==='1'){
        const {id}=JSON.parse(fs.readFileSync(proof,'utf8')),before=fs.readFileSync(path.join(profile,'records.enc'));
        assert.ok(cleaner.blocked);assert.ok(fs.existsSync(cleaner.file));assert.equal((await raw('start',{title:'must not overwrite staged data'})).ok,false);
        assert.equal((await raw('history-clear',{confirm:true})).ok,false);
        assert.deepEqual(fs.readFileSync(path.join(profile,'records.enc')),before);assert.equal(new RecordStore(profile,safeStorage).load().sessions[0].id,id);
        assert.equal(fs.readFileSync(conflict,'utf8'),'fixture conflicting file');fs.unlinkSync(conflict);
        console.log('PASS: an actual startup recovery conflict keeps both copies and blocks new writes; removing the conflicting fixture allows recovery on the next restart.');
      }else if(stage==='2'){
        const {id}=JSON.parse(fs.readFileSync(proof,'utf8'));await verify(id,'original before clear');assert.equal(fs.existsSync(cleaner.file),false);
        console.log('PASS: real restart rolls back the interrupted precommit transaction before opening archive writers.');
        phase='committed deletion pending cleanup';cleaner.cleanup=async()=>{throw Error('fixture trash locked');};
        await call('history-clear',{confirm:true});assert.equal(platforms.engine.sessions.length,0);assert.equal(service.results.length,0);assert.equal(replay.jobs.size,0);assert.ok(cleaner.pendingCleanup);assert.ok(fs.existsSync(cleaner.file));
        const state=await js(async()=>{let value;const off=window.assist.subscribe(snapshot=>{value=snapshot;});await window.assist.call('state');off();return value;});
        assert.match(state.notice,/이전 파일 정리/);
        const fresh=await seed('fresh after committed clear');fs.writeFileSync(proof,JSON.stringify({id,fresh}));
        const refused=await raw('history-clear',{confirm:true});assert.equal(refused.ok,false);await verify(fresh,'fresh after committed clear');
        assert.ok(new RecordStore(profile,safeStorage).load().historyGeneration);
        console.log('PASS: committed deletion reports pending file cleanup; a fresh recording, AI result and replay source remain usable while a second deletion waits.');
      }else{
        const {id,fresh}=JSON.parse(fs.readFileSync(proof,'utf8'));await verify(fresh,'fresh after committed clear');
        assert.ok(!platforms.engine.sessions.some(row=>row.id===id));assert.ok(!replay.jobs.has(id));assert.equal(fs.existsSync(path.join(profile,'timeline-data',id)),false);
        assert.equal(fs.existsSync(cleaner.file),false);assert.ok(!fs.readdirSync(profile).some(name=>/^history-clear-[a-f0-9]{8}-/.test(name)));
        console.log('PASS: second real restart removes only committed old trash, preserving the fresh original, analysis and replay source.');
        phase='normal quit during staged deletion';
        const actualStage=cleaner.stage.bind(cleaner),entered=Promise.withResolvers(),release=Promise.withResolvers();
        cleaner.stage=async plan=>{await actualStage(plan);entered.resolve();await release.promise;};
        void raw('history-clear',{confirm:true});await entered.promise;
        app.once('will-quit',event=>{
          try{
            assert.equal(new RecordStore(profile,safeStorage).load().sessions.length,0);assert.equal(platforms.engine.sessions.length,0);
            assert.equal(fs.existsSync(cleaner.file),false);assert.equal(fs.existsSync(path.join(profile,'timeline-data',fresh)),false);
            console.log('PASS: normal Electron quit waits for staged deletion to commit and clean up before closing.');clearTimeout(timeout);
          }catch(error){event.preventDefault();console.error(error.stack);clearTimeout(timeout);app.exit(1);}
        });
        setTimeout(()=>release.resolve(),60);app.quit();await new Promise(()=>{});
      }
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
