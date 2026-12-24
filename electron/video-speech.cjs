"use strict";

// On-demand, local speech recognition. The renderer supplies only the PCM
// inside the selected range. Never pass a project path or user text to a shell.
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const crypto=require("node:crypto");
const {spawn}=require("node:child_process");
const {pipeline}=require("node:stream/promises");
const {Readable}=require("node:stream");
const {alignSpeechTails}=require("./video-seams.mjs");
const {SpeakerSession}=require("./video-speakers.cjs");

const {quality,speechBand,assessment,needsCheck,verify,recoveryWindows,recoverDropout,followUpWindow,recover,contextWindow}=require("./video-speech-check.cjs");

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

// WeSpeaker team, VoxCeleb ResNet34-LM (unmodified, CC BY 4.0).
const voiceModel={name:"wespeaker-resnet34.onnx",size:26530309,
  sha:"7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068",
  url:"https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/f0c48c298fd835726c27956a5d617bad7115627e/voxceleb_resnet34_LM.onnx"};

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

function invoke(exe,args,cwd,signal,data){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const {SystemRoot,TEMP,TMP}=process.env;
    // The isolated process has no user profile. Reuse compiled CUDA kernels
    // within this job instead of recompiling for each two-minute block.
    const child=spawn(exe,args,{cwd,env:{SystemRoot,TEMP,TMP,PATH:path.join(SystemRoot,"System32"),CUDA_CACHE_PATH:cwd},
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
// Language detection uses the beginning of the input. A waiting screen
// can otherwise set the language for the entire block. Short transients
// do not start a window and the 240 ms handles preserve quiet consonants.
function speechWindow(pcm,start){
  const samples=new Int16Array(pcm);
  let first=-1,last=0,run=0;
  for(let i=0;i<samples.length;i+=320){
    let power=0;
    const end=Math.min(samples.length,i+320);
    for(let j=i;j<end;j++)power+=samples[j]*samples[j];
    run=power>(end-i)*48**2?run+1:0;
    if(run>=3){
      if(first<0)first=i-640;
      last=end;
    }
  }
  if(first<0)return;
  const a=first>=32000?first-3840:0;
  const b=samples.length-last>=32000?last+3840:samples.length;
  return {start:start+a/16,pcm:a||b<samples.length?pcm.slice(a*2,b*2):pcm};
}
// Whisper's segment timestamps can miss a quiet suffix or the first word of
// the next speaker. DTW places each spoken token on the original 10 ms grid.
// Never use punctuation, control tokens or out-of-order alignments as audio.
function spokenSpan(tokens,a,b,limit){
  if(!Array.isArray(tokens))return;
  const words=tokens.filter(t=>Number.isInteger(t?.t_dtw)&&t.t_dtw>=0&&
    typeof t.text==="string"&&!t.text.startsWith("[_")&&/[\p{L}\p{N}]/u.test(t.text));
  if(!words.length)return;
  const first=words[0].t_dtw*10,last=words.at(-1).t_dtw*10;
  if(first<a-1800||last>b+1800||last>=limit||first>last||
    first>a+(words.length>1?9000:2500)||last<b-(words.length>1?9000:2600)||
    words.some((w,i)=>i&&w.t_dtw<words[i-1].t_dtw))return;
  return {first,last};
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
// Noisy live feeds can trigger decoder loops lasting whole minutes. Keep
// short genuine repetitions and never filter user-edited transcripts.
function cleanRepeats(lines){
  const key=text=>text.replace(/[^\p{L}\p{N}]/gu,"").toLowerCase();
  const out=[];
  for(let i=0;i<lines.length;){
    const word=key(lines[i][2]);
    let j=i+1;
    while(j<lines.length&&lines[j][0]-lines[j-1][1]<=1250&&key(lines[j][2])===word)j++;
    const count=j-i;
    if(count<(word.length>=6?5:8)||lines[j-1][1]-lines[i][0]<4500)out.push(...lines.slice(i,j));
    i=j;
  }
  // DTW can allocate a duplicate of a whole phrase to just a few
  // milliseconds at a joint. It is neither readable nor a spoken phrase.
  return out.filter(([a,b,text])=>b-a>=80||key(text).length<=1);
}
function parseSpeech(raw,offset,pcm,stats={}){
  const samples=new Int16Array(pcm);
  const limit=Math.floor(samples.length/16),lines=[],spans=[];
  let transcript;
  stats.original=lines;
  stats.scores=new Map();
  try{
    const data=JSON.parse(raw);
    transcript=data.transcription;
    stats.language=data.result?.language;
  }catch{}
  if(!Array.isArray(transcript))throw Error("대사 인식 결과를 읽을 수 없습니다.");
  const add=(a,b,text,tokens,confidence=tokens)=>{
    text=text.trim().replace(/\s+/g," ");
    if(!text||b<=a||/(.)\1{9,}/u.test(text)||/^[[(♪♫].*[\])♪♫]$/.test(text))return;
    const span=spokenSpan(tokens,a,b,limit);
    lines.push([offset+a,offset+b,text]);
    stats.scores.set(lines.at(-1),quality(text,confidence));
    spans.push(span);
  };
  const gaps=[];
  let last=0;
  // A timestamp can group two sentences across a pause. Split only if
  // punctuation AND a sustained pause agree. Keep some room on both sides.
  for(let i=0;i<samples.length;i+=320){
    let peak=0;
    for(let j=i;j<Math.min(samples.length,i+320);j++)peak=Math.max(peak,Math.abs(samples[j]));
    if(peak<310)continue;
    const ms=i/16;
    if(ms-last>=640)gaps.push([last,ms]);
    last=ms+20;
  }
  for(const {offsets,text:value,tokens} of transcript){
    if(!Number.isSafeInteger(offsets?.from)||!Number.isSafeInteger(offsets?.to)||typeof value!=="string")continue;
    let a=Math.max(offsets.from,(lines.at(-1)?.[1]??offset)-offset);
    const b=Math.min(limit,offsets.to);
    const text=value.trim(),initial=a;
    let cursor=0;
    for(const pause of text.matchAll(/[.!?。？！]\s+/gu)){
      const index=pause.index+pause[0].length;
      const target=initial+(b-initial)*index/text.length;
      const gap=gaps.filter(([lo,hi])=>lo>a+260 && hi<b-260 && target>lo-600 && target<hi+600)
        .sort((x,y)=>(y[1]-y[0])-(x[1]-x[0]))[0];
      if(!gap)continue;
      add(a,gap[0]+200,text.slice(cursor,index),undefined,tokens);a=gap[1]-180;cursor=index;
    }
    add(a,b,text.slice(cursor),cursor?undefined:tokens,tokens);
  }
  // Whisper often rounds to whole seconds. Use a nearby quiet interval for
  // the seam of two adjacent utterances, never split them independently.
  const quiet=(at,bias,min=0,max=limit)=>{
    at=Math.round(at);
    let best=at,cost=Infinity;
    for(let d=-500;d<=500;d+=10){
      const mid=at+d;
      if(mid<40||mid>limit-40||mid<min||mid>max)continue;
      let power=0;
      for(let j=(mid-40)*16;j<(mid+40)*16;j+=4)power+=samples[j]*samples[j];
      const value=Math.sqrt(power/320)+Math.abs(d)*.09+Math.max(0,-bias*d)*.18;
      if(value<cost){cost=value;best=mid;}
    }
    return best;
  };
  for(let i=0;i<lines.length;i++){
    const row=lines[i],prev=lines[i-1],next=lines[i+1];
    const span=spans[i],after=spans[i+1];
    if(!prev||row[0]>prev[1]||span&&!spans[i-1]&&span.first+offset-row[0]>1300){
      const at=offset+(span?quiet(Math.max(0,span.first-175),-1,span.first-380,span.first-85):quiet(row[0]-offset,-1));
      // Focused rechecks include lead-in noise. The first segment may have
      // been stamped at zero even though its words occur seconds later.
      const lead=span&&offset+span.first-row[0]>(stats.focused?750:1300);
      row[0]=Math.max(prev?.[1]??offset,lead&&at<row[1]?at:Math.min(row[0],at));
    }
    if(next&&span&&after&&after.first>span.last&&after.first-span.last<=900&&
       next[0]-row[1]<=900){
      // One common seam in the valley BETWEEN the last and first words.
      // A broader search can settle on the silence before a quiet ending.
      const gap=after.first-span.last;
      const guard=Math.min(85,Math.floor(gap*.34));
      const at=offset+quiet(span.last+gap*.49,0,span.last+guard,after.first-guard);
      if(at>row[0] && at<next[1]){row[1]=next[0]=at;continue;}
    }
    if(next&&span&&after&&after.first-span.last>900){
      const end=offset+quiet(span.last+245,1,span.last+150,span.last+410);
      const start=offset+quiet(after.first-200,-1,after.first-400,after.first-95);
      if(end>row[0]&&end<start&&start<next[1]){row[1]=end;next[0]=start;continue;}
    }
    if(next && next[0]===row[1]){
      const at=offset+quiet(row[1]-offset,0);
      if(at>row[0]+180 && at<next[1]-180)row[1]=next[0]=at;
    }else{
      if(span&&row[1]-offset-span.last>(stats.focused?1000:1500)){
        const tail=offset+quiet(span.last+650,1,span.last+560,span.last+850);
        if(tail>row[0]&&tail<row[1]){row[1]=tail;continue;}
      }
      const at=offset+(span?quiet(Math.min(limit,span.last+260),1,span.last+160,span.last+440):quiet(row[1]-offset,1));
      row[1]=Math.min(next?.[0]??offset+limit,Math.max(row[1],at));
    }
  }
  const clean=cleanRepeats(lines.filter((row,i)=>spans[i]||row[1]-row[0]<12000||stats.scores.get(row).word.length>=12));
  stats.repeated=clean.length!==lines.length;
  return clean;
}

class VideoSpeech{
  constructor(root){this.root=path.join(root,"video-speech");}
  async prepareSpeakers(job,installed,check,caller,dialog,firstUse){
    const signal=job.controller.signal;
    try{
      if(!await installed([voiceModel])){
        if(!firstUse){
          const result=await dialog.showMessageBox(caller,{type:"question",title:"화자 구분",
            message:"목소리를 구분해 자막에 이름표를 붙일까요?",
            detail:"WeSpeaker 모델(27 MB)을 한 번 받습니다. 목소리는 이 PC에서만 비교하고 영상마다 새로 구분합니다.",
            buttons:["받아쓰기만","다운로드 후 구분"],defaultId:1,cancelId:0});
          check();signal.throwIfAborted();
          if(result.response!==1)return;
        }
        await download(this.root,voiceModel,signal);
      }
      check();signal.throwIfAborted();
      job.speakers=new SpeakerSession(path.join(this.root,voiceModel.name));
      if(!await job.speakers.ask({type:"open"}))throw Error();
    }catch{
      job.speakers?.close();
      job.speakers=null;
      check();signal.throwIfAborted();
      const result=await dialog.showMessageBox(caller,{type:"question",title:"화자 구분",
        message:"화자 구분 모델을 준비하지 못했습니다. 받아쓰기만 계속할까요?",
        buttons:["취소","받아쓰기만"],defaultId:1,cancelId:0});
      if(result.response!==1)job.controller.abort();
    }
  }
  async unpack(job){
    job.cwd=await fs.promises.mkdtemp(path.join(this.root,"run-"));
    await invoke(path.join(process.env.SystemRoot,"System32","tar.exe"),
      ["-xf","../"+(job.turbo?accelerated:files)[0].name,"--strip-components","1","Release/whisper-cli.exe","Release/whisper.dll","Release/ggml*.dll",
        ...(job.turbo?["Release/cublas64_12.dll","Release/cublasLt64_12.dll","Release/cudart64_12.dll"]:[])],job.cwd,job.controller.signal);
  }
  // Word times for any short stretch, with whatever is already on this PC. The
  // editor listens to a line again before it cuts into it.
  async bench(signal){
    const has=async list=>{for(const spec of list)if(!await verified(path.join(this.root,spec.name),spec,signal))return false;return true;};
    const turbo=fs.existsSync(path.join(process.env.SystemRoot||"","System32","nvcuda.dll"))&&await has(accelerated);
    if(!turbo&&!await has(files))return;
    const job={turbo,controller:{signal}};
    await this.unpack(job);
    // Several films may ask at once; one recogniser at a time uses the PC best.
    let last=Promise.resolve();
    const queued=work=>last=last.catch(()=>{}).then(work);
    const read=async(pcm,options)=>{
      signal.throwIfAborted();
      try{return await this.decode(job,{pcm},options);}
      catch(error){
        if(!job.turbo||job.cpu||signal.aborted)throw error;
        job.cpu=true;
        return this.decode(job,{pcm},options);
      }
    };
    return {
      words:(pcm,options={})=>queued(async()=>spokenWords(await read(pcm,{focused:true,threads:12,...options}))),
      close:()=>fs.promises.rm(job.cwd,{force:true,recursive:true,maxRetries:8,retryDelay:200}).catch(()=>{}),
    };
  }
  decode(job,window,{filtered=false,focused=false,language="auto",hint="",threads=6}={}){
    // Keep DTW on the take whose timestamps may reach the edit.
    const args=["-m","../"+(job.turbo?accelerated:files)[1].name,"-f","-","-of","-","-ojf",
      "-mc","0","-nf","-bs",focused&&!filtered&&!window.loop?"3":"1","-bo","1","-np",
      "-t",String(Math.min(threads,Math.max(1,os.availableParallelism()-2))),"-l",language,...(hint?["--prompt",hint]:[]),
      ...(filtered?["-fa"]:["-nfa","-dtw",job.turbo?"large.v3.turbo":"small"]),...(job.cpu?["-ng"]:[])];
    return invoke(path.join(job.cwd,"whisper-cli.exe"),args,job.cwd,job.controller.signal,
      wave(filtered?speechBand(window.pcm):window.pcm));
  }
  close(job=this.current){
    if(!job)return;
    job.controller.abort();
    job.speakers?.close();
    job.owner.removeListener("destroyed",job.stop);
    clearTimeout(job.timer);
    if(this.current===job)this.current=undefined;
    if(job.cwd)void fs.promises.rm(job.cwd,{force:true,recursive:true,maxRetries:8,retryDelay:200}).catch(()=>{});
  }
  async handle(action,{caller,dialog,payload,check,projects,session}){
    const {id,sessionId}=payload,owner=caller.webContents;
    if(typeof id!=="string"||!/^[\da-f-]{36}$/.test(id))throw Error("대사 인식 작업을 확인해 주세요.");
    const matches=this.current?.owner===owner && this.current.id===id && this.current.sessionId===sessionId;
    if(action==="video-speech-close"){
      if(matches)this.close();
      return true;
    }
    if(action==="video-speech-open"){
      if(this.current)throw Error("다른 영상의 대사를 인식하고 있습니다.");
      const controller=new AbortController(),signal=controller.signal;
      const job=this.current={id,owner,controller,sessionId,stop:()=>this.close(job)};
      owner.once("destroyed",job.stop);
      try{
        if(process.platform!=="win32"||process.arch!=="x64")throw Error("대사 인식은 Windows x64에서 지원합니다.");
        await fs.promises.mkdir(this.root,{recursive:true});
        const canAccelerate=fs.existsSync(path.join(process.env.SystemRoot,"System32","nvcuda.dll"));
        const installed=async specs=>{
          for(const spec of specs)if(!await verified(path.join(this.root,spec.name),spec,signal))return false;
          return true;
        };
        job.turbo=canAccelerate&&await installed(accelerated);
        const firstUse=!job.turbo&&!await installed(files);
        if(firstUse){
          const result=await dialog.showMessageBox(caller,{type:"question",title:"대사 분석 준비",
            message:"이 PC에서 방송 대사를 받아쓸까요?",
            detail:"Whisper와 화자 구분용 WeSpeaker(27 MB)를 한 번 받습니다. 기본 설치는 약 227 MB입니다. 음성은 이 PC에서만 처리하고, 받아쓴 대사는 영상을 만드는 AI에 보냅니다.",
            ...(canAccelerate?{checkboxLabel:"NVIDIA 가속과 대형 모델 사용 (1.31 GB)",checkboxChecked:false}:{}),
            buttons:["대사 없이 계속","다운로드 후 분석","취소"],defaultId:1,cancelId:2});
          check();signal.throwIfAborted();
          if(result.response!==1){this.close(job);return result.response===0?"skip":"cancel";}
          job.turbo=canAccelerate&&!!result.checkboxChecked;
          for(const spec of job.turbo?accelerated:files){
            if(!await verified(path.join(this.root,spec.name),spec,signal))await download(this.root,spec,signal);
          }
        }
        check();signal.throwIfAborted();
        await this.unpack(job);
        check();signal.throwIfAborted();
        await this.prepareSpeakers(job,installed,check,caller,dialog,firstUse);
        check();signal.throwIfAborted();
        job.ready=true;
        job.timer=setTimeout(job.stop,30*60*1000);
        return "ready";
      }catch(error){
        const stopped=signal.aborted;
        this.close(job);
        check();
        if(stopped)throw Error("대사 인식을 중단했습니다.");
        const result=await dialog.showMessageBox(caller,{type:"question",title:"대사 분석 준비",
          message:"대사 없이 장면만 분석할까요?",buttons:["취소","장면만 분석"],cancelId:0,defaultId:0,
          detail:error.code||error.name==="AbortError"?"이 PC에서 음성 인식 도구를 시작할 수 없습니다.":error.message});
        return result.response===1?"skip":"cancel";
      }
    }
    if(!matches||!["video-speech-read","video-speech-speakers"].includes(action)||!this.current.ready||this.current.busy)throw Error("대사 인식 작업이 만료됐습니다.");
    const {clipId,start,pcm}=payload,job=this.current;
    const clip=projects.clip(projects.read(session),clipId);
    if(action==="video-speech-speakers"){
      if(!job.speakers||job.voiceClip!==clipId)return [];
      job.busy=true;
      job.timer.refresh();
      try{
        const assigned=await job.speakers.ask({type:"finish"});
        check();job.controller.signal.throwIfAborted();
        job.voiceClip=undefined;
        if(!assigned){job.speakers.close();job.speakers=null;return [];}
        return assigned;
      }finally{job.busy=false;}
    }
    if(!(pcm instanceof ArrayBuffer)||pcm.byteLength%32||!pcm.byteLength||pcm.byteLength>120000*32||
      !Number.isSafeInteger(start)||start<0||!clip.duration||start+pcm.byteLength/32>clip.duration)
      throw Error("대사를 인식할 구간을 확인해 주세요.");
    job.busy=true;
    job.timer.refresh();
    try{
      const raw=await this.recognize(job,pcm,start,clipId,check);
      check();job.controller.signal.throwIfAborted();
      const lines=alignSpeechTails(raw,new Int16Array(pcm),start);
      if(job.speakers&&lines.some(r=>r[2])){
        if(job.voiceClip!==undefined&&job.voiceClip!==clipId)throw Error("이전 영상의 화자 구분을 마쳐 주세요.");
        job.voiceClip=clipId;
        if(!await job.speakers.ask({type:"read",start,pcm,lines})){
          job.speakers.close();
          job.speakers=null;
        }
        check();job.controller.signal.throwIfAborted();
      }
      return lines;
    }finally{job.busy=false;}
  }
  async recognize(job,pcm,start,clipId,check){
    const window=speechWindow(pcm,start);
    if(!window)return [];
    let raw;
    try{raw=await this.decode(job,window);}catch(error){
      if(!job.turbo||job.cpu||job.controller.signal.aborted)throw error;
      job.cpu=true;
      raw=await this.decode(job,window);
    }
    check();job.controller.signal.throwIfAborted();
    const stats={};
    const rows=parseSpeech(raw,window.start,window.pcm,stats);
    const primary=assessment(rows,stats,window);
    // A PA-only opening can switch a Korean block to English or Chinese.
    // Use the recent language only for a weak switch on the SAME clip.
    if(job.clipId!==clipId){job.clipId=clipId;job.languages=[];}
    const prior=job.languages.filter(l=>l==="ko").length;
    const switched=prior>=2&&prior>job.languages.length/2&&stats.language&&stats.language!=="ko"
      &&!primary.some(p=>!p.unsafe&&p.mean>=.8&&p.word.length>=5);
    if(stats.language){
      job.languages.push(stats.language);
      if(job.languages.length>5)job.languages.shift();
    }
    const read=async(part,options)=>{
      const data=await this.decode(job,part,options);
      check();job.controller.signal.throwIfAborted();
      const info={focused:options.focused};
      const result=parseSpeech(data,part.start,part.pcm,info);
      return assessment(result,info,part);
    };
    let accepted=verify(primary),evidence=primary;
    try{
      if(switched){
        const second=await read(window,{language:"ko"});
        evidence=second.map(p=>({...p,risky:p.risky||p.mean<.72}));
        accepted=verify(evidence);
      }
      const korean=switched||stats.language==="ko"||prior>=2&&prior>=job.languages.length/2;
      const options={focused:true,language:korean?"ko":"auto"};
      const retry=async(part,first,other)=>{
        const context=contextWindow(part,accepted,first,other);
        if(!context)return;
        const check=await read(context,options);
        accepted=recover(accepted,check,first);
        accepted=recover(accepted,check,other);
      };
      let filtered;
      if(needsCheck(evidence)){
        filtered=await read(window,{filtered:true,...(switched?{language:"ko"}:{})});
        accepted=verify(evidence,filtered);
        await retry(window,evidence,filtered);
      }
      // Bound extra work on CPU. All re-reads use the same on-device model.
      const windows=recoveryWindows(window,accepted,primary,job.turbo&&!job.cpu?4:2);
      for(const part of windows){
        const local=await read(part,options);
        if(local.some(p=>!p.unsafe&&p.mean>=.36&&p.word.length>=2)){
          accepted=recover(accepted,local,evidence);
          const second=await read(part,{...options,filtered:true});
          accepted=recover(accepted,local,second);
          await retry(part,local,second);
        }
      }
      accepted=await recoverDropout(window,accepted,evidence,part=>read(part,options));
      const followUp=filtered&&followUpWindow(window,accepted,filtered);
      if(followUp){
        const local=await read(followUp,options);
        if(local.some(p=>!p.unsafe&&p.mean>=.36&&p.word.length>=6)){
          const other=await read(followUp,{...options,filtered:true});
          accepted=recover(accepted,local,other);
        }
      }
    }catch{check();job.controller.signal.throwIfAborted();}
    return accepted;
  }
}
module.exports={VideoSpeech,verified,download,parseSpeech,wave,speechWindow,cleanRepeats};
