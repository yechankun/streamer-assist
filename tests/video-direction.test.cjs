"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {schedule,cameraAt,divide,textRuns}=require("../electron/video-timing.mjs");
const {normalizePlan}=require("../electron/video-plan.cjs");
const {reviewPlan}=require("../electron/video-review.cjs");
const {editFiles}=require("../electron/video-draft.cjs");
const {prepareSequence}=require("../electron/video-analysis.cjs");
const {parseDirections,direct,explore,handle}=require("../electron/video-directions.cjs");
const trends=require("../electron/video-trends.cjs");
const {boardTimes,fingerprint,sheetCounts}=require("../electron/video-board.mjs");
const ranges=[{id:"S1",start:0,end:18000,times:[[400,2500],[5400,8500],[10000,14200]]}];
const planFor=cuts=>normalizePlan({format:"source",cuts:cuts.map(c=>({source:"S1",...c}))},ranges);

test("a full-length storyboard covers quiet chapters even when every loud moment is at the end",()=>{
  const start=45000,end=start+7200000;
  const points=Array.from({length:3200},(_,i)=>({
    at:start+Math.round((i+.5)*2250),score:i>3000?4:.2,light:110,
    look:new Uint8Array(36).fill(i===710?230:80),
  }));
  const speech=Array.from({length:200},(_,i)=>[end-200000+i*1000,end-199200+i*1000,"무대"]);
  const at=boardTimes({start,end,cues:[]},points,speech,16);
  assert.equal(at.length,64);
  assert.ok(at.every((t,i)=>t>=start&&t<end&&(!i||t>at[i-1]&&t-at[i-1]<300000)));
  assert.ok(at.includes(points[710].at));
  assert.ok(at[0]<start+500&&at.at(-1)>end-500);
  const split=sheetCounts([{start,end},{start,end:start+10000}]);
  assert.equal(split[0]+split[1],16);
  assert.ok(split[0]>split[1]&&split[1]>=1);
});
test("board allocation retains source order, one-frame clips and distinct colour layouts",()=>{
  const pixels=new Uint8ClampedArray(64*36*4).fill(255);
  const white=fingerprint(pixels);
  assert.equal(white.length,36);
  assert.ok(white.every(c=>c===255));
  pixels.fill(0,0,64*12*4);
  const stripe=fingerprint(pixels);
  assert.ok(stripe.slice(0,12).every(c=>!c));
  assert.ok(stripe.slice(12).every(c=>c===255));
  const tiny={start:99,end:100,cues:[]};
  assert.deepEqual(boardTimes(tiny,[{at:99,score:0,light:65,look:white}],[],1),[99]);
  assert.deepEqual(sheetCounts(Array(16).fill(tiny)),Array(16).fill(1));
});

test("the same retimed overlaps drive playback, subtitles, clean handles and OTIO tracks",()=>{
  const plan=planFor([
    {start:0,end:8000,speed:2,sounds:[{kind:"shine"}]},
    {start:8000,end:10000,speed:.5,transition:"dissolve",transitionMs:500,captions:[{text:"한 바퀴",from:.25,to:.75}]},
  ]);
  const t=schedule(plan.cuts);
  assert.deepEqual(t.map(e=>[e.start,e.end,e.span,e.duration,e.blend]),[[0,3500,3500,4000,0],[3500,7500,4000,4000,500]]);
  const files=editFiles({...plan,score:{}},"mp4",[{id:"S1",offset:10000}],null,true);
  assert.match(files.get("captions.srt").toString(),/00:00:04,500 --> 00:00:06,500/);
  const [picture,...audio]=JSON.parse(files.get("timeline.otio")).tracks.children;
  assert.equal(picture.children[1].out_offset.value,15);
  assert.equal(picture.children[0].media_references.DEFAULT_MEDIA.available_range.duration.value,120);
  assert.deepEqual(audio.map(t=>t.name),["Audio","Music","Effects"]);
  assert.ok(audio.every(t=>t.children[0].source_range.duration.value===225));
  assert.equal(normalizePlan({format:"source",cuts:[{start:0,end:4000000,speed:.5}]},{start:0,end:4000000}),null);
});

