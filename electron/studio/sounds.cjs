"use strict";

// Names what can be heard besides words (laughter, gunfire, music, engines…).
// The editing model has no ears; this and the levels are what it goes by.
const fs=require("node:fs");
const {Worker,isMainThread,parentPort,workerData}=require("node:worker_threads");

const defaultLength=10,defaultHop=5; // seconds
const speech=/speech|conversation|narration|^inside|^outside|^speak$/i;

function labels(csv){
  return csv.trim().split(/\r?\n/).slice(1).map(line=>/^\d+,[^,]+,"?(.*?)"?$/.exec(line)?.[1]||"");
}
if(!isMainThread&&workerData?.studioSounds){
  const {filterbank}=require("./filterbank.cjs");
  const ort=require("onnxruntime-node");
  const {model,csv}=workerData.studioSounds,names=labels(fs.readFileSync(csv,"utf8"));
  // The installer leaves out the libraries only a graphics card would need.
  const net=ort.InferenceSession.create(model,{executionProviders:["cpu"],intraOpNumThreads:4,interOpNumThreads:1});
  net.catch(()=>{});
  let closing=false,last;
  const read=async({id,pcm,from,length=defaultLength,hop=defaultHop})=>{
    try{
      const session=await net,samples=new Int16Array(pcm),found=[];
      const win=Math.max(1,Math.round(length*16000)),step=Math.max(1,Math.round(hop*16000));
      for(let at=0;at<samples.length&&!closing;at+=step){
        const part=samples.subarray(at,at+win);
        if(part.length<8000||at&&part.length<=win-step)break;
        const data=filterbank(part),frames=data.length/80;
        const out=await session.run({x:new ort.Tensor("float32",data,[1,frames,80]),x_lens:new ort.Tensor("int64",BigInt64Array.of(BigInt(frames)),[1])});
        const odds=Object.values(out)[0].data;
        found.push({at:from+at/16000,to:from+(at+part.length)/16000,
          sounds:[...odds].map((p,i)=>[names[i],p]).filter(([,p])=>p>=.1).sort((a,b)=>b[1]-a[1]).slice(0,8)});
      }
      parentPort.postMessage({id,found});
    }catch(error){parentPort.postMessage({id,error:String(error?.message||error)});}
  };
  parentPort.on("message",async message=>{
    if(message){last=Promise.all([last,read(message)]).then(()=>{});return;}
    // Being stopped from outside while the recogniser is loading or running
    // takes the whole app down, so it finishes that step and leaves by itself.
    closing=true;
    await last;await net.catch(()=>{});
    parentPort.close();
  });
}

function toBuffer(pcm){
  if(pcm instanceof ArrayBuffer)return pcm;
  if(ArrayBuffer.isView(pcm))return pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength);
  throw Error("소리 데이터가 올바르지 않습니다.");
}

class SoundNames{
  constructor(model,csv){
    Object.assign(this,{model,csv,asked:new Map(),next:0});
  }
  // Only started once something has to be named; many jobs end before that.
  start(){
    const {model,csv}=this;
    this.worker=new Worker(__filename,{workerData:{studioSounds:{model,csv}}});
    this.worker.on("message",({id,found,error})=>{
      const row=this.asked.get(id);
      this.asked.delete(id);
      if(error)row?.reject(Error(error));else row?.resolve(found);
    });
    this.worker.on("error",()=>this.fail());this.worker.on("exit",()=>this.fail());
  }
  fail(){
    this.dead=true;
    for(const row of this.asked.values())row.reject(Error("소리를 분류하지 못했습니다."));
    this.asked.clear();
  }
  read(pcm,from,{length=defaultLength,hop=defaultHop}={}){
    if(this.dead)return Promise.reject(Error("소리를 분류하지 못했습니다."));
    const buffer=toBuffer(pcm);
    if(!this.worker)this.start();
    return new Promise((resolve,reject)=>{
      this.asked.set(++this.next,{resolve,reject});
      this.worker.postMessage({id:this.next,pcm:buffer,from,length,hop},[buffer]);
    });
  }
  close(){
    if(!this.dead)this.worker?.postMessage(null);
    this.fail();
  }
}
// Overlapping windows become spans: name, start, end and the strongest score.
function spans(windows,least=.3){
  const open=new Map(),out=[];
  for(const {at,to,sounds} of windows)for(const [name,p] of sounds){
    if(p<least||!name||speech.test(name))continue;
    const last=open.get(name);
    if(last&&at<=last.to){last.to=to;last.p=Math.max(last.p,p);}
    else{const row={name,from:at,to,p};open.set(name,row);out.push(row);}
  }
  return out.sort((a,b)=>a.from-b.from);
}
module.exports={SoundNames,spans,labels};
