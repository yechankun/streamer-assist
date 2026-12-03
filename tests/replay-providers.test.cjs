const {test}=require("node:test"),assert=require("node:assert/strict");
const {ReplayProviders}=require("../electron/replay-providers.cjs");
const response=value=>({ok:true,json:async()=>value});

test('a disconnected Twitch account cannot prevent CHZZK discovery in either source order',async()=>{
 const at=Date.parse('2026-10-08T00:00:00Z'),chzzk={platform:'chzzk',channelId:'a'.repeat(32),broadcastId:'wanted'},twitch={platform:'twitch',channelId:'123',broadcastId:'other'};
 for(const sources of [[twitch,chzzk],[chzzk,twitch]]){
  const calls=[],warnings=[],provider=new ReplayProviders({auth:{getAccess:async()=>{throw Error('트위치 계정을 먼저 연결하세요.');},config:{}},fetcher:async url=>{calls.push(url);return response({code:200,content:{totalPages:1,data:[{videoNo:123,liveId:'wanted',liveOpenDate:new Date(at).toISOString()}]}});}});
  const found=await provider.discover({sources,startedAt:at},undefined,message=>warnings.push(message));assert.deepEqual(found.map(row=>row.videoId),['123']);assert.equal(calls.length,1);assert.match(warnings[0],/계정을 먼저 연결/);
 }
});

test('a 200 response whose JSON body fails retries the same page before returning data',async()=>{
 const calls=[];const provider=new ReplayProviders({requestsPerSecond:1000,fetcher:async url=>{calls.push(url);return calls.length===1?{ok:true,json:async()=>{throw TypeError('body terminated');}}:response({page:'complete'});}});
 assert.deepEqual(await provider.json('https://fixture.invalid/chats?position=2000'),{page:'complete'});assert.deepEqual(calls,Array(2).fill('https://fixture.invalid/chats?position=2000'));
});

test('repeated body failures exhaust the finite retry budget without returning a partial page',async()=>{
 let calls=0;const provider=new ReplayProviders({requestsPerSecond:1000,fetcher:async()=>{calls++;return{ok:true,json:async()=>{throw TypeError('body incomplete');}};}});
 await assert.rejects(provider.json('https://fixture.invalid/chats'),/body incomplete/);assert.equal(calls,5);
});

test('an aborted body read sends no retry and a replay 404 stays distinct from permission failure',async()=>{
 const controller=new AbortController();let calls=0;const provider=new ReplayProviders({requestsPerSecond:1000,fetcher:async()=>{calls++;return{ok:true,json:async()=>{controller.abort();throw TypeError('body aborted');}};}});
 await assert.rejects(provider.json('https://fixture.invalid/chats',controller.signal));assert.equal(calls,1);
 for(const status of [404,403]){const failed=new ReplayProviders({fetcher:async()=>({ok:false,status})});await assert.rejects(failed.videoJson('https://fixture.invalid/video'),error=>error.status===status&&(status===404?error.replayCode==='not-ready':error.replayCode===undefined));}
});

test('concurrent metadata and chat requests share one admission interval',async()=>{
 const {performance}=require('node:perf_hooks'),starts=[];const provider=new ReplayProviders({requestsPerSecond:50,fetcher:async()=>{starts.push(performance.now());return response({ok:true});}});
 await Promise.all(['/list','/detail','/chat'].map(url=>provider.json('https://fixture.invalid'+url)));
 assert.equal(starts.length,3);assert.ok(starts.slice(1).every((at,i)=>at-starts[i]>=19));
});
test('cancelling a queued paced request never sends it and does not strand later requests',async()=>{
 const calls=[],controller=new AbortController(),provider=new ReplayProviders({requestsPerSecond:50,fetcher:async url=>{calls.push(url);return response({ok:true});}});
 await provider.json('https://fixture.invalid/first');const cancelled=assert.rejects(provider.json('https://fixture.invalid/cancelled',controller.signal),{name:'AbortError'});controller.abort();await cancelled;await provider.json('https://fixture.invalid/last');assert.deepEqual(calls,['https://fixture.invalid/first','https://fixture.invalid/last']);
});

