"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {wave,parseSpeech,VideoSpeech,speechWindow,cleanRepeats}=require("../electron/video-speech.cjs");
const {prepareVideo,prepareSequence,runVideo}=require("../electron/video-analysis.cjs");
const {parseDirections}=require("../electron/video-directions.cjs");
const {assembleStory,storyAudio}=require("../electron/video-story.cjs");
const {quality,assessment,verify,needsCheck,speechBand,recover,recoveryWindow,recoveryWindows,dropoutWindows,recoverDropout,contextWindow,followUpWindow}=require("../electron/video-speech-check.cjs");
const {speechContext,dialogueFor,exchangesFor}=require("../electron/video-dialogue.cjs");
const {editFiles}=require("../electron/video-draft.cjs");
const {normalizePlan}=require("../electron/video-plan.cjs");
const {reviewPlan}=require("../electron/video-review.cjs");
const {subtitlePlan}=require("../electron/video-subtitles.cjs");
const {divide,textRuns,closingFadeMs}=require("../electron/video-timing.mjs");
const {alignSpeechTails,packetClock}=require("../electron/video-seams.mjs");

const lines=[[6100,8300,"열쇠는 어디 있을까요?"],[9000,11500,"상자 안은 비었습니다."],[16000,19000,"주머니에 있었네요."]];
const shots=[{at:6000,times:[6000,12500,19100],data:"/9j/AAECA//Z"}];
function setup(){
  const clip={id:"local-only",file:"do-not-transmit.webm",duration:25000,ideas:[]};
  const project={clips:[clip]};
  const projects={read:()=>project,clip:()=>clip,save(){}};
  const range={clipId:clip.id,start:5000,end:20000,frames:shots,dialogue:lines,offset:0};
  return {project,projects,range,payload:{sequence:[range],prompt:"기획",clipId:clip.id}};
}
const pass=s=>s;

test("AAC clock restores a lost broadcast gap once and preserves already correct timestamps",()=>{
  const gap=[{at:1754.502336,resume:1755.547234},{at:1800,resume:1800.96}];
  const d=1024/44100;
  const clock=packetClock(gap);
  assert.equal(clock(gap[0].at,d),gap[0].at);
  assert.equal(clock(gap[0].at+d,d),gap[0].resume);
  const lost=gap[0].resume-gap[0].at-d;
  assert.ok(Math.abs(clock(1799-lost,d)-1799)<1e-6);
  assert.ok(Math.abs(clock(1800+d-lost,d)-1800.96)<1e-6);
  const native=packetClock(gap);
  for(const t of [gap[0].at,gap[0].resume,1800,1800.96,1900])assert.equal(native(t,d),t);
  assert.equal(packetClock(gap)(1900,d),1900);
});

test("focused recognition keeps confirmed clauses, never replacing accepted speech or repeating a PA loop",()=>{
  const rows=[[100000,102000,"먼저 남긴 말"],[102000,112000,""]];
  const short=checked([[0,2000,"지우면 안 돼요.",.94],[3000,4600,"아직 안 갔어요.",.54],
    [5200,6750,"아직 안 갔어.",.88],[6800,8500,"이따가 가요.",.9]]);
  const double=checked([[0,2000,"지우면 안 돼요.",.94],[2400,8200,"아직 안 갔어요. 아직 안 갔어. 이따가 이거.",.54]]);
  const result=recover(rows,short,double);
  assert.deepEqual(result.map(r=>r[2]),["먼저 남긴 말","","아직 안 갔어요.","","아직 안 갔어.",""]);
  assert.deepEqual(rows,[[100000,102000,"먼저 남긴 말"],[102000,112000,""]]);
  assert.ok(result.every(([a,b],i)=>a<b&&(!i||result[i-1][1]<=a)));
  const quiet={start:100000,pcm:new ArrayBuffer(32000*30)};
  assert.equal(recoveryWindow(quiet,[]),undefined);
  const busy={...quiet,levels:Array(1500).fill(46)};
  busy.levels.fill(64,650,715);
  const part=recoveryWindow(busy,[]);
  assert.equal(part.pcm.byteLength,32000*14);
  assert.ok(part.start<113000&&part.start+14000>114000);
  const raw=JSON.stringify({transcription:[{offsets:{from:0,to:4300},text:"아직 안 갔어요.",
    tokens:[{text:"아직",t_dtw:310},{text:"갔어요",t_dtw:400}]}]});
  const [first]=parseSpeech(raw,100000,part.pcm,{focused:true});
  assert.ok(first[0]>102600&&first[0]<103100);
  const tail=JSON.stringify({transcription:[{offsets:{from:8000,to:14000},text:"음식을 맛있게 만드는 마법",
    tokens:[{text:"음식을",t_dtw:862},{text:"맛있게",t_dtw:928},{text:"마법",t_dtw:1028}]}]});
  const [ending]=parseSpeech(tail,100000,part.pcm,{focused:true});
  assert.ok(ending[1]>=110840&&ending[1]<=111130);
});

