const fs=require('node:fs'),path=require('node:path');
const CHUNK=/^\d{12}\.enc$/;
const {validateReplayWindow,ownsReplayTimestamp}=require('./replay-window.cjs');
const repairMethods={
  repairReplayBatch(batch,plan){
    const saved=plan.replayRepair;
    const sets=plan.repairSets||={remove:new Set(saved.removeIds),updates:new Map(saved.updates),prune:new Set(saved.pruneKeys),profiles:new Map(saved.profileUpdates||[])};
    return{...batch,events:batch.events.flatMap(event=>{
      if(event.type==='participant')return sets.prune.has(event.key)?[]:[sets.profiles.has(event.seq)?{...event,...sets.profiles.get(event.seq)}:event];
      if(event.origin!=='vod-replay'||event.platform!==saved.platform||event.sourceVideoId!==saved.videoId)return[event];
      if(sets.remove.has(event.id))return[];
      const details=sets.updates.get(event.id);return[details?{...event,...details}:event];
    })};
  },
  repairReplay(session,source,patches=[],removeIds=[]){return this.archiveGate.write(()=>this.repairReplayNow(session,source,patches,removeIds));},
  repairReplayNeeded(session,source,patches=[],removeIds=[]){return this.repairReplayNow(session,source,patches,removeIds,true);},
  async repairReplayNow(session,source,patches,removeIds,checkOnly=false){
    if(!session.endedAt||!['chzzk','twitch'].includes(source?.platform)||!/^\d+$/.test(source.videoId))throw Error('정정할 다시보기 기록을 확인하세요.');
    const window=source.window;
    if(window){validateReplayWindow(window,session.id);if(patches.length||removeIds.length)throw Error('기록 구간 정리를 별도로 실행하세요.');}
    if(!Array.isArray(patches)||!Array.isArray(removeIds)||patches.length>2000||removeIds.length>5000)throw Error('다시보기 정정 범위를 확인하세요.');
    const valid=id=>typeof id==='string'&&new RegExp('^record:'+source.platform+':[a-f0-9]{64}$').test(id);
    for(const patch of patches){
      if(!valid(patch.id)||!Array.isArray(patch.aliases)||patch.aliases.length>8||!patch.aliases.every(valid))throw Error('다시보기 정정 ID를 확인하세요.');
      const details=patch.details;
      if(details&&(Object.keys(details).some(key=>!['replayBitsEstimate','replayDonationText'].includes(key))||!Number.isSafeInteger(details.replayBitsEstimate)||details.replayBitsEstimate<=0||details.replayBitsEstimate>2147483647||typeof details.replayDonationText!=='string'||details.replayDonationText.length>200))throw Error('다시보기 추정 정보를 확인하세요.');
    }
    if(!removeIds.every(valid))throw Error('숨김 메시지 ID를 확인하세요.');
    const state=this.stateForSession(session),folder=state.folder,registry=state.analysis.participants;
    if(state.queue.length&&!this.flush(session))throw Error('원문 저장을 복구한 뒤 다시 정리하세요.');
    const wanted=new Set([...removeIds,...patches.flatMap(patch=>[...patch.aliases,...(patch.details?[patch.id]:[])])]);
    if(!window&&(!wanted.size||registry.knownId&&![...wanted].some(id=>registry.knownId(id))))return{committed:true,changed:0,needed:false};
    if(checkOnly&&!window)return{needed:true};
    const files=fs.readdirSync(folder).filter(name=>CHUNK.test(name)).sort(),records=new Map(),profileSequences=new Map();let previousProfile;
    for(const file of files){for(const event of this.decode(path.join(folder,file)).events){if(event.type==='participant'){previousProfile=event;continue;}if(event.origin==='vod-replay'&&event.platform===source.platform&&event.sourceVideoId===source.videoId&&(wanted.has(event.id)||window&&!ownsReplayTimestamp(window,event.timestamp))){records.set(event.id,window?{id:event.id,participantKey:event.participantKey,timestamp:event.timestamp,receivedAt:event.receivedAt}:event);if(previousProfile?.key===event.participantKey)profileSequences.set(event.id,previousProfile.seq);}previousProfile=null;}await new Promise(resolve=>setImmediate(resolve));}
    const removed=new Set(window?records.keys():removeIds.filter(id=>records.has(id))),updates=new Map();
    if(checkOnly)return{needed:removed.size>0};
    for(const patch of patches){
      const aliases=patch.aliases.map(id=>records.get(id)).filter(Boolean);
      // The canonical original must be durable before old aliases are removed.
      const canonicalKnown=registry.knownId?registry.knownId(patch.id):files.some(file=>this.decode(path.join(folder,file)).events.some(event=>event.id===patch.id));
      if(aliases.length&&!canonicalKnown)throw Error('새 원문 저장을 확인한 뒤 이전 ID를 정리하세요.');
      for(const alias of aliases)if(alias.id!==patch.id)removed.add(alias.id);
      if(canonicalKnown&&(patch.details||aliases.length)){
        let canonical=records.get(patch.id);
        if(!canonical)for(const file of files){canonical=this.decode(path.join(folder,file)).events.find(event=>event.id===patch.id&&event.origin==='vod-replay'&&event.sourceVideoId===source.videoId);if(canonical)break;}
        if(canonical){const details={...patch.details},received=[canonical,...aliases].map(event=>event.receivedAt).filter(Number.isFinite);if(received.length)details.receivedAt=Math.min(...received);if(Object.entries(details).some(([key,value])=>canonical[key]!==value))updates.set(patch.id,details);}
      }
    }
    if(!removed.size&&!updates.size)return{committed:true,changed:0};
    const affectedKeys=new Set([...removed].map(id=>records.get(id)?.participantKey).filter(Boolean)),retained=new Map();
    for(const file of files){for(const event of this.decode(path.join(folder,file)).events)if(['chat','donation'].includes(event.type)&&!removed.has(event.id)&&affectedKeys.has(event.participantKey)&&(!retained.has(event.participantKey)||retained.get(event.participantKey).timestamp<=event.timestamp))retained.set(event.participantKey,event);await new Promise(resolve=>setImmediate(resolve));}
    const profileUpdates=[];
    for(const id of removed){const record=records.get(id),seq=profileSequences.get(id),publicRecord=retained.get(record?.participantKey);if(seq!=null&&publicRecord)profileUpdates.push([seq,{displayName:publicRecord.displayName,observedAt:publicRecord.timestamp,subscriber:publicRecord.subscriber??null,roles:publicRecord.roles||[],badges:publicRecord.badges||[]}]);}
    const saved={startedAt:session.startedAt,replayRepair:{...source,removeIds:[...removed],updates:[...updates],pruneKeys:[...affectedKeys].filter(key=>!retained.has(key)),profileUpdates}};
    let published=false;this.deleting||=new Set();
    try{
      this.atomic(path.join(folder,'deletion.enc'),saved);published=true;this.deleting.add(session.id);const plan=this.deletionPlan(saved);
      for(const file of files){this.compactChunk(folder,file,plan);await new Promise(resolve=>setImmediate(resolve));}
      this.finishDeletion(session.id,folder,session.startedAt);return{committed:true,changed:removed.size+updates.size};
    }catch(error){return{committed:published,error:error.message};}
    finally{this.deleting.delete(session.id);this.states.delete(session.id);this.indexes.delete(session.id);}
  }
};
module.exports={repairMethods};