test('a failed platform does not discard another platform replay, in either source order',async()=>{
  const at=Date.parse('2026-10-08T00:00:00Z'),chzzk={platform:'chzzk',channelId:'a'.repeat(32),broadcastId:'wanted',startedAt:at},twitch={platform:'twitch',channelId:'123',broadcastId:'wanted'};
  for(const sources of [[chzzk,twitch],[twitch,chzzk]]){
    const warnings=[],requests=[];const provider=new ReplayProviders({auth:{getAccess:async()=> 'fixture',config:{twitchClientId:'fixture'}},fetcher:async url=>{requests.push(url);return url.includes('twitch.tv')?{ok:false,status:403}:response({code:200,content:{totalPages:1,data:[{videoNo:123,liveId:'wanted',liveOpenDate:new Date(at).toISOString()}]}});}});
    const result=await provider.discover({startedAt:at,sources},undefined,message=>warnings.push(message));
    assert.deepEqual(result.map(row=>row.videoId),['123']);assert.equal(requests.length,2);assert.equal(warnings.length,1);assert.match(warnings[0],/트위치.*403/);
  }
});

test('no usable result preserves lookup failures rather than reporting an empty success',async()=>{
  const provider=new ReplayProviders({auth:{getAccess:async()=> 'fixture',config:{twitchClientId:'fixture'}},fetcher:async url=>url.includes('twitch.tv')?{ok:false,status:403}:response({code:200,content:{data:[]}})});
  await assert.rejects(()=>provider.discover({startedAt:1,sources:[{platform:'twitch',channelId:'123'},{platform:'chzzk',channelId:'a'.repeat(32)}]}),/트위치.*403/);
});

test('an aborted partial discovery stops before the next source and is never a partial success',async()=>{
  const controller=new AbortController();let requests=0;const provider=new ReplayProviders({fetcher:async()=>{requests++;controller.abort();return response({code:200,content:{totalPages:1,data:[{videoNo:123,liveId:'wanted',liveOpenDate:'2026-10-08T00:00:00Z'}]}});}});
  await assert.rejects(()=>provider.discover({startedAt:Date.parse('2026-10-08T00:00:00Z'),sources:[{platform:'chzzk',channelId:'a'.repeat(32),broadcastId:'wanted'},{platform:'chzzk',channelId:'b'.repeat(32),broadcastId:'wanted'}]},controller.signal),{name:'AbortError'});assert.equal(requests,1);
});

test('a user-corrected video start remains in force when CHZZK returns its original metadata',async()=>{
  const original=Date.parse('2026-10-08T00:00:00Z'),source={platform:'chzzk',videoId:'123',startedAt:original+60000,startTimeEdited:true};
  const provider=new ReplayProviders({fetcher:async url=>response({code:200,content:url.includes('/service/v3/')?{liveOpenDate:new Date(original).toISOString()}:{videoChats:[{messageId:'fallback',content:'hello',playerMessageTime:1000}],nextPlayerMessageTime:null}})});
  const pages=[];for await(const page of provider.collect(source))pages.push(page);
  assert.equal(source.startedAt,original+60000);assert.equal(pages[0].messages[0].timestamp,original+61000);
  assert.equal(pages[0].messages[0].replayTimeBasis,'video-offset');
});
test("CHZZK discovery follows video pages and retains all segments of one broadcast",async()=>{
  const at=Date.parse("2026-10-08T00:00:00Z"),pages=[];
  const providers=new ReplayProviders({requestsPerSecond:1000,fetcher:async url=>{const page=Number(new URL(url).searchParams.get("page"));pages.push(page);return response({code:200,content:{totalPages:2,data:[{videoNo:page+1,liveId:"broadcast",liveOpenDate:new Date(at).toISOString()}]}});}});
  const result=await providers.discover({startedAt:at,sources:[{platform:"chzzk",channelId:"a".repeat(32),broadcastId:"broadcast",startedAt:at}]});assert.deepEqual(pages,[0,1]);assert.deepEqual(result.map(r=>r.videoId),["1","2"]);
});

