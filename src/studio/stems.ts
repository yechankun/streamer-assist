import {RATE} from "./media";

// Takes the sound of a film apart by what makes it: the recording, the sampled
// instruments, and everything synthesised. The film's own code runs once for
// each, with the other makers unplugged, so all of its mixing still applies.
export type Kind="source"|"music"|"effects";
export type Heard={at:number;from:number;length:number;rate:number};
type Start={node:AudioScheduledSourceNode;at:number;offset:number;length?:number;stop?:number};
type Graph={edges:{from:AudioNode;to:AudioNode|AudioParam}[];starts:Start[]};
type Sound=(audio:OfflineAudioContext)=>unknown;

const notes=new WeakSet<AudioNode>(),clips=new WeakMap<AudioBuffer,[number,number]>();
let graph:Graph|undefined,quiet=false,ready=false;
export const played=(node:AudioNode)=>{notes.add(node);};
export const hushed=()=>quiet;
export const taken=(buffer:AudioBuffer,from:number,to:number)=>{clips.set(buffer,[from,to]);return buffer;};

export function watch(){
  if(ready)return;
  ready=true;
  const link=AudioNode.prototype as unknown as Record<string,(...args:unknown[])=>unknown>,{connect,disconnect}=link;
  link.connect=function(this:AudioNode,to:unknown,...rest:unknown[]){
    const out=connect.call(this,to,...rest);
    graph?.edges.push({from:this,to:to as AudioNode});
    return out;
  };
  link.disconnect=function(this:AudioNode,to?:unknown,...rest:unknown[]){
    if(graph)graph.edges=graph.edges.filter(e=>e.from!==this||typeof to==="object"&&e.to!==to);
    return to===undefined?disconnect.call(this):disconnect.call(this,to,...rest);
  };
  for(const proto of [AudioScheduledSourceNode.prototype,AudioBufferSourceNode.prototype] as unknown as Record<string,(...args:number[])=>void>[]){
    const {start}=proto;
    proto.start=function(this:AudioScheduledSourceNode,at=0,offset=0,length?:number){
      start.apply(this,arguments as unknown as number[]);
      graph?.starts.push({node:this,at,offset,length});
    };
  }
  const {stop}=AudioScheduledSourceNode.prototype;
  AudioScheduledSourceNode.prototype.stop=function(at=0){
    stop.apply(this,arguments as unknown as [number]);
    const row=graph?.starts.find(s=>s.node===this);
    if(row)row.stop=at;
  };
}
async function build(sound:Sound,duration:number,silent=false){
  const audio=new OfflineAudioContext(2,Math.ceil(duration*RATE),RATE),own:Graph={edges:[],starts:[]};
  graph=own;quiet=silent;
  try{await sound(audio);}finally{graph=undefined;quiet=false;}
  return {audio,own};
}
// Only what can be heard counts: a wobble that steers a filter stays connected.
function audible({audio,own}:{audio:OfflineAudioContext;own:Graph}){
  const reach=new Set<unknown>([audio.destination]);
  for(let more=true;more;){
    more=false;
    for(const {from,to} of own.edges)if(reach.has(to)&&!reach.has(from)){reach.add(from);more=true;}
  }
  return reach;
}
const trace=(buffer:AudioBuffer|null)=>{
  if(!buffer)return "";
  const data=buffer.getChannelData(0),every=Math.max(1,Math.floor(data.length/997));
  let sum=0;
  for(let i=0;i<data.length;i+=every)sum=sum*31%1e9+Math.abs(data[i]);
  return data.length+":"+sum.toFixed(6);
};
const bufferOf=(node:AudioNode)=>node instanceof AudioBufferSourceNode?node.buffer:null;

export async function stems(sound:Sound,duration:number){
  const first=await build(sound,duration),direct=(s:Start)=>{const b=bufferOf(s.node);return !!b&&clips.has(b);};
  // Samples a film worked out from the recording change when the recording is silent.
  const made=new Set<number>();
  try{
    const {own}=await build(sound,duration,true);
    if(own.starts.length===first.own.starts.length)first.own.starts.forEach((s,i)=>{
      if(!direct(s)&&!notes.has(s.node)&&trace(bufferOf(s.node))!==trace(bufferOf(own.starts[i].node)))made.add(i);
    });
  }catch{/* a film that cannot do without the recording is sorted by what it plays directly */}
  const kindOf=(s:Start,i:number):Kind=>direct(s)||made.has(i)?"source":notes.has(s.node)?"music":"effects";
  const reach=audible(first),kinds=new Set(first.own.starts.flatMap((s,i)=>reach.has(s.node)?[kindOf(s,i)]:[]));
  const heard:Heard[]=first.own.starts.flatMap(s=>{
    const buffer=bufferOf(s.node),clip=buffer&&clips.get(buffer);
    if(!buffer||!clip||!reach.has(s.node))return [];
    const rate=(s.node as AudioBufferSourceNode).playbackRate.value||1,at=Math.max(0,s.at);
    const length=Math.min((s.length??buffer.duration-s.offset)/rate,(s.stop??Infinity)-at,duration-at);
    return length>.02?[{at,from:clip[0]+s.offset,length,rate}]:[];
  });
  const parts:{kind:Kind;buffer:AudioBuffer}[]=[];
  for(const kind of ["source","music","effects"] as const){
    if(!kinds.has(kind))continue;
    const run=await build(sound,duration),live=audible(run);
    run.own.starts.forEach((s,i)=>{
      if(kindOf(s,i)!==kind)for(const {to} of run.own.edges.filter(e=>e.from===s.node&&e.to instanceof AudioNode&&live.has(e.to)))
        try{s.node.disconnect(to as AudioNode);}catch{/* connected twice, already unplugged */}
    });
    parts.push({kind,buffer:await run.audio.startRendering()});
  }
  return {heard,parts};
}
// 24-bit WAV, which every editor and audio tool reads.
export async function wav(buffer:AudioBuffer,write:(position:number,data:ArrayBuffer)=>Promise<void>){
  const channels=buffer.numberOfChannels,frame=channels*3,size=buffer.length*frame,head=new DataView(new ArrayBuffer(44));
  const say=(at:number,text:string)=>[...text].forEach((c,i)=>head.setUint8(at+i,c.charCodeAt(0)));
  say(0,"RIFF");head.setUint32(4,36+size+size%2,true);say(8,"WAVEfmt ");head.setUint32(16,16,true);head.setUint16(20,1,true);head.setUint16(22,channels,true);
  head.setUint32(24,buffer.sampleRate,true);head.setUint32(28,buffer.sampleRate*frame,true);head.setUint16(32,frame,true);head.setUint16(34,24,true);say(36,"data");head.setUint32(40,size,true);
  await write(0,head.buffer);
  const data=Array.from({length:channels},(_,c)=>buffer.getChannelData(c)),step=2**19;
  for(let from=0;from<buffer.length;from+=step){
    const count=Math.min(step,buffer.length-from),last=from+count===buffer.length,out=new Uint8Array(count*frame+(last?size%2:0));
    for(let i=0,at=0;i<count;i++)for(const channel of data){
      const v=Math.round(Math.max(-1,Math.min(1,channel[from+i]))*8388607);
      out[at++]=v;out[at++]=v>>8;out[at++]=v>>16;
    }
    await write(44+from*frame,out.buffer);
  }
}
