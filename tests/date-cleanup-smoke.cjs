// Real IPC and encrypted archives. Confirmations and file locks are fixtures.
const stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0';process.env.TZ=stage==='0'?'UTC':'Asia/Seoul';
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {buildAiContext}=require('../electron/ai-context.cjs');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F17';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,service,cleanup,phase='startup';const engineModule=require('../electron/engine.cjs');engineModule.Engine=class extends engineModule.Engine{constructor(...args){super(...args);engine=this;}};
const cleanupModule=require('../electron/date-cleanup.cjs');cleanupModule.DateCleanup=class extends cleanupModule.DateCleanup{constructor(...args){super(...args);cleanup=this;}};
const proof=path.join(profile,'date-cleanup-proof.json');
const aiModule=require('../electron/ai-service.cjs');aiModule.CommonAiService=class extends aiModule.CommonAiService{constructor(...args){super(...args);service=this;}};
dialog.showMessageBox=async()=>({response:1});
const timeout=setTimeout(()=>{console.error('Date cleanup timeout: '+phase);app.exit(1);},35000);
app.once('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p);
    const call=async(a,p={})=>{const result=await raw(a,p);assert.ok(result.ok,result.error);return result.data;};
    try{
      const seed=async(title,start)=>{
        const session=engine.start(title,0,start);
        for(const offset of [79200000,165600000])engine.ingest({platform:'chzzk',id:title+offset,userId:'viewer',name:'Viewer',text:offset<86400000?'removed':'retained',timestamp:start+offset},start+offset);
        await call('stop',{sessionId:session.id});await call('ai-state');
        for(const [suffix,scope]of [['quoted',{to:86399999}],['keep',{from:86400000}]]){
          const built=await buildAiContext({store:engine.journal,sessions:[session],scope:{sessionId:session.id,...scope},mode:'api',request:'analyze '+suffix});
          service.remember({id:title+'-'+suffix,mode:'api',status:'completed',text:suffix==='quoted'?'deleted original quote':'following day only',preview:built.preview});
        }
        return session;
      };
      if(stage==='0'){
        const session=await seed('original',Date.parse('2026-11-01T00:00:00Z')),dates=[engine.journal.dayOf({timestamp:session.startedAt+79200000})],preview=await call('timeline-calendar',{sessionId:session.id,dates}),rename=fs.renameSync;
        assert.equal(preview.timeZone,'UTC');phase='locked AI result';
        fs.renameSync=(from,to)=>{if(to===service.resultsFile)throw Error('fixture results locked');return rename(from,to);};
        let result;try{result=await raw('timeline-delete-dates',{sessionId:session.id,dates,token:preview.token});}finally{fs.renameSync=rename;}
        assert.equal(result.ok,false);assert.equal((await call('timeline-history',{sessionId:session.id})).events.length,2,'AI result failure must precede raw deletion');
        assert.equal(cleanup.pending.phase,'ai');assert.ok(fs.existsSync(cleanup.file));assert.equal(service.results.length,2);
        fs.writeFileSync(proof,JSON.stringify({id:session.id}));
        console.log('PASS: real AI result replacement failure preserves both originals and an encrypted approved selection before date compaction.');
      }else if(stage==='1'){
        const previous=JSON.parse(fs.readFileSync(proof,'utf8'));assert.equal(engine.journal.reader.timeZone,'Asia/Seoul');
        const rows=(await call('timeline-history',{sessionId:previous.id})).events;assert.equal(rows.length,1);assert.equal(rows[0].text,'retained');
        await call('ai-state');assert.deepEqual(service.results.map(row=>row.id),['original-keep']);assert.equal(cleanup.pending,null);assert.equal(fs.existsSync(cleanup.file),false);
        console.log('PASS: real UTC-to-Seoul restart finishes the approved UTC deletion before opening the UI, removes its quote and keeps the following-day result.');
        const first=await seed('partial-a',Date.parse('2026-11-03T00:00:00Z')),second=await seed('partial-b',Date.parse('2026-11-03T00:00:00Z')),block=path.resolve(engine.journal.directory,first.id,'deletion.enc.tmp');
        assert.ok(block.startsWith(path.resolve(engine.journal.directory)+path.sep));fs.mkdirSync(block);
        const dates=[engine.journal.dayOf({timestamp:first.startedAt+79200000})],preview=await call('timeline-calendar',{dates});let result;
        try{result=await raw('timeline-delete-dates',{dates,token:preview.token});}finally{assert.ok(fs.lstatSync(block).isDirectory()&&!fs.lstatSync(block).isSymbolicLink());fs.rmdirSync(block);}
        assert.equal(result.ok,false);assert.equal(cleanup.pending.phase,'raw');assert.ok(fs.existsSync(path.join(engine.journal.directory,'date-deletion.enc')));
        assert.ok(service.results.every(row=>row.id.endsWith('-keep')));
        fs.writeFileSync(proof,JSON.stringify({...previous,partial:[first.id,second.id]}));
        console.log('PASS: failure on the second recording leaves both the raw batch intent and derived-data cleanup intent, after durably removing only affected quotes.');
      }else{
        const expected=JSON.parse(fs.readFileSync(proof,'utf8'));
        for(const id of expected.partial){const rows=(await call('timeline-history',{sessionId:id})).events;assert.equal(rows.length,1);assert.equal(rows[0].text,'retained');assert.equal(engine.sessions.find(row=>row.id===id).telemetry.chats,1);}
        await call('ai-state');assert.deepEqual(service.results.map(row=>row.id).sort(),['original-keep','partial-a-keep','partial-b-keep']);
        assert.equal(cleanup.pending,null);assert.equal(fs.existsSync(cleanup.file),false);assert.equal(fs.existsSync(path.join(engine.journal.directory,'date-deletion.enc')),false);
        console.log('PASS: another real restart completes all recordings and metadata; deleted quotes stay absent while every unaffected analysis survives.');
        const failAI=async title=>{
          const session=await seed(title,Date.parse('2026-11-05T00:00:00Z')),dates=[engine.journal.dayOf({timestamp:session.startedAt+79200000})],preview=await call('timeline-calendar',{sessionId:session.id,dates}),rename=fs.renameSync;
          fs.renameSync=(from,to)=>{if(to===service.resultsFile)throw Error('fixture transient result lock');return rename(from,to);};
          try{assert.equal((await raw('timeline-delete-dates',{sessionId:session.id,dates,token:preview.token})).ok,false);}finally{fs.renameSync=rename;}
          assert.ok(cleanup.pending);return session;
        };
        const resumed=await failAI('automatic-retry');
        await waitFor(()=>!cleanup.pending,'automatic deletion retry',9000);
        assert.equal((await call('timeline-history',{sessionId:resumed.id})).events.length,1);assert.ok(service.results.some(row=>row.id==='automatic-retry-keep'));assert.ok(!service.results.some(row=>row.id==='automatic-retry-quoted'));
        console.log('PASS: clearing a transient lock triggers an automatic in-process retry after five seconds and preserves the unrelated result.');
        const checkpoint=await seed('metadata-checkpoint',Date.parse('2026-11-07T00:00:00Z')),checkpointDates=[engine.journal.dayOf({timestamp:checkpoint.startedAt+79200000})],checkpointPreview=await call('timeline-calendar',{sessionId:checkpoint.id,dates:checkpointDates}),rename=fs.renameSync;
        const store=engine.journal,deleteDates=store.deleteDates.bind(store);let rawCalls=0;store.deleteDates=(...args)=>{rawCalls++;return deleteDates(...args);};
        fs.renameSync=(from,to)=>{if(to===path.join(profile,'records.enc'))throw Error('fixture primary checkpoint locked');return rename(from,to);};
        try{assert.equal((await raw('timeline-delete-dates',{sessionId:checkpoint.id,dates:checkpointDates,token:checkpointPreview.token})).ok,false);}finally{fs.renameSync=rename;}
        assert.equal(cleanup.pending.phase,'metadata');assert.equal(rawCalls,1);
        const {RecordStore}=require('../electron/record-store.cjs'),{safeStorage}=require('electron');
        assert.equal(new RecordStore(profile,safeStorage).load().sessions.find(row=>row.id===checkpoint.id).telemetry.chats,2);
        cleanup.retryAt=Date.now();await call('state');await waitFor(()=>!cleanup.pending,'metadata checkpoint retry',3000);
        assert.equal(rawCalls,1);assert.equal(new RecordStore(profile,safeStorage).load().sessions.find(row=>row.id===checkpoint.id).telemetry.chats,1);store.deleteDates=deleteDates;
        console.log('PASS: a real primary checkpoint failure keeps the metadata phase pending, then retries it without repeating raw compaction.');
        await failAI('clear-all-pending');await call('history-clear',{confirm:true});
        assert.equal(cleanup.pending,null);assert.equal(fs.existsSync(cleanup.file),false);assert.equal(engine.sessions.length,0);assert.equal(service.results.length,0);
        console.log('PASS: explicit full deletion clears a pending date operation from disk and memory without later resurrecting it.');
      }
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
