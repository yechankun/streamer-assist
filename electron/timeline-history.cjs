const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { ChatAnalysis, tokens } = require("./chat-analysis.cjs");
const { elapsedRange } = require("./elapsed-range.cjs");
const {searchText}=require('./history-search.mjs');
const CHUNK = /^\d{12}\.enc$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SESSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const formatters = new Map();
const INDEX_VERSION = 2;
const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
function dayKey(timestamp, timeZone = LOCAL_ZONE) {
  if (!Number.isFinite(timestamp)) throw new Error("기록 시각을 확인하세요.");
  if (!formatters.has(timeZone)) formatters.set(timeZone, new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }));
  if (timeZone === LOCAL_ZONE) {
    const date = new Date(timestamp);
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2,"0") + "-" + String(date.getDate()).padStart(2,"0");
  }
  const parts = Object.fromEntries(formatters.get(timeZone).formatToParts(timestamp).map(p => [p.type, p.value]));
  return parts.year + "-" + parts.month + "-" + parts.day;
}
function datesOf(value) {
  if (!Array.isArray(value) || value.length > 100000 || value.some(d => typeof d !== "string" || !DATE.test(d) || new Date(d + "T00:00:00Z").toISOString().slice(0, 10) !== d))
    throw new Error("선택한 날짜를 확인하세요.");
  return [...new Set(value)].sort();
}
function chunkVersion(file) {
  const fd = fs.openSync(file, "r");
  const header = Buffer.alloc(32);
  try { fs.readSync(fd, header, 0, header.length, 0); }
  finally { fs.closeSync(fd); }
  // SAT3 includes a random nonce and an authentication tag for the entire chunk.
  if (header.subarray(0, 4).toString() === "SAT3") return header.toString("hex");
  return require("node:crypto").createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
const historyMethods = {
  chunkVersion,
  matchesText(event, needle) {
    const search = needle.normalize("NFC");
    return !search || [event.text || "", event.displayName || ""].some(value =>
      value.normalize("NFC").toLocaleLowerCase().includes(search));
  },
  atomic(file, value) {
    fs.writeFileSync(file + ".tmp", this.encode(value),{flush:true});
    fs.renameSync(file + ".tmp", file);
  },
  safeFolder(id) {
    const folder = this.folder(id), root = fs.realpathSync(this.directory);
    if (!fs.existsSync(folder)) return null;
    const stat = fs.lstatSync(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("허용되지 않은 기록 경로입니다.");
    const resolved = fs.realpathSync(folder);
    if (!resolved.startsWith(root + path.sep)) throw new Error("허용되지 않은 기록 경로입니다.");
    return resolved;
  },
  dayOf(event) {
    const timestamp = event.timestamp ?? event.observedAt;
    if (this.timeZone !== LOCAL_ZONE) return dayKey(timestamp, this.timeZone);
    if (this.dayCache && timestamp >= this.dayCache.from && timestamp < this.dayCache.to) return this.dayCache.date;
    const day = new Date(timestamp);
    day.setHours(0,0,0,0);
    const from = day.getTime(), date = dayKey(timestamp, this.timeZone);
    day.setDate(day.getDate()+1);
    day.setHours(0,0,0,0);
    this.dayCache = { from, to: day.getTime(), date };
    return date;
  },
  describe(file, batch, bytes, contentVersion) {
    const days = new Map();
    let min = Infinity, max = -Infinity, maxSeq = 0,roundMax=-Infinity;
    for (const event of batch.events) {
      const timestamp = event.timestamp ?? event.observedAt;
      min = Math.min(min, timestamp); max = Math.max(max, timestamp); maxSeq = Math.max(maxSeq, event.seq || 0);
      if(Number.isFinite(event.raffleReceipt?.time))roundMax=Math.max(roundMax,event.raffleReceipt.time);
      const date = this.dayOf(event), day = days.get(date) || { date, chats: 0, donations: 0, events: 0 };
      day.events++; if (event.type === "chat") day.chats++; if (event.type === "donation") day.donations++;
      days.set(date, day);
    }
    return { file, bytes, min, max, maxSeq, days: [...days.values()], contentVersion,...(Number.isFinite(roundMax)?{roundMax}:{}) };
  },
  index(session) {
    if (this.deleting?.has(session.id)) throw new Error("선택한 기록을 정리 중입니다.");
    if (this.indexes.has(session.id)) return this.indexes.get(session.id);
    this.recoverDeletion(session.id);
    const folder = this.safeFolder(session.id);
    const index = { version: INDEX_VERSION, timeZone: this.timeZone, entries: [], dirty: false };
    if (!folder) return index;
    const checkpoint = path.join(folder, "index.enc");
    if (fs.existsSync(checkpoint)) {
      try {
        const saved = this.decode(checkpoint);
        if (saved.version === INDEX_VERSION && saved.timeZone === this.timeZone && Array.isArray(saved.entries)) index.entries = saved.entries.filter(e => CHUNK.test(e.file));
      } catch { /* A corrupt acceleration index is rebuilt from original encrypted files. */ }
    }
    const known = new Map(index.entries.map(e => [e.file, e]));
    const files = fs.readdirSync(folder).filter(n => CHUNK.test(n)).sort();
    index.entries = files.map(file => {
      const full = path.join(folder, file), stat = fs.lstatSync(full);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("허용되지 않은 기록 파일입니다.");
      const saved = known.get(file);
      const contentVersion = chunkVersion(full);
      if (saved && saved.bytes === stat.size && saved.contentVersion === contentVersion) return saved;
      index.dirty = true;
      return this.describe(file, this.decode(full), stat.size, contentVersion);
    });
    if (known.size !== files.length) index.dirty = true;
    if (this.indexes.size >= 64) this.indexes.delete(this.indexes.keys().next().value);
    this.indexes.set(session.id, index);
    return index;
  },
  saveIndex(session) {
    const index = this.index(session);
    if (!index.dirty) return;
    this.atomic(path.join(this.folder(session.id), "index.enc"), { version: INDEX_VERSION, timeZone: this.timeZone, entries: index.entries });
    index.dirty = false;
  },
  chunkMatches(entry, session, filters = {}) {
    if (filters.dates?.length && !entry.days.some(d => filters.dates.includes(d.date))) return false;
    if ((filters.dateFrom || filters.dateTo) && !entry.days.some(({ date }) =>
      (!filters.dateFrom || date >= filters.dateFrom) && (!filters.dateTo || date <= filters.dateTo))) return false;
    return (filters.from == null || filters.from === '' || entry.max >= session.startedAt + Number(filters.from)) &&
      (filters.to == null || filters.to === '' || entry.min <= session.startedAt + Number(filters.to));
  },
  catalog(sessions, currentId = null, selected = [], {allowPartial=false} = {}) {
    const dates = datesOf(selected), chosen = new Set(dates), days = new Map();
    const unavailableSessions = [];
    let totalBytes = 0, selectedBytes = 0, sharedBytes = 0;
    for (const session of sessions) {
      let index;
      try { index = this.index(session); this.saveIndex(session); }
      catch(error) {
        if(!allowPartial)throw error;
        unavailableSessions.push({id:session.id,title:session.title||'제목 없는 방송'});continue;
      }
      const entries = index.entries.slice();
      const pending = this.states.get(session.id)?.queue;
      if (pending?.length) entries.push(this.describe("", { events: pending }, 0));
      for (const entry of entries) {
        totalBytes += entry.bytes;
        const matching = entry.days.filter(d => chosen.has(d.date));
        if (matching.length) {
          selectedBytes += entry.bytes;
          if (matching.length !== entry.days.length) sharedBytes += entry.bytes;
        }
        for (const day of entry.days) {
          const row = days.get(day.date) || { date: day.date, chats: 0, donations: 0, bytes: 0, files: [], sessions: [], protected: false };
          row.chats += day.chats; row.donations += day.donations; row.bytes += entry.bytes;
          row.files.push({ id: session.id + ":" + entry.file, bytes: entry.bytes });
          if (!row.sessions.includes(session.id)) row.sessions.push(session.id);
          if (session.id === currentId) row.protected = true;
          days.set(day.date, row);
        }
      }
    }
    return { days: [...days.values()].sort((a,b) => b.date.localeCompare(a.date)), totalBytes, selectedBytes, sharedBytes,
      timeZone: this.timeZone, token: this.epoch + ":" + require("node:crypto").createHash("sha256").update(JSON.stringify([...days.values()].filter(d => !dates.length || chosen.has(d.date)))).digest("hex"), selectedDates: dates,
      ...(unavailableSessions.length?{unavailableSessions}:{}) };
  },
  async queryAll(sessions, filters = {}, {signal} = {}) {
    signal?.throwIfAborted();
    const dates = datesOf(filters.dates || []), selected = new Set(dates);
    const { from, to } = elapsedRange(filters, "기록 조회 범위를 확인하세요.");
    const page = Math.max(0, Math.floor(Number(filters.page) || 0));
    const limit = Math.max(1, Math.min(100, Math.floor(Number(filters.limit) || 30)));
    if (page > 10000) throw new Error("기록 조회 범위를 확인하세요.");
    const before = filters.before ?? null;
    if (before !== null && (typeof before !== "object" || !Number.isFinite(before.timestamp) ||
      !Number.isSafeInteger(before.seq) || before.seq < 1 || typeof before.sessionId !== "string" || !SESSION_ID.test(before.sessionId) || page !== 0))
      throw new Error("기록 조회 위치를 확인하세요.");
    const updates=filters.updates;
    if(updates!=null && (typeof updates!=="object" || Array.isArray(updates) || !Number.isSafeInteger(updates.after) || updates.after<0 ||
      (updates.through!=null && (!Number.isSafeInteger(updates.through) || updates.through<updates.after)) || page!==0))throw Error("기록 갱신 범위를 확인하세요.");
    const track=updates?.sessionId ?? filters.trackSessionId;
    if(track!=null && (typeof track!=="string" || !SESSION_ID.test(track) || !sessions.some(session=>session.id===track) ||
      (filters.trackSessionId!=null && filters.trackSessionId!==track) || (updates && before && before.sessionId!==track)))throw Error("갱신할 방송 기록을 확인하세요.");
    if(updates && !track)throw Error("갱신할 방송 기록을 확인하세요.");
    const needed = (page + 1) * limit + 1;
    const chunks = [];
    const unavailable = new Map();
    const failed = (session,error) => {
      signal?.throwIfAborted();
      // Incremental readers must not advance past an unreadable sequence.
      if(updates)throw error;
      unavailable.set(session.id,{id:session.id,title:session.title||'제목 없는 방송'});
      if(session.id===track)watermark=undefined;
    };
    let watermark;
    for (const session of sessions) {
      signal?.throwIfAborted();
      if(updates && session.id!==track)continue;
      let index;
      try { index = this.index(session); } catch(error) { failed(session,error);continue; }
      const pending=[...(this.states.get(session.id)?.queue || [])];
      if(session.id===track)watermark={sessionId:track,seq:index.entries.reduce((seq,entry)=>Math.max(seq,entry.maxSeq),pending.reduce((seq,event)=>Math.max(seq,event.seq),0))};
      for (const original of index.entries) {
        const entry={...original};
        if(updates && entry.maxSeq<=updates.after)continue;
        if (dates.length && !entry.days.some(d => selected.has(d.date))) continue;
        if (!this.chunkMatches(entry,session,filters)) continue;
        if (filters.kind === "chat" && !entry.days.some(d => d.chats)) continue;
        if (filters.kind === "donation" && !entry.days.some(d => d.donations)) continue;
        chunks.push({ session, entry });
      }
      if (pending?.length) chunks.push({ session, pending: [...pending], entry: this.describe("", { events: pending }, 0) });
    }
    if(updates){
      if(updates.after>watermark.seq || updates.through!=null&&updates.through>watermark.seq)throw Error("기록이 변경되었습니다. 다시 조회하세요.");
      if(updates.through!=null)watermark.seq=updates.through;
    }
    chunks.sort((a,b) => b.entry.max - a.entry.max);
    let result = [];
    const needle = searchText(filters.text).toLocaleLowerCase();
    const keyword = String(filters.keyword || "").normalize("NFKC").toLowerCase();
    const compare = (a,b) => b.timestamp - a.timestamp || b.sessionId.localeCompare(a.sessionId) || b.seq - a.seq;
    for (const chunk of chunks) {
      if (before && chunk.entry.min > before.timestamp) continue;
      if (result.length >= needed && chunk.entry.max < result.at(-1).timestamp) break;
      await new Promise(resolve => setImmediate(resolve));
      signal?.throwIfAborted();
      let events;
      try { events = chunk.pending || this.decode(path.join(this.folder(chunk.session.id), chunk.entry.file)).events; }
      catch(error) { failed(chunk.session,error);continue; }
      for (const event of events) {
        if (event.seq > chunk.entry.maxSeq || (chunk.session.id===track && watermark && event.seq>watermark.seq) || (updates && event.seq<=updates.after)) continue;
        if (!["chat","donation"].includes(event.type) ||
          (dates.length && !selected.has(this.dayOf(event))) ||
          event.timestamp < chunk.session.startedAt + from || event.timestamp > chunk.session.startedAt + to ||
          (filters.kind && filters.kind !== "all" && event.type !== filters.kind) ||
          (filters.platform && event.platform !== filters.platform) ||
          (filters.participantKey && event.participantKey !== filters.participantKey) ||
          !this.matchesText(event, needle) ||
          (keyword && (event.type !== "chat" || !tokens(event.text || "").includes(keyword)))) continue;
        const row = { ...event, at: event.timestamp - chunk.session.startedAt, sessionId: chunk.session.id, sessionTitle: chunk.session.title, date: this.dayOf(event) };
        if (before && compare(row, before) <= 0) continue;
        result.push(row);
      }
      result.sort(compare);
      if (result.length > needed) result.length = needed;
    }
    const events = result.slice(page * limit, (page + 1) * limit), last = events.at(-1);
    return { events, page, limit, hasMore: result.length > (page + 1) * limit, ...(watermark?{watermark}:{}),
      ...(unavailable.size?{unavailableSessions:[...unavailable.values()]}:{}),
      nextCursor: last ? { timestamp: last.timestamp, sessionId: last.sessionId, seq: last.seq } : null };
  },
  deletionBatch(batch, plan) {
    if(plan.retime)return this.retimeBatch(batch,plan);
    if(plan.replayRepair)return this.repairReplayBatch(batch,plan);
    const chosen = new Set(plan.dates || []);
    const remaining = batch.events.flatMap(e => {
      if (!plan.platform) return chosen.has(dayKey(e.timestamp ?? e.observedAt, plan.timeZone || this.timeZone)) ? [] : [e];
      if (e.platform === plan.platform) { plan.onAffected?.(); return []; }
      if (e.type === "viewers") {
        const sources = (e.sources || []).filter(s => s.platform !== plan.platform);
        if (sources.length !== (e.sources || []).length) plan.onAffected?.();
        return sources.length ? [{ ...e, sources }] : [];
      }
      return [e];
    });
    const events = [];
    for (const event of remaining) {
      if (event.type === "participant") plan.retained.add(event.key);
      if (event.participantKey && !plan.retained.has(event.participantKey)) {
        const profile = plan.profiles.get(event.participantKey);
        if (profile) {
          events.push({ ...profile, type: "participant", seq: event.seq, displayName: event.displayName, subscriber: event.subscriber, roles: event.roles,
            badges:plan.platform?profile.badges:(Array.isArray(event.badges)?event.badges:[]),observedAt: event.timestamp });
          plan.retained.add(event.participantKey);
        }
      }
      events.push(event);
    }
    return { ...batch, events };
  },
  deletionPlan(saved) {
    return { ...saved, profiles: new Map(saved.profiles || []), retained: new Set() };
  },
  compactChunk(folder, file, plan) {
    const full = path.join(folder, file);
    if (fs.lstatSync(full).isSymbolicLink()) throw new Error("허용되지 않은 기록 파일입니다.");
    const batch = this.decode(full), next = this.deletionBatch(batch, plan);
    if (!next.events.length) fs.unlinkSync(full);
    else if (JSON.stringify(next.events) !== JSON.stringify(batch.events)) this.atomic(full, next);
  },
  readReplayExclusions(folder) {
    if (!folder) return {revision:null,entries:[]};
    const file=path.join(folder,"replay-exclusions.enc");
    if(!fs.existsSync(file))return {revision:null,entries:[]};
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink())throw Error("허용되지 않은 기록 파일입니다.");
    const saved=this.decode(file);
    if(typeof saved.revision!=="string"||!Array.isArray(saved.entries))throw Error("삭제 날짜 기록을 확인하세요.");
    for(const entry of saved.entries){datesOf([entry.date]);dayKey(0,entry.timeZone);}
    return saved;
  },
  replayExclusions(session) {
    this.recoverDeletion(session.id);
    return this.readReplayExclusions(this.safeFolder(session.id));
  },
  finishDeletion(id, folder, startedAt) {
    this.states.delete(id);
    for(const suffix of ['', '-wal', '-shm']) {
      const file=path.join(folder,'name-history.sqlite'+suffix);
      if(fs.existsSync(file)){if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('허용되지 않은 기록 파일입니다.');fs.unlinkSync(file);}
    }
    const analysis = new ChatAnalysis({}, {file:path.join(folder,'name-history.sqlite'),through:0});
    try {
    let seq = 0, chunk = 0;
    const entries = [];
    for (const file of fs.readdirSync(folder).filter(n => CHUNK.test(n)).sort()) {
      const full = path.join(folder,file), batch = this.decode(full);
      let resequenced = false;
      for (const event of batch.events) {
        seq = Math.max(seq + 1, event.seq || 0);
        if (seq !== event.seq) { event.seq = seq; resequenced = true; }
        analysis.accept(event, startedAt);
      }
      if (resequenced) this.atomic(full, batch);
      chunk = Math.max(chunk, Number(file.slice(0,12)));
      entries.push(this.describe(file,batch,fs.statSync(full).size,chunkVersion(full)));
    }
    this.atomic(path.join(folder,"summary.enc"), { seq, chunk, analysisStartedAt:startedAt, analysis: analysis.persisted() });
    this.atomic(path.join(folder,"index.enc"), { version: INDEX_VERSION, timeZone: this.timeZone, entries });
    // On recovery the same intent also invalidates pre-deletion SQLite totals.
    this.closeParticipantIndex?.(id);
    for (const name of ["participants.sqlite", "analysis-participants.sqlite"]) {
      for (const suffix of ["", "-wal", "-shm"]) {
        const file = path.join(folder, name + suffix);
        if (fs.existsSync(file)) {
          if (fs.lstatSync(file).isSymbolicLink()) throw new Error("허용되지 않은 기록 파일입니다.");
          fs.unlinkSync(file);
        }
      }
    }
    const intent=this.decode(path.join(folder,"deletion.enc"));
    if(intent.retime)this.commitReplayTiming(folder,intent.retime);
    if(intent.dates?.length){
      const previous=this.readReplayExclusions(folder),entries=new Map(previous.entries.map(entry=>[entry.timeZone+":"+entry.date,entry]));
      for(const date of intent.dates){const entry={date,timeZone:intent.timeZone||this.timeZone};entries.set(entry.timeZone+":"+date,entry);}
      // Keep the deletion intent until this barrier is durable as well. A replay
      // page can overlap a deleted day even when its cursor was already saved.
      this.atomic(path.join(folder,"replay-exclusions.enc"),{revision:intent.exclusionRevision||createHash("sha256").update(JSON.stringify(intent)).digest("hex"),entries:[...entries.values()]});
    }
    fs.unlinkSync(path.join(folder,"deletion.enc"));
    this.states.delete(id); this.indexes.delete(id); this.revision++;
    const telemetry = { chats: analysis.chats, donations: analysis.donations, participants: analysis.participants.size, viewerSamples: analysis.viewers.length };
    this.recovered.set(id,telemetry);
    return telemetry;
    } finally { analysis.close(); }
  },
  recoverDeletion(id) {
    if (this.deleting?.has(id)) return;
    const folder = this.safeFolder(id);
    if (!folder || !fs.existsSync(path.join(folder,"deletion.enc"))) return;
    const saved = this.decode(path.join(folder,"deletion.enc")), plan = this.deletionPlan(saved);
    // The encrypted intent stays until compaction and the rebuilt checkpoint are both durable.
    for (const file of fs.readdirSync(folder).filter(n => CHUNK.test(n)).sort()) this.compactChunk(folder,file,plan);
    for (const file of fs.readdirSync(folder).filter(n => /^\d{12}\.enc\.tmp$/.test(n))) this.compactChunk(folder,file,plan);
    this.finishDeletion(id,folder,saved.startedAt);
  },
  deletePlatform(sessions, platform, options) { return this.archiveGate.write(() => this.deletePlatformNow(sessions, platform, options)); },
  async deletePlatformNow(sessions, platform, { onAffected, includeOrphans = true } = {}) {
    if (platform !== "youtube") throw new Error("지원하지 않는 플랫폼 정리입니다.");
    const known = new Map(sessions.map(s => [s.id, s]));
    // Include orphaned folders left by a crash or a previous metadata recovery.
    for (const id of (includeOrphans ? fs.readdirSync(this.directory).filter(n => SESSION_ID.test(n)) : []))
      if (!known.has(id)) known.set(id, { id, startedAt: 0 });
    const updated = [];
    this.deleting ||= new Set();
    for (const session of known.values()) {
      const folder = this.safeFolder(session.id);
      if (!folder) continue;
      this.recoverDeletion(session.id);
      const state = this.state(session.id);
      if (state.queue.length && !this.flush(session)) throw new Error("기록 저장을 복구한 뒤 다시 시도하세요.");
      const profiles = [...state.analysis.participants].filter(([,p]) => p.platform !== platform);
      const saved = { platform, startedAt: session.startedAt, profiles };
      this.atomic(path.join(folder, "deletion.enc"), saved);
      this.deleting.add(session.id);
      try {
        const plan = this.deletionPlan(saved);
        let removed = false;
        plan.onAffected = () => { if (!removed) { onAffected?.(session.id); removed = true; } };
        for (const file of fs.readdirSync(folder).filter(n => CHUNK.test(n)).sort()) {
          await new Promise(resolve => setImmediate(resolve));
          this.compactChunk(folder, file, plan);
          // A crash after atomic replacement can leave an old temporary chunk.
          if (fs.existsSync(path.join(folder, file + ".tmp"))) fs.unlinkSync(path.join(folder, file + ".tmp"));
        }
        for (const file of fs.readdirSync(folder).filter(n => /^\d{12}\.enc\.tmp$/.test(n))) this.compactChunk(folder, file, plan);
        updated.push({ id: session.id, removed, telemetry: this.finishDeletion(session.id, folder, session.startedAt) });
      } finally {
        this.deleting.delete(session.id);
        this.states.delete(session.id); this.indexes.delete(session.id);
      }
    }
    return { updated };
  },
  async platformInventory(sessions, platform) {
    const result = { chats: 0, donations: 0, participants: 0, viewerSamples: 0, sessionIds: [] };
    for (const session of sessions) {
      const folder = this.safeFolder(session.id);
      if (!folder) continue;
      let found = false;
      const participants = new Set();
      for (const entry of this.index(session).entries) {
        await new Promise(resolve => setImmediate(resolve));
        for (const event of this.decode(path.join(folder, entry.file)).events) {
          if (event.platform === platform) {
            found = true;
            if (event.type === "chat") result.chats++;
            if (event.type === "donation") result.donations++;
            if (event.participantKey || event.type === "participant") participants.add(event.participantKey || event.key);
          }
          if (event.type === "viewers" && event.sources?.some(source => source.platform === platform)) { found = true; result.viewerSamples++; }
        }
      }
      result.participants += participants.size;
      if (found) result.sessionIds.push(session.id);
    }
    return result;
  },
  recoverDateDeletions() {
    const file=path.join(this.directory,'date-deletion.enc');
    if(!fs.existsSync(file))return{updated:[]};
    const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('허용되지 않은 기록 파일입니다.');
    const batch=this.decode(file),dates=datesOf(batch.dates);dayKey(0,batch.timeZone);
    if(!Array.isArray(batch.targets)||batch.targets.some(row=>!SESSION_ID.test(row.id)||!Number.isFinite(row.startedAt)))throw Error('삭제 작업 기록을 확인하세요.');
    const updated=[];
    for(const session of batch.targets){
      const folder=this.safeFolder(session.id);if(!folder)continue;
      this.recoverDeletion(session.id);
      const state=this.state(session.id),profiles=[...state.analysis.participants].map(([key,p])=>[key,{key,platform:p.platform,platformUserId:p.platformUserId}]);
      this.atomic(path.join(folder,'deletion.enc'),{dates,timeZone:batch.timeZone,startedAt:session.startedAt,profiles,exclusionRevision:batch.exclusionRevision});
      this.recoverDeletion(session.id);
      updated.push({id:session.id,dates,telemetry:this.recovered.get(session.id)});
    }
    fs.unlinkSync(file);return{updated};
  },
  deleteDates(sessions, selected, options) { return this.archiveGate.write(() => this.deleteDatesNow(sessions, selected, options)); },
  async deleteDatesNow(sessions, selected, { currentId = null, token, timeZone } = {}) {
    if(timeZone&&timeZone!==this.timeZone){
      dayKey(0,timeZone);const previous=this.timeZone;this.timeZone=timeZone;
      try{return await this.deleteDatesNow(sessions,selected,{currentId,token});}finally{this.timeZone=previous;}
    }
    this.recoverDateDeletions();
    const dates = datesOf(selected);
    if (!dates.length) throw new Error("삭제할 날짜를 선택하세요.");
    const preview = this.catalog(sessions,currentId,dates);
    if (token && token !== preview.token) throw new Error("기록이 변경되었습니다. 날짜와 용량을 다시 확인하세요.");
    if (preview.days.some(d => dates.includes(d.date) && d.protected)) throw new Error("기록 중인 방송의 날짜는 종료 후 삭제할 수 있습니다.");
    const before = preview.totalBytes, selectedDays = new Set(dates);
    const batch={dates,timeZone:this.timeZone,exclusionRevision:randomUUID(),targets:sessions.filter(session=>this.index(session).entries.some(entry=>entry.days.some(day=>selectedDays.has(day.date)))).map(({id,startedAt})=>({id,startedAt}))};
    const intentFile=path.join(this.directory,'date-deletion.enc');
    // Persist the complete selection before touching the first recording. Each
    // recording's own intent still protects an interrupted chunk rewrite.
    if(batch.targets.length)this.atomic(intentFile,batch);
    const updated = [];
    this.deleting ||= new Set();
    for (const session of sessions) {
      if (this.states.get(session.id)?.queue.length && !this.flush(session)) throw new Error("기록 저장을 완료한 후 다시 시도하세요.");
      const affectedDates = new Set();
      for (const entry of this.index(session).entries)
        for (const day of entry.days) if (selectedDays.has(day.date)) affectedDates.add(day.date);
      if (!affectedDates.size) continue;
      const state = this.state(session.id);
      const profiles = [...state.analysis.participants].map(([key,p]) => [key, {
        key, platform: p.platform, platformUserId: p.platformUserId
      }]);
      const folder = this.safeFolder(session.id);
      const saved = { dates, timeZone: this.timeZone, startedAt: session.startedAt, profiles, exclusionRevision:batch.exclusionRevision };
      this.atomic(path.join(folder,"deletion.enc"),saved);
      this.deleting.add(session.id);
      const plan = this.deletionPlan(saved);
      try {
        for (const file of fs.readdirSync(folder).filter(n => CHUNK.test(n)).sort()) {
          await new Promise(resolve => setImmediate(resolve));
          this.compactChunk(folder,file,plan);
        }
        for (const file of fs.readdirSync(folder).filter(n => /^\d{12}\.enc\.tmp$/.test(n))) this.compactChunk(folder,file,plan);
        updated.push({ id: session.id, dates: [...affectedDates], telemetry: this.finishDeletion(session.id,folder,session.startedAt) });
      } finally {
        this.deleting.delete(session.id);
        // A failed compaction must re-enter recovery, even in this same process.
        if (fs.existsSync(path.join(folder,"deletion.enc"))) {
          this.states.delete(session.id); this.indexes.delete(session.id);
        }
      }
    }
    if(batch.targets.length)fs.unlinkSync(intentFile);
    const after = this.catalog(sessions,currentId);
    return { dates, updated, freedBytes: Math.max(0,before-after.totalBytes), catalog: after };
  }
};
module.exports = { historyMethods, dayKey, datesOf };
