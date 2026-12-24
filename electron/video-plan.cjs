"use strict";

const {schedule,speakerName}=require("./video-timing.mjs");
// In and out are absolute source milliseconds. Timed effects follow each shot.
const maxCuts = 120, maxDuration = 2*60*60*1000;
const instructions = [
  "편집의 출발점은 원본입니다. 효과 목록은 선택 사항입니다. 무편집 장면이 더 좋으면 그대로 길게 두고 평범한 연결은 직선 컷으로 처리하세요.",
  "대사가 있으면 앱에서 발화 시각에 맞춰 대사 자막을 자동으로 입힙니다. 화면 하단의 중요한 정보가 가려지면 해당 컷에 dialogueCaptions:'top', 원본에 이미 대사 자막이 입혀져 있으면 'embedded', 무자막 요청 시 'off'를 쓰세요. 채팅창이나 게임 UI는 대사 자막이 아닙니다. 원본 대사를 caption에 반복하지 마세요.",
  "작품마다 같은 제목 카드·엔딩·화려한 전환이나 과장된 리액션을 넣지 마세요. 제목과 끝 문구는 대개 생략하세요. 구독 유도, 낚시 문구, 보이는 것을 되풀이하는 자막과 장식용 이모지는 쓰지 마세요.",
  "각 컷에 근거로 본 프레임 시각 또는 대사 시작 시각의 정확한 원본 밀리초 evidenceMs와, 장면이나 발언 때문에 어떤 편집이 필요한지 why 한 문장을 쓰세요. 컷 범위 안의 실제 제공 시각만 가능합니다. 같은 구간을 의도적으로 재해석할 때만 replay:true를 쓰세요.",
  "오디오와 화면 모두 원본의 호흡이 우선입니다. 반복 효과음이나 의미 없는 줌은 빼세요. 곡이 왜 필요한지 장면으로 설명할 수 있을 때만 최상위 musicReason과 score를 함께 쓰세요.",
  "답변 끝에 실제 렌더링할 완성본 한 편의 편집표를 ```edit 코드 블록에 JSON으로 덧붙이세요.",
  '형식 {"format":"source","cuts":[{"start":1000,"end":4000,"zoom":1.5,"x":0.8,"y":0.2,"caption":"자막 문구","fade":false}]}',
  "예시 숫자를 복사하지 마세요. start와 end는 rangeMs 안의 원본 기준 절대 밀리초 정수입니다. 컷은 재생 순서로 필요한 컷을 골라 도입, 전개, 마무리까지 완결되게 구성하세요. 요청한 길이를 따르세요.",
  "오프닝 title이나 엔딩 문구 ending은 몰입에 도움될 때만 최상위에 쓰세요. 원본 근거가 없는 사실이나 대사는 만들지 마세요.",
  "화면에 따라 원본 source, 세로 9:16 vertical, 정사각형 square 중 format을 고르세요. x,y는 화면 왼쪽 위부터 0~1의 초점 위치, zoom은 1~2.5배, fade는 검정 페이드 인·아웃입니다.",
  "caption에는 해당 컷 전체에 실제로 넣을 짧은 제안 자막만 쓰세요. 편집 지시나 대사 추정은 넣지 마세요. 효과나 자막이 없으면 해당 필드를 생략하세요.",
  "편집은 장면의 성격에 맞춰 직접 연출하세요. 예능의 타이밍, 긴장감과 해소, 관찰, 비교, 몰입감 등 기획의 의도를 정하고, 효과가 필요 없는 순간은 원음과 화면을 살리세요. 편집을 매번 같은 유형으로 반복하지 마세요.",
  "최상위 accent는 자막 강조색 #RRGGBB입니다. 컷별 선택 속성은 아래와 같습니다. at,from,to는 각각 0~1 사이 해당 컷 재생 진행률입니다.",
  "speed는 0.5~3배입니다. 인접한 구간을 분할해 완급을 바꾸고 결정적 동작만 필요하면 다른 구도로 다시 보여주세요. 말을 늘이거나 생략하지 않도록 유의하세요.",
  "전환이 필요한 컷에는 transition(dissolve,slide,wipe), transitionMs(80~1200밀리초)를 넣으세요. 직전 컷과 이 길이만큼 겹칩니다. 나머지는 직선 컷입니다.",
  '줌과 이동은 camera:[{"at":0,"x":0.5,"y":0.5,"zoom":1},{"at":1,"x":0.7,"y":0.3,"zoom":1.5}] 식으로 최대 8점. 주제에 맞춰 좌표를 정하고 화면 밖의 대상을 만들지 마세요.',
  '원본 안의 반응 또는 점수를 함께 볼 가치가 있으면 detail:{layout:"inset" 또는 "split",x,y,zoom:1~6,corner:"tl"|"tr"|"bl"|"br"}로 같은 영상을 한 번 더 확대 배치하세요. 중요 부분을 가리지 마세요.',
  "grade:{exposure:-0.5~0.5스톱,contrast:0.75~1.35,saturation:0~1.6,warmth:-1~1}로 컷 사이 밝기와 분위기를 맞추세요. 기본 0,1,1,0. 필요하면 항목별로 조절하세요.",
  '한 줄 고정 caption 대신 captions:[{text,from,to,position:"top"|"middle"|"bottom",style:"plain"|"bar"|"label"|"impact"}]로 최대 8개를 순서대로 배치할 수 있습니다. 읽을 시간과 여백을 두고 중요한 장면, 오프닝과 겹치지 않게 하세요.',
  '원음은 gainDb(-48~6), mute로 조정합니다. 장면 연출에 필요할 때만 sounds:[{kind:"impact"|"swish"|"click"|"shine",at,db:-36~-12}]를 최대 4개 추가할 수 있습니다. 효과음 남발은 피하세요.',
  "영화적 화면은 최상위 matte(화면 위아래 각각 검은 여백 0~0.18), vignette(0~0.6), grain(0~0.15)으로 조절하세요. 인물이나 중요한 UI를 가리면 생략하세요.",
  '실험적 연출이 잘 맞는 장면에는 컷별 effects:[{kind,from,to,x,y,w,h,endX,endY,shape,strength}]를 최대 4개 겹칠 수 있습니다. 좌표는 출력 화면 비율 0~1로 중심 x,y에서 endX,endY까지 이동, w,h는 너비·높이, shape는 rect 또는 ellipse, strength 0~1, from,to는 진행률입니다.',
  'kind는 punch(렌즈 확대), freeze(시작 순간 일부 정지), ripple(물결 굴절), prism(색 분리), mirror(좌우 반전), pixel(도트), isolate(주변만 흑백), light(주변을 어둡게)입니다. 장면의 움직임, 사건과 박자에 연결하세요. 실험적 표현도 이야기와 맞으면 과감히 조합하세요.',
  '음악이 어울리면 기존 곡을 모방하지 말고 새 곡을 직접 작곡하세요. 최상위 score:{bpm:56~184,root:0~11(C=0),mode:"major"|"minor"|"dorian",chords:[한 마디마다 음계 도수 1~7 최대 16개],melody:[8분음표별 도수 1~14,쉼표 0,최대 64개],instrument:"keys"|"glass"|"pluck"|"strings",drums:0~1,db:-30~-9}. 4/4박자입니다.',
  "선율과 화성에 주제와 변주를 두고 장면을 박자에 맞추세요. 컷별 music(0~1)으로 강약을 바꾸고 무음이 필요하면 0으로 설정하세요. 원음만 필요하면 score를 생략하세요.",
  "마지막으로 자막·시각 효과·배경음악을 하나씩 뺐을 때 더 명확하거나 재미있으면 빼세요. 한 지점에 시선을 모으고 점수판과 얼굴을 가리지 마세요. 설명용 문장은 영상 밖의 why에만 두세요.",
  "편집표는 실제 실행되므로 JSON 키와 문자열은 모두 큰따옴표로 묶고 사용하는 효과만 적으세요.",
].join(" ");

