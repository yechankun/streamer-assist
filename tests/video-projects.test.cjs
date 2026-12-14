"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {VideoProjects,recordingDate,position,byteRange} = require("../electron/video-projects.cjs");
const {editText,prepareVideo,runVideo,writeFrameFiles,exportVideoFrames} = require("../electron/video-analysis.cjs");
const {HistoryClear} = require("../electron/history-clear.cjs");
const startedAt = new Date(2026,11,14,12,0,0).getTime();
const session = {id:"session-one", title:"private title", startedAt, endedAt:startedAt+3600000};
const storage = {
  isEncryptionAvailable:()=>true,
  encryptString:s=>Buffer.from(s).reverse(),
  decryptString:b=>Buffer.from(b).reverse().toString(),
};
const original = "2026-12-14 12-01-00.mp4";
const jpeg = "/9j/AAECA//Z";
const pass = text=>text;
async function setup(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"assist-video-test-"));
  t.after(()=>fs.rmSync(root,{force:true, recursive:true}));
  const file=path.join(root,original);
  fs.writeFileSync(file,"0123456789");
  const projects=new VideoProjects(root,storage);
  const options={
    check:()=>{},
    dialog:{showOpenDialog:async()=>({filePaths:[file]}), showMessageBox:async()=>({response:1})},
  };
  const {current}=await projects.handle("video-open",{},session,options);
  const clipId=current.id;
  const edit=(action,payload={})=>projects.handle("video-"+action,{clipId,...payload},session,options);
  await edit("metadata",{duration:30000});
  const payload={clipId,start:5000,end:18000,offset:60000,prompt:"제안",frames:[{at:6000,data:jpeg},{at:9800,data:jpeg}]};
  return {projects,root,file,options,edit,clipId,payload,url:current.url};
}

test("recording names and file timestamps are only used when they overlap the broadcast",()=>{
  assert.equal(recordingDate(original),startedAt+60000);
  assert.equal(recordingDate("2026-02-31 12-00-00.mp4"),undefined);
  assert.deepEqual(position(session,{file:original},20000),{offset:60000,origin:"name"});
  assert.deepEqual(position(session,{file:"trim.webm",modified:startedAt+10000},30000),{offset:-20000,origin:"end"});
  assert.equal(position(session,{file:"trim.webm",modified:0,created:0},30000).origin,"unknown");
  assert.equal(position(null,{file:original},5000).origin,"file");
});

test("media seek uses restricted range requests and opaque revocable URLs",async t=>{
  const {projects,url,edit,file}=await setup(t);
  assert.deepEqual(byteRange("bytes=-5",10),[5,9]);
  assert.deepEqual(byteRange("bytes=4-20",10),[4,9]);
  assert.equal(byteRange("bytes=10-",10),null);
  const get=(range,method="GET")=>projects.stream(new Request(url,{method,headers:{range}}));
  const response=await get("bytes=1-4");
  assert.equal(response.status,206);
  assert.equal(response.headers.get("content-range"),"bytes 1-4/10");
  assert.equal(await response.text(),"1234");
  assert.equal((await get("bytes=1-4","HEAD")).body,null);
  assert.equal((await get("bytes=8-2")).status,416);
  assert.equal((await projects.stream(new Request(url+"extra"))).status,404);
  await edit("remove");
  assert.equal((await get("bytes=0-")).status,404);
  assert.deepEqual(projects.saved([session,null]),[]);
  assert.equal(fs.readFileSync(file,"utf8"),"0123456789");
});

test("relink verifies matching content even for equal-length files and preserves notes",async t=>{
  const {projects,root,edit,options,file,url}=await setup(t);
  await edit("note",{at:7000,text:"메모"});
  const target=path.join(root,"moved.mp4");
  fs.writeFileSync(target,"1234567890");
  options.dialog.showOpenDialog=async()=>({filePaths:[target]});
  await assert.rejects(edit("relink"),/내용이 다른/);
  fs.copyFileSync(file,target);
  const {current}=await edit("relink");
  assert.equal(current.notes[0].at,7000);
  assert.notEqual(current.url,url);
  assert.equal((await projects.stream(new Request(url))).status,404);
  assert.equal(current.sample,undefined);
  assert.equal(current.file,undefined);
  assert.ok(!JSON.stringify(current).includes(root));
});

