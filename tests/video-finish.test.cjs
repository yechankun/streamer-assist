"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {coverage}=require("../electron/video-coverage.mjs");
const {normalizePlan}=require("../electron/video-plan.cjs");
const {schedule,divide}=require("../electron/video-timing.mjs");
const {finishPlan,finishingPrompt}=require("../electron/video-finish.cjs");
const {editFiles}=require("../electron/video-draft.cjs");
const {runVideo}=require("../electron/video-analysis.cjs");
const {subtitlePlan}=require("../electron/video-subtitles.cjs");

const sources=["a","b"].map(id=>({id,start:0,end:120000,offset:0,file:"private-video-"+id}));
const base=()=>normalizePlan({format:"source",cuts:[
  {source:"a",start:10000,end:14000,mute:true,evidenceMs:10700},
  {source:"b",start:8000,end:14000,caption:"not a transcript"},
  {source:"a",start:45000,end:54000,speechEnd:53000,captions:[
    {style:"speech",text:"여기서 지나갔잖아",sourceStart:46000,sourceEnd:49000},
  ]},
]},sources);
const finish=(changes,plan=base())=>finishPlan(plan,JSON.stringify(changes),sources);
const replay={cut:3,why:"이전 장면과 대조",recall:1,sample:700,at:1000,ms:3000,layout:"split"};

function exchange(){
  const plan=normalizePlan({format:"source",cuts:[{source:"a",start:0,end:3000},{source:"a",start:8000,end:12500}]},sources);
  subtitlePlan(plan,{lines:[[0,1700,"별님 미션 뭐예요?"],[8100,9280,"제가요?"],[9280,11000,"방금 끝났어요."]]});
  return plan;
}

test("name the reply, not the question, and hand off clean and attributed subtitle tracks",()=>{
  const p=exchange();
  assert.equal(p.cuts[1].captions.length,2);
  const next=finish({speakers:[{name:"별",evidence:[1,1],turns:[[2,1,2]]}],shots:[
    {cut:2,why:"첫 질문을 떠올리는 답변",punch:2,echo:[1,1],frame:"lift",x:.53,y:.37,w:.34,h:.12},
  ]},p);
  const [a,b]=next.cuts;
  assert.equal(a.captions[0].speaker,undefined);
  assert.deepEqual(b.captions.map(q=>q.speaker),["별","별"]);
  assert.equal(b.effects[0].kind,"lift");
  assert.equal(b.captions[1].echoAt,0);
  assert.equal(b.captions[1].punch,true);
  assert.equal(normalizePlan({...next,cuts:[b]},sources).cuts[0].captions[1].echoAt,undefined);
  assert.deepEqual(normalizePlan(next,sources),next);
  const files=editFiles(next,"mp4",sources,"",true);
  assert.match(files.get("speakers.srt").toString(),/\[별\] 제가요/);
  assert.doesNotMatch(files.get("captions.srt").toString(),/\[별\]/);
  assert.equal(editFiles(p,"mp4",sources,"",true).has("speakers.srt"),false);
});

test("a hidden line, conflicting attribution or missing evidence cannot override a speaker",()=>{
  const p=exchange();
  const label={name:"별",evidence:[1,1],turns:[[2,1,2]]};
  const apply=groups=>finish({speakers:groups,shots:[{cut:1,why:"첫 질문 강조",punch:1}]},p);
  assert.equal(apply([label,{...label,name:"별님"}]).cuts[1].captions[0].speaker,undefined);
  assert.equal(apply([{...label,name:"상상"}]).cuts[1].captions[1].speaker,undefined);
  const redacted=JSON.parse(finishingPrompt(p,()=>"").user);
  assert.throws(()=>finishPlan(p,JSON.stringify({shots:[],speakers:[label]}),sources,redacted.cuts),/연출표/);
  p.cuts[1].captions[0].speaker="운영자";
  p.cuts[1].captions[1].speaker="";
  assert.deepEqual(apply([label]).cuts[1].captions.map(q=>q.speaker),["운영자",""]);
  p.cuts[1].source="b";
  delete p.cuts[1].captions[1].speaker;
  assert.equal(apply([label]).cuts[1].captions[1].speaker,undefined);
});

test("preserve fast name changes and hold the second sentence for its own cue",()=>{
  const p={format:"source",cuts:[{start:0,end:5400}]};
  subtitlePlan(p,{lines:[[0,800,"[별] 어디야?"],[800,1630,"[해] 여기!"],[1800,4900,"[별] 돌아다니고 있었죠. 탐방 중이에요."]]});
  const list=p.cuts[0].captions;
  assert.deepEqual(list.map(c=>c.speaker),["별","해","별","별"]);
  assert.equal(list[0].sourceEnd,list[1].sourceStart);
  assert.equal(list[2].sourceEnd,list[3].sourceStart);
  assert.equal(list[3].text,"탐방 중이에요.");
});

