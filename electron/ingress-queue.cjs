// Keep message-port/socket bursts from monopolizing the main event loop. Storage
// pressure pauses dispatch, not admission. Participation inputs and large raw
// bursts are journaled before processing, so displayed counts are recoverable
// even between metadata checkpoints and without an active recording.
const {Worker}=require("node:worker_threads"),path=require("node:path"),fs=require("node:fs"),crypto=require("node:crypto");
const {receivedBeforeClose}=require('./live-options.cjs');
const CHECKPOINT_INTERVAL_MS = 250;
const MAX_CHECKPOINT_BATCHES = 20;
class IngressQueue {
  // The first appliedCount entries are already in the engine and archive.
  // Keep them in diskBatches until the checkpoint and cleanup both succeed.
  appliedCount = 0;
  nextCheckpointAt = 0;
  checkpointTimer = null;
  async checkpointApplied() {
    const remaining = this.nextCheckpointAt - performance.now();
    if (remaining > 0 && this.appliedCount < MAX_CHECKPOINT_BATCHES && !this.waiters.length) {
      this.checkpointTimer ??= setTimeout(() => {
        this.checkpointTimer = null;
        this.schedule();
      }, Math.ceil(remaining));
      return;
    }
    clearTimeout(this.checkpointTimer);
    this.checkpointTimer = null;
    // Never re-ingest this group on a failed save or partial file cleanup.
    // drain() bypasses the timer for round transitions, shutdown and erasure.
    const names = this.diskBatches.slice(0, this.appliedCount);
    await this.commit(this.engine);
    await this.rpc("remove-many", names);
    this.diskBatches.splice(0, this.appliedCount);
    for (const name of names) this.diskCounts.delete(name);
    this.appliedCount = 0;
    this.nextCheckpointAt = performance.now() + CHECKPOINT_INTERVAL_MS;
    this.error = "";
  }
  constructor({engine,store,notify=()=>{},commit=()=>{},maxMemoryBytes=16*1024*1024}){Object.assign(this,{engine,store,notify,commit,maxMemoryBytes});this.items=[];this.head=0;this.bytes=0;this.spilling=false;this.diskBatches=[];this.diskCounts=new Map();this.pendingSpills=0;this.spillingRows=0;this.requests=new Map();this.next=0;this.receiptClock=Date.now()*1000;this.waiters=[];this.processing=false;this.closed=false;this.dropped=0;this.spoolDirectory=path.join(store.directory,"receipts");}
  ensureSpool(){if(this.spoolWorker)return;const worker=this.spoolWorker=new Worker(path.join(__dirname,"ingress-spool-worker.cjs"),{workerData:{directory:this.spoolDirectory,key:this.store.key}});worker.on("message",p=>{const request=this.requests.get(p.id);if(request){this.requests.delete(p.id);if(Number.isSafeInteger(p.corrupt)&&p.corrupt!==this.corrupt){this.corrupt=p.corrupt;this.notify();}p.error?request.reject(Error(p.error)):request.resolve(p.value);}});worker.on("error",error=>{this.error=error.message;for(const r of this.requests.values())r.reject(error);this.requests.clear();this.notify();});worker.on("exit",()=>{if(this.spoolWorker!==worker)return;this.spoolWorker=null;for(const r of this.requests.values())r.reject(Error("수신 기록 워커가 종료됐습니다. 복구를 시도합니다."));this.requests.clear();});}
  rpc(action,...args){this.ensureSpool();const id=++this.next;return new Promise((resolve,reject)=>{this.requests.set(id,{resolve,reject});this.spoolWorker.postMessage({id,action,args});});}
  push(message,now,options){
    if(!options?.roundTimes){const roundTimes=this.engine.roundStamp?.(now);if(roundTimes)options={...options,roundTimes};}
    this.receiptClock = Math.max(Date.now() * 1000, this.receiptClock + 1);
    const recording=this.engine.canRecord?this.engine.canRecord(message):!!this.engine.current;
    const row={message,now,options,sessionId:recording?this.engine.current?.id:undefined,receiptSequence:this.receiptClock},bytes=512+(message.text?.length||0)*3;
    const rawSpill=row.sessionId&&(this.engine.current.chatCaptureMode!=="replay"||message.platform==="youtube")&&(this.bytes>this.maxMemoryBytes||this.spilling);
    if(this.store.key&&(this.restoresParticipation(row)||rawSpill)){
      this.spilling=true;this.spillBuffer||=[];this.spillBuffer.push(row);if(this.spillBuffer.length>=1000)this.flushSpill();else if(!this.spillTimer)this.spillTimer=setTimeout(()=>{this.spillTimer=null;this.flushSpill();},20);
    }else{this.items.push(row);this.bytes+=bytes;}
    this.schedule();
  }
  flushSpill(){if(!this.spillBuffer?.length)return;const rows=this.spillBuffer;this.spillBuffer=[];this.spillingRows+=rows.length;this.receiptClock=Math.max(Date.now()*1000,this.receiptClock+1);const name=String(this.receiptClock).padStart(16,"0")+"-"+crypto.randomUUID()+".enc";this.writeSpill(name,rows);
  }
  writeSpill(name,rows){
    this.spillWrites??=new Set();if(this.spillWrites.has(name))return;this.spillWrites.add(name);
    this.pendingSpills++;
    void Promise.resolve().then(()=>this.rpc("write",name,rows)).then(()=>{
      this.failedSpills?.delete(name);this.spillingRows-=rows.length;
      this.diskBatches.push(name);this.diskBatches.sort();this.diskCounts.set(name,rows.length);
    }).catch(error=>{
      // Do not count an input whose recovery copy could not be written, or
      // let a later successful batch jump ahead of the failed receipt.
      (this.failedSpills??=new Map()).set(name,rows);this.error=error.message;this.notify();
      if(!this.spillRetryTimer){this.spillRetryTimer=setTimeout(()=>this.retrySpills(),1000);this.spillRetryTimer.unref?.();}
    }).finally(()=>{this.spillWrites.delete(name);this.pendingSpills--;this.schedule();});
  }
  retrySpills(){
    clearTimeout(this.spillRetryTimer);this.spillRetryTimer=null;
    for(const [name,rows]of this.failedSpills||[])this.writeSpill(name,rows);
  }
  pause(){this.holds=(this.holds||0)+1;let resumed=false;return()=>{if(resumed)return;resumed=true;this.holds--;if(!this.holds)this.schedule();};}
  restoresParticipation(row){
    if(row.options?.historical||row.message?.historical||row.message?.replay)return false;
    const tools=row.message?.kind==='donation'?[this.engine.audience?.donationPoll]:[this.engine.poll,this.engine.audience?.raffle];
    return tools.some(tool=>{
      const at=row.options?.roundTimes?row.options.roundTimes[tool?.id]:row.now;
      return tool?.active&&Number.isFinite(at)&&at>=(tool.resumedAt??tool.openedAt)&&
        (!Number.isFinite(tool.endsAt)||at<tool.endsAt)&&receivedBeforeClose(tool,at,row.receiptSequence);
    });
  }
  schedule(){if(this.scheduled||this.processing||this.closed||this.holds)return;this.scheduled=true;setImmediate(()=>{this.scheduled=false;void this.pump();});}
  async pump(){if(this.processing||this.closed||this.holds)return;this.processing=true;try{
    if(this.failedSpills?.size)return;
    if(this.store.pendingBytes>this.store.maxPendingBytes*0.6){this.processing=false;setTimeout(()=>this.schedule(),10);return;}
    const start=performance.now();let count=0;
    while(this.head<this.items.length&&count<1000&&performance.now()-start<4&&this.store.pendingBytes<this.store.maxPendingBytes*0.6){
      const row = this.items[this.head];
      const current = this.engine.current;
      if (row.sessionId && row.sessionId !== current?.id) {
        const session = this.engine.sessions?.find(s => s.id === row.sessionId);
        if (!session) {
          const name=String(row.receiptSequence||Date.now()*1000).padStart(16,"0")+"-"+crypto.randomUUID()+".enc";
          this.unmatched=await this.rpc("quarantine",name,[row]);
          this.head++;this.bytes-=512+(row.message.text?.length||0)*3;count++;continue;
        }
        try {
          this.engine.current = session;
          this.engine.capture(row.message, row.now, row.options?.historical,row.options?.roundTimes);
        } finally { this.engine.current = current; }
        // Recording ownership and participation rounds have separate lifetimes.
        // Restored history can join only its still-active, matching receipt round.
        if (!this.activeDisks||this.restoresParticipation(row)) this.engine.ingest(row.message, row.now, { ...row.options, receiptSequence: row.receiptSequence, record: false });
      } else {
        this.engine.ingest(row.message, row.now, { ...row.options, receiptSequence: row.receiptSequence, record: !!row.sessionId });
      }
      this.head++;this.bytes-=512+(row.message.text?.length||0)*3;count++;
    }
    if(this.head===this.items.length){this.items=[];this.head=0;}
    else if(this.head>10000){this.items=this.items.slice(this.head);this.head=0;}
    if(this.activeDisks?.length&&!this.items.length){
      let durable=true;
      for(const session of this.activeSessions)if(!(await this.store.flush(session)))durable=false;
      if(durable){
        if(this.engine.current)this.engine.retryCapture(20000);
        if(!this.engine.captureRetries.size){
          for(const session of this.activeSessions)if(!(await this.store.flush(session)))durable=false;
          if(durable){
            this.appliedCount += this.activeDisks.length;
            this.activeDisks=null;this.activeSessions=null;
          }
        }
      }
    }
    if (!this.items.length && !this.activeDisks?.length && this.appliedCount)
      await this.checkpointApplied();
    if(!this.items.length&&!this.activeDisks?.length&&this.diskBatches.length>this.appliedCount){
      const names=this.diskBatches.slice(this.appliedCount,MAX_CHECKPOINT_BATCHES),batch=await this.rpc("read-known",names,this.knownSessions().map(session=>session.id));
      this.diskBatches.splice(this.appliedCount,names.length,...batch.names);for(const name of names)this.diskCounts.delete(name);
      for(const name of batch.names)this.diskCounts.set(name,batch.counts[name]);this.unmatched=batch.unmatched;
      const rows=batch.rows;this.activeSessions=[...new Set(rows.map(row=>row.sessionId).filter(Boolean))].map(id=>this.knownSessions().find(session=>session.id===id));
      this.items=rows;this.head=0;this.bytes=rows.reduce((total,row)=>total+512+(row.message.text?.length||0)*3,0);this.activeDisks=batch.names.length?batch.names:null;
      this.notify();
    }
    if (!this.items.length && this.diskBatches.length === this.appliedCount && !this.pendingSpills && !this.spillBuffer?.length) {
      this.spilling = false;
      if (!this.appliedCount) for (const resolve of this.waiters.splice(0)) resolve();
    }
    if(count)this.notify();
  }catch(error){this.error=error.message;this.notify();setTimeout(()=>this.schedule(),1000);return;}finally{this.processing=false;}
    if (this.items.length || this.diskBatches.length > this.appliedCount ||
        (this.appliedCount && (this.waiters.length || !this.checkpointTimer))) this.schedule();
  }
  get pending() {
    let count = this.items.length - this.head + (this.spillBuffer?.length || 0) + this.spillingRows;
    for (let i = this.appliedCount + (this.activeDisks?.length || 0); i < this.diskBatches.length; i++)
      count += this.diskCounts.get(this.diskBatches[i]) || 1;
    return count;
  }
  knownSessions(){return [this.engine.current,...(this.engine.sessions||[])].filter(Boolean);}
  async restore(){if(!fs.existsSync(this.spoolDirectory))return;this.unmatched=await this.rpc("restore-unmatched",this.knownSessions().map(session=>session.id));const names=await this.rpc("list");if(names.length){this.receiptClock=names.reduce((latest,name)=>Math.max(latest,Number(name.slice(0,16))),this.receiptClock);this.diskBatches=names;this.spilling=true;this.schedule();}}
  async removeUnmatchedPlatform(platform,before){if(!fs.existsSync(this.spoolDirectory))return;this.unmatched=await this.rpc("purge-unmatched",platform,before);this.notify();}
  async assertRecoverable(){if(fs.existsSync(this.spoolDirectory))await this.rpc('assert-readable');}
  async clearUnmatched(){if(!fs.existsSync(this.spoolDirectory))return;this.unmatched=await this.rpc("clear-unmatched");this.notify();}
  async clearReceipts(){await this.drain();if(!fs.existsSync(this.spoolDirectory))return;this.unmatched=await this.rpc('clear-history');this.notify();}
  drain(){this.flushSpill();if(!this.pending&&!this.diskBatches.length&&!this.pendingSpills&&!this.processing)return Promise.resolve();return new Promise(resolve=>{this.waiters.push(resolve);this.schedule();});}
  async close(){await this.drain();this.closed=true;clearTimeout(this.spillTimer);clearTimeout(this.spillRetryTimer);if(this.spoolWorker)await this.spoolWorker.terminate();}
}
module.exports={IngressQueue};
