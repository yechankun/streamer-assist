const {trackPreview,previewSource,chatReceipt}=require('./chat-preview-source.cjs');

// Recorded originals are restored from the archive; live dialog streams stay
// transient. Keep latest unrecorded chats and one pending draw's frozen opening.
function savedRow(audience,key,row,retained){
  const person=audience.candidates.get(key),source=previewSource(row);
  if(!retained.has(key)||!person||person.platform==='demo'||source?.deleted||source?.recordingId!==null||source.platform!==person.platform)return null;
  return{key,id:typeof row.id==='string'&&row.id.length<=1025+person.platform.length?row.id:null,text:row.text,timestamp:row.timestamp,receivedAt:row.receivedAt,...(Number.isFinite(row.roundReceivedAt)&&Number.isFinite(row.roundTimestamp)?{roundReceivedAt:row.roundReceivedAt,roundTimestamp:row.roundTimestamp}:{})};
}
function restoredRow(audience,item){
  if(!item||typeof item.key!=='string')return null;
  const person=audience.candidates.get(item.key),raffle=audience.raffle;
  if(!person||person.platform==='demo'||typeof item.text!=='string'||!item.text.trim()||item.text.length>10000||
    !Number.isFinite(item.timestamp)||Math.abs(item.timestamp)>8640000000000000||
    !Number.isFinite(item.receivedAt)||Math.abs(item.receivedAt)>8640000000000000||
    !Number.isFinite(item.roundTimestamp??item.timestamp)||(item.roundTimestamp??item.timestamp)<raffle.openedAt||
    !Number.isFinite(chatReceipt(item))||chatReceipt(item)<raffle.openedAt)return null;
  const id=typeof item.id==='string'&&item.id.length<=1025+person.platform.length&&item.id.startsWith(person.platform+':')?item.id:null;
  return trackPreview({id,text:item.text,timestamp:item.timestamp,receivedAt:item.receivedAt,...(Number.isFinite(item.roundReceivedAt)&&Number.isFinite(item.roundTimestamp)?{roundReceivedAt:item.roundReceivedAt,roundTimestamp:item.roundTimestamp}:{})},{platform:person.platform,recordingId:null,timestamp:item.timestamp});
}
function saveChatOpenings(audience,raffle=audience.raffle){
  if(!raffle||raffle.id!==audience.raffle?.id)return null;
  const retained=new Set((raffle.candidates||[...audience.candidates.values()]).map(person=>person.key)),rows=[];
  for(const [key,row]of audience.lastChats){
    const saved=savedRow(audience,key,row,retained);if(saved)rows.push(saved);
  }
  const draw=raffle.latestDraw,chat=audience.winnerChat;
  const message=draw&&raffle.pendingDrawId===draw.id&&chat?.drawId===draw.id?savedRow(audience,draw.winner.key,chat.lastMessage,retained):null;
  return{version:1,raffleId:raffle.id,rows,...(message?{winner:{drawId:draw.id,message}}:{})};
}
function saveChatObservation(audience,key){
  const person=audience.candidates.get(key);if(!person||!audience.raffle)return null;
  const row=audience.lastChats.get(key);
  return{raffleId:audience.raffle.id,key,profileObservedAt:person.profileObservedAt,
    opening:row?savedRow(audience,key,row,new Set([key])):null};
}
function applyChatObservations(saved,changes){
  const raffle=saved.audience?.raffle;if(!raffle)return saved;
  const candidates=new Map((raffle.candidates||[]).map(person=>[person.key,person]));
  const previous=saved.liveChatOpenings?.raffleId===raffle.id?saved.liveChatOpenings:{version:1,raffleId:raffle.id,rows:[]};
  const rows=new Map((previous.rows||[]).map(row=>[row.key,row]));
  for(const change of changes){
    if(change.raffleId!==raffle.id)continue;
    const person=candidates.get(change.key);if(!person)continue;
    if(!Number.isFinite(change.profileObservedAt)||Math.abs(change.profileObservedAt)>8640000000000000)throw Error('시청자 관측 시각을 확인하세요.');
    const opening=change.opening;
    if(opening&&(!restoredRow({raffle,candidates},opening)||opening.key!==change.key))throw Error('최신 채팅 복원 정보를 확인하세요.');
    person.profileObservedAt=change.profileObservedAt;
    if(opening)rows.set(change.key,opening);else rows.delete(change.key);
  }
  saved.liveChatOpenings={...previous,rows:[...rows.values()]};return saved;
}
function restoreChatOpenings(audience,value){
  const raffle=audience.raffle;
  if(!raffle||value?.version!==1||value.raffleId!==raffle.id||!Array.isArray(value.rows))return;
  for(const item of value.rows){
    if(!item||typeof item.key!=='string'||audience.lastChats.has(item.key))continue;
    const row=restoredRow(audience,item);if(row)audience.lastChats.set(item.key,row);
  }
}
function restorePendingOpening(audience,value){
  const draw=audience.raffle?.latestDraw,winner=value?.winner;
  if(value?.version!==1||!Array.isArray(value.rows)||value.raffleId!==audience.raffle?.id||!draw||audience.raffle.pendingDrawId!==draw.id||winner?.drawId!==draw.id||winner.message?.key!==draw.winner.key||chatReceipt(winner.message)>draw.startedAt)return null;
  return restoredRow(audience,winner.message);
}
function stripYoutubeOpenings(value,before=null,pendingDrawId=null){
  if(!value||!Array.isArray(value.rows))return value;
  const keep=row=>typeof row?.key==='string'&&(!row.key.startsWith('youtube:')||before!==null&&Number.isFinite(row.timestamp)&&row.timestamp>before);
  return{...value,rows:value.rows.filter(keep),...(value.winner?{winner:value.winner.drawId===pendingDrawId&&keep(value.winner.message)?value.winner:null}:{})};
}
module.exports={saveChatOpenings,saveChatObservation,applyChatObservations,restoreChatOpenings,restorePendingOpening,stripYoutubeOpenings};