const finite = (value,min,max,fallback)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
const unit = (value,fallback=.5)=>finite(value,0,1,fallback);
function scorePlan(value){
  if(!value || typeof value!=="object" || Array.isArray(value))return;
  const phrase=(pattern,size,low,high,fallback)=>{
    const notes=Array.isArray(pattern)?pattern.slice(0,size).filter(n=>Number.isInteger(n)&&n>=low&&n<=high):[];
    return notes.length?notes:fallback;
  };
  return {bpm:Math.round(finite(value.bpm,56,184,100)),root:Math.round(finite(value.root,0,11,0)),
    mode:["minor","dorian"].includes(value.mode)?value.mode:"major",
    chords:phrase(value.chords,16,1,7,[1,4,6,5]),melody:phrase(value.melody,64,0,14,[5,0,3,2,1,0,0,0]),
    instrument:["glass","pluck","strings"].includes(value.instrument)?value.instrument:"keys",
    drums:unit(value.drums,.3),db:finite(value.db,-30,-9,-17)};
}

function direction(c){
  const fields={};
  if(Array.isArray(c.spokenAt))fields.spokenAt=[...new Set(c.spokenAt.slice(0,256).filter(Number.isSafeInteger))];
  if(c.exchange!=null){
    fields.spokenAt??=[];
    if(Array.isArray(c.exchange)&&c.exchange.length===2&&c.exchange.every(Number.isSafeInteger))
      fields.exchange=c.exchange;
  }
  if(Number.isSafeInteger(c.speechEnd)&&c.speechEnd>c.start&&c.speechEnd<=c.end)fields.speechEnd=c.speechEnd;
  if(["top","off","embedded"].includes(c.dialogueCaptions))fields.dialogueCaptions=c.dialogueCaptions;
  if(Number.isInteger(c.chapter)&&c.chapter>0&&c.chapter<=5)fields.chapter=c.chapter;
  if(Number.isSafeInteger(c.evidenceMs) && c.evidenceMs>=c.start && c.evidenceMs<c.end)fields.evidenceMs=c.evidenceMs;
  if(cleanText(c.why,130))fields.why=cleanText(c.why,130);
  if(cleanText(c.direction,110))fields.direction=cleanText(c.direction,110);
  if(c.replay===true)fields.replay=true;
  if(c.holdAction===true)fields.holdAction=true;
  if(Number.isFinite(c.speed) && c.speed!==1)fields.speed=finite(c.speed,.5,3,1);
  if(["dissolve","slide","wipe"].includes(c.transition)){
    fields.transition=c.transition;
    fields.transitionMs=Math.round(finite(c.transitionMs,80,1200,350));
  }
  if(Number.isFinite(c.gainDb))fields.gainDb=finite(c.gainDb,-48,6,0);
  if(c.mute===true)fields.mute=true;
  if(Number.isFinite(c.music))fields.music=unit(c.music);
  if(Array.isArray(c.effects)){
    const effects=[];
    for(const fx of c.effects.slice(0,4)){
      if(!["punch","freeze","ripple","prism","mirror","pixel","isolate","light","lift"].includes(fx?.kind))continue;
      const from=unit(fx.from,0),to=unit(fx.to,1),x=unit(fx.x),y=unit(fx.y);
      if(to>from)effects.push({kind:fx.kind,from,to,x,y,endX:unit(fx.endX,x),endY:unit(fx.endY,y),
        w:finite(fx.w,.03,1,1),h:finite(fx.h,.03,1,1),shape:fx.shape==="ellipse"?"ellipse":"rect",strength:unit(fx.strength,.75)});
    }
    if(effects.length)fields.effects=effects;
  }
  if(c.grade && typeof c.grade==="object"){
    const g=c.grade;
    fields.grade={exposure:finite(g.exposure,-.5,.5,0),contrast:finite(g.contrast,.75,1.35,1),
      saturation:finite(g.saturation,0,1.6,1),warmth:finite(g.warmth,-1,1,0)};
  }
  if(["inset","split"].includes(c.detail?.layout)){
    const d=c.detail;
    fields.detail={layout:d.layout,corner:["tl","tr","bl","br"].includes(d.corner)?d.corner:"tr",
      x:unit(d.x),y:unit(d.y),zoom:finite(d.zoom,1,6,2)};
    if(d.layout==="inset"&&unit(d.to,1)>unit(d.from,0)&&Number.isFinite(d.from)&&Number.isFinite(d.to))
      Object.assign(fields.detail,{from:unit(d.from),to:unit(d.to)});
  }
  if(Array.isArray(c.camera)){
    const camera=c.camera.slice(0,8).filter(p=>Number.isFinite(p?.at)).map(p=>({
      at:unit(p.at),x:unit(p.x),y:unit(p.y),zoom:finite(p.zoom,1,2.5,1),
    })).sort((a,b)=>a.at-b.at).filter((p,i,arr)=>!i || p.at!==arr[i-1].at);
    if(camera.length)fields.camera=camera;
  }
  if(Array.isArray(c.captions)){
    const captions=[];
    let editorial=0;
    for(const cue of c.captions.slice(0,2048)){
      if(cue?.style==="speech" && Number.isSafeInteger(cue.sourceStart) && Number.isSafeInteger(cue.sourceEnd)){
        const a=Math.max(c.start,cue.sourceStart),b=Math.min(c.end,cue.sourceEnd);
        const text=cleanText(cue.text);
        if(text && b>a)captions.push({text,style:"speech",position:cue.position==="top"?"top":"bottom",
          ...(cue.speaker===""||speakerName(cue.speaker)?{speaker:speakerName(cue.speaker)}:{}),
          ...(Number.isInteger(cue.voice)&&cue.voice>0&&cue.voice<=256?{voice:cue.voice}:{}),
          ...(cue.punch===true?{punch:true}:{}),
          ...(Number.isSafeInteger(cue.echoAt)?{echoAt:cue.echoAt}:{}),
          ...(typeof cue.word==="string"&&cue.word.length>=2&&cue.word.length<=16&&text.includes(cue.word)?{word:cue.word}:{}),
          sourceStart:cue.sourceStart,sourceEnd:cue.sourceEnd,from:(a-c.start)/(c.end-c.start),to:(b-c.start)/(c.end-c.start)});
        continue;
      }
      if(++editorial>8)continue;
      const text=cleanText(cue?.text), from=Math.max(captions.at(-1)?.to||0,unit(cue?.from,0)), to=unit(cue?.to,1);
      if(text && to>from)captions.push({text,from,to,
        style:["bar","label","impact"].includes(cue.style)?cue.style:"plain",
        position:["top","middle"].includes(cue.position)?cue.position:"bottom"});
    }
    if(captions.length)fields.captions=captions;
  }
  if(Array.isArray(c.sounds)){
    const sounds=c.sounds.slice(0,4).filter(s=>["impact","swish","click","shine"].includes(s?.kind))
      .map(s=>({kind:s.kind,at:unit(s.at,0),db:finite(s.db,-36,-12,-22)}));
    if(sounds.length)fields.sounds=sounds;
  }
  return fields;
}

