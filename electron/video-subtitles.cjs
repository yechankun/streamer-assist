"use strict";
const {speakerName}=require("./video-timing.mjs");
const {castFor}=require("./video-cast.cjs");

// Speech cues are generated from the approved, source-timed transcript on
// this PC, including lines that did not fit in the model's context window.
const plain=text=>text.replace(/\s+/g," ").trim();
const key=text=>text.replace(/[^\p{L}\p{N}]/gu,"").toLowerCase();
const width=text=>Array.from(text).reduce((n,c)=>n+(/[ -~]/.test(c)?0.55:1),0);

function phrases(text,seconds,limit){
  // Keep the second sentence (often the answer) off screen until its turn.
  const sentences=text.split(/(?<=[.!?。！？])\s+(?=\p{L})/u);
  if(sentences.length===2&&seconds>=2.4&&sentences.every(s=>key(s).length>=4&&width(s)<=limit&&
     seconds*Math.max(5,width(s))/width(text)>=.8))return sentences;
  const count=Math.min(Math.floor(seconds/.8),Math.max(Math.ceil(width(text)/limit),Math.ceil(seconds/4)));
  if(count<2||text.length<=6)return [text];
  if(/^[-–—]/.test(text)){
    const turns=text.split(/\s+(?=[-–—]\s*\p{L})/u);
    if(turns.length>=2&&turns.length<=Math.floor(seconds/.8)&&turns.every(t=>width(t)<=limit))return turns;
  }
  const words=text.split(" ");
  if(words.length===1){
    const chars=Array.from(text),size=Math.ceil(chars.length/count);
    return width(text)>limit?Array.from({length:count},(_,i)=>chars.slice(i*size,(i+1)*size).join("")).filter(Boolean):[text];
  }
  const parts=[];
  let running="",left=width(text),remain=count;
  for(const word of words){
    const next=running?running+" "+word:word;
    if(running&&remain>1&&(width(next)>limit||
      width(running)>=left/remain*.65&&(/[.!?。！？,]$/.test(running)||width(next)>left/remain*1.16))){
      parts.push(running);left-=width(running)+.55;remain--;running=word;
    }else running=next;
  }
  if(running)parts.push(running);
  return parts;
}

function speechCues(cut,lines,format,names=new Map(),offset=0){
  const result=[],groups=[];
  const limit=format==="vertical"?16:format==="square"?21:26;
  for(const [a,b,value,group] of lines){
    if(b<=cut.start)continue;
    if(a>=cut.end)break;
    if(a<cut.start||b>cut.end)continue;
    const raw=plain(value);
    const label=raw.match(/^\[([^\]]+)\]\s+(?=\S)/);
    const explicit=/^(?:웃음|박수|음악|소음|효과음|침묵|한숨|music|laughter|applause|silence|noise)$/iu.test(label?.[1]??"")?"":speakerName(label?.[1]);
    const text=explicit?raw.slice(label[0].length):raw;
    const voice=group&&!label&&!/\s[-–—]\s/.test(text)?group+offset:undefined;
    const speaker=explicit||(voice?names.get(group)||"화자 "+voice:"");
    if(!key(text))continue;
    const last=groups.at(-1);
    // A short pause alone does not tell us that two turns are one sentence.
    if(last&&speaker&&last.speaker===speaker&&last.voice===voice&&a-last.b<280&&b-last.a<=4300&&width(last.text+" "+text)<=limit&&
      (b-a<740||last.b-last.a<740||!/[.!?。！？]$/.test(last.text))){
      last.text+=" "+text;last.b=b;
    }else groups.push({a,b,text,speaker,voice});
  }
  for(const [i,{a,b,text,speaker,voice}] of groups.entries()){
    const until=Math.min(groups[i+1]?.a??cut.end,Math.max(b,a+680));
    const parts=phrases(text,(until-a)/1000,limit);
    const weight=parts.map(s=>Math.max(5,width(s)));
    const total=weight.reduce((s,v)=>s+v,0);
    let offset=0,sourceStart=a;
    for(const [j,part] of parts.entries()){
      offset+=weight[j];
      const sourceEnd=j===parts.length-1?until:a+Math.round((until-a)*offset/total);
      if(sourceEnd<=sourceStart)continue;
      result.push({text:part,style:"speech",position:cut.dialogueCaptions==="top"?"top":"bottom",
        ...(speaker?{speaker}:{}),...(voice?{voice}:{}),
        sourceStart,sourceEnd,from:(sourceStart-cut.start)/(cut.end-cut.start),to:(sourceEnd-cut.start)/(cut.end-cut.start)});
      sourceStart=sourceEnd;
    }
  }
  return result;
}

function subtitlePlan(plan,ranges,cast=[]){
  if(!plan)return;
  const identities=new Map();
  let offset=0;
  for(const range of Array.isArray(ranges)?ranges:[ranges]){
    identities.set(range,{names:castFor(cast,range.id||"S1"),offset});
    offset+=(range.lines||[]).reduce((n,q)=>Math.max(n,q[3]||0),0);
  }
  for(const cut of plan.cuts){
    const range=Array.isArray(ranges)?ranges.find(r=>r.id===cut.source):ranges;
    if(!range?.lines?.length||cut.mute)continue;
    const last=range.lines.findLast(([a,b])=>a>=cut.start&&b<=cut.end);
    if(last)cut.speechEnd=last[1];
    if(["embedded","off"].includes(cut.dialogueCaptions))continue;
    const scope=identities.get(range);
    const spoken=speechCues(cut,range.lines,plan.format,scope.names,scope.offset);
    if(!spoken.length)continue;
    // Keep intentional editorial text in gaps. Never stack two competing
    // subtitles, or repeat a spoken line that the model also captioned.
    const extras=cut.captions|| (cut.caption?[{text:cut.caption,style:"plain",position:"bottom",from:0,to:1}]:[]);
    const kept=extras.filter(c=>!spoken.some(s=>c.from<s.to&&c.to>s.from||key(c.text)===key(s.text)));
    cut.captions=spoken.concat(kept).sort((a,b)=>a.from-b.from);
    cut.caption="";
  }
}
module.exports={subtitlePlan,speechCues};
