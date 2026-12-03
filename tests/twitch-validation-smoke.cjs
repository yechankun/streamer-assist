// Real AuthManager validation, local EventSub, monitor, storage and participation IPC.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{WebSocketServer}=require('ws');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:true,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
let outage=stage==='164',terminal=false,validations=0,subscriptions=0,auth,platforms,monitor,authCheck,phase='startup',sequence=0;const sockets=[],server=new WebSocketServer({host:'127.0.0.1',port:0});
const packet=(type,payload)=>({metadata:{message_id:'fixture-'+(++sequence),message_type:type,message_timestamp:new Date().toISOString()},payload});
server.on('connection',socket=>{sockets.push(socket);socket.send(JSON.stringify(packet('session_welcome',{session:{id:'fixture-session',keepalive_timeout_seconds:600}})));});
global.fetch=async(url,options)=>{
 let status=200,data;
 if(url==='https://id.twitch.tv/oauth2/validate'){validations++;status=outage?503:terminal?401:200;data=status===200?{client_id:'fixture-client',user_id:'123',login:'fixture',scopes:['user:read:chat'],expires_in:14400}:{};}
 else if(url==='https://id.twitch.tv/oauth2/token'){assert.equal(terminal,true);status=400;data={error:'invalid_grant'};}
 else if(url==='https://api.twitch.tv/helix/eventsub/subscriptions'){subscriptions++;data={data:[{...JSON.parse(options.body),status:'enabled'}]};}
 else if(url==='https://api.twitch.tv/helix/streams?user_id=123')data={data:[{id:'A',user_id:'123',type:'live',started_at:new Date(Date.now()-60000).toISOString(),viewer_count:3,title:'Fixture stream'}]};
 else assert.fail('Unexpected fixture request: '+new URL(url).origin);
 return{ok:status<400,status,json:async()=>data};
};
const am=require('../electron/oauth.cjs');am.AuthManager=class extends am.AuthManager{constructor(options){super({...options,dev:false,config:{twitchClientId:'fixture-client'},fetcher:global.fetch});auth=this;this.saveAccount('twitch',{userId:'123',clientId:'fixture-client',name:'Fixture streamer',accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:Date.now()+14400000});}async refreshProfiles(){}};
const tm=require('../electron/twitch.cjs'),open=tm.TwitchChat.prototype.open;tm.TwitchChat.prototype.open=function(_url,...args){return open.call(this,'ws://127.0.0.1:'+server.address().port,...args);};
const interval=global.setInterval;global.setInterval=function(callback,ms,...args){if(ms===60000&&new Error().stack.includes('twitch.cjs'))authCheck=callback;return interval(callback,ms,...args);};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;}};
const bm=require('../electron/broadcast-monitor.cjs');bm.BroadcastMonitor=class extends bm.BroadcastMonitor{constructor(options){super(options);monitor=this;}};
const timeout=setTimeout(()=>{console.error('FAIL '+phase+': fixture timeout');app.exit(1);},30000);
app.once('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(action,payload={})=>{const result=await js((action,payload)=>window.assist.call(action,payload),action,payload);assert.ok(result.ok,result.error);return result.data;};
 const vote=async()=>call('poll-start',{question:'Validation continuity',options:['A','B'],platforms:['twitch'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});
 const send=async(user,text)=>{sockets.at(-1).send(JSON.stringify(packet('notification',{subscription:{type:'channel.chat.message'},event:{broadcaster_user_id:'123',chatter_user_id:user,chatter_user_name:'Fixture '+user,message_id:'chat-'+(++sequence),message:{text},badges:[]}})));await waitFor(()=>platforms.engine.poll.counts.reduce((a,b)=>a+b,0)===(text==='!1'?1:2),'actual vote received');await platforms.drain();};
 const check=async()=>{const before=validations;auth.twitchValidation=null;authCheck();await waitFor(()=>validations>before&&!auth.refreshing.has('twitch'),'real periodic validation completed');await new Promise(setImmediate);};
 try{
  if(stage==='164'){
   await waitFor(()=>platforms?.status.twitch.includes('503')&&monitor?.polling==null,'startup validation 503 with no socket');assert.equal(sockets.length,0);outage=false;phase='broadcast lookup recovered';await monitor.poll();
   console.log('Recovered live lookup: '+JSON.stringify({live:monitor.status.twitch.live,chat:platforms.status.twitch,sockets:sockets.length,recording:!!platforms.engine.current}));
   await waitFor(()=>platforms.status.twitch==='연결됨','automatic chat reconnect after recovered live lookup',1500);await vote();await send('456','!1');assert.deepEqual(platforms.engine.poll.counts,[1,0]);assert.equal(sockets.length,1);assert.equal(subscriptions,3);
   console.log('PASS #164: real startup validation 503 recovers through the next live lookup, opening one EventSub socket without manual reconnect; subsequent vote and encrypted capture work.');
  }else{
   await waitFor(()=>platforms?.status.twitch==='연결됨'&&platforms.engine.current&&authCheck&&monitor?.polling==null,'initial chat and automatic record');await vote();await send('456','!1');const transport=platforms.twitchChat,socket=transport.current.socket,record=platforms.engine.current.id;
   phase='periodic validation 503';outage=true;await check();console.log('Periodic outage: '+JSON.stringify({sameSocket:platforms.twitchChat.current?.socket===socket,open:socket.readyState,chat:platforms.status.twitch,subscriptions}));assert.equal(socket.readyState,1);assert.equal(platforms.status.twitch,'연결됨');await send('457','!2');assert.deepEqual(platforms.engine.poll.counts,[1,1]);assert.equal(platforms.engine.current.id,record);
   outage=false;await check();assert.equal(sockets.length,1);assert.equal(subscriptions,3);assert.ok(platforms.twitchChat.current.socket===socket);
   const history=await call('timeline-history',{sessionId:record,limit:10});assert.ok(history.events.some(row=>row.text==='!1'));assert.ok(history.events.some(row=>row.text==='!2'));
   phase='confirmed invalid grant';terminal=true;await check();await waitFor(()=>!auth.vault.accounts.twitch&&socket.readyState===3,'confirmed invalid grant still disconnects');assert.equal(transport.active,false);assert.notEqual(platforms.twitchChat?.active,true);assert.equal(sockets.length,1);
   console.log('PASS #165: a real periodic validation 503 preserves the same socket, three subscriptions, record and both votes; successful retry keeps them, while a confirmed invalid grant still revokes and disconnects.');
  }
  clearTimeout(timeout);platforms.disconnect();for(const socket of server.clients)socket.terminate();await new Promise(resolve=>server.close(resolve));app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);platforms?.disconnect();for(const socket of server.clients)socket.terminate();server.close();app.exit(1);}
 });});require('../electron/main.cjs');
