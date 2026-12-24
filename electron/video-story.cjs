"use strict";

const {normalizePlan}=require("./video-plan.cjs");
const {evidence}=require("./video-dialogue.cjs");
const {reviewPlan}=require("./video-review.cjs");
const {cutLength}=require("./video-timing.mjs");

const includes=(cut,b)=>cut.source===b.source && cut.start<=b.at && cut.end>b.at;

// A frame is evidence for an image, not for whatever the microphone picked
// up at that instant. Keep the actual words the director selected. Never
// stretch a dialogue cut over an unsampled, rejected or unrelated line.
function storyAudio(shot,scope,beats){
  const {spokenAt,exchange,...cut}=shot;
  if(!scope?.sampledAt)return [cut];
  const anchors=beats.filter(b=>includes(cut,b)).map(b=>b.at);
  const wanted=new Set(spokenAt??[cut.evidenceMs,...anchors]);
  if(exchange){
    const run=scope.exchanges?.find(g=>g[0]===exchange[0]&&g.at(-1)===exchange[1]);
    if(run&&cut.start<=run[0]&&cut.end>run.at(-1))for(const t of run)wanted.add(t);
  }
  const overlaps=([a,b])=>b>cut.start&&a<cut.end;
  const lines=scope.lines.filter(overlaps);
  const barriers=(scope.excluded??[]).filter(overlaps);
  const groups=[];
  let group;
  for(const [a,b] of lines){
    if(!wanted.has(a)||!scope.sampledAt.has(a)){
      group=undefined;
      continue;
    }
    if(!group||a-group.end>1200||barriers.some(([lo,hi])=>lo<a&&hi>group.end)){
      group={start:a,end:b};
      groups.push(group);
    }else group.end=b;
  }
  if(spokenAt===undefined&&!groups.length&&!lines.length&&!barriers.length)return [cut];
  if(!groups.length&&spokenAt?.length===0&&(cut.holdAction||cut.end-cut.start<=5500))
    return [{...cut,mute:true}];

  // Keep mandatory visual evidence without restoring the unselected audio.
  // A separate insert must not inherit dialogue, effects or captions twice.
  const parts=groups.map(g=>{
    // Keep a short attack and release where requested, bounded by the next
    // word or excluded interval. The original subtitle timestamps stay put.
    const previous=lines.findLast(([,b])=>b<=g.start);
    const following=lines.find(([a])=>a>=g.end);
    const left=barriers.findLast(([,b])=>b<=g.start);
    const right=barriers.find(([a])=>a>=g.end);
    const start=Math.max(g.start-260,Math.min(g.start,cut.start),previous?.[1]??0,left?.[1]??0);
    const end=Math.min(g.end+140,Math.max(g.end,cut.end),following?.[0]??Infinity,right?.[0]??Infinity);
    return {start,end,mute:false};
  });
  for(const at of anchors){
    if(!parts.some(p=>p.start<=at&&at<p.end)){
      const before=parts.findLast(g=>!g.mute&&g.end<=at)?.end??cut.start;
      const after=parts.find(g=>!g.mute&&g.start>at)?.start??cut.end;
      const start=Math.max(before,Math.min(at-900,after-2500));
      const end=Math.min(after,start+2500);
      const overlap=parts.find(p=>p.mute&&start<=p.end&&end>=p.start);
      if(overlap){overlap.start=Math.min(start,overlap.start);overlap.end=Math.max(end,overlap.end);}
      else parts.push({start,end,mute:true});
    }
  }
  if(!parts.length){
    // A speech-only support shot with no verified words has no story role.
    if((spokenAt?.length||!spokenAt&&lines.length)&&!scope.times?.flat().includes(cut.evidenceMs))return [];
    const start=Math.max(cut.start,Math.min((cut.evidenceMs??cut.start)-1800,cut.end-5500));
    parts.push({start,end:Math.min(cut.end,start+5500),mute:true});
  }
  parts.sort((a,b)=>a.start-b.start);
  const main=parts.find(p=>cut.evidenceMs>=p.start&&cut.evidenceMs<p.end)??parts[0];
  return parts.map(part=>{
    const result=part===main?{...cut,...part}:{source:cut.source,chapter:cut.chapter,
      dialogueCaptions:cut.dialogueCaptions,why:cut.why,...part};
    if(!(result.evidenceMs>=part.start&&result.evidenceMs<part.end))
      result.evidenceMs=part.mute?anchors.find(at=>at>=part.start&&at<part.end):part.start;
    if(!part.mute)delete result.mute;
    return result;
  });
}

