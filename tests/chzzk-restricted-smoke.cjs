// Real public CHZZK client, monitor, archive and IPC; all HTTP and sockets are local fixtures.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),WebSocket=require('ws');
const {waitFor}=require('./layout-check.cjs'),profile=process.env.STREAMER_ASSIST_TEST_PROFILE,channelId='a'.repeat(32);assert.ok(profile);app.setPath('userData',profile);fs.mkdirSync(profile,{recursive:true});
fs.writeFileSync(path.join(profile,'channels.json'),JSON.stringify({chzzk:{channelId,name:'Fixture channel'}}));fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:true,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F22';
let mode='restricted',tokens=0,platforms,monitor,phase='restricted broadcast';const sockets=[],server=new WebSocket.WebSocketServer({host:'127.0.0.1',port:0});
server.on('connection',socket=>{sockets.push(socket);socket.on('message',raw=>{const value=JSON.parse(raw);if(value.cmd===100){assert.equal(value.bdy.uid,null);assert.equal(value.bdy.auth,'READ');socket.send(JSON.stringify({cmd:10100,bdy:{sid:'fixture-session'}}));}});});
global.fetch=async(url,options)=>{
 assert.equal(options.headers.Cookie,undefined);assert.equal(options.headers.Authorization,undefined);let data;
 if(url.startsWith('https://comm-api.game.naver.com/nng_main/v1/chats/access-token?')){tokens++;data=mode==='restricted'?{code:42601}:{code:200,content:{accessToken:'fixture-public-read'}};}
 else if(url==='https://api.chzzk.naver.com/service/v2/channels/'+channelId+'/live-detail')data={code:200,content:{status:mode==='offline'?'CLOSE':'OPEN',liveId:mode==='public'?'B':'A',chatChannelId:mode==='public'?'public-room':'restricted-room',liveTitle:'Fixture '+mode,openDate:new Date(Date.now()-60000).toISOString(),concurrentUserCount:3}};
 else if(url==='https://api.chzzk.naver.com/polling/v2/channels/'+channelId+'/live-status')data={code:200,content:{status:mode==='offline'?'CLOSE':'OPEN',chatChannelId:mode==='public'?'public-room':'restricted-room'}};
 else assert.fail('Unexpected fixture HTTP request: '+new URL(url).origin);
 return{ok:true,status:200,json:async()=>data};
};
const am=require('../electron/oauth.cjs');am.AuthManager=class extends am.AuthManager{constructor(options){super({...options,dev:false,fetcher:global.fetch});}async refreshProfiles(){}};
const cm=require('../electron/chzzk.cjs'),open=cm.PublicChat.prototype.openSocket;class LocalSocket extends WebSocket{constructor(){super('ws://127.0.0.1:'+server.address().port);}}cm.PublicChat.prototype.openSocket=function(...args){this.Socket=LocalSocket;return open.apply(this,args);};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);platforms=this;}};
const bm=require('../electron/broadcast-monitor.cjs');bm.BroadcastMonitor=class extends bm.BroadcastMonitor{constructor(options){super(options);monitor=this;}};
const timeout=setTimeout(()=>{console.error('FAIL '+phase+': timeout');app.exit(1);},30000);
app.once('browser-window-created',(_,win)=>{win.setOpacity(0);win.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')'),call=async(action,payload={})=>{const result=await js((action,payload)=>window.assist.call(action,payload),action,payload);assert.ok(result.ok,result.error);return result.data;};
 try{
  await waitFor(()=>platforms?.status.chzzk.includes('로그인이 필요한')&&platforms.engine.current&&monitor?.polling==null,'restricted public token and automatic recording');const transport=platforms.chat,first=platforms.engine.current.id,attempts=tokens;
  await monitor.poll();await monitor.poll();assert.equal(tokens,attempts,'the same restricted broadcast must not repeatedly request a token');assert.equal(sockets.length,0);
  phase='restricted broadcast ended';mode='offline';await monitor.poll();assert.equal(platforms.engine.current,null);
  phase='new public broadcast';mode='public';await monitor.poll();console.log('New public broadcast: '+JSON.stringify({broadcast:monitor.status.chzzk.broadcastId,chat:platforms.status.chzzk,tokens,sockets:sockets.length}));
  await waitFor(()=>platforms.status.chzzk==='연결됨','automatic public chat after the restricted stream ended',1500);assert.notEqual(platforms.engine.current.id,first);assert.ok(platforms.chat===transport,'reuse the collector and let its room restriction expire');assert.equal(sockets.length,1);assert.equal(tokens,attempts+1);
  await call('poll-start',{question:'Public broadcast after a restricted one',options:['A','B'],platforms:['chzzk'],youtubeMethod:'chat',chatPrefix:'!',timerSeconds:null});
  sockets[0].send(JSON.stringify({cmd:93101,bdy:[{msgTypeCode:1,msgSn:'after-restriction',msg:'!2',msgTime:Date.now(),profile:JSON.stringify({userIdHash:'fixture-viewer',nickname:'Fixture viewer'})}]}));
  await waitFor(()=>platforms.engine.poll.counts[1]===1,'real public socket vote');await platforms.drain();const history=await call('timeline-history',{sessionId:platforms.engine.current.id,limit:10});assert.ok(history.events.some(row=>row.text==='!2'));
  console.log('PASS #170: a restricted room receives no repeated token requests; after its end the same collector automatically connects to the next public room with one anonymous read token/socket, and records the new vote.');
  phase='subscription observation in a paid message';await call('poll-stop');await call('raffle-start',{title:'Current subscriber status',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:true,excludeWinners:false,timerSeconds:null});
  const send=(cmd,raw)=>sockets[0].send(JSON.stringify({cmd,bdy:[raw]}));
  send(93101,{msgTypeCode:1,msg:'participate',msgTime:Date.now(),profile:JSON.stringify({userIdHash:'membership-viewer',nickname:'Member',streamingProperty:{subscription:{tier:1}}})});await waitFor(()=>platforms.engine.audience.eligible().length===1,'subscriber recruited');
  await call('donation-start',{question:'Donation alongside raffle',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000000,plural:false,timerSeconds:null});
  send(93102,{msgTypeCode:10,msgSn:'membership-donation',msg:'!2',msgTime:Date.now(),profile:JSON.stringify({userIdHash:'membership-viewer',nickname:'Member'}),extras:JSON.stringify({payAmount:1000})});
  await waitFor(()=>platforms.engine.audience.donationPoll.counts[1]===1,'paid message counted');await platforms.drain();const observed=await call('timeline-history',{sessionId:platforms.engine.current.id,limit:10});assert.equal(observed.events.find(row=>row.type==='donation').subscriber,false);
  console.log('Paid message membership: '+JSON.stringify({eligible:platforms.engine.audience.eligible().length,paidVotes:platforms.engine.audience.donationPoll.counts}));assert.equal(platforms.engine.audience.eligible().length,0);
  const draw=await js(id=>window.assist.call('raffle-draw',{id,reducedMotion:true}),platforms.engine.audience.raffle.id);assert.equal(draw.ok,false);assert.match(draw.error,/추첨 가능한 참여자/);console.log('PASS #169: a real paid message updates the existing entrant subscription, prevents an ineligible draw and still counts its donation vote; the archived event has the same subscription status.');
  clearTimeout(timeout);platforms.disconnect();for(const socket of server.clients)socket.terminate();await new Promise(resolve=>server.close(resolve));app.quit();
 }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);platforms?.disconnect();for(const socket of server.clients)socket.terminate();server.close();app.exit(1);}
 });});require('../electron/main.cjs');
