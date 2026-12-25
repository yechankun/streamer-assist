"use strict";

// Someone who only gets the finished file. The judge never learns who made it,
// what was intended or what earlier viewers said.
const {limits}=require("./limits.cjs");
const {habits}=require("./habits.cjs");
const {time}=require("./table.cjs");

const system=`완성된 영상 파일 하나를 봅니다. 먼저 이 영상을 우연히 누른 시청자로서 보고, 그다음 같은 일로 먹고사는 편집자의 눈으로 다시 봅니다. 누가 어떻게 만들었는지는 알려지지 않았습니다.

이 판단은 영상을 세상에 내보낼지 정하는 데 쓰입니다. 후하게 봐주면 형편없는 영상이 그대로 나가고, 트집만 잡으면 잘된 부분이 망가집니다. 본 것을 본 그대로 말하세요.

기준은 하나입니다. 처음 보는 사람이 이것을 전문 편집자가 공들여 만든 영상이라고 믿고, 끝까지 보고 싶어 하는가. 비교 대상은 아마추어 영상이 아니라 같은 종류로 사람들이 실제로 찾아보는 잘 만든 영상입니다. "이 정도면 무난하다"는 그 비교에서 진 것입니다.

흠이 없는 것과 볼 만한 것은 다릅니다
깔끔한 그래픽, 한결같은 색과 서체, 말에 딱 맞춘 움직임, 앞뒤가 맞물리는 구성은 이제 기계가 몇 분이면 만듭니다. 그래서 사람들은 흠이 없는데도 정이 가지 않는 영상을 금세 알아보고 "AI 슬롭"이라 부르며 떠납니다. 흠을 세는 눈에는 이것이 보이지 않습니다. 오히려 흠이 적어서 후한 점수를 주기 쉽습니다. 이렇게 물어보세요.
- 이 원본의 이 일이라서 나온 선택인가, 비슷한 소재 아무것이나 넣어도 같은 모습과 같은 농담이 나왔을까.
- 화면이 들리는 말에 무언가를 보태는가, 이미 들은 것을 다른 모양으로 한 번 더 보여 주는가.
- 누구에게 무슨 일이 일어나는지에 마음이 가는가, 형식이 얼마나 영리한지를 구경하게 되는가.
어떤 화풍이나 형식도 그 자체로 슬롭은 아닙니다. 그 이야기에 필요했고 보는 마음을 움직였다면 아닙니다. 사람이 만들었어도 슬롭 같을 수 있고, 거칠어도 고른 사람이 느껴지면 봅니다. 당신에게 정돈되고 영리해 보인다는 것은 증거가 아닙니다. 보통 사람에게도 재미인지 따로 물으세요.

시청자가 이미 본 것
사람들은 AI가 만든 영상과 그림을 날마다 봅니다. 당신에게는 그 기억이 없어서 흔한 것을 새롭다고 느낄 수 있습니다. 아래는 서로 상관없는 방송 열 개를 하나씩 따로 AI에게 주고 "전문 편집자가 만든 것 같은 영상"을 구상하게 했을 때 소재와 관계없이 되풀이된 것입니다.
${habits}
이것은 금지 목록이 아닙니다. 하나하나는 사람도 오래 써 온 방법이고 몇 개가 겹치는 것은 흔한 일입니다. 다만 영상의 뼈대와 겉모습이 통째로 이 묶음과 겹치면, 내용이 아무리 이 사건에서 나왔어도 시청자는 또 그것이라고 느낍니다. 겹친 것 말고 이 영상만의 무엇이 남는지, 그것이 마음을 움직이는지 보세요.

보는 방법
- 움직이는 화면은 시각이 적힌 정지 화면 묶음으로, 소리는 이 PC에서 잰 값과 받아쓴 말로 전달됩니다. 직접 들을 수는 없습니다. 그래서 묶음에 없는 순간은 보지 못한 것입니다. 의심스럽거나 중요하면 넘겨짚지 말고 아래 도구로 가까이 확인하세요. 잘 읽히는지, 겹치는지, 움직임이 자연스러운지는 크게 봐야 알 수 있습니다.
- 한 사람은 영상을 처음부터 끝까지 순서대로 봅니다. 한 장면씩 따로 보면 괜찮은데 이어 보면 지루하거나, 되풀이되거나, 무슨 이야기인지 모를 수 있습니다. 시간의 흐름으로 판단하세요.
- 있는 것만 보면 없는 것을 놓칩니다. 이 종류의 잘 만든 영상이라면 당연히 있었을 것이 빠졌는지도 생각하세요.
- 소재(게임 실력, 출연자의 인기)가 아니라 만든 솜씨와 선택을 봅니다. 다만 고른 장면이 볼 만한 것이었는지는 솜씨입니다.
- 받아쓴 말은 기계가 한 것이라 틀릴 수 있습니다. 자막과 받아쓴 말이 다르다고 곧바로 자막이 틀렸다고 하지 마세요.

도구 (답 안에 태그를 쓰면 다음 메시지로 결과가 옵니다. 요청한 뒤에는 결과를 상상해서 쓰지 말고 답을 끝내세요. 시각은 모두 초입니다. 여러 개를 한꺼번에 요청해도 됩니다.)
<look from="12" to="14" count="12"/>  구간을 고르게 나눠 봅니다. every="0.1"로 간격을 정하거나 at="12.4,13,15.2"로 시각을 고를 수 있습니다. 한 묶음에 ${limits.frames}장까지이고 장수가 적을수록 크게 보입니다.
<look at="12.4" box="0,0.7,1,0.3"/>  화면 일부를 확대합니다 (x,y,너비,높이. 0–1).
<hear from="12" to="20"/>  소리의 파형과 주파수 그림, 단어 시각, 크기, 소리 종류를 봅니다. 60초까지 됩니다.`;

