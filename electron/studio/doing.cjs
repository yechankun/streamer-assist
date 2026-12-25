"use strict";

// What the AI has just done, in the words of someone watching over its shoulder.
// Only moments and counts: nothing that was said or seen in the recording.
const clock=t=>[Math.floor(t/3600),Math.floor(t/60)%60,Math.floor(t%60)].map(n=>String(n).padStart(2,"0")).join(":");
const real=n=>Number.isFinite(n)&&n>=0;
const spread=({from=0,to})=>to!==undefined&&real(+from)&&real(+to)?[clock(+from)+"–"+clock(+to)]:[];
const some=(what,all)=>what+(all.length?": "+all.slice(0,2).join(", ")+(all.length>2?" 등 "+all.length+"곳":""):"");

function told(calls){
  const sides=["film","reference"],pick=(name,of)=>calls.filter(c=>c.name===name&&(of?c.of===of:!sides.includes(c.of))),out=[];
  const looked=pick("look"),heard=pick("hear"),edits=calls.filter(c=>c.name==="edit").length;
  if(looked.length)out.push(some("방송 장면 확인",looked.flatMap(c=>c.at?String(c.at).split(/[,\s]+/).filter(Boolean).map(Number).filter(real).map(clock):spread(c))));
  if(heard.length)out.push(some("방송 소리 확인",heard.flatMap(spread)));
  if(pick("look","reference").length||pick("hear","reference").length)out.push("참고 영상 확인");
  if(calls.some(c=>c.name==="film"))out.push("영상 전체를 짬");
  if(edits)out.push("영상을 "+edits+"군데 고침");
  if(pick("look","film").length)out.push("만든 화면 확인");
  if(pick("hear","film").length)out.push("만든 소리 확인");
  return out.join(" / ");
}
module.exports={told};
