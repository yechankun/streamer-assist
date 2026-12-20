// Actual IPC, two workspaces and a process restart. Only confirmation responses,
// archive delays and a temporary blocked intent path are injected.
const {app,dialog,BrowserWindow,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F24';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,phase='startup';const failures=[],restart=process.env.STREAMER_ASSIST_WORKSPACE_RESTART==='1',proof=path.join(profile,'deletion-proof.json');
const engineModule=require('../electron/engine.cjs');engineModule.Engine=class extends engineModule.Engine{constructor(...args){super(...args);engine=this;}};
const js=(win,fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
const raw=(win,a,p={})=>js(win,(a,p)=>window.assist.call(a,p),a,p);
const call=async(win,a,p={})=>{const result=await raw(win,a,p);assert.ok(result.ok,result.error);return result.data;};
dialog.showMessageBox=async()=>({response:1});
const timeout=setTimeout(()=>{console.error('Deletion timeout: '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,main)=>{
  main.setOpacity(0);main.webContents.setBackgroundThrottling(false);
  main.webContents.once('did-finish-load',async()=>{
    const seed=async title=>{const start=new Date(2026,10,1).getTime(),session=engine.start(title,0,start);
      for(const [suffix,offset]of [['removed',1000],['retained',86401000]])engine.ingest({platform:'chzzk',id:title+suffix,userId:'viewer',name:'Viewer',text:suffix,timestamp:start+offset},start+offset);
      await call(main,'stop',{sessionId:session.id});return session;
    };
    const check=async(name,fn)=>{phase=name;try{await fn();console.log('PASS: '+name);}catch(error){failures.push(name+': '+error.message);console.error('FAIL: '+name+': '+error.message);}};
    try{
      if(restart){
        const {ids}=JSON.parse(fs.readFileSync(proof,'utf8'));
        for(const id of ids){const rows=(await call(main,'timeline-history',{sessionId:id})).events;assert.equal(rows.length,1);assert.equal(rows[0].text,'retained');assert.equal(engine.sessions.find(session=>session.id===id).telemetry.chats,1);}
        assert.ok(!fs.existsSync(path.join(engine.journal.directory,'date-deletion.enc')));
        console.log('PASS: actual Electron restart finishes every recording in the interrupted deletion and publishes corrected telemetry before the UI.');
      }else{
        await seed('clear guard');const windows=new Set(BrowserWindow.getAllWindows().map(win=>win.id));await js(main,()=>window.assist.workspace('new-window',{id:'timeline'}));
        await waitFor(()=>BrowserWindow.getAllWindows().some(win=>!windows.has(win.id)),'second workspace');const second=BrowserWindow.getAllWindows().find(win=>!windows.has(win.id));second.setOpacity(0);second.webContents.setBackgroundThrottling(false);
        await waitFor(()=>js(second,()=>!!document.querySelector('[data-workspace-ready="true"]')),'second renderer');
        await check('another workspace cannot start a recording while full history deletion is pending',async()=>{
          const store=engine.journal,clear=store.withMaintenance.bind(store),entered=Promise.withResolvers(),release=Promise.withResolvers();store.withMaintenance=async operation=>{entered.resolve();await release.promise;return clear(operation);};
          const clearing=raw(main,'history-clear',{confirm:true});await entered.promise;let attempt;
          try{attempt=await raw(second,'start',{title:'must not start during clear'});}finally{release.resolve();await clearing;store.withMaintenance=clear;}
          assert.equal(attempt.ok,false);assert.equal(engine.current,null);
        });
        const session=await seed('confirmation guard'),store=engine.journal,dates=[store.dayOf({timestamp:session.startedAt})],calendar=await call(main,'timeline-calendar',{sessionId:session.id,dates});
        await check('a canceled concurrent request cannot unlock another open deletion confirmation',async()=>{
          const catalog=store.catalog.bind(store),gates=[],confirmed=Promise.withResolvers(),answer=Promise.withResolvers();let dialogs=0;
          store.catalog=async(...args)=>{const value=await catalog(...args),gate=Promise.withResolvers();gates.push(gate);await gate.promise;return value;};
          dialog.showMessageBox=async()=>{if(++dialogs===1){confirmed.resolve();return answer.promise;}return{response:0};};
          const payload={sessionId:session.id,dates,token:calendar.token},first=raw(main,'timeline-delete-dates',payload);
          // Both previews must overlap, but IPC from different windows has no
          // guaranteed order. Keep the first dialog paired with the first request.
          await waitFor(()=>gates.length===1,'first pending preview');
          const secondRequest=raw(second,'timeline-delete-dates',payload);
          await waitFor(()=>gates.length===2,'two pending previews');gates[0].resolve();await confirmed.promise;gates[1].resolve();
          let conflict,attempt;try{conflict=await secondRequest;attempt=await raw(second,'start',{title:'must stay blocked'});}finally{answer.resolve({response:0});await first;store.catalog=catalog;dialog.showMessageBox=async()=>({response:1});}
          if(engine.current)await call(main,'stop',{sessionId:engine.current.id});
          assert.equal(conflict.ok,false);assert.equal(attempt.ok,false);assert.equal(dialogs,1);
        });
        await check('full history deletion removes interrupted receipt and metadata recovery files',async()=>{
          const name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc.tmp',receiptRoot=path.join(store.directory,'receipts'),folders=[receiptRoot,path.join(receiptRoot,'unmatched')];
          const data=require('../electron/capture-codec.cjs').encode([{message:{text:'interrupted private chat'},sessionId:session.id}],store.key);
          for(const folder of folders){fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,name),data);}
          const recovery=path.join(profile,'records-legacy-sessions.json.enc.tmp');fs.writeFileSync(recovery,safeStorage.encryptString('private legacy metadata'));
          await call(main,'history-clear',{confirm:true});for(const folder of folders)assert.equal(fs.existsSync(path.join(folder,name)),false);assert.equal(fs.existsSync(recovery),false);
        });
        await seed('transaction A');await seed('transaction B');const selected=engine.sessions.slice(0,2),target=selected[1],block=path.resolve(store.directory,target.id,'deletion.enc.tmp');
        assert.ok(block.startsWith(path.resolve(store.directory)+path.sep));fs.mkdirSync(block);
        const selectedDates=[store.dayOf({timestamp:selected[0].startedAt})],preview=await call(main,'timeline-calendar',{dates:selectedDates});let result;
        try{result=await raw(main,'timeline-delete-dates',{dates:selectedDates,token:preview.token});}finally{assert.ok(fs.lstatSync(block).isDirectory()&&!fs.lstatSync(block).isSymbolicLink());fs.rmdirSync(block);}
        assert.equal(result.ok,false);assert.ok(fs.existsSync(path.join(store.directory,'date-deletion.enc')),'a durable batch intent covers the unprepared second recording');
        fs.writeFileSync(proof,JSON.stringify({ids:selected.map(session=>session.id)}));assert.deepEqual(failures,[]);
        console.log('PASS: blocked the second per-recording intent after the first recording was compacted; the complete deletion request remains encrypted for restart.');second.destroy();
      }
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
