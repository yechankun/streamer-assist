const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {RecordStore}=require('../electron/record-store.cjs'),{waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F19';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
const restart=process.env.STREAMER_ASSIST_WORKSPACE_RESTART==='1',proof=path.join(profile,'persistence-proof.json');let engine,replay,phase='startup',failedStartup=false;
const engineModule=require('../electron/engine.cjs');engineModule.Engine=class extends engineModule.Engine{constructor(...args){super(...args);engine=this;}};
const replayModule=require('../electron/replay-manager.cjs');replayModule.ReplayManager=class extends replayModule.ReplayManager{constructor(options){super(options);replay=this;}};
const rename=fs.renameSync;
if(restart)fs.renameSync=(from,to)=>{if(!failedStartup&&to===path.join(profile,'records.enc')){failedStartup=true;throw Object.assign(Error('fixture transient startup lock'),{code:'EBUSY'});}return rename(from,to);};
const timeout=setTimeout(()=>{console.error('Persistence test timed out: '+phase);app.exit(1);},25000);
app.once('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p),call=async(a,p={})=>{const result=await raw(a,p);assert.ok(result.ok,result.error);return result.data;};
    try{
      if(restart){
        assert.ok(failedStartup,'the initial metadata replacement really failed once');fs.renameSync=rename;
        const expected=JSON.parse(fs.readFileSync(proof,'utf8'));assert.equal(engine.current,null);assert.equal(replay.jobs.get(expected.id)?.status,'waiting');
        await call('start',{title:'start after startup lock'});const id=engine.current.id;assert.equal(new RecordStore(profile,safeStorage).load().current.id,id);await call('stop',{sessionId:id});
        console.log('PASS: actual Electron opens after a transient initial save failure, recovers the missing replay reservation and persists a subsequent recording with the same identity salt.');
      }else{
        phase='failed recording stop checkpoint';await call('start',{title:'failed checkpoint'});const session=engine.current;
        engine.ingest({platform:'chzzk',id:'before',userId:'viewer',text:'before stop',timestamp:Date.now()},Date.now());await call('mark',{sessionId:session.id,label:'retained marker'});
        fs.renameSync=(from,to)=>{if(to===path.join(profile,'records.enc'))throw Object.assign(Error('fixture metadata locked'),{code:'EBUSY'});return rename(from,to);};
        let result;try{result=await raw('stop',{sessionId:session.id});}finally{fs.renameSync=rename;}
        assert.equal(result.ok,false);assert.equal(engine.current?.id,session.id);assert.equal(engine.current.endedAt,undefined);assert.equal(new RecordStore(profile,safeStorage).load().current.id,session.id);
        engine.ingest({platform:'chzzk',id:'after',userId:'viewer',text:'after failed stop',timestamp:Date.now()},Date.now());await call('stop',{sessionId:session.id});
        assert.equal((await call('timeline-history',{sessionId:session.id})).events.length,2);assert.equal(engine.sessions.filter(row=>row.id===session.id).length,1);
        console.log('PASS: failed stop persistence keeps the same recording active on disk and in the UI; retry preserves both originals and archives once.');
        phase='failed replay reservation checkpoint';await call('capture-mode-set',{mode:'replay',autoAnalyze:false});await call('start',{title:'durable replay reservation'});const pending=engine.current;
        // A reservation requires a discoverable source. Source-free manual notes
        // deliberately skip collection; this fixture tests a failed job checkpoint.
        engine.attachSources([{platform:'chzzk',channelId:'a'.repeat(32),key:'chzzk:'+ 'a'.repeat(32)+':fixture-broadcast',broadcastId:'fixture-broadcast',startedAt:pending.startedAt,live:true,name:'Replay checkpoint fixture'}]);
        const blocked=path.resolve(replay.file+'.tmp');assert.ok(blocked.startsWith(path.resolve(profile)+path.sep));fs.mkdirSync(blocked);
        try{await raw('stop',{sessionId:pending.id});}finally{assert.ok(fs.lstatSync(blocked).isDirectory()&&!fs.lstatSync(blocked).isSymbolicLink());fs.rmdirSync(blocked);}
        const saved=new RecordStore(profile,safeStorage).load();assert.equal(saved.current,null);assert.ok(saved.sessions.find(row=>row.id===pending.id).replaySchedule);
        fs.writeFileSync(proof,JSON.stringify({id:pending.id}));
        console.log('PASS: the recording checkpoint keeps the replay scheduling intent even when its separate encrypted job file cannot be written.');
      }
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