const checked=rows=>{
  const transcription=rows.map(([from,to,text,p])=>({offsets:{from,to},text,tokens:[{text,p}]}));
  const stats={};
  const lines=parseSpeech(JSON.stringify({transcription}),100000,new ArrayBuffer(32000*30),stats);
  return assessment(lines,stats);
};
test("a sustained punctuation dropout near speech gets two bounded overlapping decodes",()=>{
  const window={start:100000,pcm:new ArrayBuffer(32000*30)};
  const dashes=checked(Array.from({length:12},(_,i)=>[2000*i,2000*i+2000,"-",.98]));
  const rows=[[100000,124000,""],[124000,126000,"처음 오셨나요?"]];
  const [left,right]=dropoutWindows(window,rows,dashes);
  assert.ok(left.start>=window.start&&right.start+14000<=124000);
  assert.equal(right.start-left.start,3000);
  assert.ok([left,right].every(p=>p.pcm.byteLength===14000*32));
  assert.deepEqual(dropoutWindows(window,rows,dashes.slice(0,6)),[]);
  assert.deepEqual(dropoutWindows(window,[rows[0]],dashes),[]);
  assert.deepEqual(dropoutWindows(window,[[112000,113000,"이미 복구됨"],...rows],dashes),[]);
  assert.deepEqual(dropoutWindows(window,rows,dashes.map(p=>({...p,word:"안내방송입니다"}))),[]);
});

test("dropout retry only restores corroborated words, leaving conflicting readings excluded",async()=>{
  const speech=new VideoSpeech("."),id="00000000-0000-0000-0000-000000000000",owner={};
  speech.current={id,sessionId:"s",ready:true,owner,controller:new AbortController(),timer:{refresh(){}}};
  const result=items=>JSON.stringify({result:{language:"ko"},transcription:items.map(([from,to,text])=>
    ({offsets:{from,to},text,tokens:[{text,p:.96}]}))});
  const pcm=new ArrayBuffer(32000*30);
  new Int16Array(pcm).fill(3000);
  speech.decode=async(job,w)=>{
    if(w.pcm.byteLength===pcm.byteLength)return result([
      ...Array.from({length:12},(_,i)=>[2000*i,2000*i+2000,"-"]),[24000,26200,"처음 오셨나요?"]]);
    return w.start===106000?result([[4200,6000,"불러주셔서 감사합니다"],[7000,8500,"다음 라운드입니다"]]):
      result([[1200,3000,"불러 주셔서 감사합니다!"],[4000,5500,"마지막 라운드입니다"]]);
  };
  const rows=await speech.handle("video-speech-read",{caller:{webContents:owner},check(){},
    projects:{read(){},clip:()=>({duration:130000})},payload:{id,sessionId:"s",clipId:"game",start:100000,pcm}});
  assert.deepEqual(rows.filter(r=>r[2]).map(r=>r[2]),["불러주셔서 감사합니다","처음 오셨나요?"]);
});

test("a counter-question lost in overlapping speech requires a second matching reading",async()=>{
  const block={start:100000,pcm:new ArrayBuffer(32000*30)};
  const dashes=checked(Array.from({length:12},(_,i)=>[2000*i,2000*i+2000,"-",.98]));
  const rows=[[100000,124000,""],[124000,126000,"그게 정말이야?"]];
  const question=[16500,18000,"왜 죽이셨어요?",.99],reply=[18000,19100,"제가 죽였다고요?",.93];
  for(const match of [true,false]){
    const results=[checked([question,reply]),checked([question]),checked([[18000,19100,match?reply[2]:"제가 봤다고요?",.91]])];
    const starts=[];
    const next=await recoverDropout(block,rows,dashes,async part=>{starts.push(part.start);return results.shift()});
    assert.equal(new Set(starts).size,3);
    assert.equal(next.some(r=>r[2]===reply[2]),match);
    assert.equal(next.some(r=>r[2]===question[2]),true);
    assert.ok(!next.some(r=>r[2]==="제가 봤다고요?"));
  }
});

test("a question with a confirmed reply can be recovered without admitting a competing guess",()=>{
  const first=checked([[1100,2050,"어떤 마법?",.44],[4200,6280,"제가 아는 마법이 있어요.",.95]]);
  const other=checked([[1060,2160,"어떤 마법?",.34],[4230,6210,"제가 아는 마법이 있어요.",.93]]);
  const accepted=[first[1].row];
  const source={pcm:new ArrayBuffer(14000*32),start:100000};
  const context=contextWindow(source,accepted,first,[]);
  assert.ok(context.start<=101100&&context.start+context.pcm.byteLength/32>=106280);
  assert.deepEqual(recover(accepted,other,first).map(r=>r[2]),["어떤 마법?","제가 아는 마법이 있어요."]);
  assert.deepEqual(recover([],other.slice(0,1),first),[]);
  assert.deepEqual(recover(accepted,other,checked([[1100,2050,"어떤 방법?",.95]])),accepted);
});

test("low contrast gets corroboration, not blanket suppression or permission",()=>{
  const pcm=new ArrayBuffer(15000*32),stats={};
  const raw=JSON.stringify({transcription:[{offsets:{from:3000,to:5200},text:"주말에 진짜 사람 많아요",
    tokens:[{text:"주말에",p:.62}]}]});
  const p=assessment(parseSpeech(raw,100000,pcm,stats),stats,{pcm,start:100000});
  assert.ok(needsCheck(p));
  assert.equal(verify(p)[0][2],"");
  assert.equal(verify(p,checked([[3000,5200,"주말에 진짜 사람 많아요.",.93]]))[0][2],"주말에 진짜 사람 많아요");
  assert.equal(verify(p,checked([[3000,5200,"반대편으로 가세요.",.94]]))[0][2],"");
});