function chooseEvidence(proposal,selected,ranges){
  const chosen=[];
  const cuts=[];
  for(const [index,part] of selected.arc.entries()){
    const group=proposal.cuts.filter(c=>c.chapter===index+1);
    const beats=part.beats.filter(b=>group.some(c=>includes(c,b)));
    if(!beats.length){
      // Only an explicit request may shorten the outline. The opening
      // and payoff and at least three sections still have to be there.
      if(!selected.note||!index||index===selected.arc.length-1)return;
      continue;
    }
    chosen.push({...part,beats});
    for(const cut of group)cuts.push({...cut,chapter:chosen.length});
  }
  if(chosen.length<3||ranges.some(r=>!cuts.some(c=>c.source===r.id)))return;
  return {arc:chosen,plan:{...proposal,cuts}};
}

// Re-evaluate pace after the audio decisions. Several individually short
// inserts may now play back to back across chapter boundaries. Only tighten
// connective shots of a speech-led film, keeping every referenced frame.
function paceInserts(cuts,arc,selected,ranges){
  if(selected.note||/\d\s*(?:분|초|s\b|min)|\d+:\d+|롱테이크|느긋|천천히|long take/i.test(selected.brief||""))return;
  const spoken=cuts.filter(c=>!c.mute&&ranges.some(r=>r.id===c.source&&r.sampledAt&&
    r.lines.some(([a,b])=>a>=c.start&&b<=c.end)));
  if(spoken.length<5||new Set(spoken.map(c=>c.chapter)).size<=arc.length/2)return;
  for(let i=0;i<cuts.length;){
    if(!cuts[i].mute){i++;continue;}
    const start=i;
    while(cuts[i]?.mute)i++;
    const run=cuts.slice(start,i);
    const total=run.reduce((n,c)=>n+cutLength(c),0);
    if(run.length<2||total<=9000)continue;
    for(const c of run){
      if(c.holdAction||c.replay||c.speed||c.caption||c.captions?.length||c.sounds?.length||
         c.transition||c.effects?.length||c.detail||c===cuts.at(-1))continue;
      const anchors=arc[c.chapter-1].beats.filter(b=>includes(c,b)).map(b=>b.at);
      if(c.evidenceMs>=c.start&&c.evidenceMs<c.end)anchors.push(c.evidenceMs);
      if(!anchors.length)continue;
      const lo=Math.min(...anchors),hi=Math.max(...anchors);
      const minimum=(c.camera?.length||c.motion) ? 2200 : 1500;
      const span=Math.max(minimum,Math.round(cutLength(c)*9000/total),hi-lo+900);
      if(span>=c.end-c.start)continue;
      c.start=Math.max(c.start,Math.min(c.end-span,Math.round((lo+hi-span)/2)));
      c.end=c.start+span;
    }
  }
}

