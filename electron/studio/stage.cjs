"use strict";

// A hidden, network-less window that reads the footage and runs the film code an
// AI wrote. It can only answer questions and write the one file it is rendering.
const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {BrowserWindow,session}=require("electron");

const scheme="streamer-video";
const policy="default-src 'none'; script-src 'self' blob:; connect-src 'self' "+scheme+"://clip blob:; font-src 'self'; img-src blob: data:; media-src blob:; "+
  "style-src 'unsafe-inline'; worker-src blob:; form-action 'none'; base-uri 'none'; frame-src 'none'";
const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css",".ttf":"font/ttf"};
const pages=path.join(__dirname,"../../dist");
let place;

function room(projects,materials){
  if(place){place.projects=projects;place.materials=materials;return place.session;}
  const own=session.fromPartition("studio");
  place={session:own,projects,materials};
  own.setPermissionRequestHandler((_contents,_permission,done)=>done(false));
  own.setPermissionCheckHandler(()=>false);
  own.on("will-download",event=>event.preventDefault());
  own.webRequest.onBeforeRequest((details,done)=>done({cancel:!/^(?:streamer-video:|blob:|data:|devtools:)/.test(details.url)}));
  void own.setProxy({proxyRules:"http=127.0.0.1:9;https=127.0.0.1:9;socks=127.0.0.1:9",proxyBypassRules:"<-loopback>"});
  own.protocol.handle(scheme,async request=>{
    const url=new URL(request.url);
    if(url.hostname==="clip")return place.projects.stream(request);
    if(url.hostname!=="studio"||request.method!=="GET")return new Response(null,{status:404});
    const name=decodeURIComponent(url.pathname).slice(1);
    const file=name.startsWith("material/")?place.materials?.file(name.slice(9)):path.join(pages,name);
    if(!file||name.split(/[\\/]/).includes("..")||name.includes(":"))return new Response(null,{status:404});
    try{
      return new Response(await fs.promises.readFile(file),{headers:{"Content-Type":types[path.extname(file)]||"application/octet-stream",
        "Content-Security-Policy":policy,"X-Content-Type-Options":"nosniff","Cache-Control":"no-store"}});
    }catch{return new Response(null,{status:404});}
  });
  return own;
}

class Stage{
  constructor(projects,{materials,signal,quiet=180000}={}){
    Object.assign(this,{projects,materials,signal,quiet});
    this.asked=new Map();
    this.tokens=new Set();
    this.abort=()=>this.close("작업을 취소했습니다.");
    signal?.addEventListener("abort",this.abort,{once:true});
  }
  async start(){
    this.signal?.throwIfAborted();
    const win=this.window=new BrowserWindow({show:false,width:640,height:360,skipTaskbar:true,
      webPreferences:{session:room(this.projects,this.materials),preload:path.join(__dirname,"preload.cjs"),
        sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,webSecurity:true}});
    const page=win.webContents;
    page.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    page.setAudioMuted(true);
    page.setWindowOpenHandler(()=>({action:"deny"}));
    page.on("will-navigate",event=>event.preventDefault());
    page.on("render-process-gone",(_event,{reason})=>this.close(reason==="oom"?"PC의 메모리가 부족해 영상 작업 창이 멈췄습니다. 메모리를 많이 쓰는 다른 프로그램을 닫고 다시 시도해 주세요.":"영상 작업 창이 멈췄습니다 ("+reason+")."));
    win.on("closed",()=>this.close("작업실 창이 닫혔습니다."));
    page.ipc.on("studio-answer",(_event,id,answer)=>this.answer(id,answer));
    page.ipc.on("studio-progress",(_event,value)=>{for(const row of this.asked.values()){row.timer.refresh();row.progress?.(value);}});
    page.ipc.handle("studio-write",async(_event,position,data,name)=>{
      const file=name===undefined?this.output:await this.part(name);
      if(!file||!Number.isSafeInteger(position)||position<0||!(data instanceof ArrayBuffer))throw Error("No file is open.");
      const bytes=new Uint8Array(data);
      for(let done=0;done<bytes.length;)done+=(await file.write(bytes,done,bytes.length-done,position+done)).bytesWritten;
    });
    const ready=new Promise((resolve,reject)=>{
      page.ipc.once("studio-ready",resolve);
      this.refuse=reject;
    });
    ready.catch(()=>{});
    await win.loadURL(scheme+"://studio/studio.html");
    await ready;
    return this;
  }
  answer(id,{data,error}){
    const row=this.asked.get(id);
    if(!row)return;
    this.asked.delete(id);
    clearTimeout(row.timer);
    if(error!==undefined)row.reject(Error(error));else row.resolve(data);
  }
  // Silence, not duration, means a hang: rendering keeps reporting progress.
  ask(name,payload={},{progress,quiet=this.quiet}={}){
    if(this.closed)return Promise.reject(Error(this.closed));
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      const timer=setTimeout(()=>{
        this.asked.delete(id);
        reject(Error("응답이 없어 작업실을 닫았습니다. 끝나지 않는 반복이나 지나치게 무거운 계산이 있는지 확인하세요."));
        this.close("작업실이 응답하지 않습니다.");
      },quiet);
      this.asked.set(id,{resolve,reject,timer,progress});
      this.window.webContents.send("studio-ask",id,name,payload);
    });
  }
  // Media only ever enters as a revocable token for a file the app chose.
  share(file){
    const stat=fs.statSync(file),token=randomUUID();
    this.projects.streams.set(token,{id:"studio",file,size:stat.size,modified:Math.round(stat.mtimeMs)});
    this.tokens.add(token);
    return scheme+"://clip/"+token;
  }
  async open(file){
    return this.info=await this.ask("open",{url:this.share(file),materials:this.materials?.list()});
  }
  async render(file,progress){
    const part=file+".part";
    this.output=await fs.promises.open(part,"wx",0o600);
    try{
      const info=await this.ask("render",{},{progress,quiet:300000});
      await this.output.close();this.output=undefined;
      await fs.promises.rename(part,file);
      return info;
    }finally{
      await this.output?.close().catch(()=>{});
      this.output=undefined;
      await fs.promises.rm(part,{force:true}).catch(()=>{});
    }
  }
  // Several files at once, named by the page but only ever new and in this folder.
  part(name){
    if(!this.folder||!/^[a-z]+(-[a-z0-9]+)?\.(mp4|mov|png|wav)$/.test(name))throw Error("No folder is open.");
    let file=this.files.get(name);
    if(!file)this.files.set(name,file=fs.promises.open(path.join(this.folder,name),"wx",0o600));
    return file;
  }
  async collect(folder,name,payload,progress){
    this.folder=folder;this.files=new Map();
    try{return await this.ask(name,payload,{progress,quiet:300000});}
    finally{
      this.folder=undefined;
      for(const file of this.files.values())await (await file.catch(()=>{}))?.close().catch(()=>{});
    }
  }
  close(reason="작업실을 닫았습니다."){
    if(this.closed)return;
    this.closed=reason;
    this.signal?.removeEventListener("abort",this.abort);
    this.refuse?.(Error(reason));
    for(const row of this.asked.values()){clearTimeout(row.timer);row.reject(Error(reason));}
    this.asked.clear();
    for(const token of this.tokens)this.projects.streams.delete(token);
    if(this.window&&!this.window.isDestroyed())this.window.destroy();
  }
}
module.exports={Stage};