test("a follow-up can be checked from the preceding turn without admitting the filtered guess",()=>{
  const first=[102000,103500,"이게 제 장비예요."];
  const part={start:100000,pcm:new ArrayBuffer(30000*32)};
  const turn=checked([[11600,14500,"제 장비는 아니고 빌렸어요.",.83]]);
  const known=[first,[104000,117000,""]];
  const clip=followUpWindow(part,known,turn);
  assert.equal(clip.start,101700);
  assert.equal(clip.start+clip.pcm.byteLength/32,116000);
  assert.deepEqual(recover(known,turn,[]),known);
  const fixed=recover(known,turn,checked([[11700,14100,"제 장비는 아니고 빌렸어요",.74]]));
  assert.deepEqual(fixed,[first,[104000,111600,""],turn[0].row,[114500,117000,""]]);
  assert.equal(followUpWindow(part,fixed,turn),undefined);
  assert.equal(followUpWindow(part,known,checked([[15500,17200,"다른 장소에서 만났어요",.96]])),undefined);
  assert.equal(followUpWindow(part,known,checked([[11500,13200,"관람객 여러분께 안내 말씀 드립니다",.98]])),undefined);
});

test("a noisy long one-syllable guess cannot manufacture a reply, while a short reply survives",()=>{
  const first=checked([[0,1850,"좋아요?",.91],[1900,4800,"네",.46],[5000,5520,"네",.46]]);
  const second=checked([[1900,4800,"네.",.42],[5000,5520,"네.",.42]]);
  assert.deepEqual(verify(first,second).map(r=>r[2]),["좋아요?","","네"]);
  assert.equal(verify(first,checked([[1900,4800,"네.",.92]]))[1][2],"네");
});

test("two matching onsets reclaim a lost first syllable without crossing a separate turn",()=>{
  const rows=[[100100,101700,""],[101700,103600,"하나 둘 셋"]];
  const local=checked([[900,3500,"하나, 둘, 셋!",.85]]);
  const second=checked([[950,4200,"하나 둘 셋",.89]]);
  assert.deepEqual(recover(rows,local,second),[[100100,100900,""],[100900,103600,"하나 둘 셋"]]);
  const prior=[[100100,101700,"준비하세요"],rows[1]];
  assert.deepEqual(recover(prior,local,second),prior);
  assert.deepEqual(recover(rows,local,checked([[950,4200,"하나 둘 셋",.48]])),rows);
  assert.deepEqual(recover(rows,local,checked([[1650,4200,"하나 둘 셋",.98]])),rows);
  assert.deepEqual(rows,[[100100,101700,""],[101700,103600,"하나 둘 셋"]]);
});

test("short local passes can find multiple uncovered conversations in a busy two-minute block",()=>{
  const levels=Array(6000).fill(42);
  for(const i of [500,1350,2500,4100,5200])levels.fill(63,i,i+73);
  const part={pcm:new ArrayBuffer(120000*32),start:100000,levels};
  const known=Array.from({length:7},(_,j)=>[108000+800*j,108700+800*j,"대화"]);
  const windows=recoveryWindows(part,known);
  assert.equal(windows.length,4);
  assert.equal(recoveryWindows(part,known,[],2).length,2);
  assert.ok(windows.every((p,i)=>p.start>=part.start&&p.start+14000<=220000&&
    !windows.slice(0,i).some(w=>Math.abs(w.start-p.start)<12000)));
  assert.deepEqual(recoveryWindows(part,[[100100,219900,"계속 말합니다"]]),[]);
});

test("numbered takes resolve only inside the reviewed scope and stop at a cleared line",()=>{
  const {projects,payload,project,range}=setup();
  range.dialogue=[[5100,6200,"어디였어요?"],[6350,8100,"전기실에 있었어요."],[8200,8500,""],
    [8500,10500,"누가 같이 있었죠?"],[10500,13000,"노랑을 봤어요."],
    [16500,17800,"다시 확인할까요?"],[17900,19200,"그래요."]];
  const {video}=prepareSequence(projects,null,payload,pass);
  const arc=[6350,8500,17900].map(at=>({heading:"대화",story:"경로 확인",beats:[{source:"S1",at}]}));
  const cuts=arc.map((_,i)=>({chapter:i+1,source:"S1",take:i+1,why:"동선 확인 "+i}));
  video.complete({id:"x"},JSON.stringify({format:"source",cuts}),{title:"동선",format:"source",arc,credits:[]});
  assert.equal(project.montage.cuts.length,3);
  assert.ok(project.montage.cuts[0].end<=8200&&project.montage.cuts[1].start>=8500);
  assert.equal(project.montageIdea.dialogue.length,6);
  assert.deepEqual(project.montage.cuts.map(c=>c.evidenceMs),[5100,8500,16500]);
  assert.doesNotMatch(JSON.stringify(project.montage),/"take"|spokenAt|exchange/);
  const scope={...range,id:"S1",lines:range.dialogue,sampledAt:new Set([5100]),exchanges:[[5100,6350]]};
  for(const take of [0,1,2,1.5,"1"])assert.equal(normalizePlan({format:"source",cuts:[{source:"S1",take}]},[scope]),null);
});