test("encrypted project state restores per broadcast, including manual offsets and follow-ups",async t=>{
  const {projects,root,edit,clipId,payload}=await setup(t);
  await edit("edit",{start:5000,end:18000,offset:-5000,cursor:8600});
  await edit("note",{at:8700,text:"do not send"});
  const args={...payload,offset:-5000};
  const {video}=prepareVideo(projects,session,args,pass);
  assert.ok(!JSON.stringify(video.prompt).includes("do not send"));
  video.complete({id:"one",model:"test",finishedAt:new Date().toISOString()},"첫 제안");
  const second=prepareVideo(projects,session,{...args,parentId:"one"},pass);
  assert.equal(JSON.parse(second.video.prompt.user).previous,"첫 제안");
  second.video.complete({id:"two",model:"test"},"답변");
  const other=new VideoProjects(root,storage);
  assert.equal(other.read(null).clips.length,0);
  assert.equal(other.read({...session,id:"session-two"}).clips.length,0);
  const {current}=other.view({...session,startedAt:startedAt+1000},other.read(session));
  assert.equal(current.id,clipId);
  assert.equal(current.cursor,8600);
  assert.equal(current.offset,-6000);
  assert.equal(current.start,5000);
  assert.equal(current.ideas[0].parentId,"one");
  assert.equal(current.ideas.length,2);
  assert.deepEqual(other.saved([session, null, {id:"session-two"}]),[session.id]);
  assert.equal(editText(current,"one"),"첫 제안");
  const plan=editText(current);
  assert.ok(plan.indexOf("첫 제안") < plan.indexOf("do not send"));
  assert.ok(plan.includes("[00:00:08]") && !plan.includes(original));
  const persisted=fs.readFileSync(other.file(session));
  assert.ok(!persisted.includes("do not send"));
  assert.ok(!storage.decryptString(persisted).includes(jpeg));
  await edit("delete",{itemId:"one"});
  assert.throws(()=>second.video.check(),/작업이 변경/);
  await assert.rejects(edit("edit",{start:18000,end:5000}),/선택 구간/);
});

test("only valid ordered scene data, question and accepted prior answer enter AI requests",async t=>{
  const {projects,payload,root}=await setup(t);
  const prep=patch=>prepareVideo(projects,session,{...payload,...patch},pass);
  const {video}=prep({});
  assert.deepEqual(JSON.parse(video.prompt.user).orderedFrames,["00:00:06","00:00:09"]);
  for (const secret of [original,root,session.id,session.title]) assert.ok(!JSON.stringify(video.prompt).includes(secret));
  for (const frames of [[],payload.frames.slice().reverse(),Array(17).fill(payload.frames[0]),[{at:18000,data:jpeg}],
    [{at:6000,data:"https://example.com"}],[{at:6000,data:"/9j/AAAA"}],[{at:6000,data:"/9j/"+"A".repeat(1800000)}]]) {
    assert.throws(()=>prep({frames}));
  }
  for(const patch of [{offset:0},{start:-1},{end:40000},{prompt:" "},{parentId:"unknown"}]) assert.throws(()=>prep(patch));
  assert.throws(()=>writeFrameFiles(root,video.images,[]),/첨부/);
  writeFrameFiles(root,video.images,["--image","frame-0.jpg","--image","frame-1.jpg"]);
  assert.equal(fs.readFileSync(path.join(root,"frame-1.jpg")).toString("base64"),jpeg);
});

test("canceled consent, unavailable image input or a changed target never starts analysis",async t=>{
  const {projects,payload,options}=await setup(t);
  let model="test", imageInput, started=0;
  const service={
    currentJob:()=>null, redact:pass, startAnalysis(){started++;},
    analysisSelection:()=>({provider:{name:"Test"},config:{mode:"api",model}}),
    adapterBinding:()=>({adapter:{api:{imageInput},provider:{id:"test"}}}),
  };
  const run=()=>runVideo({...options,projects,payload,session,service});
  await assert.rejects(run(),/업데이트/);
  imageInput="jpeg-v1";
  options.dialog.showMessageBox=async()=>({response:0});
  assert.deepEqual(await run(),{canceled:true});
  options.dialog.showMessageBox=async()=>{model="changed";return {response:1};};
  await assert.rejects(run(),/AI 연결이 변경/);
  assert.equal(started,0);
});

test("local hand-off exports exactly the approved frames and a file-free request",async t=>{
  const {projects,root,payload,options}=await setup(t);
  const run=()=>exportVideoFrames({...options,projects,payload,session});
  options.dialog.showOpenDialog=async()=>({canceled:true});
  assert.equal((await run()).canceled,true);
  options.dialog.showOpenDialog=async()=>({filePaths:[root]});
  assert.equal((await run()).saved,true);
  const dir=path.join(root,fs.readdirSync(root).find(n=>n.startsWith("Streamer-Assist-")));
  assert.equal(fs.readdirSync(dir).length,3);
  const text=fs.readFileSync(path.join(dir,"편집 요청.txt"),"utf8");
  assert.ok(text.includes("00:00:06") && !text.includes(original) && !text.includes(session.title));
});

test("failed saves and transactional clear preserve original videos and unrelated files",async t=>{
  const {root,projects,edit,file}=await setup(t);
  projects.storage={...storage,isEncryptionAvailable:()=>false};
  await assert.rejects(edit("note",{at:0,text:"unsaved"}),/암호화/);
  assert.equal(projects.read(session).clips[0].notes.length,0);
  const clear=new HistoryClear(root,storage,{load:()=>({})});
  assert.deepEqual(clear.collect(),["video-projects"]);
  await assert.rejects(clear.execute(async()=>{throw Error("rollback");}),/rollback/);
  assert.equal(projects.read(session).clips.length,1);
  await clear.execute(async()=>{});
  assert.equal(projects.read(session).clips.length,0);
  assert.ok(fs.existsSync(file));
});
