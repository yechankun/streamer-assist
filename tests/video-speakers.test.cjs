"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {filterbank}=require("../electron/video-speaker-features.cjs");
const {classify,observe}=require("../electron/video-speakers.cjs");
const {verifyCast,castFor}=require("../electron/video-cast.cjs");
const {dialogueFor,speechContext}=require("../electron/video-dialogue.cjs");
const {subtitlePlan}=require("../electron/video-subtitles.cjs");
const {normalizePlan}=require("../electron/video-plan.cjs");
const {prepareSequence,prepareVideo}=require("../electron/video-analysis.cjs");
const {finishingPrompt,finishPlan}=require("../electron/video-finish.cjs");
const {editFiles}=require("../electron/video-draft.cjs");
const {VideoSpeech}=require("../electron/video-speech.cjs");
const {EventEmitter}=require("node:events");

const alex=[1,0,0],sun=[0,1,0];
const lines=[
  [1000,2200,"해솔님 왔어요?",1],[2300,4000,"네 지금 도착했어요",2],
  [13000,14500,"해솔아 어디야?",1],[15000,17000,"입구에서 기다릴게",2],
  [18100,19000,"어?"],
];
const source={source:"S1",dialogue:lines};
const claim={source:"S1",voice:2,name:"해솔",proof:[[1000,2300],[13000,15000]]};
const confirmed=verifyCast([claim],[source]);
const verified={source:"S1",voice:2,name:"해솔"};
const same=s=>s;

test("speaker filterbank uses 25/10 ms, removes DC and the per-bin mean",()=>{
  const pcm=Int16Array.from({length:16000},(_,i)=>Math.round((1+i/16000)*Math.sin(i*.21)*3000));
  const f=filterbank(pcm);
  assert.equal(f.length,98*80);
  assert.deepEqual(f,filterbank(pcm.map(n=>n+145)));
  assert.ok(f.some(x=>x>1));
  for(let i=0;i<80;i++){
    let mean=0;
    for(let j=i;j<f.length;j+=80)mean+=f[j]/98;
    assert.ok(Math.abs(mean)<1e-5);
  }
  assert.equal(filterbank(new Int16Array(399)).length,0);
});

test("returning voices share a stable label across distant blocks and mixed or weak turns stay blank",async()=>{
  const turns=[],pcm=new Int16Array(16000*8).fill(-500);
  const encoder={encode:async data=>Float32Array.from(data[0]>0?alex:sun)};
  pcm.fill(500,0,16000*2);
  await observe(encoder,turns,new Int16Array(16000),0,[[0,1000,"무음 오인식"]]);
  for(const start of [0,120000,850000]){
    await observe(encoder,turns,pcm,start,[
      [start,start+1800,"여기"],[start+2000,start+4200,"갈까요"],
      [start+4200,start+4600,"아"],[start+4600,start+6100,""],
      [start+6200,start+7800,"- 맞아 - 네"],
    ]);
  }
  assert.equal(turns.length,6);
  turns.push({at:860000,ms:4200,v:alex,ends:[alex,sun]},
    {at:865000,ms:720,v:[.707,.707,0]},{at:868000,ms:2000,v:[0,0,1]});
  const ids=classify(turns);
  assert.deepEqual(ids,[[0,1],[2000,2],[120000,1],[122000,2],[850000,1],[852000,2]]);
  assert.deepEqual(classify([]),[]);
  assert.deepEqual(classify([{at:0,ms:1800,v:alex}]),[]);
  assert.deepEqual(classify(turns.slice(0,6).reverse()),ids);
});

test("a name must be grounded in an introduction or independent calls and replies by one other voice",()=>{
  assert.deepEqual(confirmed,[verified]);
  const verify=patch=>verifyCast([{...claim,...patch}],[source]);
  for(const patch of [{name:"노을"},{voice:1},{source:"S2"},{proof:[[1000,2300],[1000,2300]]},
    {proof:[[1000,15000],[13000,15000]]},{proof:[[1000,2300],[13000,18100]]},
    {proof:[[1000,1000],[13000,13000]]},{proof:[[1000,2300],null]}]){
    assert.deepEqual(verify(patch),[]);
  }
  const intro=sentence=>verifyCast([{...claim,proof:[[0,0]]}],[{source:"S1",dialogue:[[0,1100,sentence,2]]}]);
  assert.deepEqual(intro("안녕하세요 저는 해솔입니다."),[verified]);
  assert.deepEqual(intro("다음 분은 해솔입니다."),[]);
  assert.deepEqual(intro("해솔님이 오신대요"),[]);
  assert.deepEqual(verifyCast([claim],[{...source,dialogue:lines.slice(1)}]),[]);
  assert.equal(castFor([verified,{...verified,name:"노을"}],"S1").size,0);
  assert.equal(castFor([verified,{...verified,voice:1}],"S1").size,0);
  assert.equal(castFor([verified,{...verified,name:"노을",source:"S2"}],"S1").get(2),"해솔");
});

test("the voice number is the only acoustic annotation shared, excluded rows never reappear",()=>{
  const excluded=[];
  const result=dialogueFor([...lines,[19200,19400,"제외",2],[19400,19800,"다음",{secret:[1,2,3]}]],
    0,20000,s=>s==="제외"?"":s,excluded);
  assert.deepEqual(result,[...lines,[19400,19800,"다음"]]);
  assert.deepEqual(excluded,[[19200,19400]]);
});

