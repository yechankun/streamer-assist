"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {EventEmitter}=require("node:events");
const {splitAnswer,normalizePlan,planFor}=require("../electron/video-plan.cjs");
const {prepareSequence}=require("../electron/video-analysis.cjs");
const {DraftFiles}=require("../electron/video-draft-files.cjs");
const {editFiles}=require("../electron/video-draft.cjs");

const fenced=data=>"제안\n\n```edit\n"+JSON.stringify(data)+"\n```";
const range={start:7000,end:24000};
test("preserve editorial order, enforce the reviewed source, allow only bounded fields",()=>{
  const cuts=[{start:15000,end:24000,caption:"두 번째\n 장면",x:-12,y:4,zoom:12,file:"hidden"},{start:8000,end:12000}];
  const {plan,text}=splitAnswer(fenced({format:"vertical",cuts}),range);
  assert.equal(text,"제안");
  assert.deepEqual(plan.cuts.map(c=>c.start),[15000,8000]);
  assert.equal(plan.cuts[0].x,0);
  assert.equal(plan.cuts[0].zoom,2.5);
  assert.ok(!JSON.stringify(plan).includes("hidden"));
  for(const c of [{start:6999},{end:24001},{start:16000,end:15000},{start:"12000"},{end:NaN}]){
    assert.equal(normalizePlan({...plan,cuts:[{...cuts[0],...c}]},range),null);
  }
  assert.equal(normalizePlan({...plan,cuts:Array(121).fill(cuts[0])},range),null);
  assert.equal(normalizePlan({format:"source",cuts:[{start:0,end:90000}]},{start:0,end:90000}).cuts[0].end,90000);
  assert.equal(normalizePlan(plan,[{id:"S1",...range}]),null);
  assert.deepEqual(splitAnswer("보존할 답변\n```edit\n{invalid}\n```",range),{text:"보존할 답변"});
});

test("old ideas select and frame the requested subject, not the entire broadcast",()=>{
  const result=planFor({...range,text:"[00:00:08] 점수를 확대하세요.\n[00:00:15] 다음 컷으로 전환하세요."});
  assert.equal(result.origin,"cues");
  assert.deepEqual(result.plan.cuts.map(c=>[c.start,c.end]),[[8000,15000],[15000,24000]]);
  assert.ok(result.plan.cuts[0].zoom>1 && result.plan.cuts[0].x>.5 && result.plan.cuts[0].y<.5);
  const {plan}=planFor({...range,text:"[00:08.5 – 00:11] 자막 “도착” 페이드\n[00:40] 범위 밖"});
  assert.deepEqual(plan.cuts.map(c=>[c.start,c.end,c.caption,c.fade]),[[8500,11000,"도착",true]]);
  assert.equal(planFor({...range,text:"아이디어만"}).origin,"selection");
});

test("multi-source prompts are anonymous, and missing or fabricated sources never replace a montage",()=>{
  const clips=["private-a","private-b"].map(id=>({id,file:id+".webm",duration:24000,ideas:[]}));
  const project={clips};
  const projects={read:()=>project,clip:(p,id)=>p.clips.find(c=>c.id===id),save:()=>{}};
  const sequence=clips.map(clip=>({clipId:clip.id,...range,frames:[{at:9000,data:"/9j/AAECA//Z"}]}));
  const prep=()=>prepareSequence(projects,null,{clipId:clips[0].id,sequence,prompt:"완성"},s=>s);
  const {video}=prep();
  assert.ok(!JSON.stringify(video.prompt).includes("private"));
  const cuts=[{source:"S2",start:8000,end:12000},{source:"S1",start:8000,end:9000}];
  const complete=entries=>video.complete({id:"render"},fenced({format:"source",cuts:entries}));
  assert.throws(()=>complete([cuts[0]]),/일부 영상/);
  assert.throws(()=>complete([...cuts,{...cuts[0],source:"S3"}]),/일부 영상/);
  assert.throws(()=>complete([{...cuts[0],start:0},cuts[1]]),/일부 영상/);
  assert.equal(project.montage,undefined);
  complete(cuts);
  assert.deepEqual(project.montage.cuts.map(c=>c.source),["private-b","private-a"]);
  assert.throws(()=>video.check(),/변경/);
  sequence[0].frames[0].at=0;
  assert.throws(prep,/장면/);
});

test("asset handoff maps absolute source time to finished-film time and editable relative media",()=>{
  const cuts=[{source:"b",start:5000,end:8500},{source:"a",start:3000,end:4000,caption:"올라간다!"}];
  const files=editFiles({cuts,title:"여행",ending:"도착"},"mp4",[{id:"a",offset:10000},{id:"b",offset:null}],"편집안",true);
  assert.match(files.get("captions.srt").toString(),/00:00:03,500 --> 00:00:04,500/);
  assert.match(files.get("titles.srt").toString(),/도착/);
  assert.match(files.get("timeline.csv").toString(),/S02,3000,4000,3500,4500,13000,14000/);
  const [picture,audio]=JSON.parse(files.get("timeline.otio")).tracks.children;
  assert.deepEqual(picture.children.map(c=>c.media_references.DEFAULT_MEDIA.target_url),["clips/01.mp4","clips/02.mp4"]);
  assert.equal(audio.children[0].source_range.duration.value,135);
  assert.equal(audio.children[0].media_references.DEFAULT_MEDIA.target_url,"audio.wav");
});

test("temporary draft media is scoped to the window and cleaned up on abort or a crashed renderer",async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"assist-draft-test-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const streams=new Map(),store=new DraftFiles(temp,{streams}),owner=new EventEmitter();
  const job=()=>store.begin(owner,{cuts:[{start:0,end:1000}]},"mp4",false);
  const id=job();
  const input={id,position:0,name:"preview.mp4",data:new ArrayBuffer(32)};
  await assert.rejects(store.write(new EventEmitter(),input));
  await assert.rejects(store.write(owner,{...input,name:"../other"}));
  await assert.rejects(store.write(owner,{...input,position:1e12}));
  await store.write(owner,input);
  assert.throws(()=>store.finish(owner,id),/완성/);
  owner.emit("render-process-gone");
  assert.deepEqual(fs.readdirSync(store.root),[]);
  const stale=job();
  await store.write(owner,{...input,id:stale});
  new DraftFiles(temp,{streams});
  assert.deepEqual(fs.readdirSync(store.root),[]);
});