function cleanText(value,max=80) {
  return typeof value==="string" ? Array.from(value.replace(/[\u0000-\u001f<>]+/g," ").trim()).slice(0,max).join("") : "";
}

// A numbered take is only valid in the original analysis scope. Resolve it
// once from the reviewed exchange, before any saved or manual edit exists.
function expandTake(c,scope){
  if(!Number.isSafeInteger(c.take)||c.take<1||!scope?.exchanges||c.spokenAt!=null||c.exchange!=null)return;
  const run=scope.exchanges[c.take-1];
  if(!run?.length||!run.every(t=>scope.sampledAt?.has(t)))return;
  const first=run[0],last=scope.lines.find(([at])=>at===run.at(-1));
  if(!last)return;
  return {...c,start:Math.max(scope.start,first-260),end:Math.min(scope.end,last[1]+140),
    evidenceMs:first,spokenAt:run};
}

function normalizePlan(plan, range) {
  if (!["source","vertical","square"].includes(plan?.format) || !Array.isArray(plan.cuts) ||
      !plan.cuts.length || plan.cuts.length > maxCuts) return null;
  const cuts = [];
  for (const item of plan.cuts) {
    const scope = Array.isArray(range) ? range.find(row=>row.id===item?.source) : range;
    const c=item?.take==null?item:expandTake(item,scope);
    if (!scope || !Number.isSafeInteger(c?.start) || !Number.isSafeInteger(c.end) ||
        c.start < scope.start || c.end > scope.end || c.start >= c.end) return null;
    const effects=direction(c);
    cuts.push({
      ...effects,
      ...(c.motion==="push" || c.motion==="pull" ? {motion:c.motion} : {}),
      ...(Array.isArray(range) ? {source:c.source} : {}),
      start:c.start, end:c.end, zoom:finite(c.zoom, 1, 2.5, 1),
      x:finite(c.x, 0, 1, .5), y:finite(c.y, 0, 1, .5), fade:c.fade===true,
      caption:effects.captions?"":cleanText(c.caption),
    });
  }
  const timing=schedule(cuts);
  if(timing.at(-1).end>maxDuration)return null;
  // A quotation is a pointer, never a copy of stale text from a removed shot.
  const heard=new Map();
  for(const [i,cut] of cuts.entries()){
    const prior=heard.get(cut.source)??new Set();
    for(const cue of cut.captions||[]){
      if(!prior.has(cue.echoAt))delete cue.echoAt;
    }
    const end=cut.start+Math.round(timing[i].span*(cut.speed||1));
    if(!cut.mute)for(const cue of cut.captions||[]){
      if(cue.style==="speech"&&cue.sourceStart>=cut.start&&cue.sourceEnd<=end)prior.add(cue.sourceStart);
    }
    heard.set(cut.source,prior);
  }
  // A callback may only reuse an earlier visible frame range from this
  // exact source. Removing or shortening the original invalidates it.
  for(const [i,cut] of cuts.entries()){
    const r=plan.cuts[i].recall;
    if(!r||!Number.isSafeInteger(r.start)||!Number.isSafeInteger(r.end)||r.end<=r.start||
        r.end-r.start>8500||!(unit(r.to,1)>unit(r.from,0)))continue;
    if(!cuts.some((p,j)=>j<i&&p.source===cut.source&&p.start<=r.start&&
        p.start+Math.floor((p.end-p.start)*timing[j].span/timing[j].duration)>=r.end))continue;
    cut.recall={start:r.start,end:r.end,from:unit(r.from,0),to:unit(r.to,1),
      layout:r.layout==="split"?"split":"cut",x:unit(r.x),y:unit(r.y),zoom:finite(r.zoom,1,2,1)};
  }
  const accent=typeof plan.accent==="string" && /^#[a-f0-9]{6}$/i.test(plan.accent)?plan.accent:undefined;
  const ideas=Array.isArray(plan.ideas)?plan.ideas.slice(0,3).map(idea=>({
    title:cleanText(idea?.title,48),reason:cleanText(idea?.reason,150),
  })).filter(i=>i.title && i.reason):[];
  const score=scorePlan(plan.score);
  const look={};
  if(Array.isArray(plan.story)&&plan.story.length>=3&&plan.story.length<=5){
    look.story=plan.story.map(part=>({heading:cleanText(part?.heading,32),story:cleanText(part?.story,140)}));
    look.question=cleanText(plan.question,90);
    if(plan.restored===true)look.restored=true;
  }
  if(score && cleanText(plan.musicReason,200))look.musicReason=cleanText(plan.musicReason,200);
  for(const [name,limit] of [["matte",.18],["grain",.15],["vignette",.6]])if(Number.isFinite(plan[name]))look[name]=finite(plan[name],0,limit,0);
  return {...(ideas.length?{ideas}:{}),...(accent?{accent}:{}),...(score?{score}:{}),...look,format:plan.format, title:cleanText(plan.title,40), ending:cleanText(plan.ending,40), cuts};
}

