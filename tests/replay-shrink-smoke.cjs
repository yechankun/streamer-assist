// Two actual Electron processes and a real downloader JSON file. Only the
// helper binary execution is replaced; parser, archive and dedup indexes run.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,manager,session,phase='startup',hold=stage==='0';const written=Promise.withResolvers(),release=Promise.withResolvers(),proof=path.join(profile,'shrink-proof.json');
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const providers=require('../electron/replay-providers.cjs');providers.ReplayProviders=class extends providers.ReplayProviders{constructor(options){super({...options,runner:async(_binary,args)=>{
 const rows=Array.from({length:202},(_,i)=>({_id:'message-'+i,created_at:new Date(session.startedAt+1000+i).toISOString(),content_offset_seconds:(1000+i)/1000,commenter:{_id:'viewer',display_name:'Viewer'},message:{body:'Original '+i,user_badges:[]}}));
 fs.writeFileSync(args[args.indexOf('-o')+1],JSON.stringify({video:{created_at:new Date(session.startedAt).toISOString()},comments:stage==='1'?rows.slice(1):rows}));
 }});this.tools.ensure=async()=>path.join(profile,'fixture-no-binary');}};
const rm=require('../electron/replay-manager.cjs');rm.ReplayManager=class extends rm.ReplayManager{constructor(options){super(options);manager=this;const flush=this.store.flush.bind(this.store);this.store.flush=async(...args)=>{const result=await flush(...args);if(hold&&this.jobs.get(this.active?.id)?.status==='running'){hold=false;written.resolve();await release.promise;}return result;};}};
const timeout=setTimeout(()=>{console.error('Replay shrink timeout '+stage+': '+phase);app.exit(1);},35000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const result=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(result.ok,result.error);return result.data;};
 try{
  await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
  if(stage==='0'){
   const at=Date.now()-120000;session=engine.start('Shrinking VOD',0,at,{chatCaptureMode:'replay'});engine.stop(at+10000);manager.afterStop(session);manager.nextAt=null;
   await call('replay-start',{sessionId:session.id,sources:[{url:'https://www.twitch.tv/videos/123',startedAt:at}],analyze:false});await written.promise;await call('replay-cancel',{sessionId:session.id});release.resolve();await waitFor(()=>!manager.active,'first 200 committed');assert.equal(manager.jobs.get(session.id).sources[0].cursor,200);assert.equal((await call('timeline-analysis',{sessionId:session.id})).chats,200);fs.writeFileSync(proof,JSON.stringify({id:session.id}));console.log('PASS #194 stage 0: 200 originals and row cursor 200 are encrypted before normal app exit.');
  }else{
   session=engine.sessions.find(row=>row.id===JSON.parse(fs.readFileSync(proof,'utf8')).id);assert.ok(session);phase='resume after removing the first already-saved remote row';await call('replay-start',{sessionId:session.id,analyze:false});await waitFor(()=>!manager.active&&manager.jobs.get(session.id).status==='completed','shrunk file import');const summary=await call('timeline-analysis',{sessionId:session.id}),missing=await call('timeline-history',{sessionId:session.id,text:'Original 200'});
   console.log('Shrunk replay: '+JSON.stringify({stored:summary.chats,sourceSaved:manager.jobs.get(session.id).sources[0].saved,cursor:manager.jobs.get(session.id).sources[0].cursor,missing:missing.events.map(row=>row.text)}));assert.equal(summary.chats,202);assert.deepEqual(missing.events.map(row=>row.text),['Original 200']);
   const output=path.join(profile,'shrunk.jsonl');dialog.showSaveDialog=async()=>({canceled:false,filePath:output});await call('timeline-export',{sessionId:session.id});const rows=fs.readFileSync(output,'utf8').trim().split('\n').map(JSON.parse).filter(row=>row.type==='chat');assert.equal(rows.length,202);assert.equal(new Set(rows.map(row=>row.id)).size,202);assert.ok(rows.every(row=>row.sourceMessageId===undefined));
   await call('state');await js(()=>window.assist.workspace('open',{id:'timeline'}));await settleUI(win);console.log('PASS #194 stage 1: the resumed 201-row remote file yields all 202 retained originals and unique JSONL rows.');
  }
  clearTimeout(timeout);app.quit();
 }catch(error){release.resolve();clearTimeout(timeout);console.error('FAIL #194 '+stage+' '+phase+': '+error.stack);app.exit(1);}
}));require('../electron/main.cjs');