test("explicit exchanges select entire conversations while redactions and unshared words break the run",()=>{
  const {projects,payload,project,range}=setup();
  range.dialogue=[[5100,6200,"몇 시에 왔어요?"],[6350,8100,"아침에 왔어요."],[8200,8500,""],
    [8500,12000,"지금 몇 시죠?"],[12000,13600,"오후 세 시요."],[16500,19200,"이제 갈게요."]];
  const {video}=prepareSequence(projects,null,payload,pass);
  const source=JSON.parse(video.prompt.user).orderedSources[0];
  assert.deepEqual(source.exchanges,[[5100,6350],[8500,12000]]);
  const noMiddle={lines:source.dialogue,sampledAt:new Set([5100,8500,12000]),excluded:[]};
  assert.deepEqual(exchangesFor(noMiddle),[[8500,12000]]);
  const arc=[5100,8500,16500].map((at,i)=>({heading:"단락 "+i,story:"내용 "+i,beats:[{source:"S1",at}]}));
  const cuts=[{start:5000,end:8500,exchange:[5100,6350]},{start:8100,end:15200,exchange:[8500,12000]},
    {start:16200,end:19700,spokenAt:[16500]}].map((c,i)=>({...c,source:"S1",chapter:i+1,evidenceMs:arc[i].beats[0].at,why:"대화 선정 "+i}));
  video.complete({id:"x"},JSON.stringify({format:"source",cuts}),{title:"시간",format:"source",arc,credits:[]});
  assert.equal(project.montage.cuts.length,3);
  assert.ok(project.montage.cuts[0].end<=8200&&project.montage.cuts[1].start>=8500);
  assert.equal(project.montageIdea.dialogue.length,5);
  assert.doesNotMatch(JSON.stringify(project.montage),/exchange|spokenAt/);
  const fake=normalizePlan({format:"source",cuts:[{start:5000,end:14000,exchange:[5100,12000],evidenceMs:5100}]},range);
  assert.ok(storyAudio(fake.cuts[0],noMiddle,[]).every(p=>p.mute));
});

test("automatic dialogue-led edits compress long strings of inserts, preserving actions, anchors and requested timing",()=>{
  const words=[1000,3000,33000,36000,39000].map(t=>[t,t+1200,"발언 "+t]);
  const frames=[8000,13200,17500,22500,26000];
  const range={id:"S1",start:0,end:45000,times:[frames],lines:words,sampledAt:new Set(words.map(([a])=>a)),excluded:[]};
  const beats=values=>values.map(at=>({at,source:range.id}));
  const arc=[[1000,3000,8000,13200],[17500,22500,26000,33000],[36000,39000]]
    .map((times,i)=>({heading:"소제목 "+i,story:"이야기 "+i,beats:beats(times)}));
  const cuts=arc.flatMap((part,i)=>part.beats.map(({at})=>{
    const frame=frames.includes(at);
    return {source:"S1",chapter:i+1,evidenceMs:at,why:"편집 근거 "+at,spokenAt:frame?[]:[at],
      start:frame?at-2000:at,end:at+(frame?at===26000?6000:2600:1200),holdAction:at===26000};
  }));
  const run=brief=>assembleStory(normalizePlan({format:"source",cuts},[range]),
    {format:"source",arc,title:"문답",brief},[range]).cuts;
  const paced=run("알아서 편집해 줘"),fixed=run("40초 길이로 편집해 줘");
  assert.deepEqual(paced.filter(c=>!c.mute).map(c=>[c.start,c.end]),words.map(([a,b])=>[a,b]));
  assert.ok(paced.every(c=>c.start<=c.evidenceMs&&c.evidenceMs<c.end));
  assert.equal(paced.length,cuts.length);
  assert.ok(paced.filter(c=>c.mute&&!c.holdAction).every(c=>c.end-c.start<3000));
  assert.ok(fixed.filter(c=>c.mute).every(c=>c.end-c.start>=4600));
  assert.equal(paced.find(c=>c.holdAction).end,32000);
  assert.equal(paced.find(c=>c.holdAction).start,24000);
});
test("conflicting hall audio, announcements and disjoint recognition times are withheld locally",()=>{
  const first=checked([[0,1800,"어떤 마법?",.95],[1800,4000,"방송 다 시켰어요",.5],
    [4100,6000,"관람객 여러분께 안내 말씀 드립니다.",.98],[6500,9800,"음식을 맛있게 만드는 마법",.51]]);
  const second=checked([[1800,4000,"여기 서 주세요",.88],[6500,8100,"음식을 맛있게",.84],
    [8100,9800,"만드는 마법",.77],[11000,13000,"방송 다 시켰어요",.96]]);
  assert.ok(needsCheck(first));
  const rows=verify(first,second);
  assert.deepEqual(rows.map(r=>r[2]),["어떤 마법?","","음식을 맛있게 만드는 마법"]);
  assert.deepEqual(verify(first).filter(r=>r[2]).map(r=>r[2]),["어떤 마법?"]);
  assert.equal(quality("오늘은 처음으로 안내 방송을 녹음해 봐요").unsafe,false);
  assert.equal(quality("감사합니다!").unsafe,false);
  assert.equal(quality("이곳에서 ".repeat(6)).unsafe,true);
  assert.equal(quality("이곳은 이곳에서 이곳에서 이곳을 가진 곳입니다.").unsafe,true);
  const pcm=Int16Array.from([1000,2000,2200,-32768,32767,455]);
  const copy=pcm.slice(),other=new Int16Array(speechBand(pcm.buffer));
  assert.deepEqual(pcm,copy);
  assert.notDeepEqual(other,copy);
  assert.equal(other.length,pcm.length);
});

test("a pair of alternating decoder loops is not a confident conversation",()=>{
  const loop=Array.from({length:12},(_,i)=>[2000*i,2000*(i+1),i%3?"아직 안 갔어요.":"뭔가 지금 안 갔어요.",.96]);
  assert.deepEqual(verify(checked(loop)),[[100000,124000,""]]);
  assert.equal(verify(checked(loop.slice(0,2))).filter(r=>r[2]).length,2);
});

