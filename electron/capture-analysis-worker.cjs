const {parentPort,workerData}=require("node:worker_threads"),fs=require("node:fs"),path=require("node:path");
const {TimelineStore}=require("./timeline-store.cjs"),{ChatAnalysis,ANALYSIS_VERSION}=require("./chat-analysis.cjs"),{CaptureParticipants}=require("./capture-participants.cjs"),{configure}=require("./capture-codec.cjs"),{ChatWindow}=require("./chat-window.cjs");
const {highlightChat}=require('./chat-reactions.cjs');
const key=Buffer.from(workerData.key),reader=configure(new TimelineStore(workerData.directory,{isEncryptionAvailable:()=>true,decryptString(){throw Error("이전 기록 형식은 변환 후 분석하세요.");}}),key),cache=new Map();let tail=Promise.resolve();
async function refresh(session,through=Infinity){
  let row = cache.get(session.id);
  if (!row) {
    if (cache.size >= 4) {
      const old = cache.keys().next().value;
      cache.get(old).participants.close(); cache.delete(old); reader.states.delete(old);
    }
    const folder = reader.folder(session.id);
    fs.mkdirSync(folder, { recursive: true });
    const participants = new CaptureParticipants(folder, key, "analysis-participants.sqlite");
    const db = participants.db;
    db.exec("CREATE TABLE IF NOT EXISTS event_order(seq INTEGER PRIMARY KEY,at INTEGER,file TEXT,position INTEGER); CREATE INDEX IF NOT EXISTS event_time ON event_order(at,seq)");
    const stored = participants.stats();
    const saved = stored?.analysis?.version === ANALYSIS_VERSION ? stored : null;
    const analysis = new ChatAnalysis(saved?.analysis || {});
    analysis.participants = participants;
    row = {analysis, participants, seq: saved?.seq || 0, analysisStartedAt: saved?.analysisStartedAt,
      orderSeq: Number(db.prepare("SELECT max(seq) AS seq FROM event_order").get().seq || 0),
      order: db.prepare("INSERT OR REPLACE INTO event_order VALUES(?,?,?,?)")};
    cache.set(session.id, row);
  }
  if (row.analysisStartedAt !== session.startedAt || row.seq > through) {
    row.participants.resetStats();
    row.analysis.close();
    row.analysis = new ChatAnalysis();
    row.analysis.participants = row.participants;
    row.seq = 0;
    row.analysisStartedAt = session.startedAt;
  }
  reader.indexes.delete(session.id);const index=reader.index(session);let processed=0;
  for(const entry of index.entries.filter(e=>e.maxSeq>Math.min(row.seq,row.orderSeq))){
    const batch = reader.decode(path.join(reader.folder(session.id), entry.file));
    const { seq, orderSeq } = row;
    for (const [position, event] of batch.events.entries()) {
      if (event.seq > orderSeq) {
        row.participants.begin();
        row.order.run(event.seq, event.timestamp ?? event.observedAt ?? session.startedAt, entry.file, position);
        row.orderSeq = event.seq;
      }
      if (event.seq <= seq || event.seq > through) continue;
      row.analysis.accept(event, session.startedAt);
      row.seq = event.seq;
      if (++processed % 1000 === 0) await new Promise(setImmediate);
    }
  }
  row.participants.commit(row);reader.states.set(session.id,{analysis:row.analysis,seq:row.seq,queue:[],analysisStartedAt:session.startedAt});return row;
}
async function highlights(session){const window=new ChatWindow(),markers=[],chunks=new Map();let last=-Infinity,count=0,recordingWindow=false;
  // VODs are imported separately; sorting a disk index avoids holding the day's
  // entire chat in RAM and combines platforms by occurrence time.
  for(const pointer of cache.get(session.id).participants.db.prepare("SELECT file,position FROM event_order ORDER BY at,seq").iterate()){
    let batch=chunks.get(pointer.file);if(!batch){batch=reader.decode(path.join(reader.folder(session.id),pointer.file));chunks.set(pointer.file,batch);if(chunks.size>4)chunks.delete(chunks.keys().next().value);}const event=batch.events[pointer.position];if(!highlightChat(event))continue;
    // Pre-recording VOD highlights retain signed offsets. Their lookback and
    // cooldown must not consume the first reaction of the recorded interval.
    if(!recordingWindow&&event.timestamp>=session.startedAt){window.reset();last=-Infinity;recordingWindow=true;}
    window.push(event.participantKey||event.id,event.text,event.timestamp,event.platform,event.id);
    if(event.timestamp-last>45000){const stats=window.stats(event.timestamp,false);if(stats.messages>=15&&stats.unique>=5&&stats.ratio>=2.5){const at=event.timestamp-session.startedAt;markers.push({id:require("node:crypto").randomUUID(),at,timecode:require("./engine.cjs").timecode(at,true),kind:"replay-auto",label:stats.laughs>=4?"웃음·감탄 반응 급증":"채팅 반응 급증",evidence:{...stats,ratio:+stats.ratio.toFixed(1),...window.sampleReferences(event.timestamp)}});last=event.timestamp;}}
    if(++count%1000===0)await new Promise(setImmediate);
  }return markers;}
parentPort.on("message", ({ id, action, session, filters = {} }) => {
  tail = tail.then(async () => {
    try {
      let value;
      if (action === "shutdown") {
        for (const row of cache.values()) row.participants.close();
        value = true;
      } else if (action === "filteredBasic"||action==='filteredParticipants') {
        // Read committed records outside the capture worker. Deferred recording
        // needs exact filtered counts without indexing words or reactions.
        reader.indexes.delete(session.id);
        value = action==='filteredParticipants'?await reader.participants(session,filters,{basic:true}):await reader.analyze(session, filters, { statistics: false });
      } else {
        await refresh(session, action === "exportSnapshot" && Number.isSafeInteger(filters?.seq) && filters.seq >= 0 ? filters.seq : Infinity);
        switch (action) {
          case "rebuild": value = { analysis: reader.summary(session), markers: await highlights(session) }; break;
          case "summary": value = reader.summary(session, filters); break;
          case "exportSnapshot": value = reader.exportSnapshot(session); break;
          case "analyze": value = await reader.analyze(session, filters); break;
          case "participants": value = await reader.participants(session,filters); break;
          default: throw Error("지원하지 않는 분석 요청");
        }
      }
      parentPort.postMessage({ id, value });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
});
