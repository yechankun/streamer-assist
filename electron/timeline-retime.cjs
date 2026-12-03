const fs=require('node:fs'),path=require('node:path');
const CHUNK=/^\d{12}\.enc$/;
const key=source=>source.platform+':'+source.videoId;
function correctedTime(event,changes){
  if(event.origin!=='vod-replay'||!Number.isFinite(event.replayOffsetMs))return event.timestamp;
  const change=changes.get(key({platform:event.platform,videoId:event.sourceVideoId}));
  if(!change||event.replayTimeBasis==='platform')return event.timestamp;
  // Older records have no quality field. Only infer a derived time when it
  // exactly matches the previously recorded video origin and offset.
  if(event.replayTimeBasis!=='video-offset'&&event.timestamp!==change.from+event.replayOffsetMs)return event.timestamp;
  return change.to+event.replayOffsetMs;
}
const retimeMethods={
  replayTiming(session){
    this.state(session.id);const folder=this.safeFolder(session.id),file=folder&&path.join(folder,'replay-timing.enc');
    if(file&&fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())throw Error('허용되지 않은 시각 보정 기록입니다.');
    return file&&fs.existsSync(file)?this.decode(file).sources:[];
  },
  commitReplayTiming(folder,changes){
    const file=path.join(folder,'replay-timing.enc');
    if(fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())throw Error('허용되지 않은 시각 보정 기록입니다.');
    const saved=fs.existsSync(file)?this.decode(file).sources:[];
    const sources=new Map(saved.map(source=>[key(source),source]));
    for(const change of changes)sources.set(key(change),{platform:change.platform,videoId:change.videoId,startedAt:change.to});
    this.atomic(file,{sources:[...sources.values()]});
  },
  retimeBatch(batch,plan){
    const changes=new Map(plan.retime.map(change=>[key(change),change])),profiles=new Map(plan.profileTimes||[]);
    return{...batch,events:batch.events.map(event=>{
      if(event.type==='participant')return profiles.has(event.seq)?{...event,observedAt:profiles.get(event.seq)}:event;
      const timestamp=correctedTime(event,changes);
      return timestamp===event.timestamp?event:{...event,timestamp,replayTimeBasis:'video-offset',replayOriginalTimestamp:event.replayOriginalTimestamp??event.timestamp};
    })};
  },
  retimeReplay(session,changes){return this.archiveGate.write(()=>this.retimeReplayNow(session,changes));},
  async retimeReplayNow(session,changes){
    if(!session.endedAt)throw Error('방송 종료 후 다시보기 시각을 보정하세요.');
    if(!Array.isArray(changes)||!changes.length||changes.length>100)throw Error('시각을 보정할 영상을 확인하세요.');
    for(const change of changes)if(!['twitch','chzzk'].includes(change.platform)||!/^\d+$/.test(change.videoId)||![change.from,change.to].every(value=>Number.isSafeInteger(value)&&value>0&&value<8640000000000000))throw Error('영상 시작 시각을 확인하세요.');
    const state=this.stateForSession(session),folder=state.folder;
    if(state.queue.length&&!this.flush(session))throw Error('원본 저장을 복구한 뒤 시각을 보정하세요.');
    const targets=new Map(changes.map(change=>[key(change),change])),profileTimes=[],files=fs.readdirSync(folder).filter(name=>CHUNK.test(name)).sort();
    let previousProfile=null,changed=0,published=false;
    try{
      for(const file of files){
        const batch=this.decode(path.join(folder,file));
        for(const event of batch.events){
          if(event.type==='participant'){previousProfile=event;continue;}
          if(!['chat','donation'].includes(event.type))continue;
          const timestamp=correctedTime(event,targets);
          if(timestamp!==event.timestamp){
            changed++;
            if(previousProfile?.key===event.participantKey&&previousProfile.observedAt===event.timestamp)profileTimes.push([previousProfile.seq,timestamp]);
          }
          previousProfile=null;
        }
        await new Promise(resolve=>setImmediate(resolve));
      }
      if(!changed){this.commitReplayTiming(folder,changes);return{committed:true,changed:0};}
      const saved={startedAt:session.startedAt,retime:changes,profileTimes};
      this.atomic(path.join(folder,'deletion.enc'),saved);published=true;
      this.deleting||=new Set();this.deleting.add(session.id);
      const plan=this.deletionPlan(saved);
      for(const file of files){this.compactChunk(folder,file,plan);await new Promise(resolve=>setImmediate(resolve));}
      this.finishDeletion(session.id,folder,session.startedAt);
      return{committed:true,changed};
    }catch(error){return{committed:published,error:error.message};}
    finally{this.deleting?.delete(session.id);this.states.delete(session.id);this.indexes.delete(session.id);}
  }
};
module.exports={retimeMethods};