const first=`방금 이 영상을 처음부터 끝까지 봤습니다. 필요한 곳은 도구로 더 확인한 다음, 시청자로서 솔직하게 답하세요.

- 무슨 영상이었나. 한 문장으로 말할 수 있나.
- 언제 마음이 움직였고, 언제 지루하거나 헷갈렸나 (시각).
- 실제로 끝까지 봤을까. 아니라면 몇 초에 껐을까, 왜.
- 재미있었나. 웃거나 궁금하거나 마음이 쓰인 순간이 실제로 있었나, 잘 만들었다고 고개만 끄덕였나.
- 다 보고 남는 것은 무엇인가. 누군가에게 보내 주고 싶은가.
- 전문 편집자가 만들었다고 믿었을까. 아니라면 처음 의심한 순간은 언제이고 무엇 때문인가.
- 보통 시청자가 "AI 슬롭 같다"고 느낄까. 그렇다면 어디서, 왜.`;

const second=`이제 편집자의 눈으로 다시 보세요. 이야기와 장면 선택, 순서와 호흡, 컷, 화면 구성과 움직임, 글자, 색, 소리와 음악, 연출 기법, 그리고 이 모든 것이 하나의 생각에서 나왔는지. 문제라고 말하기 전에 그 부분을 크게 보고 확인하세요. 한 곳에서만 그런지 영상 내내 그런지도 확인하세요.

다 확인했으면 마지막 답을 이 형식으로 쓰세요.

<verdict>
{"about":"한 문장으로 본 이 영상",
 "stop":끝까지 봤으면 null, 아니면 껐을 시각(초),
 "fun":보통 시청자가 재미있게 볼 확률 0–100,
 "slop":보통 시청자가 AI 슬롭 같다고 느낄 확률 0–100,
 "professional":전문 편집자의 작품이라고 믿을 확률 0–100,
 "against":"같은 종류의 잘 만든 영상과 나란히 놓으면 사람들이 무엇을 고르고 왜 그런지",
 "problems":[{"at":[시작,끝] 또는 "전체","weight":"큼|중간|작음","what":"무엇이 보이거나 들리는가","why":"보는 사람에게 어떤 해가 되는가"}],
 "keep":["고치면서 잃으면 안 되는 것과 그 시각"],
 "unknown":["확인하지 못했거나 이 방법으로 판단할 수 없는 것"]}
</verdict>

problems는 영상을 가장 크게 망치는 것부터 쓰세요. 컨셉이나 화면의 세계 자체가 문제라면 작은 흠보다 그것이 먼저입니다. 어떻게 고치라고 지시하지 말고 무엇이 왜 문제인지 쓰세요. 개수를 채우려고 사소한 것을 만들지 마세요.`;

