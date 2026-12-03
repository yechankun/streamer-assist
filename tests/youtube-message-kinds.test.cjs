const {test}=require('node:test'),assert=require('node:assert/strict');
const {youtubeMessage}=require('../electron/platforms.cjs'),{decodeMessage,stringField,encodeVarint}=require('../electron/youtube-stream.cjs'),{buildAiContext}=require('../electron/ai-context.cjs');
const published='2026-12-03T01:00:00.000Z',author={channelId:'member',displayName:'Member',isChatSponsor:true,isChatModerator:true},base={id:'milestone',authorDetails:author,snippet:{type:'memberMilestoneChatEvent',publishedAt:published,displayMessage:'Generated membership notice',memberMilestoneChatDetails:{userComment:'!2  😀',memberMonth:12,memberLevelName:'Supporter'}}};
test('a membership milestone preserves only its authored comment as ordinary chat, including whitespace and sponsor identity',()=>{
 const parsed=youtubeMessage(base);assert.equal(parsed?.text,'!2  😀');assert.equal(parsed.subscriber,true);assert.deepEqual(parsed.roles,['moderator']);assert.equal(parsed.kind,undefined);assert.equal(parsed.amountMicros,undefined);assert.equal(parsed.timestamp,Date.parse(published));
 for(const comment of [undefined,null,'','   ',23,{}])assert.equal(youtubeMessage({...base,snippet:{...base.snippet,memberMilestoneChatDetails:{userComment:comment}}}),null);
 for(const type of ['newSponsorEvent','membershipGiftingEvent','giftMembershipReceivedEvent'])assert.equal(youtubeMessage({...base,snippet:{...base.snippet,type}}),null,'system membership notices are not authored chat');
});
test('the published milestone protobuf field reaches the same chat parser as REST JSON',()=>{
 const nested=(n,data)=>Buffer.concat([encodeVarint(n*8+2),encodeVarint(data.length),data]);
 const snippet=Buffer.concat([encodeVarint(8),encodeVarint(17),stringField(4,published),nested(30,stringField(3,'!2  😀'))]),identity=Buffer.concat([stringField(10101,'member'),stringField(103,'Member'),encodeVarint(6*8),encodeVarint(1),encodeVarint(7*8),encodeVarint(1)]);
 const page=decodeMessage(nested(1007,Buffer.concat([stringField(101,'milestone'),nested(2,snippet),nested(3,identity)])));
 assert.deepEqual(youtubeMessage(page.items[0]),youtubeMessage(base));assert.ok(youtubeMessage(page.items[0]),'the shared parser must retain the decoded authored comment');
});
test('AI context keeps known donation kinds in both budgets and identity modes without guessing legacy kinds',async()=>{
 const startedAt=Date.parse(published),session={id:'kinds',startedAt,markers:[]},events=['super-chat','super-sticker',undefined].map((providerType,i)=>({seq:i+1,type:'donation',platform:'youtube',timestamp:startedAt+i,participantKey:'opaque-'+i,displayName:'Member '+i,text:'Same support',amountMicros:1000000,currency:'KRW',...(providerType?{providerType}:{})})),store={dayOf:()=> '2026-12-03',async *events(){yield* events;}};
 for(const mode of ['api','cli'])for(const includeIdentity of [false,true]){
  const result=await buildAiContext({store,sessions:[session],request:'후원 종류 확인',mode,includeIdentity});assert.deepEqual(result.sample.map(row=>row.providerType),['super-chat','super-sticker',undefined]);assert.ok(result.sample.every(row=>row.amountMicros===1000000&&row.currency==='KRW'&&row.text==='Same support'));
 }
});
