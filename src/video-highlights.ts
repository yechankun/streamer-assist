import type { SpeechSession, Line } from "./video-speech";
import { CanvasSink } from "mediabunny";
import { sourceAudio } from "./video-audio";
import { inputFor, type EditCut, type EditPlan } from "./video-render";
import { clamp } from "./video-frames";
import { boardTimes, fingerprint } from "../electron/video-board.mjs";
import {coverage} from "../electron/video-coverage.mjs";
export { sheetCounts } from "../electron/video-board.mjs";

type Point = {at:number;motion:number;contrast:number;light:number;energy:number;score:number;look:Uint8Array};
type Range = {start:number;end:number;source:string;url:string;cues:number[]};
const windowMs=250;

// Fixed-size visual fingerprints and a mono energy envelope stay on this PC.
// A loud but static screen should not win simply because the source is louder.
async function scan(range:Range,signal:AbortSignal,update:(n:number)=>void,speech?:SpeechSession) {
  const input=inputFor(range.url,signal);
  const abort=()=>input.dispose();
  signal.addEventListener("abort",abort,{once:true});
  try{
    const {start,end}=range, duration=end-start;
    const track=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();
    if(!track || !await track.canDecode())throw Error("영상의 장면을 읽을 수 없습니다.");
    const bins=new Float32Array(Math.ceil(duration/windowMs));
    const energy=new Uint32Array(bins.length);
    let dialogue:Line[]|undefined;
    if(audio && await audio.canDecode()){
      const voice=speech?.track(range);
      let last=-1;
      for await(const {timestamp,buffer} of sourceAudio(audio,start/1000,end/1000,signal)){
        signal.throwIfAborted();
        await voice?.feed(timestamp,buffer);
        const at=timestamp*1000-start;
        for(let c=0;c<Math.min(2,buffer.numberOfChannels);c++){
          const samples=buffer.getChannelData(c);
          for(let i=0;i<samples.length;i+=12){
            const b=Math.floor((at+1000*i/buffer.sampleRate)/windowMs);
            if(b>=0 && b<bins.length){bins[b]+=samples[i]*samples[i];energy[b]++;}
          }
        }
        const percent=Math.floor(at*35/duration);
        if(percent>last)update(last=percent);
      }
      dialogue=await voice?.finish();
      for(let i=0;i<bins.length;i++)bins[i]=Math.sqrt(bins[i]/Math.max(1,energy[i]));
    }
    const count=Math.min(3200,Math.max(1,Math.ceil(duration/windowMs)));
    const first=await track.getFirstTimestamp();
    const times=Array.from({length:count},(_,i)=>Math.max(first,(start+Math.floor((i+.5)*duration/count))/1000));
    const sink=new CanvasSink(track,{width:64,height:36,fit:"fill",poolSize:2});
    let before:Uint8ClampedArray|undefined,i=0;
    const points:Point[]=[];
    for await(const frame of sink.canvasesAtTimestamps(times)){
      signal.throwIfAborted();
      const index=i++;
      if(!frame)continue;
      const pixels=(frame.canvas.getContext("2d",{willReadFrequently:true}) as CanvasRenderingContext2D).getImageData(0,0,64,36).data;
      let light=0,sq=0,motion=0;
      for(let p=0;p<pixels.length;p+=4){
        const value=(pixels[p]+pixels[p+1]*2+pixels[p+2])/4;
        light+=value;sq+=value*value;
        if(before)motion+=Math.abs(pixels[p]-before[p])+Math.abs(pixels[p+1]-before[p+1])+Math.abs(pixels[p+2]-before[p+2]);
      }
      before=pixels;
      light/=64*36;
      const contrast=Math.sqrt(Math.max(0,sq/(64*36)-light*light));
      let peak=0,at=Math.min(end-1,Math.round(times[index]*1000));
      for(let b=Math.floor(index*bins.length/count);b<Math.floor((index+1)*bins.length/count);b++){
        if(bins[b]>peak){
          peak=bins[b];
          if(duration/count>500)at=Math.min(end-1,start+b*windowMs+125);
        }
      }
      points.push({at,light,contrast,motion:motion/(64*36*3),energy:peak,score:0,look:fingerprint(pixels)});
      if(index%Math.max(1,Math.floor(count/60))===0)update(35+Math.floor(64*i/count));
    }
    if(!points.length)throw Error("장면을 찾지 못했습니다. 원본 영상을 확인해 주세요.");
    const mean=(key:"motion"|"energy")=>points.reduce((s,p)=>s+p[key],0)/points.length;
    const baseline=mean("energy"), movement=mean("motion");
    for(const [i,p] of points.entries()){
      const rise=Math.max(0,p.energy-(points[i-2]?.energy??baseline));
      const contrast=Math.min(1,p.contrast/45);
      const action=Math.min(3,p.motion/(movement+2));
      const sound=Math.min(3,(rise+p.energy*.6)/(baseline+.003));
      p.score=(action*.45+sound*.38+contrast*.35)*(p.light<12 || p.light>244 ? .1 : 1);
    }
    // A recorded highlight or a streamer bookmark is stronger than motion alone.
    for(const cue of range.cues){
      if(cue<start || cue>=end)continue;
      const center=Math.floor((cue-start)*points.length/duration);
      const span=Math.max(1,Math.round(1200*points.length/duration));
      for(let i=Math.max(0,center-span);i<=Math.min(points.length-1,center+span);i++){
        points[i].score+=1.5*(1-Math.abs(i-center)/(span+1));
      }
    }
    // Prefer separate incidents over multiple frames of the same reaction.
    const ranked=[...points].sort((a,b)=>b.score-a.score);
    const separation=Math.max(800,Math.min(15000,duration/12));
    const moments:Point[]=[];
    for(const p of ranked){
      if(moments.every(q=>Math.abs(q.at-p.at)>=separation))moments.push(p);
      if(moments.length>=24)break;
    }
    update(100);
    return {range,points,moments,bins,dialogue,frames:points.length};
  } finally {
    input.dispose();
    signal.removeEventListener("abort",abort);
  }
}

