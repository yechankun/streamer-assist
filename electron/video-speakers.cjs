"use strict";

// One independent clustering per source. These vectors live only in the
// speech worker, never in the project, IPC replies, prompts or exports.
const {Worker,isMainThread,parentPort,workerData}=require("node:worker_threads");

function dot(a,b){
  let s=0;
  for(let i=0;i<a.length;i++)s+=a[i]*b[i];
  return s;
}
function sum(a,b){
  for(let j=0;j<b.length;j++)a[j]+=b[j];
  return a;
}
function normalized(v){
  const length=Math.sqrt(dot(v,v))||1;
  return v.map(s=>s/length);
}

// Learn reliable exemplars from the whole recording, including speakers
// who first appear near the end. Bound the pair matrix independently of
// recording length. Average linkage resists chains of mixed utterances.
function exemplars(turns){
  const eligible=turns.filter(t=>t.ms>=1050&&(!t.ends||dot(...t.ends)>=.24));
  const n=Math.min(448,eligible.length);
  const seeds=Array.from({length:n},(_,i)=>eligible[Math.floor((i+.5)*eligible.length/n)].v);
  const clusters=seeds.map(v=>({v:v.slice(),size:1}));
  const scores=seeds.map((a,i)=>Float32Array.from({length:i},(_,j)=>dot(a,seeds[j])));
  const score=(a,b)=>a>b?scores[a][b]:scores[b][a];
  for(;;){
    let best=.33,a=-1,b=-1;
    for(let i=1;i<n;i++)if(clusters[i].size){
      for(let j=0;j<i;j++)if(clusters[j].size&&scores[i][j]>best){
        best=scores[i][j];a=i;b=j;
      }
    }
    if(a<0)break;
    const x=clusters[a],y=clusters[b];
    for(let k=0;k<n;k++){
      if(!clusters[k].size||k===a||k===b)continue;
      scores[Math.max(k,b)][Math.min(k,b)]=(x.size*score(a,k)+y.size*score(b,k))/(x.size+y.size);
    }
    sum(y.v,x.v);y.size+=x.size;x.size=0;
  }
  const min=n>=120?4:n>=36?3:2;
  const centers=[];
  for(const c of clusters.filter(x=>x.size>=min).sort((a,b)=>b.size-a.size)){
    const unit=normalized(c.v);
    if(!centers.some(other=>dot(unit,other)>.64))centers.push(unit);
    if(centers.length===16)break;
  }
  return centers;
}

function nearest(v,centers,min,gap){
  let first=-1,second=-1,index=-1;
  for(const [i,c] of centers.entries()){
    const d=dot(v,c);
    if(d>first){second=first;first=d;index=i;}
    else if(d>second)second=d;
  }
  return first>=min&&first-second>=gap?index:-1;
}
function classify(turns){
  // Resolve ties by recording time, independent of decode completion order.
  turns=turns.slice().sort((a,b)=>a.at-b.at);
  const seeds=exemplars(turns);
  if(!seeds.length)return [];
  const sums=seeds.map(v=>new Float32Array(v.length));
  for(const t of turns){
    if(t.ms<950||t.ends&&dot(...t.ends)<.2)continue;
    const best=nearest(t.v,seeds,.47,.115);
    if(best!==-1)sum(sums[best],t.v);
  }
  const centers=sums.map((v,i)=>dot(v,v)>0?normalized(v):seeds[i]);
  const groups=centers.map(()=>[]);
  for(const t of turns){
    const best=nearest(t.v,centers,t.ms<950 ? .46 : .40,.09);
    if(best<0)continue;
    // A change of speaker inside an ASR segment must not put the first
    // person's name on a second person's words.
    if(t.ends&&t.ends.some(v=>nearest(v,centers,.27,.035)!==best))continue;
    groups[best].push(t.at);
  }
  // A tiny cluster in hours of audio can just be a recurring sound cue.
  // Require independent turns, but keep two-turn conversations on short clips.
  const support=Math.min(8,Math.max(2,Math.floor(turns.length/120)));
  return groups.filter(g=>g.length>=support).sort((a,b)=>b.length-a.length||a[0]-b[0])
    .flatMap((g,i)=>g.map(at=>[at,i+1])).sort((a,b)=>a[0]-b[0]);
}

async function observe(encoder,turns,pcm,base,lines){
  for(const [at,end,text] of lines){
    const ms=end-at;
    if(!text||ms<560||ms>10000||/\n|\s[-–—]\s/.test(text)||turns.length>=60000)continue;
    const part=pcm.subarray(Math.max(0,(at-base)*16),(end-base)*16);
    if(part.length<560*16||!part.some(sample=>Math.abs(sample)>32))continue;
    if(ms<2400)turns.push({at,ms,v:await encoder.encode(part)});
    else{
      const size=Math.min(48000,Math.round(part.length*.54));
      const left=await encoder.encode(part.subarray(0,size)),right=await encoder.encode(part.subarray(-size));
      turns.push({at,ms,v:normalized(sum(left.slice(),right)),ends:[left,right]});
    }
  }
}

if(!isMainThread&&workerData?.videoSpeakers){
  const {openEncoder}=require("./video-speaker-features.cjs");
  let encoder,turns=[];
  parentPort.on("message",async message=>{
    try{
      if(message.type==="open")encoder=await openEncoder(workerData.videoSpeakers);
      if(message.type==="read")await observe(encoder,turns,new Int16Array(message.pcm),message.start,message.lines);
      if(message.type==="finish"){
        const ids=classify(turns);
        turns=[];
        parentPort.postMessage(ids);
        return;
      }
      if(message.type==="close"){
        turns=[];
        await encoder?.close();
        parentPort.close();
        return;
      }
      parentPort.postMessage(true);
    }catch{parentPort.postMessage(false);}
  });
}

class SpeakerSession{
  constructor(file){
    const worker=this.worker=new Worker(__filename,{workerData:{videoSpeakers:file}});
    worker.on("message",result=>this.receive(result));
    worker.on("error",()=>this.close());
    worker.on("exit",()=>this.close());
  }
  receive(result){
    const done=this.done;
    this.done=null;
    done?.(result);
  }
  ask(message){
    if(!this.worker||this.done)return Promise.resolve(false);
    return new Promise(resolve=>{
      this.done=resolve;
      this.worker.postMessage(message,message.pcm?[message.pcm]:[]);
    });
  }
  close(){
    if(!this.worker)return;
    const worker=this.worker;
    this.worker=null;
    if(this.done){this.receive(false);void worker.terminate();}
    else worker.postMessage({type:"close"});
  }
}

module.exports={SpeakerSession,classify,observe};