test("splitting retains camera, effects and timed cues without playing a sound twice",()=>{
  const [c]=planFor([{start:0,end:6000,transition:"wipe",speed:1.5,
    camera:[{at:0,x:0,zoom:1},{at:1,x:1,zoom:2}],captions:[{text:"앞",to:.5},{text:"뒤",from:.5}],
    effects:[{kind:"light",x:0,endX:1}],sounds:[{kind:"shine",at:.5}]}]).cuts;
  const [a,b]=divide(c,3000);
  assert.deepEqual(cameraAt(a,1),cameraAt(b,0));
  assert.equal(a.effects[0].endX,b.effects[0].x);
  assert.equal(a.sounds.length,0);assert.equal(b.sounds[0].at,0);
  assert.equal(b.transition,undefined);
  assert.equal(textRuns(a,2000)[0].end,2000);
  assert.equal(textRuns(b,2000)[0].text,"뒤");
});

test("generated embellishments need a real in-range cue; boilerplate, repeated hooks and collisions are removed",()=>{
  const first={start:0,end:5000,evidenceMs:400,why:"두 선이 갈라지는 순간",caption:"끝까지 보세요!",sounds:[{kind:"shine",at:.5}]};
  const plan=planFor([first,first,
    {start:5000,end:9000,evidenceMs:5400,why:"왼쪽에서 점수가 바뀐다",detail:{layout:"inset",x:.1},
      effects:[{kind:"ripple"}],sounds:[{kind:"shine"}],captions:[{from:0,to:.1,text:"너무 긴 설명을 넣으면 안 된다"},{from:.2,to:1,text:"동점",style:"impact"}]},
    {start:9000,end:12000,evidenceMs:9900,why:"가짜 시각을 지정했다",speed:2,zoom:2,effects:[{kind:"freeze"}]},
    {start:12000,end:15000,evidenceMs:14200,why:"동점에서 역전한다",caption:"동점!"}]);
  const reviewed=reviewPlan({...plan,title:"과연 결과는?",ending:"구독과 좋아요!",score:{}},ranges);
  assert.equal(reviewed.cuts.length,4);
  assert.equal(reviewed.title+reviewed.ending,"");
  assert.equal(reviewed.score,undefined);
  const [a,b,c,d]=reviewed.cuts;
  assert.ok(!a.captions&&a.sounds?.length);
  assert.ok(b.detail&&!b.effects&&!b.sounds);assert.equal(b.captions.length,1);assert.equal(b.captions[0].style,"plain");
  assert.ok(!c.speed&&!c.effects&&c.zoom===1);assert.equal(d.captions,undefined);
  assert.equal(plan.cuts[2].effects[0].kind,"ripple");
});

test("only known fields and bounded parameters reach the mixer and compositor",()=>{
  const result=normalizePlan({format:"square",score:{root:333,db:20,melody:[0,1,-1,"secret"],bpm:400},
    cuts:[{start:0,end:2000,speed:50,transition:"wipe",transitionMs:5000,grade:{exposure:80},effects:[{kind:"file"},{kind:"prism",w:20,url:"secret"}],
      sounds:[{kind:"unknown"},{kind:"click",db:70}],detail:{layout:"split",zoom:99}}]},ranges[0]);
  const c=result.cuts[0];
  assert.deepEqual(result.score.melody,[0,1]);
  assert.deepEqual([result.score.bpm,result.score.db,c.speed,c.effects.length,c.effects[0].w,c.grade.exposure,c.sounds[0].db,c.detail.zoom],[184,-9,3,1,1,.5,-12,6]);
  assert.ok(!JSON.stringify(result).includes("secret"));
});

const ref={id:"R1",title:"편집",date:"2026-12-04",category:"youtube",publisher:"YouTube 한국",url:"https://blog.youtube/intl/ko-kr/culture-and-trends/test/"};
test("feed parsing rejects spoofed links, stale stories, future dates and nested metadata",async()=>{
  const feed=trends.feeds[0],now=Date.parse("2026-12-21T00:00Z");
  const item=(link,date="2026-12-04")=>"<item><title>트렌드</title><og><title>duplicate</title></og><link>"+link+"</link><pubDate>"+date+"</pubDate></item>";
  const xml="<rss><channel>"+item(ref.url)+item(ref.url)+item("https://blog.youtube.fake/intl/ko-kr/")+
    item(ref.url+"a","2026-12-23")+item(ref.url+"b","2025-01-01")+item("https://evil@blog.youtube/intl/ko-kr/x")+"</channel></rss>";
  const parsed=trends.articles(feed,xml,now);
  assert.equal(parsed.length,1);assert.equal(parsed[0].title,"트렌드");
  assert.deepEqual(trends.articles(feed,"<!DOCTYPE a>"+xml,now),[]);
  await assert.rejects(trends.readFeed(feed,async()=>new Response("0".repeat(1024*1024+1))));
});