// Offline choices use measured peaks and original timings only. No inferred
// scene descriptions or trend claims are made when a planning request fails.
export function localBrief(scan:Awaited<ReturnType<typeof discover>>,format:EditPlan["format"]){
  const {rows,cuts}=scan;
  const matches=cuts.map(c=>rows.findIndex(r=>r.range.source===c.source&&c.start>=r.range.start&&c.end<=r.range.end));
  const structure=cuts.map((c,i)=>{
    const row=rows[matches[i]];
    const p=row.moments.find(p=>p.at>=c.start&&p.at<c.end);
    return {source:"S"+(matches[i]+1),at:p?.at??c.start,label:p&&p.energy>.05?"소리가 커진 구간":p&&p.motion>10?"화면 변화":"주요 장면 "+(i+1)};
  });
  const opening=cuts.map(c=>({...c}));
  const groups=[opening];
  const themes=[["시간의 흐름","처음부터 차례대로 사건이 이어지는 구성입니다.","무엇이 먼저 일어나고, 어떤 변화로 이어질까요?"]];
  if(cuts.length>1){
    groups.push([opening.at(-1)!,...opening.slice(0,-1)]);
    themes.push(["끝에서 되짚기","마지막 상황을 먼저 보여 준 뒤 그 전 과정을 따라갑니다.","이 상황은 어디서 시작됐을까요?"]);
    const weight=(c:EditCut)=>rows[matches[opening.indexOf(c)]].moments.find(p=>p.at>=c.start&&p.at<c.end)?.score??0;
    const rising=[...opening].sort((a,b)=>weight(a)-weight(b));
    if(!groups.some(group=>group.every((c,i)=>c===rising[i]))){
      groups.push(rising);themes.push(["점점 커지는 변화","잔잔한 구간을 출발점으로 삼아 변화가 큰 순간에 도달합니다.","가장 강한 변화는 언제 찾아올까요?"]);
    }
  }
  const options=groups.map((set,j)=>{
    const [title,logline,question]=themes[j];
    const count=Math.min(3,set.length);
    const arc=Array.from({length:count},(_,k)=>{
      const chunk=set.slice(Math.floor(k*set.length/count),Math.floor((k+1)*set.length/count));
      const beats=chunk.map(c=>opening.indexOf(c)+1);
      const first=structure[beats[0]-1];
      return {heading:first.label,story:chunk.map(c=>Math.floor(c.start/1000)+"초 – "+Math.ceil(c.end/1000)+"초").join(" · "),beats};
    });
    return {title,logline,question,arc,format,seconds:Math.max(1,Math.round(set.reduce((s,c)=>s+c.end-c.start,0)/1000)),refs:[],influence:""};
  });
  const variants=groups;
  return {variants,brief:{options,structure,summary:rows.length+"개 구간에서 화면과 소리 변화를 기준으로 "+cuts.length+"개 장면을 골랐습니다.",references:[]}};
}