test("selected story cuts cannot sweep in a digression through handles, captions or dialogue exports",()=>{
  const {projects,payload,project,range}=setup();
  range.dialogue=[[5100,6200,"예전 건물인데"],[6200,8100,"열쇠 찾았어요?"],[8100,9300,"점심은 뭐죠?"],
    [9300,10900,"서랍을 열어 볼게요."],[10900,11300,""],[11300,12700,"텅 비었네요."],
    [13000,15100,"주차장은 건너편이에요."],[15700,18200,"주머니에 있었네요."]];
  const {video}=prepareSequence(projects,null,payload,pass);
  const arc=[6200,11300,15700].map((at,i)=>({heading:"장면 "+i,story:"이야기 "+i,beats:[{source:"S1",at}]}));
  const shot=(chapter,start,end,spokenAt)=>({chapter,source:"S1",start,end,spokenAt,evidenceMs:spokenAt[0],why:"장면 근거 "+chapter});
  video.complete({id:"x"},JSON.stringify({format:"source",cuts:[
    shot(1,5400,10800,[6200,9300]),shot(2,10950,14600,[11300]),shot(3,15000,17500,[15700])
  ]}),{title:"열쇠",arc,credits:[],format:"source"});
  const {montage,montageIdea}=project;
  assert.deepEqual(montage.cuts.map(c=>[c.start,c.end]),[[6200,8100],[9300,10900],[11300,12840],[15440,18200]]);
  assert.doesNotMatch(JSON.stringify([montage,montageIdea]),/점심|건물|주차장|spokenAt/);
  assert.equal(montageIdea.dialogue.length,4);
  const files=editFiles(montage,"mp4",[{id:range.clipId,offset:0}],"",true,30,montageIdea.dialogue);
  for(const name of ["captions.srt","dialogue.srt"]){
    const srt=files.get(name).toString();
    assert.doesNotMatch(srt,/점심|건물|주차장/);
    assert.match(srt,/열쇠/);assert.match(srt,/주머니/);
  }
});

test("visual evidence, withheld speech and guessed line IDs never open the microphone",()=>{
  const scope={id:"S1",start:0,end:18000,times:[[7100,11200]],
    lines:[[1000,3100,"도전해 봐요."],[7100,9200,"옆 건물."],[12300,15000,"성공했어요."]],
    excluded:[[10100,12000]],sampledAt:new Set([1000,12300])};
  const frame={source:"S1",chapter:2,start:6200,end:10100,evidenceMs:7100};
  for(const spokenAt of [[],[7100],[7132],undefined]){
    const [picture]=storyAudio({...frame,spokenAt},scope,[{source:"S1",at:7100}]);
    const plan=reviewPlan({cuts:[picture]},[scope],{lockDialogue:true});
    subtitlePlan(plan,[scope]);
    assert.equal(plan.cuts[0].mute,true);
    assert.equal(plan.cuts[0].captions,undefined);
  }
  const guarded=storyAudio({...frame,start:10400,end:11900,evidenceMs:11200},scope,[]);
  assert.equal(guarded[0].mute,true);
  const explicit=storyAudio({...frame,start:0,end:16200,spokenAt:[1000,7111,12300]},scope,[]);
  assert.deepEqual(explicit.map(c=>[c.start,c.end]),[[740,3240],[12040,15140]]);
});

test("speech handles recover the first syllable while respecting the chosen in/out and user removals",()=>{
  const input=[[0,900,""],[900,2180,"다시 보러 갑니다."],[2180,2480,""]];
  const rows=alignSpeechTails(input,new Int16Array(3000*16),0);
  assert.deepEqual(rows,[[0,640,""],input[1],[2270,2480,""]]);
  const shot={source:"S1",start:670,end:2400,spokenAt:[900]};
  const range={lines:[rows[1]],sampledAt:new Set([900]),excluded:[rows[0],rows[2]]};
  const [cut]=storyAudio(shot,range,[]);
  assert.deepEqual([cut.start,cut.end],[670,2270]);
  const [manual]=storyAudio(shot,{...range,excluded:[[0,900],[2180,2480]]},[]);
  assert.deepEqual([manual.start,manual.end],[900,2180]);
});

test("PCM is mono 16 kHz and speech timestamps remain in source time across blocks",()=>{
  const audio=new Int16Array(16000*4);
  audio.fill(500,0,16000);audio.fill(700,32000);
  const wav=wave(audio.buffer);
  assert.equal(wav.readUInt32LE(24),16000);
  assert.equal(wav.readUInt32LE(40),128000);
  assert.equal(wav.readUInt16LE(22),1);
  const json=JSON.stringify({transcription:[{offsets:{from:0,to:4300},text:"처음입니다. 다시 만나요."}]});
  assert.deepEqual(parseSpeech(json,100500,audio.buffer),[[100500,101700,"처음입니다."],[102320,104500,"다시 만나요."]]);
  assert.deepEqual(parseSpeech('{"transcription":[]}',5000,audio.buffer),[]);
  assert.throws(()=>parseSpeech("not json",0,audio.buffer),/읽을 수/);
});

test("no speech data or command is accepted without the matching owner and session",async()=>{
  const worker=new VideoSpeech(".");
  const caller={webContents:new EventEmitter()};
  const payload={id:require("node:crypto").randomUUID(),sessionId:"s"};
  worker.current={...payload,owner:caller.webContents,ready:true};
  await assert.rejects(worker.handle("video-speech-read",{caller:{webContents:{}},payload}),/만료/);
  await assert.rejects(worker.handle("video-speech-read",{caller,payload:{...payload,sessionId:"other"}}),/만료/);
  await assert.rejects(worker.handle("video-speech-read",{caller,payload:{...payload,clipId:"one",start:0,pcm:new ArrayBuffer(33)},projects:setup().projects}),/구간/);
});

