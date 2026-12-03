// Real auth, IPC, profile/channel persistence and ingress; public responses and
// the CHZZK transport are fixtures. No external service is contacted.
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const root=process.env.STREAMER_ASSIST_TEST_PROFILE||path.join(__dirname,'../release/channel-lifecycle-'+Date.now());
fs.mkdirSync(root,{recursive:true});app.setPath('userData',root);
const first='a'.repeat(32),second='b'.repeat(32),slow='c'.repeat(32);
fs.writeFileSync(path.join(root,'channels.json'),JSON.stringify({chzzk:{channelId:first,name:'첫 채널'}}));
fs.writeFileSync(path.join(root,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
let auth,platforms,main,release,phase='startup';
const avatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=';
const fetcher=async url=>{
  const parts=new URL(url).pathname.split('/'),live=parts.at(-1)==='live-detail';
  const id=parts.at(live?-2:-1);
  if(!live&&id===slow)await new Promise(resolve=>{release=resolve;});
  return {ok:true,json:async()=>({code:200,content:live?{status:'OPEN',liveId:'broadcast-'+id,liveTitle:id,concurrentUserCount:2,openDate:new Date(Date.now()-60000).toISOString()}:{channelId:id,channelName:id}})};
};
const authModule=require('../electron/oauth.cjs'),OriginalAuth=authModule.AuthManager;
authModule.AuthManager=class extends OriginalAuth{
  constructor(options){super({...options,fetcher});auth=this;this.profileImages.set('chzzk',{identity:first,at:Date.now(),avatar});}
};
const modulePlatforms=require('../electron/platforms.cjs'),OriginalPlatforms=modulePlatforms.Platforms;
modulePlatforms.Platforms=class extends OriginalPlatforms{
  constructor(...args){super(...args);platforms=this;}
  async chzzkConnect(generation){
    const channelId=this.config.chzzkChannelId,owner=this;
    this.chat={channelId,closed:false,disconnect(){this.closed=true;},send(id){if(!this.closed&&generation===owner.workers.chzzk.chatGeneration)owner.receive({id,userId:id,platform:'chzzk',text:id});}};
    this.status.chzzk='연결됨';this.live.chzzk=true;this.notify();
  }
};
const timeout=setTimeout(()=>{console.error('Channel lifecycle timed out at '+phase);app.exit(1);},45000);
app.on('browser-window-created',(_event,window)=>{
  if(main)return;main=window;window.setOpacity(0);window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>window.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const request=(action,payload={})=>js((action,payload)=>window.assist.call(action,payload),action,payload);
    const call=async(action,payload={})=>{const result=await request(action,payload);assert.ok(result.ok,result.error);return result.data;};
    try{
      await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
      await waitFor(()=>platforms.status.chzzk==='연결됨','initial collector');
      await call('start',{title:'연결 유지 검증'});const session=platforms.engine.current.id,transport=platforms.chat;
      transport.send('before');await platforms.drain();
      phase='failed logout keeps the image and healthy collector';
      const temporary=path.join(root,'channels.json.tmp');
      assert.equal(path.dirname(temporary),path.resolve(root));fs.mkdirSync(temporary);
      const failed=await request('auth-logout',{platform:'chzzk'});
      assert.equal(failed.ok,false);assert.equal(auth.chzzk.channelId,first);
      assert.equal(auth.snapshot().accounts.chzzk.avatar,avatar);
      assert.equal(platforms.chat,transport);assert.equal(transport.closed,false);assert.equal(platforms.status.chzzk,'연결됨');
      transport.send('after-failed-logout');await platforms.drain();
      assert.equal((await call('timeline-analysis',{sessionId:session})).chats,2);
      fs.rmdirSync(temporary);
      phase='a selection pending before gameplay cannot change the source of an active round';
      release=null;let pending=request('chzzk-select',{channel:slow});await waitFor(()=>!!release,'selection before gameplay');
      await call('poll-start',{question:'Q',options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});
      await call('donation-start',{question:'D',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1e6,plural:true,timerSeconds:null});
      await call('raffle-start',{title:'R',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:true,timerSeconds:null});
      release();const changed=await pending;
      assert.equal(changed.ok,false);assert.equal(auth.chzzk.channelId,first);assert.equal(platforms.chat,transport);
      assert.equal(platforms.config.chzzkChannelId,first);
      platforms.receive({platform:'chzzk',id:'vote',userId:'viewer',text:'!1'});
      platforms.receive({platform:'chzzk',id:'donation',userId:'viewer',text:'!1',kind:'donation',currency:'KRW',amountMicros:1e6});await platforms.drain();
      const game=platforms.engine.snapshot();
      assert.deepEqual(game.poll.counts,[1,0]);assert.deepEqual(game.audience.donationPoll.counts,[1,0]);assert.equal(game.audience.raffle.candidateCount,1);
      await call('poll-stop');await call('donation-stop');await call('raffle-stop');
      phase='delayed channel lookup cannot replace the newer channel';
      release=null;pending=request('chzzk-select',{channel:slow});await waitFor(()=>!!release,'delayed channel response');
      await call('chzzk-select',{channel:second});release();await pending;
      assert.equal(auth.chzzk.channelId,second);assert.equal(platforms.config.chzzkChannelId,second);
      assert.equal(JSON.parse(fs.readFileSync(path.join(root,'channels.json'),'utf8')).chzzk.channelId,second);
      phase='delayed channel lookup cannot undo a completed logout';
      release=null;pending=request('chzzk-select',{channel:slow});await waitFor(()=>!!release,'second delayed response');
      await call('auth-logout',{platform:'chzzk'});release();await pending;
      assert.equal(auth.chzzk,null);assert.equal(platforms.chat,null);assert.equal(platforms.config,null);
      assert.equal(JSON.parse(fs.readFileSync(path.join(root,'channels.json'),'utf8')).chzzk,null);
      await call('stop',{sessionId:session});
      console.log('PASS: failed logout retains the avatar/socket and captures subsequent chat; stale selections cannot replace the last channel or undo logout through real IPC.');
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