type Scan=Awaited<ReturnType<typeof scan>>;

// Keep lead-in and payoff around a peak, using a nearby audio trough for the cut.
function boundary(row:Scan,at:number){
  const {start,end}=row.range;
  let best=clamp(Math.round(at),start,end),cost=Infinity;
  if(best===start || best===end)return best;
  const bin=Math.floor((best-start)/windowMs);
  for(let i=Math.max(0,bin-3);i<=Math.min(bin+3,row.bins.length-1);i++){
    const value=row.bins[i]+Math.abs(i-bin)*.003;
    if(value<cost){cost=value;best=Math.min(end,start+i*windowMs);}
  }
  return best;
}

export function alignCuts(plan:EditPlan,rows:Scan[]){
  return {...plan,cuts:plan.cuts.map((c,i)=>{
    const row=rows.find(r=>r.range.source===c.source && r.range.start<=c.start && r.range.end>=c.end);
    // Do not move cues the director has synchronized to a beat or timed effect.
    if(!row || row.dialogue?.length || c.end-c.start<2000 || c.chapter || plan.score || c.speed || c.transition || c.effects || c.captions || c.sounds)return c;
    const nudge=(at:number)=>{
      const pos=boundary(row,at);
      return Math.abs(pos-at)<=350 && row.bins[Math.floor((pos-row.range.start)/windowMs)]<.002 ? pos : at;
    };
    const prev=plan.cuts[i-1],next=plan.cuts[i+1];
    const start=prev?.source===c.source && prev.end===c.start?c.start:nudge(c.start);
    const end=next?.source===c.source && next.start===c.end?c.end:nudge(c.end);
    return {...c,start,end};
  })};
}

export async function discover(ranges:Range[],signal:AbortSignal,report:(p:number)=>void,speech?:SpeechSession){
  const rows:Scan[]=[];
  for(const [i,range] of ranges.entries()){
    signal.throwIfAborted();
    rows.push(await scan(range,signal,p=>report(Math.floor((100*i+p)/ranges.length)),speech));
  }
  const cuts:EditCut[]=[];
  for(const row of rows){
    const {start,end,source}=row.range;
    const pieces=Math.max(1,Math.min(Math.floor(10/rows.length),Math.ceil((end-start)/30000)));
    const shots:EditCut[]=[];
    for(const p of row.moments){
      const lead=boundary(row,Math.max(start,p.at-3000));
      const stop=boundary(row,Math.min(end,p.at+5200));
      if(lead>=stop || shots.some(c=>lead<c.end+500 && stop>c.start-500))continue;
      shots.push({source,start:lead,end:stop,x:.5,y:.5,caption:"",zoom:1,fade:false});
      if(shots.length>=pieces)break;
    }
    cuts.push(...shots.sort((a,b)=>a.start-b.start));
  }
  return {rows,cuts,count:rows.reduce((n,r)=>n+r.frames,0)};
}

