const path=require('node:path');
// Order one recorded live message like runtime previews. Replay imports cannot
// become an opening merely because their original timestamp is newer.
async function lastLiveChat(sessions,{platform,participantKey,from=-Infinity,until=Date.now(),raffleId}={}){
  if(typeof platform!=='string'||typeof participantKey!=='string'||!Number.isFinite(until)||!(Number.isFinite(from)||from===-Infinity))throw Error('직전 채팅 조회 범위를 확인하세요.');
  const chunks=[];
  const upper=entry=>raffleId?Math.max(entry.max,entry.roundMax??-Infinity):entry.max;
  for(const session of sessions){
    const index=this.index(session);
    for(const entry of index.entries)if(upper(entry)>=from&&entry.days.some(day=>day.chats))chunks.push({session,entry});
    const pending=this.states.get(session.id)?.queue;
    if(pending?.length)chunks.push({session,entry:this.describe('',{events:pending},0),pending:[...pending]});
  }
  chunks.sort((a,b)=>upper(b.entry)-upper(a.entry));let result=null,best=-Infinity,bestReceipt=-Infinity;
  for(const {session,entry,pending}of chunks){
    if(upper(entry)<best)break;await new Promise(setImmediate);
    const events=pending||this.decode(path.join(this.folder(session.id),entry.file)).events;
    for(const event of events){
      if(raffleId&&event.raffleReceipt&&event.raffleReceipt.id!==raffleId)continue;
      if(event.type!=='chat'||event.platform!==platform||event.participantKey!==participantKey||event.historical||event.replay||event.origin==='vod-replay'||!Number.isFinite(event.timestamp)||typeof event.text!=='string'||!event.text.trim()||event.text.length>10000)continue;
      const receivedAt=Number.isFinite(event.receivedAt)?event.receivedAt:event.timestamp,receipt=raffleId&&event.raffleReceipt?.id===raffleId&&Number.isFinite(event.raffleReceipt.time)&&Number.isFinite(event.raffleReceipt.timestamp)?event.raffleReceipt:null;
      const admittedAt=receipt?.time??receivedAt,at=Math.min(receipt?.timestamp??event.timestamp,admittedAt);
      if(at<from||admittedAt>until||at<best||at===best&&admittedAt<=bestReceipt)continue;
      best=at;bestReceipt=admittedAt;result={sessionId:session.id,platform,participantKey,sourceMessageId:event.sourceMessageId||null,text:event.text,timestamp:event.timestamp,receivedAt,...(receipt?{raffleId,roundReceivedAt:admittedAt,roundTimestamp:receipt.timestamp}:{})};
    }
  }
  return result;
}
module.exports={lastLiveChat};
