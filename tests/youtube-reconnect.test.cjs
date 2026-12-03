const {test}=require('node:test'),assert=require('node:assert/strict');
const {Engine}=require('../electron/engine.cjs'),{Platforms}=require('../electron/platforms.cjs');
const settle=async()=>{await new Promise(setImmediate);await new Promise(setImmediate);};
const text=(id,at,value,user=id)=>({id,authorDetails:{channelId:user,displayName:user,isChatSponsor:true},snippet:{type:'textMessageEvent',publishedAt:new Date(at).toISOString(),textMessageDetails:{messageText:value}}});
const paid=(id,at)=>({id,authorDetails:{channelId:id,displayName:id,isChatSponsor:true},snippet:{type:'superChatEvent',publishedAt:new Date(at).toISOString(),superChatDetails:{amountMicros:'1000000',currency:'KRW',userComment:'!2'}}});
function fixture(t){
 let now=1796200000000;t.mock.method(Date,'now',()=>now);t.mock.timers.enable({apis:['setTimeout']});
 const engine=new Engine(),streams=[],config={youtube:true,liveChatId:'fixture-chat'};
 const platforms=new Platforms(engine,()=>{},{getAccess:async()=>'fixture'}, {youtubeStreamFactory:options=>{
  const done=Promise.withResolvers(),stream={options,done,start(){streams.push(this);options.onReady();return done.promise;},disconnect(){done.resolve({closed:true});}};return stream;
 }});
 t.after(()=>platforms.disconnect());return{engine,streams,platforms,config,now:()=>now,advance:async ms=>{now+=ms;t.mock.timers.tick(ms);await settle();}};
}
test('YouTube recovery before the first cursor keeps gap participation and excludes pre-connection history',async t=>{
 const f=fixture(t),{engine,platforms:p,streams}=f;
 engine.createPoll('Q',['A','B'],'chat',['youtube'],'!',null,f.now());engine.audience.startRaffle({title:'Q',platforms:['youtube'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:null},f.now());
 engine.audience.startDonation({question:'D',options:['A','B'],platforms:['youtube'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:true,timerSeconds:null},f.now());
 await p.ensureConnected(f.config);const began=f.now();await streams[0].options.onPage({items:[text('old',began-1000,'!1')]});assert.deepEqual(engine.poll.counts,[0,0]);
 streams[0].done.reject(Error('fixture connection lost before a cursor'));await settle();await f.advance(2000);assert.equal(streams.length,2);assert.equal(streams[1].options.pageToken,null);
 await streams[1].options.onPage({nextPageToken:'recovered',items:[text('old',began-1000,'!1'),text('gap',began+100,'!2'),paid('gap-paid',began+101)]});
 assert.deepEqual(engine.poll.counts,[0,1]);assert.deepEqual([...engine.audience.candidates.values()].map(person=>person.name),['gap']);assert.deepEqual(engine.audience.donationPoll.counts,[0,1]);
});
test('YouTube clears a rejected gRPC resume cursor before retrying',async t=>{
 const f=fixture(t),p=f.platforms;await p.ensureConnected(f.config);await f.streams[0].options.onPage({nextPageToken:'rejected-cursor',items:[]});
 f.streams[0].done.reject(Error('fixture interrupted'));await settle();await f.advance(2000);assert.equal(f.streams[1].options.pageToken,'rejected-cursor');
 f.streams[1].done.reject(Object.assign(Error('Request contains an invalid argument'),{grpcStatus:3}));await settle();await f.advance(4000);
 assert.equal(f.streams.length,3);assert.equal(f.streams[2].options.pageToken,null);assert.equal(p.youtubePageToken,null);
});
test('YouTube REST fallback clears an invalid page token and preserves retry backoff',async t=>{
 const f=fixture(t),p=f.platforms,requests=[];p.youtubeStreamFactory=null;p.config=f.config;
 t.mock.method(global,'fetch',async url=>{const cursor=new URL(url).searchParams.get('pageToken');requests.push(cursor);return cursor?{ok:false,status:400,json:async()=>({error:{errors:[{reason:'pageTokenInvalid'}]}})}:{ok:true,status:200,json:async()=>({items:[],offlineAt:new Date(f.now()).toISOString()})};});
 p.youtubePageToken='rejected-rest';await p.youtubeLoop(0,'rejected-rest');assert.deepEqual(requests,['rejected-rest']);await f.advance(1999);assert.equal(requests.length,1);await f.advance(1);
 assert.deepEqual(requests,['rejected-rest',null]);assert.equal(p.status.youtube,'방송 종료');
});
test('a generic official gRPC failed-precondition response ends the current chat attempt',async t=>{
 const f=fixture(t),p=f.platforms;await p.ensureConnected(f.config);f.streams[0].done.reject(Object.assign(Error('Precondition check failed'),{grpcStatus:9}));await settle();
 assert.equal(p.timer,null);assert.equal(p.live.youtube,false);assert.equal(p.status.youtube,'채팅 종료');await f.advance(60000);assert.equal(f.streams.length,1);
 await p.connect({...f.config,liveChatId:'new-chat'});assert.equal(f.streams.length,2);assert.equal(p.status.youtube,'연결됨');
});
test('an offline frame stays terminal even if closing its transport rejects with a generic network error',async t=>{
 const f=fixture(t),p=f.platforms;await p.ensureConnected(f.config);f.streams[0].disconnect=()=>f.streams[0].done.reject(Object.assign(Error('fixture peer closed'),{grpcStatus:14}));
 await f.streams[0].options.onPage({items:[],offlineAt:new Date(f.now()).toISOString()});await settle();assert.equal(p.status.youtube,'방송 종료');assert.equal(p.timer,null);await f.advance(60000);assert.equal(f.streams.length,1);
});
for(const [reason,status]of[['liveChatEnded','방송 종료'],['liveChatDisabled','채팅 사용 중지']])test('YouTube REST '+reason+' ends its retry loop without exposing response text',async t=>{
 const f=fixture(t),p=f.platforms;p.youtubeStreamFactory=null;p.config=f.config;
 t.mock.method(global,'fetch',async()=>({ok:false,status:403,json:async()=>({error:{message:'PRIVATE server details',errors:[{reason}]}})}));
 await p.youtubeLoop(0);assert.equal(p.timer,null);assert.equal(p.status.youtube,status);assert.doesNotMatch(p.status.youtube,/PRIVATE/);
});

for(const mode of ['seconds','date','short','invalid'])test('YouTube REST retry respects '+mode+' Retry-After and retains its cursor',async t=>{
 const f=fixture(t),p=f.platforms,requests=[];p.youtubeStreamFactory=null;p.config=f.config;p.youtubePageToken='position';
 const server=Date.parse('2026-12-03T00:00:00Z'),headers=new Headers({'Retry-After':mode==='date'?new Date(server+5000).toUTCString():mode==='seconds'?'5':mode==='short'?'1':'invalid',Date:new Date(server).toUTCString()});
 t.mock.method(global,'fetch',async url=>{requests.push(new URL(url).searchParams.get('pageToken'));return requests.length===1?{ok:false,status:429,headers,json:async()=>({error:{message:'PRIVATE server response'}})}:{ok:true,status:200,json:async()=>({items:[],offlineAt:new Date(f.now()).toISOString()})};});
 await p.youtubeLoop(0,p.youtubePageToken);const delay=['seconds','date'].includes(mode)?5000:2000;await f.advance(delay-1);assert.equal(requests.length,1);await f.advance(1);assert.deepEqual(requests,['position','position']);assert.equal(p.timer,null);assert.equal(p.status.youtube,'방송 종료');
});

test('a long YouTube REST retry does not overflow its native timer and disconnect cancels remaining chunks',async t=>{
 const f=fixture(t),p=f.platforms;let calls=0;p.youtubeStreamFactory=null;p.config=f.config;
 t.mock.method(global,'fetch',async()=>{calls++;return{ok:false,status:429,headers:new Headers({'Retry-After':'2147484'}),json:async()=>({})};});await p.youtubeLoop(0);await f.advance(0x7fffffff);assert.equal(calls,1);await f.advance(352);assert.equal(calls,1);await f.advance(1);assert.equal(calls,2);p.disconnect();await f.advance(1000);assert.equal(calls,2);assert.equal(p.timer,null);
});

for(const recovery of ['same-room','new-room','explicit-disconnect'])test('a disabled YouTube room suspends without retries and recovers correctly for '+recovery,async t=>{
 const f=fixture(t),p=f.platforms;f.engine.createPoll('Q',['A','B'],'chat',['youtube'],'!',null,f.now());await p.ensureConnected(f.config);const began=p.youtubeOpenedAt;
 await f.streams[0].options.onPage({items:[text('before',f.now(),'!1')],nextPageToken:'confirmed-position'});await p.ensureConnected({youtube:false,liveChatId:'',youtubeChatSuspended:true,youtubeStatus:'채팅 사용 중지'});assert.equal(p.status.youtube,'채팅 사용 중지');assert.equal(p.timer,null);await f.advance(5000);assert.equal(f.streams.length,1);
 if(recovery==='explicit-disconnect')p.disconnect();const target=recovery==='new-room'?{...f.config,liveChatId:'new-chat'}:f.config,gapAt=f.now()-1;await p.ensureConnected(target);const stream=f.streams.at(-1);
 assert.equal(!!stream.options.pageToken,recovery==='same-room');assert.equal(p.youtubeOpenedAt===began,recovery==='same-room');await stream.options.onPage({items:[text('gap',gapAt,'!2')]});assert.deepEqual(f.engine.poll.counts,recovery==='same-room'?[1,1]:[1,0]);
 if(recovery!=='same-room'){await stream.options.onPage({items:[text('fresh',f.now(),'!2')]});assert.deepEqual(f.engine.poll.counts,[1,1]);}
});

test('an initially disabled YouTube-only room can be configured without another active transport',async t=>{
 const f=fixture(t),p=f.platforms;await p.ensureConnected({youtube:false,liveChatId:'',youtubeChatSuspended:true,youtubeStatus:'채팅 사용 중지'});assert.equal(f.streams.length,0);assert.equal(p.status.youtube,'채팅 사용 중지');assert.ok(p.config.youtubeChatSuspended);await p.ensureConnected(f.config);assert.equal(f.streams.length,1);assert.equal(p.status.youtube,'연결됨');
});

test('closing the bound native poll authenticates its owner even when the active chat is disabled',async t=>{
 const f=fixture(t),p=f.platforms,poll=f.engine.createPoll('Q',['A','B'],'native',['youtube'],'!',null,f.now());poll.youtubeId='original-poll';poll.youtubeChatId='original-chat';p.config={youtube:false,liveChatId:''};let calls=0;
 p.api=async(_platform,url)=>{calls++;assert.equal(new URL(url).searchParams.get('id'),'original-poll');return{id:'original-poll',snippet:{pollDetails:{status:'closed',metadata:{options:[{tally:'1'},{tally:'3'}]}}}};};
 await assert.rejects(p.closePoll(poll),/다시 연결/);assert.equal(calls,0);p.auth.vault={accounts:{youtube:{channelId:'owner'}}};await p.closePoll(poll);assert.equal(calls,1);assert.equal(poll.active,false);assert.deepEqual(poll.youtubeCounts,[1,3]);
});

test('an explicit account pause clears a disabled-room position while preserving the same healthy CHZZK transport',async t=>{
 const f=fixture(t),p=f.platforms;let socket;p.chzzkConnect=async()=>{socket=p.chat={closed:false,disconnect(){this.closed=true;}};p.status.chzzk='연결됨';};const config={...f.config,chzzkChannelId:'channel'};await p.ensureConnected(config);const original=socket,opened=p.youtubeOpenedAt;
 await f.streams[0].options.onPage({items:[],nextPageToken:'position'});await p.ensureConnected({chzzkChannelId:'channel',youtube:false,liveChatId:'',youtubeChatSuspended:true,youtubeStatus:'채팅 사용 중지'});assert.ok(p.youtubeSuspendedPosition);
 await p.ensureConnected({chzzkChannelId:'channel',youtube:false,liveChatId:'',youtubeStatus:'일시 중지'});assert.equal(p.youtubeSuspendedPosition,null);assert.equal(p.config.youtubeChatSuspended===true,false);assert.equal(p.chat,original);assert.equal(original.closed,false);
 await f.advance(1000);await p.ensureConnected(config);assert.equal(f.streams.at(-1).options.pageToken,null);assert.notEqual(p.youtubeOpenedAt,opened);assert.equal(p.chat,original);
});
