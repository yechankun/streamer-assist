const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {youtubePosition,boundYoutubePosition,sameYoutubePosition,POSITION_MAX_AGE}=require('../electron/youtube-position.cjs');
const {Engine}=require('../electron/engine.cjs');
const {Platforms}=require('../electron/platforms.cjs');
const {RecordStore}=require('../electron/record-store.cjs');
const {stripYoutubeRecords,expireYoutubeRecords}=require('../electron/youtube-data.cjs');
const position=(now=Date.now())=>({version:1,channelId:'fixture-owner',liveChatId:'fixture-room',pageToken:'fixture-private-position',openedAt:now-10000,committedAt:now});
const auth=()=>({vault:{accounts:{youtube:{channelId:'fixture-owner'}}},hasYoutubeConsent:()=>true});

test('YouTube checkpoints validate and whitelist fields, retaining a tokenless cutoff and rejecting expired positions',()=>{
  const now=Date.now(),value=position(now);
  assert.deepEqual(youtubePosition({...value,untrusted:'discard'},now),value);
  assert.equal(youtubePosition({...value,pageToken:''},now).pageToken,null);
  assert.equal(youtubePosition({...value,pageToken:null},now).openedAt,value.openedAt);
  for(const bad of [{version:2},{channelId:''},{liveChatId:null},{openedAt:NaN},{committedAt:-1},{pageToken:{}},{committedAt:now-POSITION_MAX_AGE}])assert.equal(youtubePosition({...value,...bad},now),null);
  assert.ok(youtubePosition({...value,committedAt:now-POSITION_MAX_AGE+1},now));
});

test('YouTube resume positions require the exact owner and room, including tokenless positions',()=>{
  const value=position();
  assert.deepEqual(boundYoutubePosition(value,'fixture-owner','fixture-room'),value);
  assert.equal(boundYoutubePosition(value,'different-owner','fixture-room'),null);
  assert.equal(boundYoutubePosition(value,'fixture-owner','different-room'),null);
  assert.ok(boundYoutubePosition({...value,pageToken:null},'fixture-owner','fixture-room'));
  assert.equal(sameYoutubePosition(value,{...value,committedAt:value.committedAt+1000}),true);
  assert.equal(sameYoutubePosition(value,{...value,openedAt:value.openedAt+1}),false);
  assert.equal(sameYoutubePosition(value,null),false);
});

test('encrypted metadata restores both the YouTube position and votes while renderer and ordinary exports omit the position',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'assist-position-')),key=crypto.randomBytes(32);
  t.after(()=>{assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));assert.match(path.basename(root),/^assist-position-/);fs.rmSync(root,{recursive:true,force:true});});
  const storage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'test',
    encryptString(value){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]);},
    decryptString(value){const decipher=crypto.createDecipheriv('aes-256-gcm',key,value.subarray(0,12));decipher.setAuthTag(value.subarray(12,28));return Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]).toString('utf8');}};
  const engine=new Engine(),now=Date.now();engine.start('Fixture',0,now-20000);engine.createPoll('Q',['A','B'],'chat',['youtube'],'!',null,now-1000);engine.ingest({platform:'youtube',id:'fixture-message',userId:'fixture-viewer',text:'!1'},now);
  engine.youtubeChatPosition=position(now);new RecordStore(root,storage).save(engine.checkpoint());
  const restored=new Engine(new RecordStore(root,storage).load());assert.deepEqual(restored.youtubeChatPosition,engine.youtubeChatPosition);assert.deepEqual(restored.poll.counts,[1,0]);
  for(const value of [restored.snapshot(),restored.persisted(),restored.summary()])assert.doesNotMatch(JSON.stringify(value),/fixture-private-position|youtubeChatPosition/);
  assert.doesNotMatch(Buffer.from(fs.readFileSync(path.join(root,'records.enc'),'utf8'),'base64').toString('utf8'),/fixture-private-position/);
});

test('graceful shutdown and maintenance suspension retain a position; explicit platform or global disconnect removes it',()=>{
  const engine=new Engine({youtubeChatPosition:position()}),platforms=new Platforms(engine,()=>{},auth());
  platforms.disconnect({preserveYoutubePosition:true});assert.ok(engine.youtubeChatPosition);
  platforms.disconnectPlatform('youtube',{preserveYoutubePosition:true});assert.ok(engine.youtubeChatPosition);
  platforms.disconnectPlatform('youtube');assert.equal(engine.youtubeChatPosition,null);
  engine.youtubeChatPosition=position();platforms.disconnect();assert.equal(engine.youtubeChatPosition,null);
});

test('startup removes YouTube resume positions for a missing, changed, paused or unconsented account',()=>{
  for(const change of [value=>delete value.vault.accounts.youtube,value=>value.vault.accounts.youtube.channelId='other-owner',value=>value.vault.accounts.youtube.paused=true,value=>value.hasYoutubeConsent=()=>false]){
    const owner=auth(),engine=new Engine({youtubeChatPosition:position()});change(owner);new Platforms(engine,()=>{},owner);assert.equal(engine.youtubeChatPosition,null);
  }
});

test('a rejected YouTube cursor loses only its token, retaining its original admission cutoff for replay',()=>{
  const value=position(),engine=new Engine({youtubeChatPosition:value}),platforms=new Platforms(engine,()=>{},auth());platforms.youtubePageToken=value.pageToken;platforms.resetYoutubePageToken();
  assert.equal(platforms.youtubePageToken,null);assert.deepEqual(engine.youtubeChatPosition,{...value,pageToken:null});assert.equal(new Engine(engine.checkpoint()).youtubeChatPosition.openedAt,value.openedAt);
});

test('YouTube removal cannot resurrect a position and retention preserves only recent positions, including after an engine rewrite',()=>{
  const now=Date.now(),engine=new Engine({youtubeChatPosition:position(now)}),saved=engine.checkpoint(),before=now-POSITION_MAX_AGE;
  const removed=stripYoutubeRecords(saved);assert.equal(engine.checkpoint(removed).youtubeChatPosition,null);
  engine.applyCleanedState(removed);assert.equal(engine.youtubeChatPosition,null);
  assert.deepEqual(expireYoutubeRecords(saved,[],before).youtubeChatPosition,saved.youtubeChatPosition);
  assert.equal(expireYoutubeRecords({...saved,youtubeChatPosition:{...saved.youtubeChatPosition,committedAt:before}},[],before).youtubeChatPosition,null);
});

test('confirmed YouTube pages bind the current owner and room, preserve a tokenless cutoff and remove offline positions',()=>{
  const engine=new Engine(),platforms=new Platforms(engine,()=>{},auth()),openedAt=Date.now()-1000;
  const first=platforms.committedYoutubePosition({},'fixture-room',openedAt);assert.equal(first.pageToken,null);assert.equal(first.channelId,'fixture-owner');assert.equal(first.openedAt,openedAt);
  platforms.youtubePageToken='fixture-previous';assert.equal(platforms.committedYoutubePosition({},'fixture-room',openedAt).pageToken,'fixture-previous');
  assert.equal(platforms.committedYoutubePosition({nextPageToken:'fixture-next'},'fixture-room',openedAt).pageToken,'fixture-next');
  assert.equal(platforms.committedYoutubePosition({offlineAt:Date.now()},'fixture-room',openedAt),null);
});