test("a spoken letter can corroborate a repeated name but cannot invent a spelling or join unrelated names",()=>{
  function check(first,second,name){
    const rows=lines.map(q=>q.slice());
    rows[0][2]=first+"님 들리세요?";
    rows[2][2]=second+" 님 도착하셨어요?";
    return verifyCast([{...claim,name}],[{...source,dialogue:rows}]).length;
  }
  assert.equal(check("제이달","J달","제이달"),1);
  assert.equal(check("D별","띠별","띠별"),1);
  assert.equal(check("J달","J달","제이달"),0);
  assert.equal(check("제이달","J별","제이달"),0);
  assert.equal(check("제이달","제이딸","제이달"),0);
});

test("long-source excerpts retain calls and replies together without spending the story budget twice",()=>{
  const rows=Array.from({length:1000},(_,i)=>[i*2000,i*2000+1600,"보통 경기 진행 중인 상황",""]);
  for(const i of [141,835]){
    rows[i][2]="해솔님 어디 계세요?";rows[i][3]=1;
    rows[i+1][2]="안에 있어요";rows[i+1][3]=2;
  }
  rows[315][2]="저는 바다입니다";rows[315][3]=1;
  const field=speechContext([{lines:rows}],6400).fields[0];
  assert.ok(field.dialogueExcerpt);
  for(const i of [141,142,315,835,836])assert.ok(field.dialogue.includes(rows[i]));
  assert.ok(JSON.stringify(field.dialogue).length<=6401);
  assert.equal(new Set(field.dialogue).size,field.dialogue.length);
});

test("group assignments survive both long and single-clip plans, normalized edits and the exported SRT",()=>{
  for(const seq of [true,false]){
    const clip={id:"clip",duration:20000,file:"hidden",ideas:[]};
    const project={clips:[clip]},projects={read:()=>project,clip:()=>clip,save(){}};
    const range={clipId:clip.id,start:0,end:20000,offset:0,dialogue:lines,frames:[{at:15000,data:"/9j/AAECA//Z"}]};
    const request=seq?{sequence:[range],prompt:"자동 편집",clipId:clip.id}:{...range,prompt:"자동 편집"};
    const {video}=(seq?prepareSequence:prepareVideo)(projects,undefined,request,same);
    const input=JSON.parse(video.prompt.user);
    assert.deepEqual((seq?input.orderedSources[0]:input).dialogue,lines);
    assert.match(video.prompt.system,/cast/);
    const response=JSON.stringify({cast:[claim],format:"source",cuts:[
      {...(seq?{source:"S1"}:{}),start:0,end:20000,evidenceMs:15000,why:"답을 듣는다"},
    ]});
    video.complete({id:"assemble"},response);
    const plan=seq?project.montage:clip.ideas[0].plan;
    const groups=plan.cuts.flatMap(c=>c.captions??[]);
    assert.equal(groups.find(c=>c.text.includes("입구"))?.speaker,"해솔");
    assert.ok(!JSON.stringify(project).includes('"proof"'));
    const sources=[{id:"clip",start:0,end:20000}];
    if(!seq)for(const c of plan.cuts)c.source="clip";
    const saved=normalizePlan(plan,sources);
    const files=editFiles(saved,"mp4",sources,"",true);
    assert.match(files.get("speakers.srt").toString(),/\[해솔\] 입구/);
    assert.doesNotMatch(files.get("captions.srt").toString(),/\[해솔\]/);
  }
});

test("manual labels win, separate sources never reuse numbers and the finishing model cannot name a weak line",()=>{
  const sources=[{id:"S1",start:0,end:20000},{id:"S2",start:0,end:20000}];
  const plan=normalizePlan({format:"source",cuts:sources.map(s=>({...s,source:s.id}))},sources);
  subtitlePlan(plan,[{id:"S1",lines},{id:"S2",lines:[[1000,3000,"[노을] 안녕",2],[4000,5500,"입구",1]]}],confirmed);
  assert.equal(plan.cuts[0].captions[0].speaker,"화자 1");
  assert.equal(plan.cuts[1].captions[0].speaker,"노을");
  assert.equal(plan.cuts[1].captions[1].speaker,"화자 3");
  const sent=JSON.parse(finishingPrompt(plan,same).user).cuts;
  assert.equal(sent[0].lines[0][3],1);
  const out=finishPlan(plan,JSON.stringify({shots:[{cut:1,why:"첫 질문",punch:1}],
    speakers:[{name:"해솔",evidence:[1,1],turns:[[1,1,5]]}]}),sources,sent);
  assert.deepEqual(out.cuts[0].captions.map(c=>c.speaker),["화자 1","해솔","화자 1","해솔",undefined]);
});

test("worker replies are scoped to the calling window and source then cleared on finish and cancellation",async()=>{
  const speech=new VideoSpeech("."),id=crypto.randomUUID(),owner=new EventEmitter();
  let closed=0;
  const caller={webContents:owner},payload={id,sessionId:"s",clipId:"a",start:0,pcm:new ArrayBuffer(96000)};
  const setup={caller,payload,check(){},projects:{read(){},clip:()=>({duration:4000})}};
  speech.current={id,sessionId:"s",ready:true,owner,stop(){},controller:new AbortController(),timer:{refresh(){}},
    speakers:{ask:async msg=>msg.type==="read"?true:[[0,1]],close(){closed++;}}};
  speech.recognize=async()=>[[0,1300,"반갑습니다"]];
  await speech.handle("video-speech-read",setup);
  const command="video-speech-speakers";
  await assert.rejects(speech.handle(command,{...setup,caller:{webContents:{}}}),/만료/);
  assert.deepEqual(await speech.handle(command,{...setup,payload:{...payload,clipId:"b"}}),[]);
  assert.deepEqual(await speech.handle(command,setup),[[0,1]]);
  assert.deepEqual(await speech.handle(command,setup),[]);
  speech.close();
  assert.equal(closed,1);
});