test("only authorized in-range speech reaches single and multi-video prompts, including optional corrections",()=>{
  const {projects,range,payload}=setup();
  range.dialogue=[[0,5100,"before"],...lines,[16000,19000,"repeat"],[18000,20001,"after"]];
  const redact=v=>v.replace("상자","빨간 상자");
  const single=prepareVideo(projects,null,{...range,prompt:"질문"},redact).video;
  const multi=prepareSequence(projects,null,payload,redact).video;
  const one=JSON.parse(single.prompt.user).dialogue;
  assert.equal(one.length,3);
  assert.equal(one[1][2],"빨간 상자 안은 비었습니다.");
  assert.deepEqual(JSON.parse(multi.prompt.user).orderedSources[0].dialogue,one);
  assert.doesNotMatch(multi.prompt.user,/do-not-transmit|local-only|before|repeat|after/);
  assert.deepEqual(dialogueFor([[0,3," "],[3,6,""]],0,6,pass),[]);
  single.complete({id:"a"},JSON.stringify({format:"source",cuts:[{start:16400,end:17600,speed:2,mute:true}]}));
  assert.deepEqual(projects.read().clips[0].ideas[0].dialogue,[[range.clipId,...lines[2]]]);
});

test("a review or cancel sends nothing and opt-out strips all speech from the prepared video",async()=>{
  const {projects,payload}=setup();
  let choice,submitted;
  const service={currentJob:()=>null,redact:pass,analysisSelection:()=>({config:{mode:"api",model:"vision"},provider:{name:"test"}}),
    adapterBinding:()=>({adapter:{api:{imageInput:"jpeg-v1"},provider:{id:"test"}}}),
    startAnalysis:(_,job)=>{submitted=job.video;}};
  const run=()=>runVideo({payload,projects,service,session:null,check(){},dialog:{showMessageBox:async()=>choice}});
  choice={response:1,checkboxChecked:true};
  assert.deepEqual(await run(),{review:true});assert.equal(submitted,undefined);
  choice={response:0};assert.deepEqual(await run(),{canceled:true});assert.equal(submitted,undefined);
  choice={response:2};await run();assert.doesNotMatch(submitted.prompt.user,/열쇠|주머니|dialogue/);
  assert.equal(submitted.speech.sent,0);
  submitted.complete({id:"opt-out"},JSON.stringify({format:"source",cuts:[{start:16500,end:17500,source:"S1"}]}));
  assert.equal(projects.read().montageIdea.dialogue,undefined);
  choice={response:1};await run();assert.match(submitted.prompt.user,/주머니/);
});

test("dialogue is valid story evidence without matching frame times and survives missing chapters",()=>{
  const {projects,payload}=setup();
  const {video}=prepareSequence(projects,null,payload,pass);
  const structure=lines.map(([at,,label])=>({source:"S1",at,label}));
  const options=["추적","결말"].map((title,i)=>({title,logline:"시점"+i,question:"질문"+i,
    arc:(i?[3,2,1]:[1,2,3]).map(n=>({heading:"단락 "+n,story:structure[n-1].label,beats:[n]}))}));
  const brief=parseDirections(JSON.stringify({summary:"열쇠 찾기",structure,options}),JSON.parse(video.prompt.user),[]);
  assert.deepEqual(brief.structure[2].line,lines[2]);
  const selected=brief.options[1];
  const arc=selected.arc.map(p=>({...p,beats:p.beats.map(n=>brief.structure[n-1])}));
  const ranges=[{id:"S1",start:5000,end:20000,times:[shots[0].times],lines}];
  const plan=assembleStory(null,{...selected,arc},ranges);
  assert.deepEqual(plan.cuts.map(c=>[c.start,c.end]),[[16000,19000],[9000,11500],[6100,8300]]);
  const answer={format:"source",cuts:[{source:"S1",chapter:1,start:16000,end:16700,evidenceMs:16000,
    why:"열쇠가 주머니에서 나온다",speed:3,mute:true,fade:true,gainDb:-30}]};
  video.complete({id:"test"},JSON.stringify(answer),{...selected,arc,credits:[]});
  const {montage,montageIdea}=projects.read();
  assert.equal(montage.cuts[0].end,19000);
  assert.ok(!montage.cuts[0].mute&&!montage.cuts[0].speed&&!montage.cuts[0].gainDb&&!montage.cuts[0].fade);
  const file=editFiles(montage,"mp4",[{id:"local-only",offset:0}],"",true,30,montageIdea.dialogue).get("dialogue.srt").toString();
  assert.match(file,/00:00:00,000 --> 00:00:03,000\r\n주머니/);
  assert.ok(file.indexOf("상자")<file.indexOf("열쇠"));
});

test("a verified ending after the requested 24 beats still anchors the last story choice",()=>{
  const dialogue=Array.from({length:26},(_,i)=>[i*1000,i*1000+900,"대사 "+i]);
  const structure=dialogue.map(([at,,label])=>({source:"S1",at,label}));
  const option=(title,n)=>({title,logline:title,question:title+"?",arc:[1,2,n].map(i=>({
    heading:"장면 "+i,story:title+" "+i,beats:[i]
  }))});
  const input={orderedSources:[{source:"S1",dialogue,sheetsMs:[]}]};
  const data={structure,summary:"구독자와 만남",options:[option("첫 만남",3),option("운동",4),option("마지막 인사",26)]};
  const parse=()=>parseDirections(JSON.stringify(data),input,[]);
  assert.equal(parse().options.length,3);
  assert.deepEqual(parse().structure[25].line,dialogue[25]);
  structure[25].at+=1;
  assert.equal(parse().options.length,2);
});

