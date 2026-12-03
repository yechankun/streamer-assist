const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {encode,decode}=require("./capture-codec.cjs"),{ReplayTools}=require("./replay-tools.cjs"),{ReplayProviders,TWITCH_SCAN_VERSION,discoverySources}=require("./replay-providers.cjs"),{videoReference,replayRecordId,CHZZK_VALIDATION_VERSION}=require("./replay-parsers.cjs"),{participantKey,profileOf}=require("./chat-analysis.cjs");
const { mergeHighlightMarkers } = require("./chat-window.cjs");
const { MarkerEvidence } = require("./ai-marker-evidence.cjs");
const { dayKey } = require("./timeline-history.cjs");
const {linkedReplaySource,replayCollectionWindow,ownsReplayTimestamp}=require('./replay-window.cjs');
const sourceKey=source=>source.platform+":"+source.videoId;
const noDiscoverySource='검색할 방송 출처가 없습니다. 영상 주소를 직접 추가하세요.';
function applyInventory(job,inventory){job.saved=inventory.saved;job.savedChats=inventory.savedChats;job.savedDonations=inventory.savedDonations;}
const knownSources=job=>[...new Map([...(job.sourceHistory||[]),...(job.sources||[])].map(source=>[sourceKey(source),source])).values()];
function restoreCollectionAfterAnalysis(job){
  const resume=job.resumeCollectionAfterAnalysis;
  if(!resume||!['waiting','paused','failed'].includes(resume.status)||resume.status==='waiting'&&!Number.isFinite(resume.nextAt))return false;
  for(const key of ['status','nextAt','error','lastOperation']){
    if(Object.hasOwn(resume,key))job[key]=resume[key];else delete job[key];
  }
  delete job.resumeCollectionAfterAnalysis;return true;
}
class ReplayManager {
  constructor({root,store,auth,engine,notify=()=>{},providers,tools}){
    Object.assign(this,{store,auth,engine,notify});this.root=path.resolve(root,"replay-work");fs.mkdirSync(this.root,{recursive:true});this.file=path.join(root,"replay-jobs.enc");this.jobs=new Map();this.active=null;this.closed=false;
    this.tools=tools||new ReplayTools(root,{notify});this.providers=providers||new ReplayProviders({auth,tools:this.tools,onWait:({until})=>{const job=this.jobs.get(this.active?.id);if(job){job.progress={message:'서버 요청 대기 · '+new Date(until).toLocaleTimeString('ko-KR',{hour12:false})};this.notify();}}});
    if (fs.existsSync(this.file)) {
      let changed=false;
      try {
        for (const job of decode(fs.readFileSync(this.file), store.key)) {
          const session = [engine.current, ...(engine.sessions || [])].find(row => row?.id === job.sessionId);
          if(!session){changed=true;continue;}
          const youtubeImport = job.sources?.some(source => source.platform === "youtube");
          const youtubeOnly = session?.sources?.length
            ? session.sources.every(source => source.platform === "youtube")
            : session?.youtubeLiveCaptured === true;
          if(job.status==='analyzing'&&restoreCollectionAfterAnalysis(job)){
            // An interrupted read of existing originals must not consume its
            // separately reserved collection or shift the original deadline.
          }else if (!youtubeImport && job.analyze && (job.status === "analyzing" || job.status === "waiting" && youtubeOnly)) {
            job.status = "analysis-queued";
            job.nextAt = Date.now();
          } else if (["running", "discovering", "analyzing"].includes(job.status) || job.status === "waiting" && (youtubeImport || youtubeOnly)) {
            job.status = "paused";
          }
          if(job.status==='waiting'&&!job.sources.length&&!discoverySources(session||{}).length){job.status='failed';job.error=noDiscoverySource;delete job.nextAt;changed=true;}
          this.jobs.set(job.sessionId, job);
          if(session)this.syncMetadata(session,job);
        }
      } catch { this.unreadable=true;this.loadError = "이전 다시보기 작업 목록을 읽지 못했습니다."; }
      if(changed)try{this.save();}catch{this.loadError="다시보기 작업 목록 변경을 저장하지 못했습니다.";}
    }
    for(const session of engine.sessions||[]){
      if(!session.replaySchedule)continue;
      if(this.jobs.has(session.id)){delete session.replaySchedule;engine.revision=(engine.revision||0)+1;}
      else if(!this.loadError)try{this.afterStop(session);}catch{this.scheduleError='다시보기 예약 저장을 다시 시도합니다.';}
    }
  }
  session(id){const found=[this.engine.current,...this.engine.sessions].find(s=>s?.id===id);if(!found)throw Error("방송 기록을 선택하세요.");return found;}
  save(){if(this.unreadable)throw Error('이전 다시보기 작업 목록을 확인한 뒤 저장을 재시도하세요.');for(const job of this.jobs.values())job.sourceHistory=knownSources(job).map(source=>structuredClone(source));fs.writeFileSync(this.file+".tmp",encode([...this.jobs.values()],this.store.key),{flush:true});fs.renameSync(this.file+".tmp",this.file);for(const session of this.engine.sessions||[])if(session.replaySchedule&&this.jobs.has(session.id)){delete session.replaySchedule;this.engine.revision=(this.engine.revision||0)+1;}this.loadError='';this.notify();}
  snapshot(){return{jobs:[...this.jobs.values()].map(({sourceHistory,...job})=>({...job,sessionTitle:this.sessionTitle(job.sessionId)})),activeSessionId:this.active?.id||null,tools:this.tools.snapshot(),error:this.loadError||this.scheduleError||""};}
  async refreshCounts(id){const job=this.jobs.get(id);if(job){applyInventory(job,await this.store.replayInventory(this.session(id)));this.save();}return this.snapshot();}
  sessionTitle(id){return[this.engine.current,...this.engine.sessions].find(s=>s?.id===id)?.title||"삭제된 방송";}
  syncMetadata(session,job) {
    if((job.timingRevision||0)>(session.replay?.timingRevision||0)){
      session.markers=(session.markers||[]).filter(marker=>marker.kind!=="replay-auto");
      session.analysisComputedAt=null;session.analysisDeferred=true;
    }
    if (!job.sources.length) {
      if(session.replay?.origin==="vod-replay"){session.replay={...session.replay,status:job.status};this.engine.revision=(this.engine.revision||0)+1;}
      return;
    }
    const sources = new Map((session.replay?.sources || []).map(source => [source.platform + ":" + source.videoId, source]));
    for (const source of job.sources) sources.set(source.platform + ":" + source.videoId,
      { platform: source.platform, videoId: source.videoId, verification: source.verification, startedAt: source.recordedStartedAt??source.startedAt });
    session.replay = { ...session.replay, origin: "vod-replay", status: job.status, coverage: "available-replay-only", sources: [...sources.values()],timingRevision:job.timingRevision||0 };
    this.engine.revision=(this.engine.revision||0)+1;
  }
  async ensureSourceTiming(session,job,source){
    const from=source.recordedStartedAt??source.startedAt,to=source.startedAt;
    if(!source.saved||from===to){source.recordedStartedAt=to;return;}
    this.save(); // Persist the desired origin before touching derived archive times.
    let result;
    try{result=await this.store.retimeReplay(session,[{platform:source.platform,videoId:source.videoId,from,to}]);}
    catch(error){
      // A writer can exit after committing the rewrite. Reading its timing
      // registry also finishes a durable, interrupted rewrite on restart.
      const recorded=await this.store.replayTiming(session);
      result={committed:recorded.some(row=>row.platform===source.platform&&row.videoId===source.videoId&&row.startedAt===to),error:error.message};
    }
    if(result.committed){source.recordedStartedAt=to;if(result.changed!==0)job.timingRevision=(job.timingRevision||0)+1;this.syncMetadata(session,job);this.save();}
    if(result.error)throw Error(result.error);
  }
  async recoverTimings(){
    if(this.unreadable)return;
    let changed=false;
    for(const job of this.jobs.values()){
      const session=[this.engine.current,...this.engine.sessions].find(row=>row?.id===job.sessionId);if(!session)continue;
      const sources=knownSources(job),timingPending=sources.some(source=>source.recordedStartedAt!=null&&source.recordedStartedAt!==source.startedAt);
      const exclusions=await this.store.replayExclusions(session),hasExcludedDates=!!exclusions.entries.length&&job.sources.some(source=>source.restoreRevision!==exclusions.revision);
      if(job.hasExcludedDates!==hasExcludedDates){job.hasExcludedDates=hasExcludedDates;changed=true;}
      if(timingPending||job.sources.some(source=>!source.completed)||['paused','failed'].includes(job.status)){
        await this.store.warm?.(session);const inventory=await this.store.replayInventory(session);applyInventory(job,inventory);
        for(const source of sources)source.saved=inventory.sources.find(row=>sourceKey(row)===sourceKey(source))?.saved||0;
        const counts=this.store.state(session.id).analysis;session.telemetry={...session.telemetry,chats:counts.chats,donations:counts.donations,participants:counts.participants.size};
        this.syncMetadata(session,job);changed=true;
      }
      for(const source of sources)if(source.recordedStartedAt!=null&&source.recordedStartedAt!==source.startedAt)await this.ensureSourceTiming(session,job,source);
    }
    if(changed)this.save();
  }
  async ensureCollectionWindow(session,job,source){
    const window=replayCollectionWindow(session,source,[this.engine.current,...this.engine.sessions]);
    if(!window&&!source.collectionWindowKey)return{window:null,reset:false};
    const signature=window?crypto.createHash('sha256').update(JSON.stringify({window,origin:source.recordedStartedAt??source.startedAt})).digest('hex'):'video';
    if(source.collectionWindowKey===signature)return{window,reset:false};
    this.save(); // Keep the linked-video identity durable before repairing it.
    if(window){
      const repaired=await this.store.repairReplay(session,{platform:source.platform,videoId:source.videoId,window},[],[]);
      if(repaired.changed){session.markers=await this.refreshMarkers(session,['auto','replay-auto']);session.analysisComputedAt=null;session.analysisDeferred=true;}
    }
    const inventory=await this.store.replayInventory(session);applyInventory(job,inventory);
    source.saved=inventory.sources.find(row=>row.platform===source.platform&&row.videoId===source.videoId)?.saved||0;
    const analysis=this.store.state(session.id).analysis;session.telemetry={...session.telemetry,chats:analysis.chats,donations:analysis.donations,participants:analysis.participants.size};
    const reset=!!(source.cursor||source.completed);if(reset){source.cursor=0;source.completed=false;}
    source.collectionWindowKey=signature;this.save();return{window,reset};
  }
  async reconcileRecords(ids) {
    let changed = false;
    for (const id of ids) {
      const session=this.session(id);
      session.markers=await this.refreshMarkers(session,['auto','replay-auto']);
      session.analysisComputedAt=null;session.analysisDeferred=true;
      const job = this.jobs.get(id); if (!job) continue;
      const inventory = await this.store.replayInventory(this.session(id));
      const previous = job.saved;
      applyInventory(job,inventory);
      const exclusions=await this.store.replayExclusions(session);
      job.hasExcludedDates=!!exclusions.entries.length&&job.sources.some(source=>source.restoreRevision!==exclusions.revision);
      for (const source of knownSources(job)) {
        const retained = inventory.sources.find(row => row.platform === source.platform && row.videoId === source.videoId)?.saved || 0;
        source.saved = retained;
      }
      if (previous > job.saved && job.sources.length) { job.status = job.saved ? "partial" : "purged"; job.error = ""; this.syncMetadata(this.session(id),job); }
      changed = true;
    }
    if (changed) this.save();
  }
  get nextAt() {
    if (this.closed || this.active || this.unreadable) return null;
    let earliest = Infinity;
    if(this.engine.sessions.some(session=>session.replaySchedule))earliest=Math.min(earliest,this.scheduleRetryAt||Date.now());
    for (const job of this.jobs.values()) {
      if (job.status === "waiting" || job.status === "analysis-queued") earliest = Math.min(earliest, job.nextAt);
    }
    return Number.isFinite(earliest) ? earliest : null;
  }
  prepareAfterStop(session) {
    if(session.replaySchedule){
      if(session.replaySchedule.collect&&!discoverySources(session).length){
        if(!session.replaySchedule.analyze){delete session.replaySchedule;return;}
        session.replaySchedule.collect=false;session.replaySchedule.nextAt=Date.now();
      }
      return session.replaySchedule;
    }
    const youtubeOnly = session.sources?.length
      ? session.sources.every(source => source.platform === "youtube")
      : session.youtubeLiveCaptured === true;
    const collect = session.chatCaptureMode === "replay" && !youtubeOnly && discoverySources(session).length>0;
    if (!collect && !session.replayAutoAnalyze) return;
    session.replaySchedule={analyze:session.replayAutoAnalyze===true,collect,nextAt:Date.now()+(collect?30000:0)};
    if(collect)session.replay={origin:'vod-replay',status:'waiting',coverage:'available-replay-only'};
    return session.replaySchedule;
  }
  afterStop(session) {
    const schedule=this.prepareAfterStop(session);if(!schedule)return;
    const job = this.jobs.get(session.id) || { sessionId: session.id, sources: [], received: 0, saved: 0, attempts: 0 };
    job.analyze = schedule.analyze;
    job.status = schedule.collect ? "waiting" : "analysis-queued";
    job.nextAt = schedule.nextAt;
    this.jobs.set(session.id, job);
    try{this.save();this.scheduleError='';}catch(error){this.scheduleRetryAt=Date.now()+5000;throw error;}
  }
  tick(now = Date.now()) {
    if (this.closed || this.active || this.unreadable) return;
    const pending=this.engine.sessions.find(session=>session.replaySchedule);
    if(pending&&now>=(this.scheduleRetryAt||0)){try{this.afterStop(pending);}catch{this.scheduleError='다시보기 예약 저장을 다시 시도합니다.';this.notify();}return;}
    const job = [...this.jobs.values()].find(job => (job.status === "waiting" || job.status === "analysis-queued") && job.nextAt <= now);
    if (!job) return;
    const task = job.status === "analysis-queued" ? this.analyze(job.sessionId) : this.start(job.sessionId);
    const owned = this.active?.id === job.sessionId;
    void task.catch(error => {
      // Validation can fail before the worker takes ownership (e.g. a removed recording).
      if (!owned && (job.status === "waiting" || job.status === "analysis-queued")) {
        job.status = "failed";
        job.error = error.message;
        try { this.save(); }
        catch (saveError) { job.error += " · " + saveError.message; this.notify(); }
      }
    });
  }
  async discover(id){
    const session=this.session(id);if(!session.endedAt)throw Error("방송이 종료된 뒤 다시보기를 조회하세요.");
    if(!discoverySources(session).length)throw Error(noDiscoverySource);
    const warnings=[],sources=await this.providers.discover(session,new AbortController().signal,message=>warnings.push(message));
    return{sources:sources.filter(source=>source.platform!=="youtube").map(source=>linkedReplaySource(session,source)),warnings};
  }
  async start(id,{sources,analyze,requestsPerSecond,restoreDeleted=false}={}, {onAccepted=()=>{}}={}){
    const session=this.session(id);if(!session.endedAt)throw Error("방송 종료 후 채팅을 가져올 수 있습니다.");
    if(this.active)throw Error("다른 다시보기 작업이 진행 중입니다.");
    if(requestsPerSecond===undefined)requestsPerSecond=this.jobs.get(id)?.requestsPerSecond??2;
    if(!Number.isFinite(requestsPerSecond)||requestsPerSecond<0.1||requestsPerSecond>10)throw Error("수집 속도는 초당 0.1~10회로 선택하세요.");
    const job=structuredClone(this.jobs.get(id)||{sessionId:id,sources:[],received:0,saved:0,attempts:0,analyze:false});
    if(!sources&&!job.sources.length&&session.sources?.length&&session.sources.every(source=>source.platform==="youtube"))throw Error("YouTube는 종료 후 전체 채팅 조회 API를 제공하지 않습니다. 저장된 실시간 원본을 분석하세요.");
    if (sources) {
      if (!Array.isArray(sources) || !sources.length || sources.length > 100) throw Error("다시보기 영상을 추가하세요.");
      const previous = new Map(knownSources(job).map(source => [sourceKey(source), source]));
      const selected = new Map();
      for (const row of sources) {
        const video = videoReference(typeof row === "string" ? row : row?.url);
        if (video.platform === "youtube") throw Error("YouTube 다시보기 채팅 수집은 지원하지 않습니다. 방송 중 실시간 저장을 이용하세요.");
        const key = video.platform + ":" + video.videoId;
        const saved = previous.get(key);
        const metadata=typeof row==='object'&&row?row:{};
        const collectionScope=metadata.collectionScope??saved?.collectionScope,recordingKey=metadata.recordingKey??saved?.recordingKey,match=metadata.match??saved?.match,selectionOrigin=metadata.selectionOrigin??saved?.selectionOrigin;
        if(collectionScope!=null&&!['recording','video'].includes(collectionScope))throw Error('다시보기 수집 범위를 확인하세요.');
        if(recordingKey!=null&&typeof recordingKey!=='string'||match!=null&&!['live-id','stream-id','start-time'].includes(match))throw Error('다시보기의 방송 연결을 확인하세요.');
        const startedAt = saved && row.startTimeEdited === false ? saved.startedAt
          : Number.isFinite(row.startedAt) ? row.startedAt : saved?.startedAt ?? session.startedAt;
        if (selected.has(key)) {
          if (selected.get(key).startedAt !== startedAt) throw Error("같은 영상의 시작 시각이 다릅니다. 영상을 하나만 남겨주세요.");
          continue;
        }
        selected.set(key, { cursor: 0, saved: 0, ...saved, ...video, recordedStartedAt:saved?.recordedStartedAt??saved?.startedAt??startedAt,
          startTimeEdited:row.startTimeEdited===true||saved?.startTimeEdited===true||!!(saved&&Number.isFinite(row.startedAt)&&row.startedAt!==saved.startedAt),startedAt,
          ...(collectionScope?{collectionScope}:{}),...(recordingKey?{recordingKey}:{}),...(match?{match}:{}),...(selectionOrigin?{selectionOrigin}:{}) });
      }
      job.sources = [...selected.values()];
    }
    if(job.sources.some(source=>source.platform==="youtube"))throw Error("YouTube 다시보기 채팅 수집은 지원하지 않습니다. 방송 중 실시간 저장을 이용하세요.");
    if(!job.sources.length&&!discoverySources(session).length)throw Error(noDiscoverySource);
    // An explicit retry also repairs legacy completions that could have skipped
    // messages after a shrinking Twitch file. Do not enqueue unsolicited work.
    for(const source of job.sources)if(source.platform==='twitch'&&source.twitchScanVersion!==TWITCH_SCAN_VERSION)source.completed=false;
    for(const source of job.sources)if(source.platform==='chzzk'&&source.chzzkValidationVersion!==CHZZK_VALIDATION_VERSION)source.completed=false;
    const controller=new AbortController();let finish;const done=new Promise(resolve=>{finish=resolve;});this.active={id,controller,done};
    this.notify();
    let inventory,exclusions;
    try {
      inventory = await this.store.replayInventory(session);
      await this.store.warm?.(session);
      exclusions=await this.store.replayExclusions(session);
      if (controller.signal.aborted) throw Error("다시보기 수집을 중지했습니다.");
      if (session.chatCaptureMode !== "replay" && (inventory.liveChats || inventory.liveDonations)) throw Error("실시간 원본이 있는 방송은 기존 기록의 분석을 사용하세요.");
    } catch (error) { this.active=null;finish();this.notify();throw error; }
    this.providers.requestsPerSecond=requestsPerSecond;job.requestsPerSecond=requestsPerSecond;
    applyInventory(job,inventory);
    for (const source of job.sources) source.saved=inventory.sources.find(row=>row.platform===source.platform&&row.videoId===source.videoId)?.saved||0;
    job.lastOperation="collection";
    if(typeof analyze==="boolean")job.analyze=analyze;this.jobs.set(id,job);job.status="discovering";job.error="";
    try{
      this.save();
      onAccepted();
      job.discoveryWarnings=[];
      if(!job.sources.length)job.sources=(await this.providers.discover(session,controller.signal,message=>job.discoveryWarnings.push(message))).filter(source=>source.platform!=="youtube").map(row=>({...linkedReplaySource(session,row),cursor:0,saved:0}));
      if(!job.sources.length){job.status=Date.now()-session.endedAt<86400000?"waiting":"failed";job.attempts++;job.nextAt=Date.now()+Math.min(3600000,60000*2**Math.min(6,job.attempts));job.error="다시보기가 아직 없거나 방송과 연결할 수 없습니다. 영상 주소를 직접 추가할 수 있습니다.";this.save();return job;}
      const excludedByZone=new Map();
      for(const entry of exclusions.entries){if(!excludedByZone.has(entry.timeZone))excludedByZone.set(entry.timeZone,new Set());excludedByZone.get(entry.timeZone).add(entry.date);}
      if(restoreDeleted===true&&exclusions.entries.length)for(const source of job.sources){source.cursor=0;source.completed=false;source.restoreRevision=exclusions.revision;}
      job.hasExcludedDates=!!exclusions.entries.length&&job.sources.some(source=>source.restoreRevision!==exclusions.revision);
      job.status="running";this.syncMetadata(session,job);this.save();
      for(const source of job.sources){if(controller.signal.aborted)throw Error('다시보기 수집을 중지했습니다.');await this.ensureSourceTiming(session,job,source);await this.ensureCollectionWindow(session,job,source);if(source.completed)continue;
        const repairEstimates=source.platform==='twitch'&&source.saved>0&&source.twitchScanVersion!==TWITCH_SCAN_VERSION;
        const work=path.join(this.root,crypto.createHash("sha256").update(id+source.platform+source.videoId).digest("hex"));fs.mkdirSync(work,{recursive:true});
        try{let restart=false,restarts=0;do{restart=false;for await(const page of this.providers.collect(source,{signal:controller.signal,work,cursor:source.cursor,onProgress:p=>{job.progress=p;this.notify();}})){
          await this.ensureSourceTiming(session,job,source);
          const collection=await this.ensureCollectionWindow(session,job,source);
          if(collection.reset){if(++restarts>2)throw Error('영상 기준 시각이 계속 변경됩니다. 확인 후 다시 가져오세요.');restart=true;break;}
          const before=this.store.state(id).analysis,beforeChats=before.chats,beforeDonations=before.donations;
          const events=[],patches=new Map();for(const message of page.messages){if(typeof message.text!=="string"||message.text.length>10000||!Number.isFinite(message.timestamp))throw Error('다시보기 메시지 형식을 확인할 수 없습니다. 같은 페이지에서 다시 시도하세요.');
            if(!ownsReplayTimestamp(collection.window,message.timestamp))continue;
            if(source.restoreRevision!==exclusions.revision&&[...excludedByZone].some(([zone,dates])=>dates.has(dayKey(message.timestamp,zone))))continue;
            const key=message.userId?participantKey(this.engine.identitySalt,message.platform,message.userId):null;
            if(key)events.push({type:"participant",...profileOf(message,key,message.timestamp)});
            const event={type:message.kind==="donation"?"donation":"chat",id:replayRecordId(message.platform,message.kind,message.id),platform:message.platform,participantKey:key,displayName:message.name||"",text:message.text,timestamp:message.timestamp,receivedAt:Date.now(),sourceMessageId:message.id,historical:true,origin:"vod-replay",sourceVideoId:source.videoId,replayOffsetMs:message.offsetMs,replayTimeBasis:message.replayTimeBasis,replayDonationText:message.replayDonationText,replayBitsEstimate:message.replayBitsEstimate,subscriber:message.subscriber??null,roles:message.roles||[],...(message.kind==="donation"?{amountMicros:message.amountMicros,currency:message.currency,donationDisplayText:message.donationDisplayText,providerType:"replay"}:{})};events.push(event);
            const aliases=(message.legacyIds||[]).map(alias=>replayRecordId(message.platform,message.kind,alias));
            if(aliases.length||repairEstimates&&message.replayBitsEstimate){const prior=patches.get(event.id);patches.set(event.id,{id:event.id,aliases:[...new Set([...(prior?.aliases||[]),...aliases])],...(repairEstimates&&message.replayBitsEstimate?{details:{replayBitsEstimate:message.replayBitsEstimate,replayDonationText:message.replayDonationText}}:{})});}
          }
          for(let first=0;first<events.length;first+=2000){const batch=events.slice(first,first+2000);try{this.store.appendBatch({...session,analysisDeferred:!job.analyze},batch);}catch(error){if(!(await this.store.flush(session)))throw error;this.store.appendBatch({...session,analysisDeferred:!job.analyze},batch);}}
          if(!(await this.store.flush(session)))throw Error(this.store.failure||"다시보기 저장 실패. 같은 위치에서 다시 시작할 수 있습니다.");
          const removals=[...new Set((page.removals||[]).flatMap(id=>[replayRecordId(source.platform,'chat',id),replayRecordId(source.platform,'donation',id)]))];
          if(patches.size||removals.length){const repaired=await this.store.repairReplay(session,{platform:source.platform,videoId:source.videoId},[...patches.values()],removals);if(repaired.changed){session.analysisComputedAt=null;session.analysisDeferred=true;}}
          const after=this.store.state(id).analysis,addedChats=after.chats-beforeChats,addedDonations=after.donations-beforeDonations,added=addedChats+addedDonations;
          job.savedChats=Math.max(0,job.savedChats+addedChats);job.savedDonations=Math.max(0,job.savedDonations+addedDonations);
          job.received+=page.messages.length;source.cursor=page.cursor;source.verification=page.verification;job.saved=Math.max(0,job.saved+added);source.saved=Math.max(0,source.saved+added);session.telemetry={...session.telemetry,chats:after.chats,donations:after.donations,participants:after.participants.size};this.syncMetadata(session,job);this.save();
          if(controller.signal.aborted)throw Error('다시보기 수집을 중지했습니다.');
        }}while(restart);if(controller.signal.aborted)throw Error('다시보기 수집을 중지했습니다.');await this.ensureSourceTiming(session,job,source);source.completed=true;if(source.platform==='twitch')source.twitchScanVersion=TWITCH_SCAN_VERSION;if(source.platform==='chzzk')source.chzzkValidationVersion=CHZZK_VALIDATION_VERSION;this.save();}finally{const resolved=fs.realpathSync(work);if(!resolved.startsWith(fs.realpathSync(this.root)+path.sep)||fs.lstatSync(work).isSymbolicLink())throw Error("허용되지 않은 임시 경로입니다.");fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
      }
      if(controller.signal.aborted)throw Error('다시보기 수집을 중지했습니다.');
      job.status="completed";this.syncMetadata(session,job);session.replay.completedAt=Date.now();job.error="";
      if(job.analyze){job.status="analyzing";this.save();await this.applyAnalysis(session);job.status="completed";}
      this.engine.revision++;this.save();return job;
    }catch(error){job.status=controller.signal.aborted?"paused":"failed";if(error.replayCode==="not-ready"&&Date.now()-session.endedAt<86400000){job.status="waiting";job.attempts++;job.nextAt=Date.now()+Math.min(3600000,60000*2**Math.min(6,job.attempts));}job.error=error.message.slice(0,1600);this.syncMetadata(session,job);this.save();return job;}
    finally{this.active=null;finish();this.store.invalidateHistory?.();this.notify();}
  }
  async applyAnalysis(session) {
    const read=async()=>{
    if(this.active?.controller.signal.aborted)throw Error('다시보기 분석을 중지했습니다.');
    const result = await this.store.rebuild(session);
    const markers=await this.refreshMarkers(session,['auto']);
    if(this.active?.controller.signal.aborted)throw Error('다시보기 분석을 중지했습니다.');
    session.markers = mergeHighlightMarkers(markers, result.markers,session.startedAt);
    session.analysisComputedAt = Date.now();
    session.analysisDeferred = false;
    this.engine.revision++;
    this.notify();
    return result;
    };return this.store.withSnapshot?this.store.withSnapshot(read):read();
  }
  async refreshMarkers(session,kinds){
    const selected=(session.markers||[]).filter(marker=>kinds.includes(marker.kind));
    if(!selected.length)return session.markers||[];
    const evidence=new MarkerEvidence(session,selected),signal=this.active?.controller.signal;
    for await(const event of this.store.events(session,false,{from:-Infinity})){
      if(signal?.aborted)throw Error('다시보기 분석을 중지했습니다.');evidence.accept(event);
    }
    if(signal?.aborted)throw Error('다시보기 분석을 중지했습니다.');
    return(session.markers||[]).flatMap(marker=>{
      if(!kinds.includes(marker.kind))return[marker];const stats=evidence.get(marker);
      if(!stats||stats.messages<15||stats.unique<5||stats.ratio<2.5)return[];
      const {samples,...counts}=stats,{sourceTimestamp,...references}=evidence.references(marker);
      return[{...marker,evidence:{...counts,...references,...(marker.kind==='auto'&&Number.isFinite(sourceTimestamp)?{sourceAt:sourceTimestamp-session.startedAt}:{})}}];
    });
  }
  async analyze(id,{onAccepted=()=>{}}={}) {
    if (this.active) throw Error("진행 중인 수집을 완료한 뒤 분석하세요.");
    const session = this.session(id);
    if (!session.endedAt) throw Error("방송 종료 후 분석하세요.");
    const { promise: done, resolve: finish } = Promise.withResolvers();
    const controller = new AbortController();
    this.active = { id, controller, done, kind: "analysis" };
    const job = this.jobs.get(id) || { sessionId: id, sources: [], received: 0, saved: 0 };
    const pendingCollection=job.status==='waiting'||['paused','failed'].includes(job.status)&&
      (job.sources.some(source=>!source.completed)||!job.sources.length&&session.replay?.origin==='vod-replay');
    this.active.preservesCollection=pendingCollection;
    if(pendingCollection)job.resumeCollectionAfterAnalysis=Object.fromEntries(
      ['status','nextAt','error','lastOperation'].filter(key=>Object.hasOwn(job,key)).map(key=>[key,job[key]]));
    job.lastOperation = "analysis";
    job.status = "analyzing";
    job.error = "";
    this.jobs.set(id, job);
    try {
      this.save();
      onAccepted();
      const result = await this.applyAnalysis(session);
      if(!restoreCollectionAfterAnalysis(job))job.status = "completed";
      this.syncMetadata(session,job);
      this.save();
      return result;
    } catch (error) {
      if(!restoreCollectionAfterAnalysis(job)&&!pendingCollection)job.status = controller.signal.aborted ? "paused" : "failed";
      job.error = error.message;
      this.syncMetadata(session,job);
      this.save();
      throw error;
    } finally {
      this.active = null;
      finish();
      this.notify();
    }
  }
  cancel(id){if(this.active?.id===id){this.active.controller.abort();if(this.active.kind==="analysis"||this.jobs.get(id)?.status==="analyzing")void this.store.cancelAnalysis?.();}const job=this.jobs.get(id);if(job?.status==="waiting"||job?.status==="analysis-queued"){job.status="paused";const session=[this.engine.current,...this.engine.sessions].find(row=>row?.id===id);if(session)this.syncMetadata(session,job);this.save();}}
  async close() {
    this.closed = true;
    const active = this.active;
    if (active) {
      this.cancel(active.id);
      await active.done;
      const job = this.jobs.get(active.id);
      if (active.kind === "analysis" && !active.preservesCollection && job?.analyze && job.status === "paused") {
        job.status = "analysis-queued";
        job.nextAt = Date.now();
        this.save();
      }
    }
    await this.tools.close?.();
  }
  async removeYoutube(sessionIds){
    const active=this.active;
    const interruptedAnalysis = active && (active.kind === "analysis" || this.jobs.get(active.id)?.status === "analyzing");
    if(active){this.cancel(active.id);await active.done;}
    if(this.loadError)throw Error("다시보기 작업 목록을 읽지 못해 YouTube 정리를 완료하지 못했습니다.");
    const sessions = new Map(this.engine.sessions.map(session => [session.id, session]));
    if (this.engine.current) sessions.set(this.engine.current.id, this.engine.current);
    for(const [id,job]of this.jobs){
      const removed=knownSources(job).filter(s=>s.platform==="youtube");
      const session = sessions.get(id);
      const otherPlatformsOnly = session?.sources?.length && session.sources.every(source => source.platform !== "youtube") && !session.youtubeLiveCaptured;
      const outsideRetention = sessionIds && !sessionIds.has(id) && session;
      if (!removed.length && (outsideRetention || job.sources?.length || otherPlatformsOnly)) {
        // The shared archive worker must be idle during cleanup. Resume unrelated work afterwards.
        if (id === active?.id && !active.preservesCollection && job.status === "paused") {
          job.status = interruptedAnalysis ? "analysis-queued" : "waiting";
          job.nextAt = Date.now();
        }
        continue;
      }
      for(const source of removed){
        const work=path.join(this.root,crypto.createHash("sha256").update(id+source.platform+source.videoId).digest("hex"));
        if(fs.existsSync(work)){
          const resolved=fs.realpathSync(work);
          if(fs.lstatSync(work).isSymbolicLink()||!resolved.startsWith(fs.realpathSync(this.root)+path.sep))throw Error("허용되지 않은 임시 경로입니다.");
          fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});
        }
      }
      const sources=(job.sources||[]).filter(s=>s.platform!=="youtube"),sourceHistory=knownSources(job).filter(s=>s.platform!=="youtube");
      if(!sources.length&&!sourceHistory.length)this.jobs.delete(id);
      else if(removed.length)this.jobs.set(id,{sessionId:id,sources,sourceHistory,status:"paused",saved:sourceHistory.reduce((sum,s)=>sum+(s.saved||0),0),received:0,attempts:0,analyze:false,error:""});
    }
    this.save();
  }
}
module.exports={ReplayManager};