function splitAnswer(answer, range, readCast) {
  const raw = answer.trim();
  const block = /(?:^|\n)[ \t]*```(edit|json)?\s*(\{[\s\S]*?\})\s*```$/i.exec(raw);
  if (!block) {
    // Some providers return a JSON object without the requested Markdown fence.
    if(raw.startsWith("{")){
      try {
        const data=JSON.parse(raw);
        const plan=normalizePlan(data,range);
        if(plan)readCast?.(data.cast);
        if(plan)return {text:"편집 시안 · "+plan.cuts.length+"컷",plan};
      } catch { /* Keep a non-JSON answer intact. */ }
    }
    return {text:raw};
  }
  let data;
  try {data=JSON.parse(block[2]);} catch { /* Older models may only support prose. */ }
  if (block[1]?.toLowerCase()!=="edit" && !Array.isArray(data?.cuts)) return {text:raw};
  const plan = normalizePlan(data,range);
  if(plan)readCast?.(data.cast);
  const text = raw.slice(0,block.index).trim();
  if (!plan) return {text:text || "선택한 구간으로 시안을 만들 수 있습니다."};
  return {text:text || "편집 시안 · " + plan.cuts.length + "컷", plan};
}

function timecode(value) {
  const parts = value.replace(",",".").split(":").map(Number);
  return Math.round(parts.reduce((seconds,n)=>seconds*60+n,0)*1000);
}