test("a two hour recording preserves a dense transcript while still limiting oversized submissions",()=>{
  const {projects,payload,project,range}=setup();
  range.end=project.clips[0].duration=7200000;
  range.dialogue=Array.from({length:2100},(_,i)=>[6000+i*3000,8000+i*3000,"그때 어디 있었나요? "+i]);
  assert.ok(speechContext([{lines:range.dialogue}]).sent<2100);
  const {video}=prepareSequence(projects,null,payload,pass);
  const src=JSON.parse(video.prompt.user).orderedSources[0];
  assert.deepEqual(src.dialogue,range.dialogue);
  assert.equal(video.speech.sent,2100);
  assert.equal(src.dialogueExcerpt,undefined);
  range.dialogue=range.dialogue.map(([a,b,t])=>[a,b,t.repeat(3)]);
  const large=prepareSequence(projects,null,payload,pass).video;
  const excerpt=JSON.parse(large.prompt.user).orderedSources[0];
  assert.equal(excerpt.dialogueExcerpt,true);
  assert.ok(JSON.stringify(excerpt.dialogue).length<=96001);
  assert.deepEqual(excerpt.dialogue.at(-1),range.dialogue.at(-1));
});

test("large sessions use bounded ordered excerpts from every source and preserve the ending",()=>{
  const long=Array.from({length:5000},(_,i)=>[i*1000,i*1000+900,"질문입니다. "+i]);
  const context=speechContext([{lines:long},{lines}]);
  assert.ok(context.sent<context.total);
  assert.equal(context.fields[0].dialogueExcerpt,true);
  assert.deepEqual(context.fields[0].dialogue.at(-1),long.at(-1));
  assert.deepEqual(context.fields[1].dialogue,lines);
  assert.ok(JSON.stringify(context.fields).length<48500);
  const counts=Array.from({length:6},(_,i)=>context.fields[0].dialogue.filter(([a])=>
    Math.floor(a*6/5000000)===i).length);
  assert.ok(Math.max(...counts)<Math.min(...counts)*1.16);
});

test("a short interview edit does not reinsert every supporting line and an omitted digression",()=>{
  const rows=Array.from({length:8},(_,i)=>[i*10000,i*10000+9000,"대화 "+i]);
  const beat=i=>({source:"S1",at:rows[i][0]});
  const arc=[[0,1],[2,3],[4,5],[6,7]].map((ids,i)=>({heading:"장 "+i,story:"이야기 "+i,beats:ids.map(beat)}));
  const selected={title:"인터뷰",format:"source",arc,note:"30초로 줄여 줘"};
  const proposal={cuts:[1,2,7].map(i=>({chapter:Math.floor(i/2)+1,source:"S1",start:rows[i][0],end:rows[i][1],evidenceMs:rows[i][0]}))};
  const plan=assembleStory(proposal,selected,[{id:"S1",start:0,end:80000,lines:rows,times:[[0]]}]);
  assert.deepEqual(plan.cuts.map(c=>c.start),[10000,20000,70000]);
  assert.deepEqual(plan.cuts.map(c=>c.chapter),[1,2,3]);
  assert.deepEqual(plan.story.map(p=>p.heading),["장 0","장 1","장 3"]);
  assert.equal(plan.restored,undefined);
});

test("no repeated note hallucination or material past the decoded block is treated as speech",()=>{
  const raw=JSON.stringify({transcription:[
    {offsets:{from:0,to:2000},text:"O".repeat(90)},
    {offsets:{from:2000,to:4100},text:"[음악]"},
    {offsets:{from:5000,to:6000},text:"범위 밖"},
  ]});
  assert.deepEqual(parseSpeech(raw,34000,new ArrayBuffer(4000*32)),[]);
});

test("a silent stream intro and isolated clicks do not decide language or shift source time",()=>{
  const audio=new Int16Array(16000*72);
  audio[1600]=32000;
  assert.equal(speechWindow(audio.buffer,0),undefined);
  audio.fill(125,16000*57,16000*65);
  const part=speechWindow(audio.buffer,7200000);
  assert.equal(part.start,7256760);
  assert.equal(part.pcm.byteLength/32,8480);
  const raw=JSON.stringify({transcription:[{offsets:{from:240,to:8240},text:"마이크 켜졌나요?"}]});
  const [[a,b]]=parseSpeech(raw,part.start,part.pcm);
  assert.ok(a>=7256760&&a<=7257000&&b>=7265000&&b<=7265240);
  assert.equal(speechWindow(part.pcm,part.start).pcm,part.pcm);
});

test("a token-aligned seam preserves a soft ending after a misleading earlier quiet valley",()=>{
  const pcm=new Int16Array(16000*4).fill(2400);
  pcm.fill(0,1800*16,2020*16);
  pcm.fill(40,2240*16,2380*16);
  const raw=JSON.stringify({transcription:[
    {offsets:{from:0,to:1900},text:"오랜만이에요.",tokens:[{text:"오랜",t_dtw:30},{text:"요",t_dtw:214},{text:".",t_dtw:310}]},
    {offsets:{from:1900,to:4000},text:"그러게요.",tokens:[{text:"[_TT]",t_dtw:220},{text:"그러",t_dtw:246},{text:"게요",t_dtw:375}]}
  ]});
  const rows=parseSpeech(raw,7200000,pcm.buffer);
  assert.equal(rows[0][1],rows[1][0]);
  assert.ok(rows[0][1]>=7202280&&rows[0][1]<=7202340);
});

