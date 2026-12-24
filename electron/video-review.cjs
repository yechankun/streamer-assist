"use strict";
const {evidence,protect}=require("./video-dialogue.cjs");
const {schedule}=require("./video-timing.mjs");

// Only review fresh model output. A human trim, an imported project or a
// previously accepted edit must never be rewritten by this pass.
const key=value=>(value||"").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"");
function boilerplate(text){
  const words=key(text);
  return !words || /^(?:여러분)?(?:끝까지(?:보세요|봐주세요|시청해주세요)|잠시후공개|지금부터시작합니다|과연(?:그)?결과는|대체무슨일이|이게실화(?:냐|인가요)?|믿을수없는(?:결말|순간|반전)|충격(?:적인)?(?:결말|반전)|역대급(?:반전|레전드|순간)|시청해주셔서감사합니다|오늘도감사합니다|다음(?:편|영상)에서만나요|waitforit|watchtilltheend|thanksforwatching|tobecontinued|staytuned)$/.test(words) ||
    /구독과?좋아요|좋아요와?구독|알림설정까지|likeandsubscribe|dontforgettosubscribe/.test(words) ||
    /^(?:자막|효과음|편집지시|화면전환|장면설명|오프닝문구|엔딩문구|caption|sfx)\s*[:：]/i.test(text);
}
const readable=(s,ms)=>ms>=Math.max(750,key(s).length*95);
const timed=(c,ranges)=>{
  const range=Array.isArray(ranges)?ranges.find(r=>r.id===c.source):ranges;
  return c.evidenceMs>=c.start && c.evidenceMs<c.end && evidence(range,c.evidenceMs);
};

function reviewPlan(plan,ranges,{directed=false,lockDialogue=false}={}){
  const seenText=new Set(),usedReasons=new Set(),cuts=[];
  let supported=0,previousSpeech=false;
  for(const original of plan.cuts){
    const c={...original};
    // Only the finishing pass can bind a visual callback to locked footage.
    delete c.recall;delete c.direction;
    const scope=Array.isArray(ranges)?ranges.find(r=>r.id===c.source):ranges;
    const locked=lockDialogue&&!!scope?.sampledAt;
    const speech=protect(c,scope,locked);
    const prev=cuts.at(-1);
    // Neighbouring shots can both expand to include the same utterance.
    // Assign that utterance to just one shot without losing an anchor.
    if(speech&&previousSpeech&&prev.source===c.source&&!c.replay&&
       prev.start<c.start&&c.start<prev.end&&prev.end<c.end){
      if(c.evidenceMs==null||c.evidenceMs>=prev.end)c.start=prev.end;
      else if(prev.evidenceMs==null||prev.evidenceMs<c.start)prev.end=c.start;
    }
    const why=key(c.why);
    const anchored=timed(c,ranges)&&why.length>=4&&!usedReasons.has(why);
    const purposeful=directed||anchored;
    if(anchored){usedReasons.add(why);supported++;}
    const duplicate=cuts.some(prev=>prev.source===c.source && Math.min(prev.end,c.end)-Math.max(prev.start,c.start)>=
      .94*Math.max(prev.end-prev.start,c.end-c.start));
    if(duplicate && !(purposeful && c.replay))continue;
    if(!purposeful){
      for(const name of ["detail","effects","sounds","motion","camera","transition","transitionMs","speed","grade","mute","gainDb"])delete c[name];
      c.zoom=1;c.fade=false;c.caption="";delete c.captions;
      if(locked&&original.mute)c.mute=true;
    }
    if(speech || previousSpeech || !prev || (!directed && (prev.transition || prev.fade))){
      delete c.transition;delete c.transitionMs;
    }
    if(c.transition || (!directed && (prev?.fade || (prev && cuts.length<plan.cuts.length-1))))c.fade=false;
    if(!directed){
      // A separate detail window already redirects attention. Keep the main
      // picture stable and avoid applying a second distortion behind it.
      if(c.detail){
        delete c.camera;delete c.motion;delete c.effects;c.zoom=1;
      }
      const repeated=prev?.effects?.map(e=>e.kind)||[];
      if(c.effects){
        c.effects=c.effects.filter(e=>!repeated.includes(e.kind));
        if(!c.effects.length)delete c.effects;
      }
      if(c.sounds){
        const kinds=new Set();
        c.sounds=c.sounds.filter(s=>{
          if(kinds.has(s.kind) || prev?.sounds?.some(e=>e.kind===s.kind))return false;
          kinds.add(s.kind);return true;
        });
        if(!c.sounds.length)delete c.sounds;
      }
      if(c.transition || (c.effects?.length && c.camera?.length))delete c.sounds;
    }
    if(speech && prev)prev.fade=false;
    previousSpeech=speech;
    cuts.push(c);
  }
  const timing=schedule(cuts);
  const out={...plan,cuts};
  if(!directed && !supported){
    delete out.matte;delete out.grain;delete out.vignette;
    out.title="";out.ending="";
  }
  if(!directed && (!supported || key(plan.musicReason).length<4))delete out.score;
  if(!out.score)delete out.musicReason;
  if(!directed && out.ideas){
    const names=new Set();
    out.ideas=out.ideas.filter(idea=>{
      const k=key(idea.title);
      if(boilerplate(idea.title)||names.has(k))return false;
      names.add(k);return true;
    });
    if(!out.ideas.length || out.ideas[0]!==plan.ideas[0])delete out.ideas;
  }
  function copy(text,ms){
    const k=key(text);
    if(!k || (!directed && (boilerplate(text)||seenText.has(k)||!readable(text,ms))))return "";
    seenText.add(k);
    return text;
  }
  const card=span=>Math.round(Math.min(2500,span*.45));
  out.title=copy(out.title,card(timing[0].span));
  out.ending=copy(out.ending,card(timing.at(-1).span));
  let lastEmphasis=-Infinity;
  cuts.forEach((c,i)=>{
    const {span,start,blend}=timing[i];
    const left=Math.max(blend,!i && out.title?card(span):0)/span;
    const right=i===cuts.length-1 && out.ending?1-card(span)/span:1;
    if(directed)return;
    const cues=c.captions || (c.caption?[{text:c.caption,from:0,to:1,style:"plain",position:"bottom"}]:[]);
    const kept=[];
    for(const cue of cues){
      const from=Math.max(cue.from,left),to=Math.min(cue.to,right);
      if(to<=from)continue;
      const text=copy(cue.text,(to-from)*span);
      if(!text)continue;
      let style=cue.style;
      if(style==="impact"){
        const at=start+from*span;
        if(at-lastEmphasis<4000||c.effects?.length||c.detail||text.length>14)style="plain";
        else lastEmphasis=at;
      }
      const position=style==="plain"&&cue.style==="impact"?"bottom":cue.position;
      kept.push({...cue,text,style,position,from,to});
    }
    c.caption="";
    if(kept.length)c.captions=kept;
    else delete c.captions;
  });
  return out;
}
module.exports={reviewPlan};