// Pack 4 time-labelled stills into each model image. Include quiet establishing
// shots alongside high-change moments so the model can see setup and outcome.
export async function storyboard(row:Scan,limit:number,signal:AbortSignal){
  const {start,end,url}=row.range;
  const points=boardTimes(row.range,row.points,row.dialogue,limit);
  const input=inputFor(url,signal);
  const canvas=document.createElement("canvas");
  const frames:{at:number;times:number[];data:string}[]=[];
  try{
    const track=(await input.getPrimaryVideoTrack())!;
    const portrait=await track.getDisplayWidth()<await track.getDisplayHeight();
    const w=portrait?270:480,h=portrait?480:270;
    canvas.width=w*2;canvas.height=h*2;
    const ctx=canvas.getContext("2d",{alpha:false})!;
    const sink=new CanvasSink(track,{width:w,height:h,fit:"contain",poolSize:1});
    const first=await track.getFirstTimestamp();
    // A remuxed broadcast can have a longer audio track. Label the last
    // storyboard frame with a real video timestamp, never the audio tail.
    const last=Math.ceil(await track.computeDuration()*1000)-1;
    if(last<start)throw Error("선택한 구간에 영상이 없습니다.");
    const times=[...new Set(points.map(at=>Math.min(at,last)))];
    let index=0;
    for await(const frame of sink.canvasesAtTimestamps(times.map(t=>Math.max(first,t/1000)))){
      signal.throwIfAborted();
      if(!frame)throw Error("분석 장면을 읽을 수 없습니다.");
      const slot=index%4,x=(slot%2)*w,y=Math.floor(slot/2)*h;
      if(!slot){ctx.fillStyle="black";ctx.fillRect(0,0,w*2,h*2);}
      ctx.drawImage(frame.canvas,x,y);
      ctx.fillStyle="#000c";ctx.fillRect(x,y,115,23);
      ctx.font="bold 15px monospace";ctx.fillStyle="white";ctx.fillText(times[index]+" ms",x+4,y+16);
      index++;
      if(slot===3 || index===times.length){
        const group=times.slice(index-slot-1,index);
        let data="";
        for(const q of [.8,.62,.45,.32,.18,.1]){
          data=canvas.toDataURL("image/jpeg",q).split(",")[1];
          if(data.length<=111000)break;
        }
        frames.push({at:group[0],times:group,data});
      }
    }
    const level=(n:number)=>Math.round(clamp(n*100,0,100));
    const peak=Math.max(.001,...row.moments.map(p=>p.energy));
    const signals=row.moments.slice(0,12).map(p=>[p.at,level(p.motion/60),level(p.energy/peak),level(p.light/255)]);
    return {clipId:row.range.source,start,end,frames,signals,dialogue:row.dialogue};
  }finally{input.dispose();canvas.width=canvas.height=1;}
}

// Inspect the actual selected pictures before adding direction. Decode in
// source order inside each sheet, even if the film uses flashbacks.
export async function finishSheets(plan:EditPlan,sources:{id:string;url:string}[],signal:AbortSignal){
  const samples=coverage(plan.cuts);
  const frames:{at:number;data:string}[]=[];
  const canvas=document.createElement("canvas");
  const w=plan.format==="vertical"?216:384,h=plan.format==="vertical"?384:216;
  const strip=20;
  canvas.width=w*3;canvas.height=(h+strip)*3;
  const ctx=canvas.getContext("2d",{alpha:false})!;
  try{
    for(let base=0;base<samples.length;base+=9){
      const group=samples.slice(base,base+9).map((s,i)=>({...s,i,source:plan.cuts[s.cut-1].source}));
      ctx.fillStyle="#111";ctx.fillRect(0,0,canvas.width,canvas.height);
      for(const id of new Set(group.map(s=>s.source))){
        signal.throwIfAborted();
        const input=inputFor(sources.find(s=>s.id===id)!.url,signal);
        try{
          const track=(await input.getPrimaryVideoTrack())!;
          const first=await track.getFirstTimestamp();
          const sink=new CanvasSink(track,{width:w,height:h,fit:"contain",poolSize:1});
          const rows=group.filter(r=>r.source===id).sort((a,b)=>a.at-b.at);
          let index=0;
          for await(const frame of sink.canvasesAtTimestamps(rows.map(r=>Math.max(first,r.at/1000)))){
            signal.throwIfAborted();
            if(!frame)throw Error("선택한 컷의 연출용 장면을 읽을 수 없습니다.");
            const {cut,ms,i}=rows[index++],x=i%3*w,y=Math.floor(i/3)*(h+strip);
            ctx.drawImage(frame.canvas,x,y+strip);
            ctx.fillStyle="white";ctx.font="bold 15px monospace";
            ctx.fillText("#"+cut+"  +"+ms+" ms",x+6,y+15);
          }
          if(index!==rows.length)throw Error("연출할 장면을 다시 확인해 주세요.");
        }finally{input.dispose();}
      }
      let data="";
      for(const q of [.82,.65,.48,.31,.18,.1]){
        data=canvas.toDataURL("image/jpeg",q).split(",")[1];
        if(data.length<=111000)break;
      }
      frames.push({at:base,data});
    }
    return frames;
  }finally{canvas.width=canvas.height=1;}
}
