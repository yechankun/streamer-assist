const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function recordingSourceKey(source){
  if(!['chzzk','twitch'].includes(source?.platform)||typeof source.channelId!=='string'||!source.channelId)return null;
  const broadcast=source.broadcastId==null?'':String(source.broadcastId);
  if(!broadcast&&(!Number.isFinite(source.startedAt)||source.startedAt<=0))return null;
  return JSON.stringify([source.platform,source.channelId,broadcast,broadcast?null:source.startedAt]);
}
function recordingKeys(session,source){return[...new Set((session.sources||[]).filter(row=>row.platform===source.platform).map(recordingSourceKey).filter(Boolean))];}
function recordingKey(session,source){
  const keys=recordingKeys(session,source);
  if(source.recordingKey){if(!keys.includes(source.recordingKey))throw Error('다시보기와 연결된 방송 기록을 확인하세요.');return source.recordingKey;}
  if(keys.length!==1)throw Error('다시보기의 방송 연결을 다시 확인하세요.');
  return keys[0];
}
function linkedReplaySource(session,source){
  if(!source.recordingKey&&recordingKeys(session,source).length!==1)return source;
  return{...source,collectionScope:'recording',recordingKey:recordingKey(session,source)};
}
function replayCollectionWindow(session,source,sessions){
  if(source.collectionScope==='video'||!source.collectionScope&&!source.match&&!source.recordingKey)return null;
  if(!source.collectionScope&&!source.recordingKey&&recordingKeys(session,source).length!==1)return null;
  if(source.collectionScope&&source.collectionScope!=='recording')throw Error('다시보기 수집 범위를 확인하세요.');
  const key=recordingKey(session,source),records=[...new Map(sessions.filter(Boolean).map(row=>[row.id,row])).values()]
    .filter(row=>(row.sources||[]).some(item=>recordingSourceKey(item)===key))
    .map(row=>({id:row.id,from:Number.isFinite(row.captureStartedAt)?row.captureStartedAt:row.startedAt,to:row.endedAt==null?null:Math.max(row.endedAt,Number.isFinite(row.captureStartedAt)?row.captureStartedAt:row.startedAt)}))
    .sort((a,b)=>a.from-b.from||a.id.localeCompare(b.id));
  if(records.length<2)return null;
  // The first segment retains the video's pre-recording history. Later
  // segments begin at their actual capture boundary, leaving pauses empty.
  if(records.length)records[0].from=null;
  const window={sessionId:session.id,records};validateReplayWindow(window,session.id);return window;
}
function validateReplayWindow(window,sessionId){
  if(!window||window.sessionId!==sessionId||!UUID.test(sessionId)||!Array.isArray(window.records)||!window.records.length||window.records.length>10000||new Set(window.records.map(row=>row?.id)).size!==window.records.length||!window.records.some(row=>row.id===sessionId))throw Error('다시보기 기록 구간을 확인하세요.');
  let prefixes=0;
  for(const row of window.records){if(!row||!UUID.test(row.id)||row.from!==null&&!Number.isFinite(row.from)||row.to!==null&&!Number.isFinite(row.to)||row.from!==null&&row.to!==null&&row.to<row.from)throw Error('다시보기 기록 구간을 확인하세요.');if(row.from===null)prefixes++;}
  if(prefixes!==1)throw Error('다시보기 기록 구간을 확인하세요.');
}
function ownsReplayTimestamp(window,timestamp){
  if(!window)return true;let owner;
  for(const row of window.records){
    if(row.from!==null&&timestamp<row.from||row.to!==null&&timestamp>row.to)continue;
    if(!owner||(row.from??-Infinity)>(owner.from??-Infinity)||row.from===owner.from&&row.id.localeCompare(owner.id)>0)owner=row;
  }
  return owner?.id===window.sessionId;
}
module.exports={recordingSourceKey,linkedReplaySource,replayCollectionWindow,validateReplayWindow,ownsReplayTimestamp};
