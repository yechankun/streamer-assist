const {test}=require("node:test"),assert=require("node:assert/strict"),{Readable}=require("node:stream");
const {videoReference,twitchReplay,chzzkReplay,jsonArrayObjects,jsonObject}=require("../electron/replay-parsers.cjs");

test('CHZZK fallback identity ignores optional extras representation and preserves meaningful changes',()=>{
 const source={startedAt:1000,videoId:'123'},row={userIdHash:'viewer',messageTime:2000,playerMessageTime:1000,content:'same',extras:{payAmount:5000,cosmetic:'old'}};
 const first=chzzkReplay(row,source);assert.equal(first.id,chzzkReplay({...row,extras:JSON.stringify({cosmetic:'old',payAmount:5000})},source).id);assert.equal(first.id,chzzkReplay({...row,extras:{payAmount:5000,cosmetic:'new'}},source).id);assert.notEqual(first.id,chzzkReplay({...row,extras:{payAmount:6000}},source).id);
 assert.equal(chzzkReplay({...row,messageId:'native-a'},source).id,'native-a');assert.notEqual(chzzkReplay({...row,messageId:'native-a'},source).id,chzzkReplay({...row,messageId:'native-b'},source).id);
});
test('valid absolute replay time survives a missing offset; missing both clocks is not silently skipped',()=>{
 const source={startedAt:1000,videoId:'123'},row={messageId:'one',content:'one',messageTime:2000};assert.equal(chzzkReplay(row,source).timestamp,2000);assert.equal(chzzkReplay(row,source).replayTimeBasis,'platform');assert.throws(()=>chzzkReplay({...row,messageTime:undefined},source),/시각/);assert.equal(chzzkReplay({...row,messageTime:undefined,messageStatusType:'HIDDEN'},source),null);
});
test('downloader-inferred Bits are retained as estimates and never become verified donations',()=>{
 const source={startedAt:1000,videoId:'123'},row={_id:'one',content_offset_seconds:1,message:{body:'Cheer100',bits_spent:100}};const event=twitchReplay(row,source);assert.equal(event.replayBitsEstimate,100);assert.match(event.replayDonationText,/추정/);assert.equal(event.kind,undefined);assert.equal(event.amountMicros,undefined);assert.equal(event.currency,undefined);
});
test("only exact HTTPS video hosts and video IDs are accepted",()=>{
  assert.equal(videoReference("https://youtu.be/abcdefghijk?t=1").videoId,"abcdefghijk");assert.equal(videoReference("https://www.twitch.tv/videos/123").platform,"twitch");assert.equal(videoReference("https://chzzk.naver.com/video/123").platform,"chzzk");
  for(const u of ["https://youtube.com.evil.test/watch?v=abcdefghijk","file:///tmp/video","https://me:password@youtube.com/watch?v=abcdefghijk","https://twitch.tv/channel"] )assert.throws(()=>videoReference(u));
});
test("replay parsers keep source IDs, original timestamps, VOD offsets and roles",()=>{
  const source={startedAt:100000,videoId:"video"};
  const tw=twitchReplay({_id:"tw-id",created_at:"2026-10-08T00:00:00Z",content_offset_seconds:10,commenter:{_id:"person",display_name:"닉"},message:{body:"hello",user_badges:[{_id:"subscriber"}]}},source);assert.equal(tw.subscriber,true);assert.equal(tw.offsetMs,10000);
  const raw={userIdHash:"person",profile:JSON.stringify({nickname:"닉"}),messageTime:102000,playerMessageTime:2000,content:"!1",extras:JSON.stringify({payAmount:1000})};const c=chzzkReplay(raw,source);assert.equal(c.amountMicros,1000000000);assert.equal(c.id,chzzkReplay(raw,source).id);assert.notEqual(c.id,chzzkReplay({...raw,content:"different"},source).id);
});

test("malformed replay profile fields cannot discard valid donation extras or the next message", () => {
  const source = { startedAt: 100000, videoId: "test" };
  const row = { messageId: "paid", userIdHash: "viewer", content: "hi", playerMessageTime: 1000, extras: JSON.stringify({ payAmount: 5000 }) };
  for (const profile of ["", "null", "[]", "broken", null]) {
    const parsed = chzzkReplay({ ...row, profile }, source);
    assert.equal(parsed.id, "paid");
    assert.equal(parsed.kind, "donation");
    assert.equal(parsed.amountMicros, 5000000000);
  }
  for (const extras of ["null", "[]", "broken", null])
    assert.equal(chzzkReplay({ ...row, extras, profile: '{"nickname":"retained"}' }, source).name, "retained");
});

test('anonymous replay donations discard account identity and subscription while keeping money and event deduplication',()=>{
  const source={startedAt:100000,videoId:'test'},row={messageId:'anonymous-paid',userIdHash:'hidden-account',profile:{userIdHash:'hidden-account',nickname:'Hidden nickname',subscriptionMonths:12},playerMessageTime:1000,content:'Thank you',extras:{payAmount:2000,isAnonymous:true}};
  for(const anonymous of [row,{...row,profile:JSON.stringify(row.profile),extras:JSON.stringify(row.extras)},{...row,userIdHash:'anonymous',extras:{payAmount:2000}},{...row,profile:{...row.profile,userIdHash:'anonymous'},extras:{payAmount:2000}}]){
    const parsed=chzzkReplay(anonymous,source);assert.equal(parsed.kind,'donation');assert.equal(parsed.userId,null);assert.equal(parsed.name,'익명 후원');assert.equal(parsed.subscriber,false);assert.equal(parsed.amountMicros,2000000000);assert.equal(parsed.id,'anonymous-paid');assert.equal(parsed.timestamp,101000);
  }
  const publicDonation=chzzkReplay({...row,extras:{payAmount:2000,isAnonymous:false}},source);assert.equal(publicDonation.userId,'hidden-account');assert.equal(publicDonation.name,'Hidden nickname');assert.equal(publicDonation.subscriber,true);
});
test("Twitch JSON is consumed one object at a time across arbitrary UTF-8 boundaries",async()=>{
  const rows=[{_id:"one",message:{body:'한글 😀 { brace } "quote"'}},{_id:"two",message:{body:"두 번째"}}],raw=Buffer.from(JSON.stringify({title:"header",comments:rows,footer:[1,2]}));const output=[];
  for await(const row of jsonArrayObjects(Readable.from(Array.from(raw,b=>Buffer.from([b])))))output.push(row);
  assert.deepEqual(output,rows);
  await assert.rejects(async()=>{for await(const row of jsonArrayObjects(Readable.from([Buffer.from('{"comments":[{"x":1}')]))){}},/끝까지/);
});

test('video metadata is read without loading the comments array or confusing nested objects',async()=>{
  const video={created_at:'2026-11-28T00:01:47.123Z',title:'한글 😀 { braces } "quote"'};
  for(const file of [{video,comments:[]},{comments:[{video:{created_at:'wrong'},message:{body:'nested'}}],video}]){
    const raw=Buffer.from(JSON.stringify(file));
    assert.deepEqual(await jsonObject(Readable.from(Array.from(raw,b=>Buffer.from([b]))),'video'),video);
  }
  assert.equal(await jsonObject(Readable.from(['{"comments":[]}']),'video'),null);
  await assert.rejects(jsonObject(Readable.from(['{"video":{"created_at":"incomplete"']),'video'),/끝까지/);
});
test("missing Twitch comments array is an invalid archive rather than a successful empty import",async()=>{
  await assert.rejects(async()=>{for await(const row of jsonArrayObjects(Readable.from([Buffer.from('{"error":"unavailable"}')]))){}},/comments/);
});
