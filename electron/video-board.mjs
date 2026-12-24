// Allocate the same sixteen approved image sheets across the whole edit.
// A short insert needs at least one sheet, not half a two-hour programme.
export function sheetCounts(ranges){
  const weights=ranges.map(r=>Math.sqrt(r.end-r.start));
  const counts=ranges.map(()=>1);
  for(let i=ranges.length;i<16&&ranges.length;i++){
    let best=-1;
    for(let j=0;j<ranges.length;j++){
      if(counts[j]*4>=Math.ceil((ranges[j].end-ranges[j].start)/320))continue;
      if(best<0||weights[j]/counts[j]>weights[best]/counts[best])best=j;
    }
    if(best<0)break;
    counts[best]++;
  }
  return counts;
}

// 4 x 3 colour blocks retain composition as well as brightness. Only these
// tiny local descriptors are compared. They are never sent to the service.
export function fingerprint(pixels){
  const sums=new Uint16Array(36);
  for(let y=0;y<36;y+=2)for(let x=0;x<64;x+=2){
    const p=(y*64+x)*4, k=(Math.floor(y/12)*4+Math.floor(x/16))*3;
    for(let c=0;c<3;c++)sums[k+c]+=pixels[p+c];
  }
  return Uint8Array.from(sums,n=>Math.round(n/48));
}
function distance(a,b){
  let delta=0;
  for(let i=0;i<a.length;i++)delta+=Math.abs(a[i]-b[i]);
  return Math.min(1,delta/(a.length*45));
}

// Guarantee chronological coverage first. Use the remaining slots for new
// settings, meaningful exchanges, bookmarks and visual changes. A cluster of
// loud reactions can no longer spend the entire budget on adjacent stills.
export function boardTimes(range,points,dialogue,limit){
  const {start,end}=range,duration=end-start;
  const count=Math.min(limit*4,Math.max(1,Math.ceil(duration/320)));
  const chosen=new Set();
  const spacing=duration/count;
  const nearest=at=>Math.max(0,Math.min(points.length-1,Math.floor((at-start)*points.length/duration)));
  const candidates=points.map(p=>({at:p.at,look:p.look,quality:p.score*.24,near:Infinity,novel:1}));
  for(const [a,b,text] of dialogue??[]){
    if(!text)continue;
    const p=candidates[nearest((a+b)/2)];
    const weight=Math.min(1,text.length/14)+Number(/[?？!！]/.test(text))*.2;
    p.quality+=weight*.32;
  }
  for(const at of range.cues)if(at>=start&&at<end)candidates[nearest(at)].quality+=1;
  const step=Math.max(1,Math.round(Math.min(spacing/2,12000)*points.length/duration));
  for(const [i,p] of candidates.entries()){
    const prev=points[Math.max(0,i-step)],next=points[Math.min(points.length-1,i+step)];
    p.quality+=distance(prev.look,next.look)*.45;
    if(points[i].light<12||points[i].light>244)p.quality*=.1;
  }
  function add(at){
    at=Math.max(start,Math.min(end-1,Math.round(at)));
    chosen.add(at);
    const look=candidates[nearest(at)].look;
    for(const p of candidates){
      p.near=Math.min(p.near,Math.abs(p.at-at));
      p.novel=Math.min(p.novel,distance(p.look,look));
    }
  }
  function best(lo,hi,minGap){
    let pick,score=-1;
    for(const p of candidates){
      if(p.at<lo||p.at>=hi||p.near<minGap)continue;
      const value=p.quality+p.novel+Math.min(1,p.near/spacing)*.65;
      if(value>score){pick=p;score=value;}
    }
    return pick;
  }
  const inset=Math.min(450,duration*.08);
  add(start+inset);
  if(count>1)add(end-inset);
  const spans=Math.floor((count-2)*.62);
  for(let i=0;i<spans;i++){
    const lo=start+i*duration/spans,hi=start+(i+1)*duration/spans;
    const margin=(hi-lo)*.2;
    const pick=best(lo+margin,hi-margin,spacing*.25);
    add(pick?.at??(lo+hi)/2);
  }
  while(chosen.size<count){
    const pick=best(start,end,Math.max(1,spacing*.22));
    if(!pick)break;
    add(pick.at);
  }
  return [...chosen].sort((a,b)=>a-b);
}
