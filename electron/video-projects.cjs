"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { Readable } = require("node:stream");

const formats = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska" };
const maxTime = 7 * 86400000;
const maxProject = 8 * 1024 * 1024;
const mime = file => formats[path.extname(file).toLowerCase()];
const validTime = n => Number.isSafeInteger(n) && Math.abs(n) <= maxTime;
const unavailable = "영상을 찾을 수 없거나 파일이 변경됐습니다. 다시 연결해 주세요.";
const fail = message => { throw new Error(message); };

function recordingDate(name) {
  const match = /(?:^|\D)(20\d\d)[_.-]?(\d\d)[_.-]?(\d\d)[T _-]+(\d\d)[._-]?(\d\d)[._-]?(\d\d)(?!\d)/.exec(name);
  if (!match) return;
  const [, y, m, d, h, i, s] = match.map(Number);
  const date = new Date(y, m - 1, d, h, i, s);
  if (date.getMonth() === m - 1 && date.getDate() === d && date.getHours() === h && date.getMinutes() === i && date.getSeconds() === s) return date.getTime();
}

function position(session, clip, duration) {
  if (!session) return { offset: 0, origin: "file" };
  const end = session.endedAt ?? Date.now();
  for (const [origin, stamp] of [["name", recordingDate(path.basename(clip.file))], ["end", clip.modified - duration], ["creation", clip.created]]) {
    const offset = Math.round(stamp - session.startedAt);
    if (validTime(offset) && stamp < end && stamp + duration > session.startedAt) return { offset, origin };
  }
  return { offset: 0, origin: "unknown" };
}

function byteRange(value, size) {
  if (!value) return [0, size - 1];
  const m = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!m || !(m[1] || m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return start <= end && start < size ? [start, end] : null;
}

function fileInfo(file) {
  if (!path.isAbsolute(file) || !mime(file) || /^[/\\]{2}/.test(file)) fail("이 PC의 영상 파일을 선택해 주세요.");
  let stat;
  try { stat = fs.lstatSync(file); } catch { fail(unavailable); }
  if (!stat.isFile() || !stat.size) fail(unavailable);
  // Check a bounded sample instead of hashing a multi-hour recording on open.
  const hash = createHash("sha256");
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const part = Buffer.alloc(Math.min(32768, stat.size));
    const last = stat.size - part.length;
    for (const at of new Set([0, Math.floor(last / 2), last])) {
      if (fs.readSync(fd, part, 0, part.length, at) !== part.length) fail(unavailable);
      hash.update(part);
    }
  } catch { fail(unavailable); }
  finally { if (fd != null) fs.closeSync(fd); }
  return { file, sample:hash.digest("hex"), size: stat.size, modified: Math.round(stat.mtimeMs), created: Math.round(stat.birthtimeMs) };
}