// The selected story is the contract for the whole film. Group every shot by
// chapter, even if a model has returned shots in recording order instead.
function assembleStory(proposal,selected,ranges){
  // On a talking-head video many different sentence starts support the
  // same point. Reinstating every reference undoes a deliberate short edit.
  let {arc}=selected;
  if(proposal && ranges.some(r=>r.lines?.length)){
    const spoken=chooseEvidence(proposal,selected,ranges);
    if(spoken){
      arc=spoken.arc;
      proposal=spoken.plan;
    }else{
      arc=arc.map(part=>({...part,beats:part.beats.filter((b,i,all)=>all.findIndex(a=>a.source===b.source)===i)}));
    }
  }
  const sections=arc.map(()=>[]);
  const anchors=arc.flatMap(part=>part.beats);
  for(const c of proposal?.cuts||[]){
    const hits=arc.map((part,i)=>part.beats.some(b=>includes(c,b))?i:-1).filter(i=>i>=0);
    let index=c.chapter-1;
    if(hits.length && !hits.includes(index))index=hits[0];
    if(!sections[index])continue;
    sections[index].push({...c,chapter:index+1});
  }
  let repaired=false;
  const length=Math.min(18000,Math.max(1200,Math.round((selected.seconds||anchors.length*5)*1000/anchors.length)));
  const story=arc.map(({heading,story})=>({heading,story}));
  const addCoverage=(index,b)=>{
    const scope=ranges.find(r=>r.id===b.source);
    if(!scope||!evidence(scope,b.at))throw Error("선택한 이야기의 원본 시각을 확인해 주세요.");
    const line=scope.lines?.find(([a])=>a===b.at);
    if(line)return {source:b.source,start:line[0],end:line[1],chapter:index+1,evidenceMs:b.at,why:arc[index].heading};
    const other=anchors.filter(a=>a.source===b.source&&a.at!==b.at);
    const lo=Math.max(scope.start,...other.filter(a=>a.at<b.at).map(a=>Math.floor((b.at+a.at)/2)));
    const hi=Math.min(scope.end,...other.filter(a=>a.at>b.at).map(a=>Math.ceil((b.at+a.at)/2)));
    const start=Math.max(lo,Math.min(hi-length,b.at-Math.floor(length*.38)));
    return {source:b.source,start,end:Math.min(hi,start+length),chapter:index+1,evidenceMs:b.at,why:arc[index].heading};
  };
  // If a model omitted a chapter or an input, recover only its selected
  // evidence. Do not silently substitute a generic highlights montage.
  const cuts=[];
  for(const [index,part] of arc.entries()){
    const group=sections[index];
    if(group.length && !part.beats.some(b=>group.some(c=>includes(c,b))))group.length=0;
    for(const b of part.beats){
      if(group.some(c=>includes(c,b)))continue;
      repaired=true;
      const after=part.beats.indexOf(b);
      const next=group.findIndex(c=>part.beats.slice(after+1).some(a=>includes(c,a)));
      group.splice(next<0?group.length:next,0,addCoverage(index,b));
    }
    // A model may put support shots in any order. Only move the shots that
    // carry the user's story evidence, leaving other locations intact.
    const rank=c=>part.beats.findIndex(b=>includes(c,b));
    const ranked=group.filter(c=>rank(c)>=0).sort((a,b)=>rank(a)-rank(b));
    let i=0;
    for(const c of group)cuts.push(rank(c)<0?c:ranked[i++]);
  }
  const approved=cuts.flatMap(c=>storyAudio(c,ranges.find(r=>r.id===c.source),arc[c.chapter-1].beats));
  paceInserts(approved,arc,selected,ranges);
  const prepared=normalizePlan({...proposal,cuts:approved,format:selected.format,story,
    ideas:[{title:selected.title,reason:selected.logline}],question:selected.question,restored:repaired},ranges);
  if(!prepared && proposal)return assembleStory(undefined,selected,ranges);
  if(!prepared)throw Error("선택한 이야기의 길이와 구성을 확인해 주세요.");
  const plan=reviewPlan(prepared,ranges,{lockDialogue:true});
  if(arc.some((part,i)=>!part.beats.every(b=>plan.cuts.some(c=>c.chapter===i+1&&includes(c,b))))){
    if(proposal)return assembleStory(undefined,selected,ranges);
    throw Error("선택한 이야기의 전체 흐름을 재현할 수 없습니다.");
  }
  return plan;
}
module.exports={assembleStory,storyAudio};
