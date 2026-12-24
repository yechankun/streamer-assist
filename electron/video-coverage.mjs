import {schedule} from "./video-timing.mjs";

// Sample the actual edit. A quiet insert is often the only picture of
// a fast action. Keep the frame that justified it, not just its midpoint.
export function coverage(cuts){
  const times=schedule(cuts);
  const groups=cuts.map((c,i)=>{
    const {duration,span,blend}=times[i];
    const anchor=Math.round((c.evidenceMs-c.start)*duration/(c.end-c.start));
    const at=c.mute && anchor>=blend && anchor<span ? anchor : Math.floor((span+blend)/2);
    return [at];
  });
  const candidates=[];
  for(const [i,{span,blend}] of times.entries()){
    const weight=cuts[i].mute?50000:span-blend;
    for(const [j,t] of [.18,.81].entries())candidates.push({i,at:Math.floor(blend+(span-blend)*t),weight:weight/(1+j*.75)});
  }
  let left=144-cuts.length;
  for(const {i,at} of candidates.sort((a,b)=>b.weight-a.weight)){
    if(!left)break;
    if(groups[i].some(t=>Math.abs(t-at)<Math.min(430,times[i].span*.16)))continue;
    groups[i].push(at);
    left--;
  }
  return groups.flatMap((row,i)=>row.sort((a,b)=>a-b).map(ms=>({
    cut:i+1,ms,at:cuts[i].start+Math.floor(ms*(cuts[i].end-cuts[i].start)/times[i].duration),
  })));
}