class VideoProjects {
  constructor(root, storage) {
    this.directory = path.join(root, "video-projects");
    this.storage = storage;
    this.streams = new Map();
  }
  file(session) {
    const key = createHash("sha256").update(session ? "session:" + session.id : "standalone").digest("hex");
    return path.join(this.directory, key + ".enc");
  }
  // Find projects using opaque filenames. Do not decrypt every past broadcast to populate the picker.
  saved(sessions) {
    if (!fs.existsSync(this.directory) || fs.lstatSync(this.directory).isSymbolicLink()) return [];
    const names = new Set(fs.readdirSync(this.directory));
    return sessions.filter(row=>names.has(path.basename(this.file(row)))).map(row=>row?.id || "@video");
  }
  read(session) {
    const file = this.file(session);
    if (fs.existsSync(this.directory) && fs.lstatSync(this.directory).isSymbolicLink()) fail("영상 작업 폴더를 확인해 주세요.");
    if (!fs.existsSync(file)) return { clips: [], active: "", revision: 0 };
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > maxProject * 3) throw Error();
      const project = JSON.parse(this.storage.decryptString(fs.readFileSync(file)));
      if (!Array.isArray(project.clips)) throw Error();
      return project;
    } catch { fail("저장된 영상 작업을 열 수 없습니다. 기존 파일은 보존했습니다."); }
  }
  save(session, project) {
    const file = this.file(session);
    project.revision++;
    const text = JSON.stringify(project);
    if (Buffer.byteLength(text) > maxProject) fail("이 회차의 저장 공간이 가득 찼습니다. 사용하지 않는 아이디어를 지워 주세요.");
    try {
      if (!this.storage.isEncryptionAvailable()) throw Error();
      fs.mkdirSync(this.directory, {recursive:true});
      if (fs.lstatSync(this.directory).isSymbolicLink()) throw Error();
      const temp = file + "." + randomUUID() + ".tmp";
      try {
        fs.writeFileSync(temp, this.storage.encryptString(text), { flag:"wx", flush:true });
        fs.renameSync(temp, file);
      } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
    } catch { fail("영상 작업을 암호화해 저장할 수 없습니다. 저장 공간을 확인해 주세요."); }
  }
  clip(project, id) {
    return project.clips.find(c => c.id === id) || fail("영상을 다시 선택해 주세요.");
  }
  // Only files approved in the native picker can acquire a temporary media URL.
  // Paths never appear in renderer state, AI data, URLs or error text.
  async stream(request) {
    const token = /^streamer-video:\/\/clip\/([a-f0-9-]+)$/.exec(request.url)?.[1];
    const source = this.streams.get(token);
    if (!source || !["GET", "HEAD"].includes(request.method)) return new Response(null, {status:404});
    let handle;
    try {
      handle = await fs.promises.open(source.file, "r");
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== source.size || Math.round(stat.mtimeMs) !== source.modified || !this.streams.has(token)) throw Error();
      const range = request.headers.get("range"), span = byteRange(range, stat.size);
      const headers = {"Content-Type":mime(source.file), "Access-Control-Allow-Origin":"*", "Cache-Control":"no-store",
        "Accept-Ranges":"bytes", "X-Content-Type-Options":"nosniff"};
      if (!span) {
        await handle.close();
        return new Response(null, {status:416, headers:{...headers,"Content-Range":"bytes */" + stat.size}});
      }
      const [start, end] = span;
      headers["Content-Length"] = String(end - start + 1);
      if (range) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + stat.size;
      let body = null;
      if (request.method === "HEAD") await handle.close();
      else {
        const stream = handle.createReadStream({start, end, autoClose:true, signal:request.signal});
        body = Readable.toWeb(stream, {strategy:{highWaterMark:2, size:()=>1}});
      }
      return new Response(body, {status:range ? 206 : 200, headers});
    } catch { await handle?.close().catch(()=>{}); return new Response(null, {status:404}); }
  }
  forget(id) {
    for (const [key, row] of this.streams) if (row.id === id) this.streams.delete(key);
  }
  view(session, project, requested) {
    const clip = project.clips.find(c => c.id === requested) || project.clips.find(c => c.id === project.active) || project.clips[0];
    const clips = project.clips.map(c => ({id:c.id, name:path.basename(c.file), ideas:c.ideas.length}));
    if (!clip) return {clips, revision:project.revision};
    const { file, size, modified, created, sample, films, ...details } = clip;
    let token = [...this.streams].find(([,row]) => row.id === clip.id)?.[0];
    if (!token) {
      token = randomUUID();
      this.streams.set(token, {id:clip.id, file, size, modified});
    }
    const offset = clip.alignedAt != null && session ? clip.alignedAt - session.startedAt : clip.offset;
    return {clips, revision:project.revision, current:{...details, ideas:details.ideas.map(({dialogue,...idea})=>idea), offset:Math.round(offset), name:path.basename(file), url:"streamer-video://clip/" + token}};
  }
  async handle(action, payload, session, {dialog, caller, check}) {
    const id = payload.clipId;
    if (action === "video-open" || action === "video-relink") {
      const result = await dialog.showOpenDialog(caller, {title:action === "video-open" ? "방송 영상 열기" : "같은 영상 다시 연결",
        properties:action==="video-open"?["openFile","multiSelections"]:["openFile"], filters:[{name:"영상", extensions:Object.keys(formats).map(ext=>ext.slice(1))}]});
      if (result.canceled || !result.filePaths.length) return {canceled:true};
      check();
      const files = result.filePaths.map(fileInfo);
      const info = files[0];
      const project = this.read(session);
      let clip = project.clips.find(c => c.file === info.file && c.size === info.size && c.modified === info.modified && c.sample === info.sample);
      if (action === "video-relink") {
        clip = this.clip(project, id);
        if (info.size !== clip.size) fail("원본과 크기가 다른 파일입니다. 다른 영상은 새로 추가해 주세요.");
        if (clip.sample && info.sample !== clip.sample) fail("원본과 내용이 다른 파일입니다. 다른 영상은 새로 추가해 주세요.");
        Object.assign(clip, info);
        this.forget(id);
      } else if (!clip) {
        clip = {...info, id:randomUUID(), duration:0, offset:0, start:0, end:0, cursor:0, notes:[], ideas:[]};
        project.clips.push(clip);
      }
      for (const item of files.slice(1)) {
        if (!project.clips.some(c=>c.file===item.file && c.size===item.size && c.sample===item.sample && c.modified===item.modified))
          project.clips.push({...item,id:randomUUID(),duration:0,offset:0,start:0,end:0,cursor:0,notes:[],ideas:[]});
      }
      project.active = clip.id;
      this.save(session, project);
      return this.view(session, project);
    }
    const project = this.read(session);
    if (action === "video-load") return this.view(session, project, id);
    // A player that has just been removed can still flush its last playhead position.
    if (action === "video-edit" && payload.cursor != null && !project.clips.some(c=>c.id===id)) return {ignored:true};
    const clip = this.clip(project, id);
    if (action === "video-remove") {
      const choice = await dialog.showMessageBox(caller, {type:"question", buttons:["취소","작업 삭제"], defaultId:0, cancelId:0,
        message:"이 영상의 연결과 메모, 편집 아이디어"+(clip.films?.length?", 만든 영상 "+clip.films.length+"편을":"를")+" 삭제할까요?", detail:"PC의 원본 영상은 유지됩니다."});
      if (choice.response !== 1) return {canceled:true};
      check();
      if (project.revision !== this.read(session).revision) fail("작업이 변경되었습니다. 다시 확인해 주세요.");
      project.clips = project.clips.filter(c => c.id !== id);
      this.forget(id);
      if(project.montage?.cuts.some(c=>c.source===id)) {delete project.montage;delete project.montageIdea;}
      project.active = project.clips.at(-1)?.id || "";
      if (!project.active) {
        try { fs.unlinkSync(this.file(session)); } catch { fail("작업을 삭제할 수 없습니다."); }
        project.revision++;
        return this.view(session, project);
      }
    } else {
      if (action === "video-metadata") {
        if (!validTime(payload.duration) || payload.duration < 1) fail("영상 길이를 읽을 수 없습니다.");
        if (!clip.duration) {
          clip.duration = clip.end = payload.duration;
          Object.assign(clip, position(session, clip, clip.duration));
          if (session) clip.alignedAt = session.startedAt + clip.offset;
        } else if (Math.abs(clip.duration - payload.duration) > 1000) fail("연결한 영상의 길이가 다릅니다.");
      } else if (action === "video-edit") {
        const {start, end, offset, cursor} = payload;
        if (offset != null) {
          if (!validTime(offset) || !session) fail("방송 시작 위치를 확인하세요.");
          clip.alignedAt = session.startedAt + offset;
          clip.offset = offset;
          clip.origin = "manual";
        }
        if (start != null || end != null) {
          if (![start,end].every(validTime) || start < 0 || start >= end || end > clip.duration) fail("선택 구간을 확인하세요.");
          if (clip.start !== start || clip.end !== end) clip.excluded = [];
          clip.start = start; clip.end = end;
        }
        if (payload.count != null) {
          if (![4,8,12,16].includes(payload.count) || !Array.isArray(payload.excluded) || payload.excluded.length > payload.count ||
              payload.excluded.some(at => !validTime(at) || at < clip.start || at >= clip.end)) fail("장면 선택을 확인하세요.");
          clip.count = payload.count;
          clip.excluded = payload.excluded;
        }
        if (cursor != null && validTime(cursor) && cursor >= 0 && cursor <= clip.duration) clip.cursor = cursor;
      } else if (action === "video-note") {
        const text = String(payload.text || "").trim().slice(0, 1000);
        if (!text || !validTime(payload.at) || payload.at < 0 || payload.at > clip.duration) fail("메모의 위치와 내용을 확인하세요.");
        clip.notes.push({id:randomUUID(), at:payload.at, text});
        clip.notes.sort((a,b)=>a.at - b.at);
      } else if (action === "video-delete") {
        clip.notes = clip.notes.filter(n => n.id !== payload.itemId);
        clip.ideas = clip.ideas.filter(n => n.id !== payload.itemId);
      } else if (action !== "video-select") fail("지원하지 않는 영상 요청입니다.");
      if (action !== "video-metadata" && (action !== "video-edit" || payload.cursor == null)) project.active = id;
    }
    this.save(session, project);
    return this.view(session, project, action === "video-remove" ? project.active : id);
  }
}

module.exports = { VideoProjects, recordingDate, position, byteRange };
