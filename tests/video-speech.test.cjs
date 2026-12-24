"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {wave,parseSpeech,VideoSpeech,speechWindow,cleanRepeats}=require("../electron/video-speech.cjs");
const {quality,assessment,verify,needsCheck,speechBand,recover,recoveryWindow,recoveryWindows,dropoutWindows,recoverDropout,contextWindow,followUpWindow}=require("../electron/video-speech-check.cjs");
const {alignSpeechTails,packetClock}=require("../electron/video-seams.mjs");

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
  await assert.rejects(worker.handle("video-speech-read",{caller,payload:{...payload,clipId:"one",start:0,pcm:new ArrayBuffer(33)},projects:{read(){},clip:()=>({duration:25000})}}),/구간/);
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
  const stats={};
  const raw=JSON.stringify({transcription:group.map(([from,to,text])=>({offsets:{from,to},text}))});
  assert.deepEqual(parseSpeech(raw,0,new Int16Array(16000*15).fill(800).buffer,stats),[]);
  assert.equal(stats.repeated,true);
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
