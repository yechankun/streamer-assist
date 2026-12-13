// Actual local EventSub WebSocket, AuthManager, monitor, ingress, tools and
// encrypted archives. Platform HTTP and public CHZZK chat are fixtures.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{WebSocketServer}=require('ws');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;assert.ok(profile);assert.ok(['542-api','557-api','557-event','557-only'].includes(mode));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:true,trayEnabled:false,chatSpeechEnabled:false}));if(mode!=='557-only')fs.writeFileSync(path.join(profile,'channels.json'),JSON.stringify({chzzk:{channelId:'a'.repeat(32),name:'Fixture CHZZK'}}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
let auth,platforms,monitor,terminal=false,chzzkLive=true,sequence=0,phase='startup';const sockets=[],server=new WebSocketServer({host:'127.0.0.1',port:0}),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const packet=(type,payload)=>({metadata:{message_id:'event-'+(++sequence),message_type:type,message_timestamp:new Date().toISOString()},payload});
server.on('connection',socket=>{sockets.push(socket);socket.send(JSON.stringify(packet('session_welcome',{session:{id:'fixture-session',keepalive_timeout_seconds:600}})));});
global.fetch=async(url,options)=>{
 let status=200,data;
 if(url==='https://id.twitch.tv/oauth2/validate'){status=terminal?401:200;data=terminal?{}:{client_id:'fixture-client',user_id:'123',login:'fixture',scopes:['user:read:chat'],expires_in:14400};}
 else if(url==='https://id.twitch.tv/oauth2/token'){assert.equal(terminal,true);status=400;data={error:'invalid_grant'};}
 else if(url==='https://api.twitch.tv/helix/eventsub/subscriptions')data={data:[{...JSON.parse(options.body),status:'enabled'}]};
 else if(url==='https://api.twitch.tv/helix/streams?user_id=123')data={data:[{id:'twitch-A',user_id:'123',type:'live',started_at:new Date(Date.now()-60000).toISOString(),viewer_count:3,title:'Fixture Twitch'}]};
 else if(url==='https://api.twitch.tv/helix/users')data={data:[{id:'123',display_name:'Fixture streamer'}]};
 else assert.fail('Unexpected fixture HTTP origin: '+new URL(url).origin);
 return{ok:status<400,status,json:async()=>data};
};
const am=require('../electron/oauth.cjs');am.AuthManager=class extends am.AuthManager{constructor(options){super({...options,dev:false,config:{twitchClientId:'fixture-client'},fetcher:global.fetch});auth=this;this.saveAccount('twitch',{userId:'123',clientId:'fixture-client',name:'Fixture streamer',accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:Date.now()+14400000});}async refreshProfile(platform){if(platform==='twitch')return super.refreshProfile(platform);}};
const tm=require('../electron/twitch.cjs'),open=tm.TwitchChat.prototype.open;tm.TwitchChat.prototype.open=function(_url,...args){return open.call(this,'ws://127.0.0.1:'+server.address().port,...args);};
require('../electron/chzzk.cjs').PublicChat=class{constructor(options){this.options=options;this.closed=false;}async connect(){this.options.onStatus('연결됨');}disconnect(){this.closed=true;}send(user,text){this.options.onMessage({platform:'chzzk',id:'chzzk-'+(++sequence),userId:user,name:user,text,timestamp:Date.now()});}};
const bm=require('../electron/broadcast-monitor.cjs');bm.BroadcastReaders=class extends bm.BroadcastReaders{async read(c,now){return c.platform==='chzzk'?{...c,live:chzzkLive,broadcastId:'chzzk-A',title:'Fixture CHZZK',startedAt:now-60000,viewers:chzzkLive?4:0,observedAt:now}:super.read(c,now);}};bm.BroadcastMonitor=class extends bm.BroadcastMonitor{constructor(options){super(options);monitor=this;}};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;}};
const timeout=setTimeout(()=>{console.error('Twitch revocation timeout '+mode+': '+phase);app.exit(1);},30000);
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 win.setOpacity(0);win.webContents.setBackgroundThrottling(false);const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
 const message=(user,text)=>packet('notification',{subscription:{type:'channel.chat.message'},event:{broadcaster_user_id:'123',chatter_user_id:user,chatter_user_name:'Fixture '+user,message_id:'chat-'+(++sequence),message:{text},badges:[]}}),history=async id=>(await call('timeline-history',{sessionId:id,limit:1000})).events;
 try{
  await waitFor(()=>platforms?.status.twitch==='연결됨'&&platforms.engine.current&&monitor?.polling==null,'initial real EventSub and automatic record');const engine=platforms.engine,record=engine.current.id,chat=platforms.chat,transport=platforms.twitchChat,socket=transport.current.socket,staleCallback=transport.onMessage,targets=mode==='557-only'?['twitch']:['chzzk','twitch'];
  await call('poll-start',{question:'Revocation continuity',options:['A','B'],platforms:targets,youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});await call('raffle-start',{title:'Revocation entrants',platforms:targets,entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});sockets.at(-1).send(JSON.stringify(message('456','!1')));await waitFor(()=>engine.poll.counts[0]===1,'initial Twitch vote');if(chat)chat.send('chzzk-initial','!2');await platforms.drain();
  phase='confirmed authorization removal outside the socket validation timer';
  if(mode==='557-event'){sockets.at(-1).send(JSON.stringify(packet('revocation',{subscription:{type:'channel.chat.message',status:'authorization_revoked'}})));await waitFor(()=>!auth.vault.accounts.twitch,'actual EventSub revocation');}
  else{terminal=true;auth.twitchValidation=null;auth.profileImages.delete('twitch');await call('broadcast-profiles');assert.equal(auth.vault.accounts.twitch,undefined);}
  if(mode==='557-only'){
   // Revocation ends the recording outside monitor.updates, after the encrypted archive flush.
   phase='sole Twitch recording archived after revocation';
   await waitFor(()=>engine.current===null&&engine.sessions.some(session=>session.id===record),phase);
  }else{
   await sleep(100);await monitor.updates;
  }
  if(mode==='542-api'){
   phase='remaining live CHZZK ends after Twitch grant removal';chzzkLive=false;await monitor.poll();await sleep(100);console.log('Revoked monitor target: '+JSON.stringify({channels:monitor.channels.map(row=>row.platform),twitchState:monitor.status.twitch?.live,recording:!!engine.current,pollActive:engine.poll.active,raffleActive:engine.audience.raffle.active,sameChzzk:platforms.chat===chat&&!chat.closed}));assert.equal(engine.current,null);assert.equal(engine.poll.active,false);assert.equal(engine.audience.raffle.active,false);assert.deepEqual(monitor.channels.map(row=>row.platform),['chzzk']);assert.equal(platforms.chat,chat);assert.equal(chat.closed,false);assert.equal((await history(record)).length,2);
  }else if(mode==='557-only'){
   console.log('Removed sole account: '+JSON.stringify({recording:!!engine.current,pollActive:engine.poll.active,raffleActive:engine.audience.raffle.active,monitorActive:monitor.active}));assert.equal(engine.current,null);assert.equal(engine.poll.active,true,'a disconnected sole-target poll remains available for retargeting');assert.equal(engine.audience.raffle.active,true);assert.equal(monitor.active,false);staleCallback({platform:'twitch',id:'late-only',userId:'999',name:'Late',text:'!2',timestamp:Date.now()});await platforms.drain();assert.deepEqual(engine.poll.counts,[1,0]);assert.equal(engine.audience.candidates.size,1);assert.equal((await history(record)).length,1);await call('poll-stop',{id:engine.poll.id});await call('raffle-stop',{id:engine.audience.raffle.id});
  }else{
   phase='stale socket and parsed callbacks after removal';const late=message('999','!2');if(sockets.at(-1).readyState===1)sockets.at(-1).send(JSON.stringify(late));else socket.emit('message',Buffer.from(JSON.stringify(late)));
   // A callback already handed off by the retired producer also has to retire.
   staleCallback({platform:'twitch',id:'late-callback',userId:'998',name:'Late callback',text:'!2',timestamp:Date.now()});chat.send('chzzk-after','!1');await sleep(100);await platforms.drain();const originals=await history(record);console.log('Removed Twitch input: '+JSON.stringify({mode,socketClosed:socket.readyState===3,transportActive:transport.active,counts:engine.poll.counts,entrants:engine.audience.candidates.size,twitchOriginals:originals.filter(row=>row.platform==='twitch').length,sameChzzk:platforms.chat===chat&&!chat.closed}));assert.deepEqual(engine.poll.counts,[2,1]);assert.equal(engine.audience.candidates.size,3);assert.equal(originals.filter(row=>row.platform==='twitch').length,1);assert.equal(socket.readyState,3);assert.equal(transport.active,false);assert.equal(platforms.chat,chat);assert.equal(chat.closed,false);await call('poll-stop',{id:engine.poll.id});await call('raffle-stop',{id:engine.audience.raffle.id});await call('stop',{sessionId:record});
  }
  console.log('PASS #'+mode+': authorization, monitor targets, transports, audience admission and encrypted originals agree.');clearTimeout(timeout);platforms.disconnect();for(const client of server.clients)client.terminate();await new Promise(resolve=>server.close(resolve));app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL #'+mode+' '+phase+': '+error.stack);platforms?.disconnect();for(const client of server.clients)client.terminate();server.close();app.exit(1);}
}));require('../electron/main.cjs');
