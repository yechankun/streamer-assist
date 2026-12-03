const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE||path.join(__dirname,'../release/recording-lifecycle-'+Date.now());
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:true,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
let channels=[{platform:'chzzk',channelId:'a'.repeat(32),name:'방송 채널'}];
let stream={id:'first',title:'첫 방송',startedAt:Date.now()-300000},platforms,monitor,main,phase='startup';
const authModule=require('../electron/oauth.cjs'),originalSnapshot=authModule.AuthManager.prototype.snapshot;
authModule.AuthManager.prototype.snapshot=function(){const state=originalSnapshot.call(this);state.accounts.chzzk={configured:true,connected:channels.length>0,name:'방송 채널',channelId:channels[0]?.channelId||''};return state;};
authModule.AuthManager.prototype.monitoringChannels=()=>channels;
authModule.AuthManager.prototype.chatConfig=async()=>({chzzkChannelId:channels[0]?.channelId||''});
authModule.AuthManager.prototype.logout=async()=>{channels=[];};
authModule.AuthManager.prototype.selectChzzkChannel=async channel=>{channels=[{platform:'chzzk',channelId:channel,name:'다음 채널'}];return true;};
const platformModule=require('../electron/platforms.cjs'),OriginalPlatforms=platformModule.Platforms;
platformModule.Platforms=class extends OriginalPlatforms{
  constructor(...args){super(...args);platforms=this;}
  async readBroadcast(channel,now){return {...channel,live:true,broadcastId:channel.platform==='youtube'?'late-youtube':stream.id,title:stream.title,startedAt:stream.startedAt-(channel.platform==='youtube'?300000:0),viewers:10,observedAt:now};}
  async connect(config){this.config=config;this.chat={closed:false,disconnect(){this.closed=true;}};this.status.chzzk='연결됨';this.live.chzzk=true;this.notify();}
  async ensureConnected(config){if(this.config?.chzzkChannelId===config.chzzkChannelId&&this.chat&&!this.chat.closed)return;await this.connect(config);}
};
const monitorModule=require('../electron/broadcast-monitor.cjs'),OriginalMonitor=monitorModule.BroadcastMonitor;
monitorModule.BroadcastMonitor=class extends OriginalMonitor{constructor(options){super({...options,interval:60000});monitor=this;}};
const timeout=setTimeout(()=>{console.error('Recording lifecycle timed out at '+phase);app.exit(1);},45000);
app.on('browser-window-created',(_event,window)=>{
  if(main)return;main=window;window.setOpacity(0);window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>window.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const call=async(action,payload={})=>{const result=await js((action,payload)=>window.assist.call(action,payload),action,payload);assert.ok(result.ok,result.error);return result.data;};
    const receive=async id=>{platforms.receive({platform:'chzzk',id,userId:id,text:id});await platforms.drain();};
    try{
      await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
      await waitFor(()=>!!platforms.engine.current&&monitor.polling==null,'first automatic recording');
      const first=platforms.engine.current.id;await receive('first-chat');
      phase='new broadcast ID without an intervening offline observation';
      stream={id:'second',title:'두 번째 방송',startedAt:Date.now()-1000};await monitor.poll();
      const second=platforms.engine.current.id;
      assert.notEqual(second,first,'a different broadcast ID must start a separate recording');
      assert.equal(platforms.engine.current.title,'두 번째 방송');await receive('second-chat');
      assert.deepEqual(platforms.engine.sessions.find(row=>row.id===first).sources.map(row=>row.broadcastId),['first']);
      assert.deepEqual(platforms.engine.current.sources.map(row=>row.broadcastId),['second']);
      assert.equal((await call('timeline-analysis',{sessionId:first})).chats,1);
      assert.equal((await call('timeline-analysis',{sessionId:second})).chats,1);
      phase='unlinking the last automatic recording source';
      await call('auth-logout',{platform:'chzzk'});
      assert.equal(platforms.engine.current,null);assert.equal(monitor.active,false);assert.equal(platforms.config,null);
      assert.ok(platforms.engine.sessions.find(row=>row.id===second).endedAt);
      phase='a later channel starts its own recording';
      stream={id:'third',title:'세 번째 방송',startedAt:Date.now()-500};
      await call('chzzk-select',{channel:'b'.repeat(32)});
      await waitFor(()=>platforms.engine.current?.title==='세 번째 방송'&&monitor.polling==null,'third automatic recording');
      const third=platforms.engine.current.id;assert.notEqual(third,second);await receive('third-chat');
      assert.equal((await call('timeline-analysis',{sessionId:third})).chats,1);
      await call('auth-logout',{platform:'chzzk'});
      phase='manual notes are retained when channels are unlinked';
      await call('auto-record-set',{enabled:false});await call('start',{title:'수동 기록'});
      const manual=platforms.engine.current.id;
      await call('chzzk-select',{channel:'b'.repeat(32)});await call('auth-logout',{platform:'chzzk'});
      assert.equal(platforms.engine.current.id,manual);
      await call('stop',{sessionId:manual});
      phase='late source start corrects the automatic timeline';
      await call('auto-record-set',{enabled:true});
      stream={id:'fourth',title:'시간축 확인',startedAt:Date.now()-300000};
      await call('chzzk-select',{channel:'c'.repeat(32)});
      await waitFor(()=>platforms.engine.current?.title==='시간축 확인'&&monitor.polling==null,'fourth automatic recording');
      const corrected=platforms.engine.current,originalStart=corrected.startedAt,acquired=corrected.captureStartedAt;
      await receive('origin-chat');
      await call('mark',{sessionId:corrected.id,label:'시각 보정 전'});
      const marker=corrected.markers.at(-1),markerAt=marker.at;
      await call('timeline-analysis',{sessionId:corrected.id});
      channels.push({platform:'youtube',channelId:'late-channel',name:'늦게 확인된 방송'});
      monitor.configure(channels);
      await waitFor(()=>corrected.startedAt===originalStart-300000&&monitor.polling==null,'earlier origin correction');
      assert.equal(platforms.engine.current.id,corrected.id);
      assert.equal(corrected.captureStartedAt,acquired);
      assert.equal(marker.at,markerAt+300000);
      const analysis=await call('timeline-analysis',{sessionId:corrected.id});
      assert.equal(analysis.chats,1);
      assert.ok(analysis.viewers.every(point=>point.at>=600000));
      assert.ok(analysis.bins.every(bin=>bin.minute>=10));
      await call('stop',{sessionId:corrected.id});
      console.log('PASS: broadcast-ID rollover and final unlink separate automatic recordings; manual notes remain active; late source origins refresh IPC statistics and markers.');
      clearTimeout(timeout);app.quit();
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
