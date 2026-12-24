import type {Media} from "./media";

// Facts about a finished picture that stills cannot show: where it cuts, flashes,
// goes black or stops moving.
export async function motion(media:Media,from:number,to:number,progress?:(value:number)=>void){
  const w=64,h=36,g=new OffscreenCanvas(w,h).getContext("2d",{willReadFrequently:true})!;
  const rows:{t:number;change:number;light:number}[]=[];
  let last:Uint8ClampedArray|undefined;
  for await(const sample of media.frames(from,to)){
    const t=sample.timestamp;
    sample.draw(g,0,0,w,h);sample.close();
    const {data}=g.getImageData(0,0,w,h);
    let change=0,light=0;
    for(let i=0;i<data.length;i+=4){
      light+=data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722;
      if(last)change+=Math.abs(data[i]-last[i])+Math.abs(data[i+1]-last[i+1])+Math.abs(data[i+2]-last[i+2]);
    }
    rows.push({t,change:change/(w*h*3),light:light/(w*h)});
    last=data;
    if(rows.length%60===0)progress?.((t-from)/(to-from));
  }
  const round=(t:number)=>+t.toFixed(2),cuts:number[]=[],flashes:number[]=[];
  for(let i=1;i<rows.length;i++){
    const near=rows.slice(Math.max(1,i-6),i+7).filter((_,k,all)=>all.length>1&&k!==Math.min(6,i-1)).map(r=>r.change).sort((a,b)=>a-b);
    const usual=near[near.length>>1]||0;
    if(rows[i].change>14&&rows[i].change>usual*3.2+4&&rows[i].t-(cuts.at(-1)??-1)>.09)cuts.push(round(rows[i].t));
  }
  // A flash is a rise and a fall (or the reverse) of a tenth of full light.
  const turns:{t:number;up:boolean}[]=[];
  let mark=rows[0]?.light||0;
  for(const r of rows){
    const up=r.light>mark;
    if(Math.abs(r.light-mark)<25){if(turns.length&&turns.at(-1)!.up===up)mark=r.light;continue;}
    if(turns.at(-1)?.up!==up)turns.push({t:r.t,up});
    mark=r.light;
  }
  for(let i=0;i<turns.length;i++){
    const second=turns.filter(x=>x.t>=turns[i].t&&x.t<turns[i].t+1).length;
    if(second>6&&turns[i].t-(flashes.at(-1)??-9)>1)flashes.push(round(turns[i].t));
  }
  const runs=(test:(r:typeof rows[0])=>boolean,least:number)=>{
    const out:[number,number][]=[];
    let start=-1;
    rows.forEach((r,i)=>{
      if(test(r)){if(start<0)start=i;}
      if(start>=0&&(!test(r)||i===rows.length-1)){
        if(r.t-rows[start].t>=least)out.push([round(rows[start].t),round(r.t)]);
        start=-1;
      }
    });
    return out;
  };
  return {cuts,flashes,black:runs(r=>r.light<6,.25),still:runs(r=>r.change<.12,1.5)};
}