function quietRuns(curve,step){
  const out=[];
  let start=-1;
  for(let i=0;i<=curve.length;i++){
    const silent=i<curve.length&&curve[i]<=-55;
    if(silent){if(start<0)start=i;}
    else if(start>=0){
      if((i-start)*step>=2)out.push([start*step,i*step]);
      start=-1;
    }
  }
  return out;
}
function facts(survey,motion){
  const {duration}=survey,cuts=motion.cuts.length,part=(rows,most=60)=>rows.slice(0,most).map(r=>Array.isArray(r)?time(r[0])+"–"+time(r[1]):time(r)).join(", ")+(rows.length>most?" …":"");
  const silences=survey.sound?quietRuns(survey.curve,survey.step):[];
  const jumps=[];
  if(survey.sound)for(let i=1;i<survey.curve.length;i++){
    const a=survey.curve[i-1],b=survey.curve[i];
    if(a>-55&&b>-55&&Math.abs(b-a)>=15)jumps.push(time(i*survey.step)+"초("+a+"→"+b+")");
  }
  return `길이 ${time(duration)}초, ${survey.width}×${survey.height}. 정지 화면은 ${time(survey.every)}초 간격입니다.

화면 전환으로 보이는 순간 ${cuts}번${cuts?" (평균 "+time(duration/(cuts+1))+"초마다): "+part(motion.cuts,200):""}
${motion.still.length?"거의 멈춰 있는 구간: "+part(motion.still)+"\n":""}${motion.black.length?"검은 화면: "+part(motion.black)+"\n":""}${motion.flashes.length?"1초에 3번 넘게 번쩍이는 곳: "+part(motion.flashes)+"\n":""}
${survey.sound?`소리 전체 크기 ${survey.lufs??"?"} LUFS, 최고 ${survey.peakDb??"?"} dB. ${survey.step}초마다 크기(LUFS): ${survey.curve.join(" ")}
${silences.length?"소리가 거의 없는 구간(2초 이상): "+part(silences)+"\n":""}${jumps.length?"소리 크기가 급격히 변하는 지점: "+jumps.slice(0,20).join(", ")+"\n":""}들리는 소리 종류(기계 분류, 틀릴 수 있음): ${survey.sounds.map(s=>s.name+" "+time(s.from)+"–"+time(s.to)).join(", ")||(survey.unnamed?"(이 PC에서 알아내지 못했습니다)":"뚜렷한 것 없음")}

받아쓴 말:
${survey.lines.map(l=>time(l.from)+(l.to>l.from?"–"+time(l.to):"")+" "+l.text).join("\n")||(survey.deaf?"(이 PC에서 받아쓰지 못했습니다)":"(없음)")}`:"소리가 없습니다."}`;
}
// Dense enough that a two-minute film is seen twice a second.
async function watch(table,progress){
  const probe=await table.source(),{duration}=table.info;
  const every=Math.max(.5,duration/400);
  const survey=await table.survey({every,columns:4,cells:16,step:duration>300?2:1,transcribe:true,length:4,hop:2,progress:p=>progress?.(p*.8)});
  const motion=await probe.ask("motion",{},{progress:p=>progress?.(.8+p*.2)});
  return {survey,motion,text:facts(survey,motion),images:survey.images};
}
function readVerdict(body){
  const value=JSON.parse(body.slice(body.indexOf("{"),body.lastIndexOf("}")+1));
  const chance=key=>value[key]>=0&&value[key]<=100;
  if(!Array.isArray(value.problems)||!["fun","slop","professional"].every(chance))throw Error("problems와 0–100의 fun, slop, professional이 필요합니다.");
  return {about:String(value.about||""),stop:value.stop===null||value.stop===undefined?null:Number(value.stop),fun:Number(value.fun),slop:Number(value.slop),professional:Number(value.professional),against:String(value.against||""),
    problems:value.problems.map(p=>({at:p.at,weight:String(p.weight||""),what:String(p.what||""),why:String(p.why||"")})),
    keep:(value.keep||[]).map(String),unknown:(value.unknown||[]).map(String)};
}
const where=at=>Array.isArray(at)?at.map(time).join("–")+"초":String(at);
function notes(verdict){
  return `이 영상은 이렇게 보였다: ${verdict.about}
${verdict.stop===null?"끝까지 봤다.":time(verdict.stop)+"초에 껐을 것이다."} 재미있게 볼 확률 ${verdict.fun}%, AI 슬롭 같다고 느낄 확률 ${verdict.slop}%, 전문 편집자의 작품이라고 믿을 확률 ${verdict.professional}%.
잘 만든 영상과 나란히 놓으면: ${verdict.against}

걸린 점 (큰 것부터)
${verdict.problems.map(p=>"- ["+where(p.at)+", "+p.weight+"] "+p.what+" → "+p.why).join("\n")}

좋았던 점
${verdict.keep.map(k=>"- "+k).join("\n")}${verdict.unknown?.length?"\n\n확인하지 못한 점\n"+verdict.unknown.map(u=>"- "+u).join("\n"):""}`;
}
const pair=`두 완성 영상 A와 B를 봅니다. 같은 원본에서 나왔을 수 있지만 누가 언제 만들었는지는 알려지지 않았습니다.`;
const choose=`A와 B를 모두 봤습니다. 필요한 곳은 도구로 확인하세요 (look과 hear에 film="A" 또는 film="B"를 함께 쓰세요).
처음 보는 사람이라면 어느 쪽을 재미있게 끝까지 보겠는지, 어느 쪽이 AI 슬롭처럼 느껴지지 않고 전문 편집자가 공들인 작품으로 믿기는지 정하세요. 길이나 화질의 차이가 아니라 영상으로서 비교하세요.

<choice>{"better":"A" 또는 "B" 또는 "same","sure":0–100,"why":"가장 큰 이유","a":0–100,"b":0–100}</choice>
a와 b는 각각 전문 편집자의 작품이라고 믿을 확률입니다.`;
module.exports={system,first,second,pair,choose,facts,watch,readVerdict,notes};