test("repeated ASR loops are discarded before review but genuine replies and user edits survive",()=>{
  const group=Array.from({length:15},(_,i)=>[i*900,i*900+890,"같은 문장만 반복합니다."]);
  const after=[14000,15700,"진짜요?"];
  assert.deepEqual(cleanRepeats([...group,after]),[after]);
  assert.deepEqual(cleanRepeats(group.slice(0,3)),group.slice(0,3));
  assert.deepEqual(cleanRepeats(Array.from({length:8},(_,i)=>[i*2300,i*2300+1270,"아야."])),[]);
  assert.deepEqual(cleanRepeats([[0,6,"방금 말했어."],[6,1530,"방금 말했어."]]),[[6,1530,"방금 말했어."]]);
  assert.deepEqual(dialogueFor(group,0,20000,pass),group);
  const stats={};
  const raw=JSON.stringify({transcription:group.map(([from,to,text])=>({offsets:{from,to},text}))});
  assert.deepEqual(parseSpeech(raw,0,new Int16Array(16000*15).fill(800).buffer,stats),[]);
  assert.equal(stats.repeated,true);
});

test("a short Korean exchange and a split clause survive without a repeated word on the next shot",()=>{
  const range={start:0,end:15000,lines:[
    [100,1200,"어제 봤던 거?"],[1200,1550,"네"],[1680,3300,"그거 진짜 힘들어서"],
    [3400,4800,"다음에 하려고요."],[4800,6550,"무리하면 안 돼요."],
    [9600,11000,"새 장비를"],[11000,12400,"오늘 샀어요."]
  ]};
  const plan=reviewPlan({cuts:[
    {start:1820,end:3160,evidenceMs:1680},
    {start:4230,end:6410,evidenceMs:4800},
    {start:11200,end:12100}
  ]},range);
  assert.deepEqual(plan.cuts.map(c=>[c.start,c.end]),[[100,4800],[4800,6550],[9600,12400]]);
  const tiny=reviewPlan({cuts:[{start:1150,end:1280}]},range);
  assert.ok(tiny.cuts[0].end>tiny.cuts[0].start);
});

test("automatic speech subtitles stay on source words after long-source edits, trims, speed and ZIP export",()=>{
  const base=9500000;
  const rows=Array.from({length:12},(_,i)=>[base+i*2200,base+i*2200+1800,"장면 "+(i+1)+"입니다."]);
  const range={id:"S1",start:0,end:10800000,lines:rows};
  const cut={source:"S1",start:base,end:rows.at(-1)[1],caption:"겹치면 안 돼요.",dialogueCaptions:"top"};
  const plan={format:"source",cuts:[cut]};
  subtitlePlan(plan,[range]);
  const ready=normalizePlan(plan,[range]);
  const [shot]=ready.cuts;
  assert.equal(shot.captions.length,12);
  assert.ok(shot.captions.every(c=>c.style==="speech"&&c.position==="top"));
  assert.equal(closingFadeMs(shot),0);
  assert.equal(closingFadeMs({...shot,end:shot.end+300,speed:2}),150);
  assert.equal(closingFadeMs({}),550);
  const [a,b]=divide(shot,base+4400);
  assert.equal(textRuns(a,4400).length,2);
  assert.equal(textRuns(b,22000)[0].text,"장면 3입니다.");
  const fast=textRuns({...shot,start:base+2200,speed:2},11900);
  assert.deepEqual([fast[0].text,fast[0].start,fast[0].end],["장면 2입니다.",0,900]);
  const files=editFiles(ready,"mp4",[{id:"S1",offset:0}],"",true,30,rows.map(row=>["S1",...row]));
  const srt=files.get("captions.srt").toString();
  assert.match(srt,/00:00:24,200 --> 00:00:26,000\r\n장면 12입니다/);
  assert.equal((srt.match(/-->/g)||[]).length,12);
  assert.doesNotMatch(srt,/겹치면/);
  assert.deepEqual(files.get("dialogue.srt"),files.get("captions.srt"));
});

test("withheld dialogue, embedded captions, silent edits and opt-out do not burn new text",()=>{
  for(const field of [{dialogueCaptions:"embedded"},{dialogueCaptions:"off"},{mute:true},{}]){
    const cut={...field,start:5000,end:20000};
    subtitlePlan({format:"vertical",cuts:[cut]},{lines:Object.keys(field).length?lines:[]});
    assert.equal(cut.captions,undefined);
  }
});

test("two short speaking turns share one cue without sitting on the same line",()=>{
  const plan={format:"source",cuts:[{start:0,end:2100}]};
  subtitlePlan(plan,{lines:[[0,2100,"-주문했어? - 네."]]});
  assert.equal(textRuns(plan.cuts[0],2100)[0].text,"- 주문했어?\n- 네.");
});

test("a voiced suffix can continue beyond the recognized seam even with crowd noise underneath",()=>{
  const signal=new Int16Array(16*4700);
  for(let i=0;i<signal.length;i++){
    const ms=i/16;
    const speaking=ms<2360||ms>2490;
    signal[i]=Math.sin(i*.14)*(speaking?2400:350)+Math.sin(i*.87)*230;
  }
  const offset=5_340_000;
  const rows=[[offset,offset+2000,"가격이래요."],[offset+2000,offset+4700,"이건요?"]];
  const adjusted=alignSpeechTails(rows,signal,offset);
  assert.equal(adjusted[0][1],adjusted[1][0]);
  assert.ok(adjusted[0][1]>=offset+2360&&adjusted[0][1]<offset+2490);
  assert.equal(rows[0][1],offset+2000);
  const short=[[offset,offset+2000,"대답"],[offset+2000,offset+2270,"네"]];
  assert.deepEqual(alignSpeechTails(short,signal,offset),short);
  assert.deepEqual(alignSpeechTails(rows,signal.subarray(0,16*2000),offset),rows);
});
