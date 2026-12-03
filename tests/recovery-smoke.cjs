const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE||path.join(__dirname,'../release/recovery-'+Date.now());
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let queue,session,name,phase='startup';
const ingress=require('../electron/ingress-queue.cjs');
ingress.IngressQueue=class extends ingress.IngressQueue{
  constructor(...args){super(...args);queue=this;}
  async restore(){
    const start=Date.now()-1000;session=this.engine.start('실제 수신 복구',0,start,{chatCaptureMode:'live'});
    name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';
    await this.rpc('write',name,[{sessionId:crypto.randomUUID(),message:{platform:'chzzk',id:'missing',userId:'orphan',text:'PRIVATE_UNMATCHED'},now:start+1},{sessionId:session.id,message:{platform:'chzzk',id:'known',userId:'viewer',text:'정상 복구'},now:start+2}]);
    await super.restore();await this.drain();
  }
};
const timeout=setTimeout(()=>{console.error('Recovery check timeout at '+phase);app.exit(1);},30000);
app.once('browser-window-created',(_event,window)=>window.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>window.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(action,payload={})=>{const result=await js((action,payload)=>window.assist.call(action,payload),action,payload);assert.ok(result.ok,result.error);return result.data;};
  try{
    phase='unknown receipts do not block startup or new gameplay';
    assert.equal(queue.unmatched,1);assert.equal((await call('timeline-analysis',{sessionId:session.id})).chats,1);
    const retained=path.join(queue.spoolDirectory,'unmatched',name);assert.ok(fs.existsSync(retained));
    assert.ok(!fs.readFileSync(retained).includes(Buffer.from('PRIVATE_UNMATCHED')));
    queue.engine.createPoll('Q',['A','B'],'chat',['chzzk'],'!투표',null,Date.now());
    queue.push({platform:'chzzk',id:'new',userId:'viewer-new',text:'!투표1'},Date.now());await queue.drain();
    assert.deepEqual(queue.engine.poll.counts,[1,0]);assert.equal((await call('timeline-analysis',{sessionId:session.id})).chats,2);
    phase='viewer acknowledgements can be lost after durable storage';
    queue.engine.sampleViewers([{platform:'chzzk',live:true,viewers:10}]);await queue.store.flush(session);
    const worker=queue.store.worker,emit=worker.emit.bind(worker),lost=Promise.withResolvers();
    worker.emit=(type,packet,...args)=>{if(type==='message'&&packet?.type==='ack'){lost.resolve();return true;}return emit(type,packet,...args);};
    queue.engine.sampleViewers([{platform:'chzzk',live:true,viewers:31}]);await queue.store.call('flush',session);await lost.promise;
    await worker.terminate();await queue.store.flush(session);
    assert.deepEqual((await call('timeline-analysis',{sessionId:session.id})).viewers.map(point=>point.sources[0].count),[10,31]);
    assert.equal(session.telemetry.viewerSamples,2);
    phase='explicit history deletion also erases encrypted unmatched originals';
    await call('poll-stop');await call('stop',{sessionId:session.id});await call('history-clear',{confirm:true});
    assert.equal(queue.unmatched||0,0);assert.equal(fs.existsSync(retained),false);
    console.log('PASS: real Electron startup continues past unmatched receipts, new votes and originals are captured, lost viewer acknowledgements cannot duplicate samples, and explicit history deletion erases the recovery copy.');
    clearTimeout(timeout);app.quit();
  }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
}));
require('../electron/main.cjs');