// Old answers only have timestamps and prose. A point cue must not span
// a long gap to the next cue. Preserve the order in the original suggestion.
function cuePlan(idea) {
  const {text, start, end} = idea;
  const format = /쇼츠|세로 영상|9:16|shorts/i.test(idea.question) ? "vertical" : "source";
  const stamp = String.raw`(?:\d{1,3}:)?[0-5]?\d:[0-5]\d(?:[.,]\d{1,3})?`;
  const regex = new RegExp(String.raw`(?<![\d:])(${stamp})(?:\]?\s*(?:[-–—~→]|부터)\s*\[?(${stamp}))?(?![\d:])`,"g");
  const matches = [...text.matchAll(regex)];
  const cuts = [], seen = new Set();
  let left = format === "vertical" ? 30000 : maxDuration;
  for (const [i,match] of matches.entries()) {
    if (!left || cuts.length===maxCuts) break;
    const at = timecode(match[1]);
    if (at < start || at >= end || seen.has(at)) continue;
    const following = matches[i+1];
    const next = following && timecode(following[1]);
    const until = match[2] ? timecode(match[2]) : Math.min(at+9000, next>at ? next : end);
    const stop = Math.min(end, until, at+left);
    if (stop <= at) continue;
    seen.add(at);
    const note = text.slice(match.index+match[0].length,following?.index);
    const caption = /(?:자막|캡션|caption)[^"'“‘「\n]{0,12}["'“‘「]([^"'”’」\n]{1,80})["'”’」]/i.exec(note)?.[1];
    const score = /점수|스코어|score/i.test(note);
    cuts.push({start:at, end:stop, caption, fade:/페이드|fade/i.test(note),
      zoom:/확대|줌인|줌 인|zoom in/i.test(note) ? 1.55 : 1,
      x:/왼쪽|좌측|좌상|좌하/.test(note) ? .1 : score || /오른쪽|우측|우상|우하/.test(note) ? .9 : .5,
      y:/아래|하단|좌하|우하/.test(note) ? .9 : score || /상단|위쪽|좌상|우상/.test(note) ? .1 : .5});
    left -= stop-at;
  }
  return {origin:cuts.length ? "cues" : "selection",
    plan:normalizePlan({format,cuts:cuts.length ? cuts : [{start,end:Math.min(end,start+left)}]},idea)};
}

function planFor(idea) {
  const plan = normalizePlan(idea.plan,idea);
  return plan ? {origin:idea.edited ? "manual" : "model",plan} : cuePlan(idea);
}

module.exports = { instructions, splitAnswer, normalizePlan, planFor };