const model={summary:"공이 출발해 돌아온다.",structure:[{source:"S1",at:2000,label:"가짜"},{source:"S1",at:400,label:"공"},
  {source:"S1",at:2500,label:"경사"},{source:"S1",at:5400,label:"도착"}],
  options:[{title:"한 바퀴",question:"어디에 도착할까?",logline:"공의 이동을 처음부터 쫓는다.",
    arc:[{heading:"발단",story:"공이 보인다",beats:[2]},{heading:"변화",story:"경사를 따라간다",beats:[3]},{heading:"마지막",story:"출발점에 온다",beats:[4]}],refs:["R1"],influence:"기법"},
    {title:"다시 보기",question:"어디서 왔을까?",logline:"공이 도착하기까지를 역순으로 본다.",
      arc:[{heading:"시작",story:"도착한 공",beats:[4]},{heading:"이유",story:"경사를 거슬러 간다",beats:[3]},{heading:"해답",story:"처음 모습을 보인다",beats:[1,2]}],refs:["R99"],influence:"출처 없음"}]};
test("direction cards keep only real frames and references and reject a one-option answer",()=>{
  const data={orderedSources:[{source:"S1",sheetsMs:ranges[0].times}]};
  const result=parseDirections(JSON.stringify(model),data,[ref]);
  assert.equal(result.structure.length,3);
  assert.deepEqual(result.options.map(o=>o.arc.flatMap(c=>c.beats)),[[1,2,3],[3,2,1]]);
  assert.deepEqual(result.options.map(o=>o.refs),[["R1"],[]]);
  assert.equal(result.options[1].influence,"");
  assert.throws(()=>parseDirections(JSON.stringify({...model,options:[model.options[0]]}),data,[]),/두 개/);
});

test("a ten-minute outline can reference complete reviewed turns without regenerating timecodes",async t=>{
  t.mock.method(trends,"research",async()=>[]);
  const owner=new EventEmitter(),caller={webContents:owner};
  const payload={briefId:"long",option:0,sessionId:"",clipId:"a",note:"10분 정도"};
  const project={clips:[{id:"a",duration:720000,modified:3,file:"test",ideas:[]}]};
  const projects={read:()=>project,save:()=>{},clip:()=>project.clips[0]};
  const dialogue=Array.from({length:200},(_,i)=>{
    const start=Math.floor(i/5)*18000+(i%5)*3000;
    return [start,start+3000,"대화 "+i];
  });
  const at=[0,270000,540000];
  const start=prepareSequence(projects,null,{...payload,prompt:"전체 흐름",sequence:[{clipId:"a",start:0,
    end:720000,frames:[{at:0,times:at,data:"/9j/AAECA//Z"}],dialogue}]},s=>s);
  const v=await explore({...start,...payload,owner,signature:"{}",check(){}});
  const proposal=structuredClone(model);
  for(const [i,time] of at.entries())proposal.structure[i+1].at=time;
  v.complete({id:"long"},JSON.stringify(proposal));
  const service={analysisSelection:()=>({}),redact:s=>s,startAnalysis:(_req,{video})=>video};
  const next=direct({caller,payload,session:null,service,check(){}});
  const src=JSON.parse(next.prompt.user).orderedSources[0];
  assert.deepEqual(src.dialogue,dialogue);
  assert.deepEqual(src.takes[0],[1,0,12000,15000]);
  assert.equal(src.takes.length,40);
  const cuts=src.takes.map(([take])=>({source:"S1",chapter:take<=15?1:take<=30?2:3,take,why:"발언의 근거 "+take}));
  next.complete({id:"done"},JSON.stringify({format:"source",cuts}));
  assert.equal(project.montage.cuts.length,40);
  assert.equal(project.montageIdea.dialogue.length,200);
  assert.equal(project.montage.restored,undefined);
  const duration=project.montage.cuts.reduce((ms,c)=>ms+c.end-c.start,0);
  assert.ok(duration>=600000&&duration<=616000);
});