test("CHZZK discovery excludes a different explicit broadcast ID even when it starts within one minute", async () => {
  const at = Date.parse("2026-10-08T00:00:00Z");
  const provider = new ReplayProviders({ fetcher: async () => response({ code: 200, content: { totalPages: 1, data: [
    { videoNo: 1, liveId: "wanted", liveOpenDate: new Date(at).toISOString() },
    { videoNo: 2, liveId: "unrelated", liveOpenDate: new Date(at + 40000).toISOString() },
    { videoNo: 3, liveId: "wanted", liveOpenDate: new Date(at + 70000).toISOString() },
  ] } }) });
  const rows = await provider.discover({ startedAt: at, sources: [{ platform: "chzzk", channelId: "a".repeat(32), broadcastId: "wanted", startedAt: at }] });
  assert.deepEqual(rows.map(row => row.videoId), ["1", "3"]);
});

test("a repeated Twitch discovery cursor stops instead of indefinitely repeating its requests", async () => {
  const at = Date.parse("2026-10-08T00:00:00Z");
  let requests = 0;
  const provider = new ReplayProviders({ requestsPerSecond: 1000, auth: { getAccess: async () => "test", config: { twitchClientId: "test" } }, fetcher: async () => {
    requests++;
    return response({ data: [{ id: "1", stream_id: "wanted", created_at: new Date(at).toISOString() }], pagination: { cursor: "same" } });
  } });
  await assert.rejects(provider.discover({ startedAt: at, sources: [{ platform: "twitch", channelId: "123", broadcastId: "wanted" }] }), /목록 페이지가 반복/);
  assert.equal(requests, 2);
});
test("empty CHZZK chat windows with a progressing cursor do not end collection",async()=>{
  const cursors=[],source={platform:"chzzk",videoId:"1",startedAt:1000};
  const providers=new ReplayProviders({requestsPerSecond:1000,fetcher:async url=>{if(url.includes("/service/v3/"))return response({code:200,content:{}});const cursor=Number(new URL(url).searchParams.get("playerMessageTime"));cursors.push(cursor);return response({code:200,content:{previousVideoChats:[],videoChats:cursor===10?[{userIdHash:"u",messageTime:11000,playerMessageTime:10,content:"after silence"}]:[],nextPlayerMessageTime:cursor===0?10:null}});}});
  const pages=[];for await(const page of providers.collect(source))pages.push(page);assert.deepEqual(cursors,[0,10]);assert.equal(pages[1].messages[0].text,"after silence");assert.equal(pages[1].terminal,true);
});
test("non-progressing CHZZK cursors fail rather than marking a partial archive complete",async()=>{
  const providers=new ReplayProviders({fetcher:async url=>response({code:200,content:url.includes("/service/v3/")?{}:{videoChats:[],nextPlayerMessageTime:0}})});
  await assert.rejects(async()=>{for await(const p of providers.collect({platform:"chzzk",videoId:"1",startedAt:1})){}},/전진하지/);
});
test("transient HTTP failures retry without moving a saved page cursor",async()=>{
  let calls=0;const providers=new ReplayProviders({fetcher:async()=>++calls===1?{ok:false,status:429,headers:{get:()=>"0.001"}}:response({ok:true})});assert.deepEqual(await providers.json("https://api.chzzk.naver.com/test"),{ok:true});assert.equal(calls,2);
});
test("disabled replay chat and changed CHZZK response schemas cannot become zero-chat successes",async()=>{
  for(const disabled of [true,false]){const provider=new ReplayProviders({fetcher:async url=>response({code:200,content:url.includes("/service/v3/")?{videoChatEnabled:!disabled}:{renamedChats:[],nextPlayerMessageTime:null}})});await assert.rejects(async()=>{for await(const page of provider.collect({platform:"chzzk",videoId:"1",startedAt:1})){}},disabled?/제공하지/:/형식이 변경/);}
});
