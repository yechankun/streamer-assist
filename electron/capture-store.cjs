const fs=require("node:fs"),path=require("node:path"),{Worker}=require("node:worker_threads");
const {TimelineStore,hasAnalysisFilters}=require("./timeline-store.cjs"),{captureKey,configure}=require("./capture-codec.cjs");
const {ArchiveGate}=require("./archive-gate.cjs");
class CaptureStore {
  constructor(directory,storage,{notify=()=>{},onCounts=()=>{},maxPendingBytes=32*1024*1024}={}){
    this.directory=path.resolve(directory);this.storage=storage;this.notify=notify;this.onCounts=onCounts;this.maxPendingBytes=maxPendingBytes;this.pendingBytes=0;
    this.archiveGate=new ArchiveGate();
    this.key=captureKey(this.directory,storage);this.reader=configure(new TimelineStore(this.directory,storage),this.key);this.contentRevision=0;
    this.pending=new Map();this.pendingCounts=new Map();this.pendingEvents=0;this.unsent=new Map();this.requests=new Map();this.projections=new Map();this.migrated=new Set();this.recovered=new Map();this.revision=0;this.failure="";this.next=0;this.handlesParticipantCounts=true;
  }
  startWorker(){
    this.worker=new Worker(path.join(__dirname,"capture-store-worker.cjs"),{workerData:{directory:this.directory,key:this.key}});
    const worker=this.worker;
    this.ready=new Promise((resolve,reject)=>{worker.once("exit",()=>reject(Error("기록 워커가 준비되기 전에 종료됐습니다.")));this.worker.once("error",reject);this.worker.on("message",packet=>{
      if(this.worker!==worker)return;
      if(packet.type==="ready"){this.restartAttempts=0;resolve();if(this.restartPending){this.restartPending=false;for(const p of this.pending.values())if(p.sent||this.unsent.get(p.packet.session.id)!==p){p.sent=true;this.worker.postMessage(p.packet);}}}
      if(packet.type==="ack"){const item=this.pending.get(packet.id);if(item){this.pendingBytes-=item.bytes;this.pending.delete(packet.id);this.pendingEvents-=item.packet.events.length;const counts=this.pendingCounts.get(item.packet.session.id);counts.events-=item.packet.events.length;if(--counts.packets===0)this.pendingCounts.delete(item.packet.session.id);}this.updateCounts(packet.counts);this.failure="";}
      if(packet.type==="state"){this.updateCounts(packet.counts);if(packet.error)this.failure=packet.error;}
      if(packet.type==="failure"){this.failure=packet.error;this.failedPackets||=new Set();this.failedPackets.add(packet.id);this.notify();if(!this.retryTimer)this.retryTimer=setTimeout(()=>{this.retryTimer=null;const ids=[...this.failedPackets].sort((a,b)=>a-b);this.failedPackets.clear();for(const id of ids){const item=this.pending.get(id);if(item&&this.worker)this.worker.postMessage(item.packet);}},1000);}
      if(packet.type==="reply"){const req=this.requests.get(packet.id);if(!req)return;this.requests.delete(packet.id);packet.error?req.reject(Error(packet.error)):req.resolve(packet.value);}
    });});
    this.ready.catch(()=>{}); // Consumers receive the error; restart itself has no caller.
    this.worker.on("error",error=>{this.failure=error.message;for(const r of this.requests.values())r.reject(error);this.requests.clear();this.notify();});
    worker.on("exit",code=>{if(this.closing||this.worker!==worker)return;this.failure="기록 워커를 복구하고 있습니다.";for(const r of this.requests.values())r.reject(Error(this.failure));this.requests.clear();this.worker=null;this.restartPending=true;this.notify();this.restartAttempts=(this.restartAttempts||0)+1;this.restartTimer=setTimeout(()=>{if(!this.closing&&!this.worker)this.startWorker();},Math.min(10000,100*2**Math.min(7,this.restartAttempts-1)));});
  }
  updateCounts(c){if(!c)return;const s=this.state(c.id),changed=s.seq!==c.seq||s.pending!==c.pending||s.analysis.participants.size!==c.participants||s.analysis.chats!==c.chats||s.analysis.donations!==c.donations;s.analysis.chats=c.chats;s.analysis.donations=c.donations;s.analysis.participants.size=c.participants;s.seq=c.seq;s.pending=c.pending;this.onCounts(c);if(changed){this.revision++;this.notify();}}
  available(){return this.storage.isEncryptionAvailable();}
  dayOf(event){return this.reader.dayOf(event);}
  state(id){if(!this.projections.has(id))this.projections.set(id,{seq:0,pending:0,analysis:{chats:0,donations:0,participants:{size:0,has:()=>true},viewers:[]}});return this.projections.get(id);}
  async warm(session){if(!session)return;await this.migrate(session);this.updateCounts(await this.call("counts",session));}
  async refreshCounts(session){await this.prepare(session);const counts=await this.call('counts',session);this.updateCounts(counts);return{chats:counts.chats,donations:counts.donations,participants:counts.participants,viewerSamples:counts.viewerSamples};}
  async migrate(session){
    if(this.migrated.has(session.id))return;
    const folder=this.reader.safeFolder(session.id);if(!folder)return;
    for(const name of fs.readdirSync(folder).filter(name=>/^\d{12}\.enc$|^(summary|index|deletion)\.enc$/.test(name))){
      const file=path.join(folder,name),fd=fs.openSync(file,"r"),header=Buffer.alloc(4);fs.readSync(fd,header);fs.closeSync(fd);
      if(header.toString()==="SAT3")continue;const decoded=this.reader.decode(file);fs.writeFileSync(file+".tmp",this.reader.encode(decoded),{flush:true});fs.renameSync(file+".tmp",file);await new Promise(setImmediate);
    }
    this.migrated.add(session.id);
  }
  append(session,event){return this.appendBatch(session,[event])[0];}
  appendBatch(session,events){
    if(!this.available())throw Error("암호화 기록을 사용할 수 없습니다.");
    events=events.map(event=>event.type==="viewers"&&!event.id?{...event,id:"viewer-sample:"+require("node:crypto").randomUUID()}:event);
    const bytes=events.reduce((sum,e)=>sum+512+(e.text?.length||0)*3,0);
    if(this.pendingBytes+bytes>this.maxPendingBytes)throw Error("기록 대기량이 증가했습니다. 저장 복구를 기다립니다.");
    let item=this.unsent.get(session.id);
    if(!item){const id=++this.next;item={packet:{type:"append",id,session:{id:session.id,startedAt:session.startedAt,chatCaptureMode:session.chatCaptureMode,analysisDeferred:true},events:[]},bytes:0};this.unsent.set(session.id,item);this.pending.set(id,item);const counts=this.pendingCounts.get(session.id)||{packets:0,events:0};counts.packets++;this.pendingCounts.set(session.id,counts);}
    item.packet.events.push(...events);item.bytes+=bytes;this.pendingBytes+=bytes;this.pendingEvents+=events.length;this.pendingCounts.get(session.id).events+=events.length;
    if(item.packet.events.length>=2000)this.sendPending(session.id);
    else if(!this.sendTimer){this.sendTimer=setTimeout(()=>{this.sendTimer=null;this.sendPending();},20);this.sendTimer.unref?.();}
    return events;
  }
  sendPending(sessionId){if(this.unsent.size&&!this.worker)this.startWorker();for(const [id,item]of this.unsent){if(sessionId&&id!==sessionId)continue;this.unsent.delete(id);this.ready.then(()=>{if(this.pending.has(item.packet.id)){item.sent=true;this.worker.postMessage(item.packet);}}).catch(()=>{});}}
  async call(action,...args){if(!this.worker)this.startWorker();this.sendPending();await this.ready;const id=++this.next;return new Promise((resolve,reject)=>{this.requests.set(id,{resolve,reject});this.worker.postMessage({id,action,args});});}
  async flush(session){if(!session)return true;try{return await this.call("flush",session);}catch(error){this.failure=error.message;this.notify();return false;}}
  status(session){return{encrypted:this.available(),pending:session?this.pendingCounts.get(session.id)?.events||0:this.pendingEvents,pendingBytes:this.pendingBytes,error:this.failure};}
  async queryAll(sessions,filters,{signal}={}){const epoch=this.historyEpoch;return this.archiveGate.read(async()=>{
    signal?.throwIfAborted();
    const selected=filters?.updates?sessions.filter(s=>s.id===filters.updates.sessionId):sessions;
    const ready=[],unavailable=[];
    for(const s of selected){
      signal?.throwIfAborted();
      try {await this.prepare(s);ready.push(s);}
      catch(error){signal?.throwIfAborted();if(filters?.updates)throw error;unavailable.push({id:s.id,title:s.title||'제목 없는 방송'});}
    }
    const prepared=await this.call('history-prepare',ready,{allowPartial:!filters?.updates});signal?.throwIfAborted();
    unavailable.push(...(prepared?.unavailableSessions||[]));
    const excluded=new Set(unavailable.map(s=>s.id)),readable=ready.filter(s=>!excluded.has(s.id));
    if(epoch!==this.historyEpoch)throw Error('기록 조회가 종료됐습니다. 다시 조회하세요.');
    const query=excluded.has(filters?.trackSessionId)?{...filters,trackSessionId:undefined}:filters;
    const result=await this.readHistory(readable,query,signal);
    const missing=[...unavailable,...(result.unavailableSessions||[])];
    return missing.length?{...result,unavailableSessions:[...new Map(missing.map(s=>[s.id,s])).values()]}:result;
  });}
  readHistory(sessions,filters,signal){
    signal?.throwIfAborted();
    if(!this.historyWorker){
      const worker=new Worker(path.join(__dirname,'history-reader-worker.cjs'),{workerData:{directory:this.directory,key:this.key}});
      this.historyWorker=worker;this.historyRequests=new Map();
      worker.on('message',packet=>{const request=this.historyRequests.get(packet.id);if(!request)return;this.historyRequests.delete(packet.id);request.cleanup();if(packet.canceled)request.reject(new DOMException('기록 조회를 취소했습니다.','AbortError'));else if(packet.error)request.reject(Error(packet.error));else request.resolve(packet.value);});
      const failed=error=>{if(this.historyWorker!==worker)return;this.historyWorker=null;for(const request of this.historyRequests.values()){request.cleanup();request.reject(error);}this.historyRequests.clear();};
      worker.on('error',failed);worker.on('exit',()=>failed(Error('기록 조회 워커가 종료됐습니다.')));
    }
    const worker=this.historyWorker,id=++this.next;
    return new Promise((resolve,reject)=>{
      const cancel=()=>worker.postMessage({id,cancel:true});
      this.historyRequests.set(id,{resolve,reject,cleanup:()=>signal?.removeEventListener('abort',cancel)});
      signal?.addEventListener('abort',cancel,{once:true});
      worker.postMessage({id,sessions,filters});
    });
  }
  async closeHistoryReader(){this.historyEpoch=(this.historyEpoch||0)+1;if(this.historyWorker)await this.historyWorker.terminate();}
  async prepare(session){await this.migrate(session);if(session.endedAt&&!this.pendingCounts.has(session.id))return;if(!(await this.flush(session)))throw Error(this.failure||"채팅 저장을 복구한 뒤 조회하세요.");}
  async basicSummary(session,filters){
    await this.prepare(session);
    return hasAnalysisFilters(filters) ? this.analysisCall("filteredBasic",session,filters) : this.call("summary",session,filters);
  }
  async catalog(sessions,currentId,dates,options={}){
    const ready=[],unavailable=[];
    for(const s of sessions){try{await this.prepare(s);ready.push(s);}catch(error){if(!options.allowPartial)throw error;unavailable.push({id:s.id,title:s.title||'제목 없는 방송'});}}
    const result=await this.call("catalog",ready,currentId,dates,options);
    const missing=[...unavailable,...(result.unavailableSessions||[])];
    return missing.length?{...result,unavailableSessions:missing}:result;
  }
  async query(session,filters){await this.prepare(session);return this.call("query",session,filters);}
  invalidateHistory(){this.contentRevision++;this.notify();}
  async replayInventory(session){await this.prepare(session);return this.call("replayInventory",session);}
  async repairReplay(session,source,patches,removeIds){
    await this.prepare(session);const needed=await this.call('repairReplayNeeded',session,source,patches,removeIds);
    if(!needed.needed)return{committed:true,changed:0};
    return this.archiveGate.write(async()=>{
    await this.cancelAnalysis();await this.prepare(session);const result=await this.call('repairReplay',session,source,patches,removeIds);
    if(result.committed&&result.changed)this.invalidateHistory();if(result.error)throw Error(result.error);return result;
    });
  }
  async replayExclusions(session){await this.prepare(session);return this.call("replayExclusions",session);}
  async recoverDeletions(){
    if(!fs.existsSync(path.join(this.directory,'date-deletion.enc')))return{updated:[]};
    return this.archiveGate.write(async()=>{await this.cancelAnalysis();const result=await this.call('recoverDateDeletions');for(const row of result.updated)this.recovered.set(row.id,row.telemetry);if(result.updated.length)this.invalidateHistory();return result;});
  }
  async participantIds(session,keys){await this.prepare(session);return this.call("participantIds",session,keys);}
  async analysisCall(action,session,filters){
    // Existing analysis is canceled by the mutation. Requests arriving after
    // that cancellation must wait, rather than opening a new reader mid-rewrite.
    if(this.archiveGate.writing)return this.archiveGate.read(()=>this.analysisCall(action,session,filters));
    if(!this.analysisWorker){
      const requests=this.analysisRequests=new Map(),worker=this.analysisWorker=new Worker(path.join(__dirname,"capture-analysis-worker.cjs"),{workerData:{directory:this.directory,key:this.key}});
      const fail=error=>{for(const req of requests.values())req.reject(error);requests.clear();};
      worker.on("message",p=>{const req=requests.get(p.id);if(!req)return;requests.delete(p.id);p.error?req.reject(Error(p.error)):req.resolve(p.value);});
      worker.on("error",fail);worker.on("exit",()=>{fail(Error("분석 워커가 종료됐습니다. 다시 분석할 수 있습니다."));if(this.analysisWorker===worker)this.analysisWorker=null;});
    }
    const id=++this.next;return new Promise((resolve,reject)=>{this.analysisRequests.set(id,{resolve,reject});this.analysisWorker.postMessage({id,action,session,filters});});
  }
  async analyze(session,filters){await this.prepare(session);return this.analysisCall("analyze",session,filters);}
  async participants(session,filters={}, {basic=false}={}){
    require('./participant-page.cjs').participantRange(filters);await this.prepare(session);
    if(basic)return hasAnalysisFilters(filters)?this.analysisCall('filteredParticipants',session,filters):this.call('participants',session,filters,{basic:true});
    return this.analysisCall('participants',session,filters);
  }
  async summary(session,filters){await this.prepare(session);return this.analysisCall("summary",session,filters);}
  async exportSnapshot(session){
    await this.migrate(session);
    const frozen=structuredClone(session),snapshotAt=Date.now();
    const pending=[...this.pending.values()].filter(item=>item.packet.session.id===session.id).map(item=>item.packet.id);
    // Queue the watermark immediately after already accepted packets. Later
    // capture continues normally while the analysis worker reads this boundary.
    const [boundary]=await Promise.all([this.call("export-watermark",frozen),this.prepare(frozen)]);
    if(pending.some(id=>this.pending.has(id)))throw Error("저장 대기 기록을 복구한 뒤 내보내세요.");
    const snapshot=await this.analysisCall("exportSnapshot",frozen,{seq:boundary.seq});
    return{...snapshot,seq:boundary.seq,session:frozen,snapshotAt};
  }
  async markerSamples(session){
    if(this.pendingCounts.has(session.id)&&!(await this.flush(session)))throw Error(this.failure||"채팅 저장을 복구한 뒤 내보내세요.");
    // Marker-only exports need their referenced originals, not a complete
    // statistics rebuild or migration of every unrelated archive chunk.
    return require('./marker-samples.cjs').resolveArchiveMarkers(this.reader,session);
  }
  async cancelAnalysis(){if(!this.analysisWorker)return;const worker=this.analysisWorker;this.analysisWorker=null;for(const req of this.analysisRequests.values())req.reject(Error("통계 분석을 중단했습니다."));this.analysisRequests.clear();await worker.terminate();}
  withSnapshot(operation){return this.archiveGate.read(operation);}
  async lastLiveChat(sessions,filters){for(const s of sessions)await this.prepare(s);return this.call('lastLiveChat',sessions,filters);}
  withMaintenance(operation){return this.archiveGate.write(operation);}
  resetAfterMaintenance(){
    this.worker=null;this.analysisWorker=null;this.ready=null;this.closing=false;
    this.reader.states.clear();this.reader.indexes.clear();this.recovered.clear();
    this.pending.clear();this.pendingCounts.clear();this.pendingEvents=0;this.unsent.clear();this.requests.clear();this.projections.clear();this.migrated.clear();this.pendingBytes=0;this.failure='';this.revision++;this.invalidateHistory();
  }
  async replayTiming(session){await this.prepare(session);return this.call("replayTiming",session);}
  retimeReplay(session,changes){return this.archiveGate.write(async()=>{
    await this.cancelAnalysis();await this.prepare(session);
    const result=await this.call("retimeReplay",session,changes);
    if(result.committed&&result.changed!==0)this.invalidateHistory();return result;
  });}
  deleteDates(sessions,dates,options){return this.archiveGate.write(()=>this.deleteDatesNow(sessions,dates,options));}
  async deleteDatesNow(sessions,dates,options){await this.cancelAnalysis();for(const s of sessions)await this.prepare(s);try{return await this.call("deleteDates",sessions,dates,options);}finally{this.invalidateHistory();}}
  async platformInventory(sessions,platform){for(const s of sessions)await this.prepare(s);return this.call("platformInventory",sessions,platform);}
  deletePlatform(sessions,platform,options){return this.archiveGate.write(()=>this.deletePlatformNow(sessions,platform,options));}
  async deletePlatformNow(sessions,platform,options){
    await this.cancelAnalysis();
    const known=new Map(sessions.map(s=>[s.id,s]));
    for(const id of (options?.includeOrphans===false?[]:fs.readdirSync(this.directory).filter(n=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(n))))
      if(!known.has(id))known.set(id,{id,startedAt:0,endedAt:1});
    for(const session of known.values())await this.prepare(session);
    // Close writer/analysis registries before deleting their SQLite files.
    await this.shutdown();
    this.worker=null;this.analysisWorker=null;this.ready=null;this.closing=false;
    this.reader.states.clear();this.reader.indexes.clear();
    this.projections.clear();this.migrated.clear();
    const result=await this.reader.deletePlatform([...known.values()],platform,options);
    for(const row of result.updated)this.updateCounts({id:row.id,...row.telemetry,seq:this.reader.state(row.id).seq,pending:0});
    this.revision++;this.invalidateHistory();return result;
  }
  async rebuild(session){await this.prepare(session);return this.analysisCall("rebuild",session);}
  clear(){return this.archiveGate.write(()=>this.clearNow());}
  async clearNow(){await this.shutdown();this.reader.clear();this.worker=null;this.analysisWorker=null;this.ready=null;this.closing=false;this.pending.clear();this.pendingCounts.clear();this.pendingEvents=0;this.unsent.clear();this.requests.clear();this.projections.clear();this.migrated.clear();this.pendingBytes=0;this.failure="";this.revision++;this.invalidateHistory();}
  async *events(session,newest=false,filters={}){await this.prepare(session);const token=await this.call("events-open",session,newest,filters);try{for(;;){const p=await this.call("events-next",token);for(const e of p.events)yield e;if(p.done)break;}}finally{await this.call("events-close",token);}}
  async shutdown() {
    if (this.closing) return;
    await this.closeHistoryReader();
    await this.cancelAnalysis();
    if (this.worker || this.pending.size) {
      const sessions = new Map([...this.pending.values()].map(({packet}) => [packet.session.id, packet.session]));
      for (const session of sessions.values()) {
        if (!(await this.flush(session))) throw Error(this.failure || "미저장 채팅을 복구한 뒤 종료하세요.");
      }
      if (this.pending.size) throw Error(this.failure || "미저장 채팅을 복구한 뒤 종료하세요.");
      await this.call("shutdown");
    }
    // Keep the retry and send timers usable until every write has succeeded.
    this.closing = true;
    for (const name of ["sendTimer", "retryTimer", "restartTimer"]) {
      clearTimeout(this[name]);
      this[name] = null;
    }
    const worker = this.worker;
    this.worker = null;
    this.ready = null;
    await worker?.terminate();
    this.reader.close();
  }
}
module.exports={CaptureStore};
