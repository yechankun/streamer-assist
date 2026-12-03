// Real HTTP/2 + gRPC decoding, ingress, encrypted capture, gameplay IPC and renderer.
// Google is replaced only by a local server; there are no external accounts/requests.
const {app}=require('electron'),http2=require('node:http2'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs'),wire=require('../electron/youtube-stream.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['102','103','104','440'].includes(stage));fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
global.fetch=async()=>{throw Error('External HTTP is disabled in this fixture');};
const nested=(field,bytes)=>Buffer.concat([wire.encodeVarint(field*8+2),wire.encodeVarint(bytes.length),bytes]);
const item=(id,at,text,user=id,paid=false)=>nested(1007,Buffer.concat([
 wire.stringField(101,id),nested(3,Buffer.concat([wire.stringField(10101,user),wire.stringField(103,user),wire.encodeVarint(6*8),wire.encodeVarint(1)])),
 nested(2,Buffer.concat([wire.encodeVarint(8),wire.encodeVarint(paid?15:1),wire.stringField(4,new Date(at).toISOString()),paid?nested(27,Buffer.concat([wire.encodeVarint(8),wire.encodeVarint(1000000),wire.stringField(2,'KRW'),wire.stringField(4,text)])):nested(19,wire.stringField(1,text))])),
]));
const send=(entry,{items=[],token,offlineAt}={})=>{const bytes=Buffer.concat([...items,...(token?[wire.stringField(100602,token)]:[]),...(offlineAt?[wire.stringField(2,offlineAt)]:[])]),header=Buffer.alloc(5);header.writeUInt32BE(bytes.length,1);entry.stream.write(Buffer.concat([header,bytes]));};
const requests=[],sessions=new Set(),server=http2.createServer();
server.on('session',session=>{sessions.add(session);session.on('error',()=>{});session.on('close',()=>sessions.delete(session));});
server.on('stream',(stream,headers)=>{
 stream.on('error',()=>{});const chunks=[];stream.on('data',chunk=>chunks.push(chunk));
 stream.on('end',()=>{
  assert.equal(headers[':path'],'/youtube.api.v3.V3DataLiveChatMessageService/StreamList');
  const entry={stream,resumed:Buffer.concat(chunks).includes(Buffer.from('fixture-rejected')),committed:Buffer.concat(chunks).includes(Buffer.from('fixture-page-committed')),trailers:{'grpc-status':'0'}};requests.push(entry);
  stream.on('wantTrailers',()=>{if(!stream.destroyed)try{stream.sendTrailers(entry.trailers);}catch{}});stream.respond({':status':200,'content-type':'application/grpc'},{waitForTrailers:true});
  entry.reject=(code,message)=>{entry.trailers={'grpc-status':String(code),'grpc-message':encodeURIComponent(message)};stream.end();};
  if(stage==='103'&&entry.resumed)entry.reject(3,'Request contains an invalid argument');
 });
});
let collector,engine,phase='startup',chatId='fixture-chat';
const authModule=require('../electron/oauth.cjs');authModule.AuthManager=class extends authModule.AuthManager{
 constructor(options){super({...options,config:{youtubeClientId:'fixture-client',youtubeClientSecret:'fixture-secret'},fetcher:global.fetch});this.vault.accounts={youtube:{channelId:'fixture-channel',name:'Fixture YouTube',accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:Date.now()+3600000,authorizationCheckedAt:Date.now(),profileCheckedAt:Date.now()},youtubeConsent:require('../electron/youtube-consent.cjs').acceptance({version:require('../electron/youtube-consent.cjs').version,terms:true,privacy:true,retention:true})};this.vault.save();}
 async getAccess(){return 'fixture-access';}async refreshProfiles(){}async verifyYoutubeChannel(){return true;}
};
const bm=require('../electron/broadcast-monitor.cjs');bm.BroadcastReaders.prototype.read=async channel=>({...channel,key:'youtube:fixture-channel',live:true,broadcastId:chatId,title:'Fixture live',liveChatId:chatId,viewers:10,startedAt:Date.now()-60000});
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{constructor(...args){super(...args);collector=this;engine=this.engine;}};
const actual=wire.YouTubeStream;wire.YouTubeStream=class extends actual{constructor(options){super({...options,connect:()=>http2.connect('http://127.0.0.1:'+server.address().port)});}};
const timeout=setTimeout(()=>{console.error('YouTube reconnect timeout '+phase);app.exit(1);},65000);
app.once('browser-window-created',(_,win)=>{
 win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
 win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(a,p={})=>{const r=await js((a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
  const ready=async count=>{await waitFor(()=>requests.length>=count,'HTTP/2 connection '+count,12000);await waitFor(()=>collector.status.youtube==='연결됨','stream readiness',4000);};
  try{
   phase='case '+stage;await ready(1);await call('start',{title:'Reconnect '+stage,offset:60});const recording=engine.current;assert.equal(requests.length,1);
   if(stage==='102'){
    await call('poll-start',{question:'Recovered vote',options:['A','B'],platforms:['youtube'],chatPrefix:'!',youtubeMethod:'chat',timerSeconds:null});
    await call('raffle-start',{title:'Recovered entrants',platforms:['youtube'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});
    await call('donation-start',{question:'Recovered paid vote',options:['A','B'],platforms:['youtube'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:true,timerSeconds:null});
    const oldAt=collector.youtubeOpenedAt-10000,old=item('old-history',oldAt,'!1');send(requests[0],{items:[old]});await waitFor(()=>recording.telemetry.chats===1,'initial historical original');assert.deepEqual(engine.poll.counts,[0,0]);assert.equal(engine.audience.candidates.size,0);
    requests[0].stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);const gapAt=Date.now();await ready(2);
    send(requests[1],{items:[old,item('gap-chat',gapAt,'!2'),item('gap-paid',gapAt,'!2','payer',true)],token:'committed'});
    await waitFor(()=>engine.poll.counts[1]===1&&engine.audience.donationPoll.counts[1]===1,'gap participation');assert.equal(engine.audience.candidates.size,1);
    const history=await call('timeline-history',{sessionId:recording.id,limit:100});assert.equal(history.events.length,3);assert.equal(history.events.filter(row=>row.historical).length,1);
    await call('poll-results-visibility',{kind:'poll',id:engine.poll.id,hidden:false});await js(()=>window.assist.workspace('open',{id:'poll'}));await waitFor(()=>js(()=>document.querySelectorAll('.broadcast-tally')[1]?.textContent.includes('1')),'rendered recovered vote');
    console.log('PASS #102: a real cursorless HTTP/2 interruption retains the gap vote, entrant and paid vote; the duplicate initial history stays historical and encrypted originals remain exactly three.');
   }else if(stage==='103'){
    send(requests[0],{token:'fixture-rejected'});await waitFor(()=>collector.youtubePageToken==='fixture-rejected','committed resume cursor');requests[0].stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);
    await ready(3);assert.deepEqual(requests.slice(1,3).map(row=>row.resumed),[true,false]);send(requests[2],{items:[item('after-reset',Date.now(),'Recovered original')],token:'committed'});
    await waitFor(()=>recording.telemetry.chats===1,'post-reset capture');const history=await call('timeline-history',{sessionId:recording.id});assert.equal(history.events[0].text,'Recovered original');
    console.log('PASS #103: real gRPC INVALID_ARGUMENT rejects the stored resume position; the next request omits it and captures a fresh original.');
   }else if(stage==='440'){
    await call('poll-start',{question:'Committed-page vote',options:['A','B'],platforms:['youtube'],chatPrefix:'!',youtubeMethod:'chat',timerSeconds:null});await call('raffle-start',{title:'Committed-page entrants',platforms:['youtube'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null});await call('donation-start',{question:'Committed-page paid vote',options:['A','B'],platforms:['youtube'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:true,timerSeconds:null});
    const commit=collector.commitPage,entered=Promise.withResolvers(),release=Promise.withResolvers();collector.commitPage=async(...args)=>{await commit(...args);entered.resolve();await release.promise;};const at=Date.now(),first=[item('committed-chat',at,'!1'),item('committed-paid',at,'!1','first-payer',true)];send(requests[0],{items:first,token:'fixture-page-committed'});await entered.promise;assert.equal(recording.telemetry.chats,1);assert.equal(recording.telemetry.donations,1);requests[0].stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);await new Promise(resolve=>setTimeout(resolve,80));assert.equal(collector.timer,null);release.resolve();await ready(2);assert.equal(requests[1].committed,true,'the next physical stream retains the accepted committed cursor');collector.commitPage=commit;send(requests[1],{items:[...first,item('after-commit-chat',Date.now(),'!2'),item('after-commit-paid',Date.now(),'!2','second-payer',true)],token:'fixture-next'});await waitFor(()=>engine.poll.counts[1]===1&&engine.audience.donationPoll.counts[1]===1,'participation after committed failure');assert.deepEqual(engine.poll.counts,[1,1]);assert.deepEqual(engine.audience.donationPoll.counts,[1,1]);assert.equal(engine.audience.candidates.size,2);const history=await call('timeline-history',{sessionId:recording.id,limit:100});assert.equal(history.events.length,4);assert.equal(history.events.filter(row=>row.historical).length,0);console.log('PASS #440: physical HTTP/2 failure while an accepted page is committing retains its next cursor; two later live inputs join both tools, two entrants remain unique and encrypted originals are exactly four.');
   }else{
    const commit=collector.commitPage,entered=Promise.withResolvers(),release=Promise.withResolvers();collector.commitPage=async(...args)=>{await commit(...args);entered.resolve();await release.promise;};
    send(requests[0],{items:[item('final-original',Date.now(),'Final committed original')],offlineAt:new Date().toISOString()});await entered.promise;requests[0].stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);
    await new Promise(resolve=>setTimeout(resolve,80));assert.equal(collector.timer,null,'retry must not begin while an accepted final page is committing');release.resolve();await waitFor(()=>collector.status.youtube==='방송 종료','committed offline frame');assert.equal(collector.timer,null);
    const history=await call('timeline-history',{sessionId:recording.id});assert.equal(history.events[0].text,'Final committed original');collector.commitPage=commit;
    chatId='fixture-generic-end';await call('connect');await ready(2);requests[1].reject(9,'Precondition check failed');await waitFor(()=>collector.status.youtube==='채팅 종료','generic official terminal status');assert.equal(collector.timer,null);
    await new Promise(resolve=>setTimeout(resolve,2200));assert.equal(requests.length,2);chatId='fixture-successor';await call('connect');await ready(3);
    console.log('PASS #104: an accepted offline page survives a physical failure during commit; generic official failed-precondition stops retries without guessing broadcast versus disabled chat, and a new stream still connects.');
   }
   if(engine.poll?.active)await call('poll-stop');if(engine.audience.raffle?.active)await call('raffle-stop');if(engine.audience.donationPoll?.active)await call('donation-stop');await call('stop',{sessionId:recording.id});
   collector.disconnect();for(const session of sessions)session.destroy();await new Promise(resolve=>server.close(resolve));await settleUI(win);clearTimeout(timeout);app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL #'+stage+' '+phase+': '+error.stack);collector?.disconnect();for(const session of sessions)session.destroy();server.close();app.exit(1);}
 });
});
(async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));require('../electron/main.cjs');})().catch(error=>{console.error(error.stack);app.exit(1);});
