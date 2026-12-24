// All presentation times use the same integer milliseconds in the player,
// encoder, subtitles and NLE hand-off. Transitions overlap two moving shots.
export function cutLength(cut) {
  return Math.max(1, Math.round((cut.end-cut.start)/(cut.speed||1)));
}

// Keep the last syllable and its caption at full strength. A short audio
// de-click still runs when there is no room for a closing fade.
export function closingFadeMs(cut) {
  if(cut.speechEnd==null)return 550;
  return Math.min(550,Math.max(0,Math.floor((cut.end-cut.speechEnd)/(cut.speed||1))));
}

export function schedule(cuts) {
  const durations=cuts.map(cutLength);
  const blends=cuts.map((c,i)=>i && c.transition ?
    Math.max(0,Math.min(c.transitionMs??350,Math.floor(durations[i-1]/3),Math.floor(durations[i]/3))) : 0);
  let cursor=0;
  return cuts.map((_,i)=>{
    const duration=durations[i], blend=blends[i], tail=blends[i+1]||0;
    const start=cursor, span=duration-tail;
    cursor+=span;
    return {start,end:cursor,duration,span,blend,tail};
  });
}

export function cameraAt(cut,t) {
  const track=cut.camera;
  const ease=u=>u*u*(3-2*u);
  if(!track?.length){
    const factor=cut.motion==="push"?ease(t):cut.motion==="pull"?1-ease(t):1;
    return {x:cut.x,y:cut.y,zoom:1+(cut.zoom-1)*factor};
  }
  const next=track.findIndex(point=>point.at>=t);
  if(next<=0){
    const {x,y,zoom}=track[next<0?track.length-1:next];
    return {x,y,zoom};
  }
  const a=track[next-1],b=track[next],amount=ease((t-a.at)/(b.at-a.at));
  const lerp=key=>a[key]+(b[key]-a[key])*amount;
  return {x:lerp("x"),y:lerp("y"),zoom:lerp("zoom")};
}

// These names also go into plain subtitle files. Keep a single short label,
// never a formatting instruction, an extra subtitle line or a display override.
export function speakerName(value){
  if(typeof value!=="string")return "";
  const name=value.normalize("NFC").trim().replace(/ +/g," ");
  return /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _·.'-]{0,15}$/u.test(name)?name:"";
}

// Two voices in a single short subtitle share a timestamp. Render their
// turns on separate lines in both the finished picture and the SRT.
function speechText(text) {
  if(!/^[-–—]\s*\p{L}/u.test(text))return text;
  const turns=text.split(/\s+[-–—]\s*(?=\p{L})/u);
  if(turns.length!==2)return text;
  return "- "+turns[0].slice(1).trim()+"\n- "+turns[1];
}
export function textRuns(cut,span) {
  const cues=cut.captions?.length?cut.captions:cut.caption?[{text:cut.caption,from:0,to:1,style:"plain",position:"bottom"}]:[];
  const project=ms=>Math.min(span,Math.max(0,Math.round((ms-cut.start)/(cut.speed||1))));
  return cues.map(c=>c.style==="speech"?
    {...c,text:speechText(c.text),start:project(c.sourceStart),end:project(c.sourceEnd)}:
    {...c,start:Math.round(c.from*span),end:Math.round(c.to*span)}).filter(c=>c.end>c.start);
}

// Keep timed events on their side of a manual split, including the camera
// position at the split. Never replay the incoming transition or a sound.
export function divide(cut,split,tail=0){
  const fraction=(split-cut.start)/(cut.end-cut.start);
  const duration=cutLength(cut);
  const at=Math.min(.999999,fraction*duration/(duration-tail));
  return [false,true].map(right=>{
    const out={...cut,...(right?{start:split}:{end:split})};
    if(right){delete out.transition;delete out.transitionMs;}
    const rescale=(value,point)=>right?(value-point)/(1-point):value/point;
    if(cut.camera?.length || cut.motion){
      const a=right?fraction:0,b=right?1:fraction;
      out.camera=[{at:0,...cameraAt(cut,a)},...(cut.camera||[]).filter(p=>p.at>a&&p.at<b)
        .map(p=>({...p,at:rescale(p.at,fraction)})),{at:1,...cameraAt(cut,b)}];
      delete out.motion;
    }
    for(const k of ["recall","detail"]){
      const cue=cut[k];
      if(cue?.from==null||cue.to==null)continue;
      const a=Math.max(cue.from,right?fraction:0),b=Math.min(cue.to,right?1:fraction);
      if(b<=a){delete out[k];continue;}
      out[k]={...cue,from:rescale(a,fraction),to:rescale(b,fraction)};
      if(k==="recall"){
        const pos=t=>cue.start+Math.round((t-cue.from)*(cue.end-cue.start)/(cue.to-cue.from));
        out[k].start=pos(a);out[k].end=pos(b);
        if(out[k].end<=out[k].start)delete out[k];
      }
    }
    if(cut.captions)out.captions=cut.captions.filter(c=>right?c.to>at:c.from<at)
      .map(c=>({...c,from:Math.max(0,rescale(c.from,at)),to:Math.min(1,rescale(c.to,at))}));
    if(cut.effects)out.effects=cut.effects.filter(e=>right?e.to>at:e.from<at).map(e=>{
      const old=(at-e.from)/(e.to-e.from);
      const pos=Math.min(1,Math.max(0,old));
      const x=e.x+(e.endX-e.x)*pos,y=e.y+(e.endY-e.y)*pos;
      return {...e,...(right?{x,y}:{endX:x,endY:y}),from:Math.max(0,rescale(e.from,at)),to:Math.min(1,rescale(e.to,at))};
    });
    if(cut.sounds)out.sounds=cut.sounds.filter(s=>right?s.at>=at:s.at<at).map(s=>({...s,at:rescale(s.at,at)}));
    return out;
  });
}
