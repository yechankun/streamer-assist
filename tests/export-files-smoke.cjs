// Real renderer IPC and encrypted archive files. Only save-dialog paths and
// deliberate write/read delays are injected; no external services are used.
const {app,dialog}=require('electron'),fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F21';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,heldId,entered,release,finished=false,phase='startup';const failures=[];
const engineModule=require('../electron/engine.cjs');engineModule.Engine=class extends engineModule.Engine{constructor(...args){super(...args);engine=this;}};
const markers=require('../electron/marker-samples.cjs'),resolveMarkers=markers.resolveSessionMarkers;
markers.resolveSessionMarkers=async(store,session)=>{if(session.id===heldId){entered.resolve();await release.promise;}return resolveMarkers(store,session);};
const exportModule=require('../electron/timeline-export.cjs'),exportTimeline=exportModule.exportTimeline;
exportModule.exportTimeline=(...args)=>{const result=exportTimeline(...args);if(phase==='normal quit')result.then(()=>{finished=true;},error=>{failures.push('quit export: '+error.message);});return result;};
const timeout=setTimeout(()=>{console.error('Export files timeout: '+phase);app.exit(1);},45000);
const temporaryFiles=()=>fs.readdirSync(profile).filter(file=>/^\.streamer-assist-.*\.tmp$/.test(file));
app.once('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p);
    const call=async(a,p={})=>{const result=await raw(a,p);assert.ok(result.ok,result.error);return result.data;};
    const seed=async title=>{await call('start',{title});const session=engine.current;engine.ingest({platform:'chzzk',id:title,userId:'v',name:'Viewer',text:title,timestamp:Date.now()},Date.now());await call('stop',{sessionId:session.id});return session;};
    const check=async(name,fn)=>{try{await fn();console.log('PASS: '+name);}catch(error){failures.push(name+': '+error.message);console.error('FAIL: '+name+': '+error.message);}};
    try{
      const first=await seed('older export'),second=await seed('newer export');
      for(const format of ['json','md'])await check(format+' failed overwrite preserves the existing file',async()=>{
        phase='failed '+format;const output=path.join(profile,'preserved.'+format);fs.writeFileSync(output,'existing complete file');
        dialog.showSaveDialog=async()=>({canceled:false,filePath:output});
        const sync=fs.writeFileSync,asyncWrite=fsp.writeFile;
        fs.writeFileSync=(file,data,...rest)=>{if(String(data).includes('older export')){sync(file,String(data).slice(0,8),...rest);throw Error('fixture partial write');}return sync(file,data,...rest);};
        fsp.writeFile=async(file,data,...rest)=>{if(String(data).includes('older export')){await asyncWrite(file,String(data).slice(0,8),...rest);throw Error('fixture partial write');}return asyncWrite(file,data,...rest);};
        let result;try{result=await raw('export',{sessionId:first.id,format});}finally{fs.writeFileSync=sync;fsp.writeFile=asyncWrite;}
        assert.equal(result.ok,false);assert.equal(fs.readFileSync(output,'utf8'),'existing complete file');assert.deepEqual(temporaryFiles(),[]);
      });
      await check('a slower older request cannot replace a completed newer export at the same path',async()=>{
        phase='same destination race';const output=path.join(profile,'newest.json');dialog.showSaveDialog=async()=>({canceled:false,filePath:output});
        heldId=first.id;entered=Promise.withResolvers();release=Promise.withResolvers();
        const old=raw('export',{sessionId:first.id,format:'json'});await entered.promise;
        await call('timeline-export',{sessionId:second.id});assert.equal(JSON.parse(fs.readFileSync(output,'utf8').split('\n')[0]).session.id,second.id);
        release.resolve();const result=await old;assert.ok(result.ok,result.error);heldId=null;
        assert.equal(JSON.parse(fs.readFileSync(output,'utf8').split('\n')[0]).session.id,second.id);assert.deepEqual(temporaryFiles(),[]);
      });
      await check('accessible marker quotes can be exported despite an unrelated corrupt day',async()=>{
        phase='unrelated corrupt chunk';const start=new Date(2026,10,1).getTime(),session=engine.start('intact marker',0,start),store=engine.journal;
        for(const [id,offset]of [['unrelated',1000],['intact-quote',86401000]]){store.appendBatch(session,[{type:'chat',id,participantKey:'v',platform:'chzzk',text:id,timestamp:start+offset}]);await store.flush(session);}
        session.markers=[{id:'marker',kind:'auto',at:86402000,timecode:'24:00:02',label:'intact marker',evidence:{messages:15,unique:5,ratio:5,sampleIds:['intact-quote']}}];
        engine.stop(start+86403000);await call('state');
        const folder=path.join(store.directory,session.id),chunk=path.join(folder,fs.readdirSync(folder).filter(file=>/^\d{12}\.enc$/.test(file)).sort()[0]);
        const damaged=fs.readFileSync(chunk);damaged[damaged.length-1]^=1;fs.writeFileSync(chunk,damaged);
        for(const format of ['json','md']){const output=path.join(profile,'intact-marker.'+format);dialog.showSaveDialog=async()=>({canceled:false,filePath:output});await call('export',{sessionId:session.id,format});assert.ok(fs.readFileSync(output,'utf8').includes(format==='md'?'intact\\-quote':'intact-quote'));}
        assert.deepEqual(fs.readFileSync(chunk),damaged,'summary export never repairs or discards the damaged originals');
        const rawOutput=path.join(profile,'damaged-originals.jsonl');dialog.showSaveDialog=async()=>({canceled:false,filePath:rawOutput});
        assert.equal((await raw('timeline-export',{sessionId:session.id})).ok,false,'full original exports must still report unreadable data');assert.ok(!fs.existsSync(rawOutput));assert.deepEqual(temporaryFiles(),[]);
      });
      await check('deleting another recording waits for a running JSONL and leaves its snapshot intact',async()=>{
        phase='unrelated date deletion';const store=engine.journal,output=path.join(profile,'unaffected.jsonl'),events=store.events.bind(store),ready=Promise.withResolvers(),resume=Promise.withResolvers(),confirmed=Promise.withResolvers();let paused=false,deleted=false;
        store.events=async function*(...args){for await(const event of events(...args)){yield event;if(args[0].id===first.id&&!paused){paused=true;ready.resolve();await resume.promise;}}};
        dialog.showSaveDialog=async()=>({canceled:false,filePath:output});dialog.showMessageBox=async()=>{confirmed.resolve();return{response:1};};
        const saving=raw('timeline-export',{sessionId:first.id});await ready.promise;
        const dates=[store.dayOf({timestamp:second.startedAt})],calendar=await call('timeline-calendar',{sessionId:second.id,dates});
        const deleting=raw('timeline-delete-dates',{sessionId:second.id,dates,token:calendar.token}).then(result=>{deleted=true;return result;});await confirmed.promise;await new Promise(resolve=>setImmediate(resolve));assert.equal(deleted,false);
        resume.resolve();const [saved,removed]=await Promise.all([saving,deleting]);store.events=events;assert.ok(saved.ok,saved.error);assert.ok(removed.ok,removed.error);
        const rows=fs.readFileSync(output,'utf8').trim().split('\n').map(JSON.parse);assert.equal(rows.filter(row=>row.type==='chat').length,1);assert.equal(rows.at(-1).chats,1);
      });
      phase='normal quit';const session=await seed('pending export at quit'),store=engine.journal;
      const output=path.join(profile,'quit.jsonl');dialog.showSaveDialog=async()=>({canceled:false,filePath:output});
      entered=Promise.withResolvers();release=Promise.withResolvers();const events=store.events.bind(store);let paused=false;
      store.events=async function*(...args){for await(const event of events(...args)){yield event;if(!paused){paused=true;entered.resolve();await release.promise;}}};
      void raw('timeline-export',{sessionId:session.id}).catch(()=>{});await entered.promise;
      await waitFor(()=>temporaryFiles().length>0,'plaintext export temporary file');
      app.once('will-quit',()=>{
        try{assert.equal(finished,true,'normal exit must wait for the pending export');assert.ok(fs.existsSync(output));assert.deepEqual(temporaryFiles(),[]);assert.deepEqual(failures,[]);console.log('PASS: normal Electron exit completes its pending JSONL and removes plaintext temporary files.');clearTimeout(timeout);}
        catch(error){console.error(error.stack);clearTimeout(timeout);app.exit(1);}
      });
      setTimeout(()=>release.resolve(),200);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
