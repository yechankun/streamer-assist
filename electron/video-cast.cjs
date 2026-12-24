"use strict";

const {speakerName}=require("./video-timing.mjs");

const castGuide=[
  "dialogue 네 번째 값이 있으면 이 원본 안에서만 통하는 음성 그룹 번호입니다. 성별, 목소리 인상, 지식으로 인물을 추측하지 마세요. 번호가 없으면 겹치거나 불분명한 대사입니다.",
  '전체 대화에서 출연자가 직접 밝힌 방송 닉네임이나 반복된 호명과 응답을 찾아 JSON 최상위 cast:[{"source":"S1","voice":번호,"name":"대사 속 정확한 닉네임","proof":[[호명 시작ms,답변 시작ms],...]}]로 적으세요. 단일 영상도 S1입니다. 편집하지 않는 구간도 근거로 쓸 수 있습니다.',
  "반드시 실제 dialogue의 첫 번째 값만 쓰세요. 자기소개는 같은 시각을 두 번 쓰세요. 호명이면 서로 다른 상황에서 같은 번호가 직접 대답한 사례 두 개 이상을 찾으세요. 호명한 사람과 이름의 주인을 바꾸지 마세요. 답변 직후 발언, 화면과 상황까지 교차 확인하세요.",
  "실명·제삼자·시청자·역할·일반 호칭·팀 번호는 제외하세요. 존칭은 떼고 대사에서 확인되는 표기를 쓰세요. 근거가 약하거나 여러 사람이 섞인 그룹은 생략하면 앱이 자체 번호를 붙입니다.",
].join(" ");

const compact=s=>s.normalize("NFC").replace(/\s+/g,"").toLowerCase();

// A recognizer can write the same spoken letter as Latin text or Hangul.
// Allow this only for a supporting call. It cannot introduce a name or
// substitute for a literal occurrence in a different exchange.
const letters="에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 제트".split(" ");
function letterCall(text,name){
  if(!/^[가-힣]{2,12}$/.test(name))return false;
  const spelling=compact(name);
  for(const m of text.matchAll(/(?:^|[\s,])([a-zA-Z가-힣]{2,12})\s*(?:님|씨|형|언니|오빠|누나)/gu)){
    const alias=m[1].toLowerCase();
    if(!/[a-z]/.test(alias)||!/[가-힣]/.test(alias))continue;
    let forms=[""];
    for(const char of alias){
      const reading=letters[char.charCodeAt(0)-97];
      if(!reading){forms=forms.map(s=>s+char);continue;}
      const initial=Math.floor((reading.charCodeAt(0)-0xac00)/588);
      const tense=[0,3,7,9,12].includes(initial);
      const choices=tense?[reading,String.fromCharCode(reading.charCodeAt(0)+588)+reading.slice(1)]:[reading];
      forms=forms.flatMap(s=>choices.map(c=>s+c)).filter(s=>spelling.startsWith(s));
      if(!forms.length)break;
    }
    if(forms.includes(spelling))return true;
  }
  return false;
}
function identity(name){
  const label=speakerName(name);
  if(!label||label.length<2||/^(?:화자|참여자|시청자|출연자|플레이어|게스트|진행자|스트리머|방송인|우리팀|팀원|언니|누나|오빠|형님|선생님|친구|여러분|저기|여기|[0-9]+번?)\s*\d*$/u.test(label))return;
  return label;
}

// Only verify against the text actually disclosed to this model. Never
// search withheld transcripts or use a name in the user's instructions.
function verifyCast(proposals,sources){
  if(!Array.isArray(proposals))return [];
  const valid=[];
  for(const item of proposals.slice(0,64)){
    const name=identity(item?.name),voice=item?.voice,source=item?.source;
    if(!name||!Number.isSafeInteger(voice)||voice<1||voice>16||!Array.isArray(item.proof))continue;
    const dialogue=sources.find(s=>s.source===source)?.dialogue;
    if(!dialogue)continue;
    const word=compact(name),calls=[];
    let self=false,literal=false;
    for(const row of item.proof.slice(0,16)){
      if(!Array.isArray(row)||row.length!==2||!row.every(Number.isSafeInteger))continue;
      const [at,answer]=row;
      const index=dialogue.findIndex(q=>q[0]===at);
      if(index<0)continue;
      const [,end,text,caller]=dialogue[index],s=compact(text),pos=s.indexOf(word);
      if(pos<0&&(answer===at||!letterCall(text,name)))continue;
      const after=s.slice(pos+word.length);
      if(answer===at){
        if(caller===voice&&/^(?:입니다|이에요|예요|라고합니다|이라고합니다|인데요|입니다만)/.test(after)&&
            (pos===0||/(?:저는|저|안녕하세요|나는|제가|반갑습니다)$/.test(s.slice(0,pos))))self=true;
        continue;
      }
      if(caller===voice||answer<end||answer-end>5500||calls.some(t=>Math.abs(t-at)<8000))continue;
      const reply=dialogue.slice(index+1,index+4).find(q=>q[0]===answer);
      if(reply?.[3]!==voice||compact(reply[2]).includes(word))continue;
      if(pos>=0&&after&&!/^(?:님|아|야|씨|형|오빠|언니|누나|쌤|군|양|선배|[!?.,~…])/.test(after)&&
        !text.toLowerCase().includes(name.toLowerCase()+" "))continue;
      if(pos>=0)literal=true;
      calls.push(at);
    }
    if(self||literal&&calls.length>=2)valid.push({source,voice,name});
  }
  return valid;
}

// Two planning passes may propose the same mapping. In a conflict leave
// the numeric label intact, on both sides of a disputed identification.
function castFor(valid,source){
  const all=valid.filter(r=>r.source===source),map=new Map();
  for(const {voice,name} of all){
    if(!all.some(r=>(r.voice===voice)!==(compact(r.name)===compact(name))))map.set(voice,name);
  }
  return map;
}
module.exports={castGuide,verifyCast,castFor};
