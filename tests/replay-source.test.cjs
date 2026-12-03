const {test}=require('node:test'),assert=require('node:assert/strict');
const {replayVideo,replaySourceKey,replaySources,mergeReplayDiscovery,replayLocalTime,replayTime}=require('./load-character.cjs')('replay-source.ts');
test('fresh linked discovery repairs legacy scope while an explicit manual video retains full scope',()=>{
 const found={...replayVideo('https://chzzk.naver.com/video/1',1000),collectionScope:'recording',recordingKey:'linked-recording',match:'live-id'},legacy={...found};delete legacy.collectionScope;delete legacy.recordingKey;delete legacy.match;
 const merged=mergeReplayDiscovery([legacy],[found],[legacy]);assert.equal(merged[0].collectionScope,'recording');assert.equal(replaySources(merged,[legacy])[0].recordingKey,'linked-recording');
 const manual=replayVideo('https://chzzk.naver.com/video/1',1000);assert.equal(mergeReplayDiscovery([manual],[found],[manual])[0].collectionScope,'video');
});

test('empty or refreshed discovery keeps manual videos and replaces only previous search results',()=>{
  const source=(id,selectionOrigin)=>({...replayVideo('https://chzzk.naver.com/video/'+id,1000),selectionOrigin});
  const manual=source(1,'manual'),legacy=source(2),old=source(3,'discovered');
  assert.deepEqual(mergeReplayDiscovery([manual,legacy,old],[],[manual,legacy,old]).map(row=>row.videoId),['1','2']);
  assert.deepEqual(mergeReplayDiscovery([manual,old],[source(4)],[manual,old]).map(row=>row.videoId),['1','4']);
  assert.deepEqual(mergeReplayDiscovery([manual],[{...source(1),title:'Found',startedAt:2000}],[manual]).map(row=>[row.videoId,row.title,row.startedAt,row.selectionOrigin]),[['1','Found',2000,'manual']]);
});

test('discovery merges against pending additions and removals without undoing a corrected video origin',()=>{
  const first=replayVideo('https://chzzk.naver.com/video/1',1000),second=replayVideo('https://chzzk.naver.com/video/2',1000);
  const added={...replayVideo('https://chzzk.naver.com/video/3',1000),startedAt:5000,startTimeEdited:true,draftStartEdited:true};
  const current=[second,added],before=[first,second];
  const merged=mergeReplayDiscovery(current,[first,second,{...added,startedAt:2000}],before);
  assert.deepEqual(merged.map(row=>row.videoId),['2','3']);assert.equal(merged[1].startedAt,5000);assert.equal(merged[1].draftStartEdited,true);assert.equal(current[1],added);
});

test('alternate video URLs resolve to one identity before the UI can add a duplicate',()=>{
  for(const urls of [
    ['https://chzzk.naver.com/video/123','https://chzzk.naver.com/video/123/?feature=share'],
    ['https://www.twitch.tv/videos/123','https://twitch.tv/videos/123/?t=5m'],
  ]){
    const rows=urls.map(url=>replayVideo(url,1000));assert.equal(replaySourceKey(rows[0]),replaySourceKey(rows[1]));
    assert.equal(rows[0].url,rows[1].url);assert.equal(rows[0].videoId,'123');
  }
  for(const url of ['https://twitch.tv/channel','https://chzzk.naver.com/live/123','https://user:pass@twitch.tv/videos/123'])assert.throws(()=>replayVideo(url,1000));
});

test('saved provider origins replace untouched draft defaults while unsent manual edits survive',()=>{
  const draft=replayVideo('https://chzzk.naver.com/video/123',1000),saved={...draft,startedAt:61000,recordedStartedAt:61000,saved:2};
  assert.equal(replaySources([draft],[saved])[0].startedAt,61000);
  const edited={...draft,startedAt:121000,startTimeEdited:true,draftStartEdited:true};
  assert.equal(replaySources([edited],[saved])[0].startedAt,121000);
  assert.equal(replaySources([{...edited,draftStartEdited:false}],[saved])[0].startedAt,61000);
  assert.equal(replaySources([draft],[])[0].startedAt,1000);
});

test('local video time editing preserves seconds, milliseconds and both sides of the repeated daylight-saving hour',()=>{
  const previousTZ=process.env.TZ;
  try{
    for(const zone of ['Asia/Seoul','America/New_York']){
      process.env.TZ=zone;
      for(const iso of ['2026-11-01T05:30:47.123Z','2026-11-01T06:30:47.123Z']){
        const original=Date.parse(iso),wall=replayLocalTime(original);
        assert.equal(replayTime(wall,original),original);
        const changed=wall.slice(0,wall.length-6)+'12.456';
        assert.equal(replayTime(changed,original),original-47123+12456);
        assert.equal(replayTime(wall,replayTime(changed,original)),original);
      }
    }
    assert.ok(Number.isNaN(replayTime('',Date.now())));
  }finally{if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ;}
});
