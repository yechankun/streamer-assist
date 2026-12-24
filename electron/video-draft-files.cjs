"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {schedule}=require("./video-timing.mjs");
const { randomUUID } = require("node:crypto");

const validName = /^(?:preview\.(?:mp4|webm)|(?:audio|music|effects)\.wav|(?:clips|stills)-\d{2,3}\.(?:mp4|webm|jpg))$/;
const unavailable = ()=>{throw Error("시안 작업이 닫혔습니다. 다시 만들어 주세요.");};

// The renderer can only write bounded chunks of app-named media in its own
// temporary directory. No user path or source path is ever used as a target.
class DraftFiles {
  constructor(root,projects){
    this.root=path.join(root,"video-draft-cache");
    this.projects=projects;
    this.jobs=new Map();
    // A previous process may have been interrupted midway through an encode.
    if(fs.existsSync(this.root) && fs.lstatSync(this.root).isDirectory()){
      for(const name of fs.readdirSync(this.root)) if(/^[a-f0-9-]{36}$/.test(name)) this.erase(name);
    }
  }
  erase(id){
    const dir=path.join(this.root,id);
    try{
      if(!fs.lstatSync(this.root).isDirectory() || !fs.lstatSync(dir).isDirectory())return;
      for(const name of fs.readdirSync(dir)) if(validName.test(name)) fs.unlinkSync(path.join(dir,name));
      fs.rmdirSync(dir);
    }catch{ /* File handles still held by the media player are retried on startup. */ }
  }
  drop(id){
    const job=this.jobs.get(id);
    if(!job)return;
    this.jobs.delete(id);
    this.projects.streams.delete(id);
    job.owner.removeListener("destroyed",job.release);
    job.owner.removeListener("render-process-gone",job.release);
    this.erase(id);
  }
  clear(){for(const id of this.jobs.keys())this.drop(id);}
  get(owner,id){
    const job=this.jobs.get(id);
    if(!job || job.owner!==owner)unavailable();
    return job;
  }
  begin(owner,plan,extension,audio){
    if(!["mp4","webm"].includes(extension)) unavailable();
    const id=randomUUID(), release=()=>this.drop(id);
    const names=new Map([["preview."+extension,"preview."+extension]]);
    for(let i=1;i<=plan.cuts.length;i++){
      const n=String(i).padStart(2,"0");
      names.set("clips/"+n+"."+extension,"clips-"+n+"."+extension);
      names.set("stills/"+n+".jpg","stills-"+n+".jpg");
    }
    if(audio)names.set("audio.wav","audio.wav");
    if(plan.score)names.set("music.wav","music.wav");
    if(plan.cuts.some(c=>c.sounds?.length))names.set("effects.wav","effects.wav");
    try{
      fs.mkdirSync(this.root,{recursive:true});
      if(!fs.lstatSync(this.root).isDirectory())throw Error();
      fs.mkdirSync(path.join(this.root,id),{mode:0o700});
    }catch{throw Error("시안 임시 폴더를 만들 수 없습니다.");}
    const files=new Map([...names].map(([key,name])=>[key,path.join(this.root,id,name)]));
    const duration=schedule(plan.cuts).at(-1).end;
    const budget=16*1024*1024+plan.cuts.length*4*1024*1024+duration*64000;
    this.jobs.set(id,{release,owner,files,plan,extension,budget,sizes:new Map()});
    owner.once("destroyed",release);
    owner.once("render-process-gone",release);
    return id;
  }
  async write(owner,{id,name,data,position}){
    const job=this.get(owner,id), file=job.files.get(name), current=job.sizes.get(name)||0;
    if(job.ready || !file || !(data instanceof ArrayBuffer) || data.byteLength>4*1024*1024 ||
       !Number.isSafeInteger(position) || position<0 || position>current+4*1024*1024) unavailable();
    const extent=Math.max(current,position+data.byteLength);
    job.budget-=extent-current;
    if(job.budget<0) throw Error("시안 용량이 큽니다. 구간을 줄여 주세요.");
    let handle;
    try {
      handle=await fs.promises.open(file,current?"r+":"wx",0o600);
      const bytes=new Uint8Array(data);
      let written=0;
      while(written<bytes.length){
        const result=await handle.write(bytes,written,bytes.length-written,position+written);
        if(!result.bytesWritten)throw Error();
        written+=result.bytesWritten;
      }
      job.sizes.set(name,extent);
    }catch{throw Error("시안 임시 파일을 쓸 수 없습니다. PC의 여유 공간을 확인해 주세요.");}
    finally{await handle?.close().catch(()=>{});if(!this.jobs.has(id))this.erase(id);}
  }
  finish(owner,id){
    const job=this.get(owner,id);
    if(job.ready) unavailable();
    for(const [name,file] of job.files){
      const header=Buffer.alloc(12);
      let fd;
      try{
        const stat=fs.lstatSync(file);
        if(!stat.isFile() || stat.size!==job.sizes.get(name))unavailable();
        fd=fs.openSync(file,"r");
        if(fs.readSync(fd,header,0,12,0)!==12)unavailable();
        const ext=path.extname(name);
        if(ext===".mp4" && header.toString("latin1",4,8)!=="ftyp") unavailable();
        if(ext===".webm" && header.readUInt32BE()!==0x1a45dfa3) unavailable();
        if(ext===".jpg" && header.readUInt16BE()!==0xffd8) unavailable();
        if(ext===".wav" && header.toString("latin1",8,12)!=="WAVE") unavailable();
      }catch{throw Error("시안 파일이 완성되지 않았습니다. 다시 만들어 주세요.");}
      finally{if(fd!=null)fs.closeSync(fd);}
    }
    const file=job.files.get("preview."+job.extension);
    const stat=fs.statSync(file);
    this.projects.streams.set(id,{id,file,size:stat.size,modified:Math.round(stat.mtimeMs)});
    job.ready=true;
    return "streamer-video://clip/"+id;
  }
}
module.exports={DraftFiles};
