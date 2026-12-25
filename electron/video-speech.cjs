"use strict";

// On-demand, local speech recognition for the stretches an editor listens to.
// Never pass a project path or user text to a shell.
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const crypto=require("node:crypto");
const {spawn}=require("node:child_process");
const {pipeline}=require("node:stream/promises");
const {Readable}=require("node:stream");

const files=[
  {name:"whisper-b5907.zip",size:9168428,sha:"ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
    url:"https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip"},
  {name:"small-q5_1.bin",size:190085487,sha:"ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    url:"https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin"},
];

const accelerated=[
  {name:"whisper-cuda-b5907.zip",size:735571214,sha:"34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039",
    url:"https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip"},
  {name:"large-v3-turbo-q5_0.bin",size:574041195,sha:"394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
    url:"https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin"},
];

const megabytes=list=>Math.ceil(list.reduce((n,f)=>n+f.size,0)/1e6);

async function verified(file,spec,signal){
  const stat=await fs.promises.lstat(file).catch(()=>null);
  if(!stat?.isFile()||stat.size!==spec.size)return false;
  const hash=crypto.createHash("sha256");
  for await(const chunk of fs.createReadStream(file,{signal}))hash.update(chunk);
  return hash.digest("hex")===spec.sha;
}
async function download(root,spec,signal){
  const part=path.join(root,crypto.randomUUID()+".part");
  try{
    const response=await fetch(spec.url,{signal:AbortSignal.any([signal,AbortSignal.timeout(600000)])});
    if(!response.ok||!response.body)throw Error();
    let size=0;
    const source=Readable.fromWeb(response.body);
    source.on("data",chunk=>{if((size+=chunk.length)>spec.size)source.destroy(Error());});
    await pipeline(source,fs.createWriteStream(part,{flags:"wx",mode:0o600}),{signal});
    if(!await verified(part,spec,signal))throw Error();
    await fs.promises.rename(part,path.join(root,spec.name));
  }catch{
    throw Error("음성 인식 파일을 받거나 검증하지 못했습니다. 연결과 저장 공간을 확인해 주세요.");
  }finally{
    await fs.promises.rm(part,{force:true}).catch(()=>{});
  }
}

function invoke(exe,args,{cwd,signal},data){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const {SystemRoot,TEMP,TMP}=process.env;
    // The isolated process has no user profile. Keep compiled CUDA kernels beside
    // the models: compiling them takes far longer than listening does.
    const child=spawn(exe,args,{cwd,env:{SystemRoot,TEMP,TMP,PATH:path.join(SystemRoot,"System32"),CUDA_CACHE_PATH:path.join(path.dirname(cwd),"compiled")},
      shell:false,windowsHide:true,stdio:[data?"pipe":"ignore","pipe","ignore"]});
    let output="",failed=false;
    const abort=()=>{failed=true;child.kill();};
    const timer=setTimeout(abort,300000);
    signal.addEventListener("abort",abort,{once:true});
    child.stdout.setEncoding("utf8");
    child.stdout.on("data",chunk=>{output+=chunk;if(output.length>1500000)abort();});
    child.once("error",()=>{failed=true;});
    child.once("close",code=>{
      clearTimeout(timer);signal.removeEventListener("abort",abort);
      if(code!==0||failed)reject(Error("이 PC에서 대사를 인식할 수 없습니다. 다시 시도해 주세요."));
      else resolve(output);
    });
    if(data){
      child.stdin.on("error",abort);
      child.stdin.end(data);
    }
  });
}
function wave(pcm){
  const bytes=Buffer.alloc(44+pcm.byteLength);
  bytes.write("RIFF");bytes.writeUInt32LE(bytes.length-8,4);bytes.write("WAVEfmt ",8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(16000,24);bytes.writeUInt32LE(32000,28);bytes.writeUInt16LE(2,32);
  bytes.writeUInt16LE(16,34);bytes.write("data",36);bytes.writeUInt32LE(pcm.byteLength,40);
  Buffer.from(pcm).copy(bytes,44);
  return bytes;
}
// Every word with its place in seconds and how sure the recogniser was. A token
// that starts with a space starts a word; its DTW mark sits near the onset.
function spokenWords(raw){
  let rows;
  try{rows=JSON.parse(raw).transcription;}catch{}
  if(!Array.isArray(rows))throw Error("대사 인식 결과를 읽을 수 없습니다.");
  const words=[];
  for(const row of rows){
    let fresh=true;
    for(const token of row.tokens||[]){
      if(typeof token.text!=="string"||token.text.startsWith("[_"))continue;
      const at=token.t_dtw>=0?token.t_dtw/100:(token.offsets?.from??0)/1000;
      if(fresh||token.text.startsWith(" ")||!words.length)words.push({at,text:"",sure:1});
      fresh=false;
      const word=words.at(-1);
      word.text+=token.text;word.last=at;
      if(/[\p{L}\p{N}]/u.test(token.text))word.sure=Math.min(word.sure,token.p??1);
    }
  }
  return words.map(w=>({...w,text:w.text.trim()})).filter(w=>/[\p{L}\p{N}]/u.test(w.text));
}

class VideoSpeech{
  constructor(root){this.root=path.join(root,"video-speech");}
  gpu(){return fs.existsSync(path.join(process.env.SystemRoot||"","System32","nvcuda.dll"));}
  has(list){return list.every(({name,size})=>fs.statSync(path.join(this.root,name),{throwIfNoEntry:false})?.size===size);}
  // What would have to be downloaded before anything can be heard here, if anything.
  missing(){
    if(process.platform!=="win32"||process.arch!=="x64"||this.has(files)||this.gpu()&&this.has(accelerated))return;
    return {megabytes:megabytes(files),...(this.gpu()?{faster:megabytes(accelerated)}:{})};
  }
  async fetch(signal,faster){
    if(process.platform!=="win32"||process.arch!=="x64")return;
    const turbo=this.gpu()&&(faster||this.has(accelerated)),list=turbo?accelerated:files;
    await fs.promises.mkdir(this.root,{recursive:true});
    for(const spec of list)if(!await verified(path.join(this.root,spec.name),spec,signal))await download(this.root,spec,signal);
    this.ready={turbo,list};
  }
  // Word times for any stretch of sound, once fetched.
  async bench(signal){
    if(!this.ready)return;
    const {turbo,list}=this.ready;
    // What a sudden shutdown left unpacked; only one job listens at a time.
    for(const name of await fs.promises.readdir(this.root))if(name.startsWith("run-"))await fs.promises.rm(path.join(this.root,name),{force:true,recursive:true}).catch(()=>{});
    const cwd=await fs.promises.mkdtemp(path.join(this.root,"run-"));
    const job={turbo,model:list[1].name,cwd,signal};
    const close=()=>fs.promises.rm(cwd,{force:true,recursive:true,maxRetries:8,retryDelay:200}).catch(()=>{});
    try{
      await invoke(path.join(process.env.SystemRoot,"System32","tar.exe"),
        ["-xf","../"+list[0].name,"--strip-components","1","Release/whisper-cli.exe","Release/whisper.dll","Release/ggml*.dll",
          ...(turbo?["Release/cublas64_12.dll","Release/cublasLt64_12.dll","Release/cudart64_12.dll"]:[])],job);
    }catch(error){await close();throw error;}
    // A PC may lack the Microsoft runtime it is built on. That is no reason to
    // give up on the film: whoever edits is told that nothing can be written down.
    try{await invoke(path.join(cwd,"whisper-cli.exe"),["--help"],job);}
    catch{await close();signal.throwIfAborted();return;}
    // Several films may ask at once; one recogniser at a time uses the PC best.
    let last=Promise.resolve();
    const queued=work=>last=last.catch(()=>{}).then(work);
    const read=async(pcm,options)=>{
      signal.throwIfAborted();
      try{return await this.decode(job,pcm,options);}
      catch(error){
        if(!job.turbo||job.cpu||signal.aborted)throw error;
        job.cpu=true;
        return this.decode(job,pcm,options);
      }
    };
    return {words:(pcm,options)=>queued(async()=>spokenWords(await read(pcm,options))),close};
  }
  decode(job,pcm,{language="auto",hint=""}={}){
    const args=["-m","../"+job.model,"-f","-","-of","-","-ojf","-mc","0","-nf","-bs","3","-bo","1","-np",
      "-t",String(Math.min(12,Math.max(1,os.availableParallelism()-2))),"-l",language,...(hint?["--prompt",hint]:[]),
      "-nfa","-dtw",job.turbo?"large.v3.turbo":"small",...(job.cpu?["-ng"]:[])];
    return invoke(path.join(job.cwd,"whisper-cli.exe"),args,job,wave(pcm));
  }
}
module.exports={VideoSpeech,verified,download,wave,spokenWords};