test("only the approving window may select once, with the approved model, images and project",async t=>{
  t.mock.method(trends,"research",async()=>[ref]);
  const owner=new EventEmitter(),caller={webContents:owner};
  const payload={briefId:"first",option:1,sessionId:"",clipId:"a"};
  const project={clips:[{id:"a",duration:18000,modified:3,file:"test",ideas:[]}]};
  const projects={read:()=>project,save:()=>{},clip:()=>project.clips[0]};
  const start=prepareSequence(projects,null,{...payload,prompt:"선택",sequence:[{clipId:"a",start:0,end:18000,frames:[{at:400,times:[400,2500,5400],data:"/9j/AAECA//Z"}]}]},s=>s);
  const check=()=>{};
  const v=await explore({...start,...payload,owner,signature:"{}",check});
  v.complete({id:"first"},JSON.stringify(model));
  assert.equal(project.montage,undefined);
  const read=(window,params=payload)=>handle("video-directions-read",{caller:window,payload:params});
  await assert.rejects(read({webContents:new EventEmitter()}));
  await assert.rejects(read(caller,{...payload,sessionId:"other"}));
  const brief=await read(caller);
  assert.equal(brief.references[0].url,undefined);
  let selection={mode:"other"},sent;
  const service={analysisSelection:()=>selection,redact:s=>s,startAnalysis:(_req,{video})=>{sent=video;return {id:"second"};}};
  const choose=()=>direct({caller,payload,session:null,service,check});
  assert.throws(choose,/만료/);
  selection={};assert.equal(choose().id,"second");
  assert.equal(sent.images,start.video.images);
  assert.equal(JSON.parse(sent.prompt.user).selected.title,"다시 보기");
  assert.throws(choose,/만료/);
  sent.complete({id:"second"},JSON.stringify({format:"source",cuts:[{source:"S1",start:0,end:1200}]}));
  assert.equal(project.montage.ideas[0].title,"다시 보기");
  assert.equal(project.montage.restored,true);
  assert.deepEqual(project.montage.cuts.map(c=>c.chapter),[1,2,3]);
  assert.equal(project.montage.story[2].heading,"해답");
  assert.deepEqual(project.montage.cuts.map(c=>c.evidenceMs??c.start),[5400,2500,0]);
});

test("the chosen complete arc orders all chapters, supports flashbacks and restores missing story evidence",()=>{
  const {assembleStory}=require("../electron/video-story.cjs");
  const arc=[{heading:"결과에서 시작",story:"밤의 등대",beats:[{source:"S1",at:14200}]},
    {heading:"하루 전으로",story:"산길",beats:[{source:"S1",at:5400},{source:"S1",at:8500}]},
    {heading:"첫 단서",story:"출발점",beats:[{source:"S1",at:400}]}];
  const selected={title:"밤의 불빛",logline:"등대가 비추는 곳을 거슬러 간다.",question:"어디서 왔을까?",arc,format:"source",seconds:12};
  const proposal=planFor([{start:0,end:2000},{start:13000,end:17500},{start:5000,end:6000}]);
  const plan=assembleStory(proposal,selected,ranges);
  assert.equal(plan.restored,true);
  assert.deepEqual(plan.cuts.map(c=>c.chapter),[1,2,2,3]);
  assert.ok(plan.cuts[2].start<=8500&&plan.cuts[2].end>8500);
  assert.equal(plan.cuts[0].start,13000);
  assert.equal(plan.cuts.at(-1).start,0);
  assert.equal(plan.story.length,3);
  const ready=assembleStory(planFor([{start:0,end:2000},{start:13000,end:17500},{start:5000,end:9400}]),selected,ranges);
  assert.equal(ready.restored,undefined);
  assert.deepEqual(ready.cuts.map(c=>c.chapter),[1,2,3]);
  assert.deepEqual(normalizePlan(ready,ranges).story,ready.story);
});
test("a moment treatment or alternate length of one concept cannot pass as another full story",()=>{
  const input={orderedSources:[{source:"S1",sheetsMs:ranges[0].times}]};
  const first=model.options[0];
  for(const option of [{...first,seconds:100,title:"다른 길이"},{title:"점수 확대",method:"줌",beats:[1]},
    {...model.options[1],arc:model.options[1].arc.slice(0,2)}]){
    assert.throws(()=>parseDirections(JSON.stringify({...model,options:[first,option]}),input,[]),/전체 이야기/);
  }
});
