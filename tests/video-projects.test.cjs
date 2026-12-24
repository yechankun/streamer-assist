"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {VideoProjects,notesText,recordingDate,position,byteRange} = require("../electron/video-projects.cjs");
const {HistoryClear} = require("../electron/history-clear.cjs");
const startedAt = new Date(2026,11,14,12,0,0).getTime();
const session = {id:"session-one", title:"private title", startedAt, endedAt:startedAt+3600000};
const storage = {
  isEncryptionAvailable:()=>true,
  encryptString:s=>Buffer.from(s).reverse(),
  decryptString:b=>Buffer.from(b).reverse().toString(),
};
const original = "2026-12-14 12-01-00.mp4";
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
  return {projects,root,file,options,edit,clipId,url:current.url};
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

test("encrypted project state restores per broadcast, and ideas from earlier versions stay readable",async t=>{
  const {projects,root,edit,clipId}=await setup(t);
  await edit("edit",{offset:-5000,cursor:8600});
  await edit("note",{at:8700,text:"색 전환"});
  // What earlier versions saved beside the notes, including a chosen range and an edit plan.
  const older=projects.read(session);
  Object.assign(older.clips[0],{start:5000,end:18000,count:8,excluded:[5000]});
  older.clips[0].ideas.push({id:"one",start:5000,end:18000,question:"어떻게 줄일까",text:"첫 제안",model:"test",times:[6000]});
  older.montage={cuts:[{source:clipId,start:5000,end:9000}]};
  projects.save(session,older);
  await edit("edit",{cursor:9000});
  const other=new VideoProjects(root,storage),kept=other.read(session);
  assert.equal(other.read(null).clips.length,0);
  assert.equal(other.read({...session,id:"session-two"}).clips.length,0);
  assert.equal(kept.clips[0].start,5000);assert.equal(kept.montage.cuts.length,1);
  const {current}=other.view({...session,startedAt:startedAt+1000},kept);
  assert.equal(current.id,clipId);
  assert.equal(current.cursor,9000);
  assert.equal(current.offset,-6000);
  assert.equal(current.ideas.length,1);
  assert.deepEqual(other.saved([session, null, {id:"session-two"}]),[session.id]);
  const text=notesText(current);
  assert.ok(text.indexOf("첫 제안") < text.indexOf("색 전환"));
  assert.ok(text.includes("[00:00:08]") && !text.includes(original));
  assert.throws(()=>notesText({notes:[],ideas:[]}),/복사할 메모/);
  assert.ok(!fs.readFileSync(other.file(session)).includes("색 전환"));
  await edit("delete",{itemId:"one"});
  assert.equal(projects.read(session).clips[0].ideas.length,0);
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