test("coverage stays inside the visible portion of every shot within sixteen 3x3 sheets",()=>{
  const cuts=Array.from({length:120},(_,i)=>({start:i*9000,end:i*9000+5400,transition:i%3?"wipe":undefined,speed:i%2?2:.75}));
  const frames=coverage(cuts),times=schedule(cuts);
  assert.equal(frames.length,144);
  assert.equal(new Set(frames.map(f=>f.cut)).size,120);
  for(const {cut,ms,at} of frames){
    const c=cuts[cut-1],t=times[cut-1];
    assert.ok(ms>=t.blend&&ms<t.span&&at>=c.start&&at<c.end);
  }
  const {user}=finishingPrompt(base(),s=>s.replace("여기서","**"));
  assert.ok(!user.includes("private-video")&&!user.includes("여기서")&&!user.includes("not a transcript"));
  const shots=JSON.parse(user).cuts;
  assert.deepEqual(shots.map(c=>c.source),[1,2,1]);
  assert.deepEqual(shots[2].lines,[[1000,4000,"** 지나갔잖아"]]);
  assert.ok(shots[0].frames.includes(700));
});

test("direction cannot rewrite the locked edit, unmute an insert, add dialogue or move captions",()=>{
  const original=base();
  const next=finish({shots:[
    {cut:1,why:"등장과 함께 이동",at:400,ms:1200,frame:"push",zoom:7,x:.1,y:.25,mute:false,source:"b",sound:"impact"},
    {...replay,word:"지나갔잖아",text:"Invented",start:2,end:8888888,speed:.1,position:"top",sound:"click"},
  ],musicReason:"반전 직전의 리듬",score:{melody:[1,3,5],db:-3},beds:[[1,1,1],[3,3,1]]},original);
  assert.deepEqual(schedule(original.cuts),schedule(next.cuts));
  assert.equal(next.cuts[0].mute,true);
  assert.equal(next.cuts[0].source,"a");
  assert.equal(next.cuts[0].camera[1].zoom,2.5);
  assert.equal(next.cuts[2].start,45000);
  assert.equal(next.cuts[2].captions[0].word,"지나갔잖아");
  assert.equal(next.cuts[2].sounds[0].db,-28);
  assert.equal(next.score.db,-12);
  assert.deepEqual(next.cuts.map(c=>c.music),[1,0,.68]);
  const srt=p=>editFiles(p,"mp4",sources,null,true).get("captions.srt");
  assert.deepEqual(srt(next),srt(original));
  const files=editFiles(next,"mp4",sources,"original notes",true,30);
  const tracks=JSON.parse(files.get("timeline.otio")).tracks.children;
  const replayTrack=tracks.find(t=>t.name==="Replays");
  assert.equal(replayTrack.children[0].source_range.duration.value,330);
  assert.equal(replayTrack.children[1].media_references.DEFAULT_MEDIA.target_url,"clips/01.mp4");
  assert.deepEqual(tracks.map(t=>t.name),["Cuts","Replays","Audio","Music","Effects"]);
  assert.match(files.get("idea.txt").toString(),/반전 직전의 리듬[\s\S]*00:00:10,000\] 컷 3 · 이전 장면과 대조[\s\S]*초기 편집안 · 연출 적용 전\r\noriginal notes/);
  assert.deepEqual(normalizePlan(next,sources),next);
  assert.ok(!original.cuts[2].recall);
});

test("callbacks use only shown pictures and cannot cross source boundaries or survive a source deletion",()=>{
  for(const change of [{recall:2},{recall:3},{sample:701},{cut:2},{cut:1},{cut:999},{why:""}])
    assert.throws(()=>finish({shots:[{...replay,...change}]}),/연출표/);
  const next=finish({shots:[replay]}),c=next.cuts[2];
  assert.equal(c.recall.start,10000);
  assert.equal(c.recall.end,13000);
  const [a,b]=divide(c,47000);
  assert.equal(a.recall.end,b.recall.start);
  assert.equal(a.recall.to,1);assert.equal(b.recall.from,0);
  assert.ok(!normalizePlan({...next,cuts:[c]},sources).cuts[0].recall);
  assert.throws(()=>finishPlan(next,"not JSON",sources),/연출표/);
});

test("saved edits require consent for finishing and an intervening trim invalidates the response",async()=>{
  const project={montage:base(),montageIdea:{id:"saved"}};
  const projects={read:()=>project,clip:(_,id)=>sources.find(s=>s.id===id),save(){assert.fail("unexpected save");}};
  const service={currentJob:()=>null,analysisSelection:()=>({provider:{},config:{mode:"api"}}),
    adapterBinding:()=>({adapter:{api:{imageInput:"jpeg-v1"},provider:{}}}),redact:s=>s,startAnalysis:(_,{video})=>video};
  const payload={clipId:"a",sessionId:"",finishId:"saved",frames:[{at:0,data:"/9j/AAECA//Z"}]};
  let response=0;
  const dialog={showMessageBox:async()=>({response})};
  const options={projects,service,caller:{webContents:{}},payload,session:null,check(){},dialog};
  await assert.rejects(runVideo({...options,payload:{...payload,automatic:true}}),/편집 구성/);
  assert.deepEqual(await runVideo(options),{canceled:true});
  response=1;
  const video=await runVideo(options);
  assert.match(video.prompt.system,/8192토큰/);
  project.montage.cuts[0].start+=400;
  assert.throws(()=>video.complete({id:"new"},JSON.stringify({shots:[replay]})),/편집 구성/);
  assert.equal(project.montageIdea.id,"saved");
});
