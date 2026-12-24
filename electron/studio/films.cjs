"use strict";

// The app's side of film making: permission, the running job, and the films
// kept with a recording. The recording itself is only ever read.
const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {pipeline}=require("node:stream/promises");
const {Materials,megabytes}=require("./materials.cjs");
const {SoundNames}=require("./sounds.cjs");
const {Studio}=require("./studio.cjs");
const {limits}=require("./limits.cjs");

const fail=message=>{throw Error(message);};
const moved=()=>fail("영상 작업이 변경되었습니다. 다시 시도해 주세요.");
// The concept's opening sentence; short lines before it are headings.
const gist=text=>{
  const lines=text.split("\n").map(l=>l.replace(/^\s*\*\*[^*]{1,14}(?:[.:]\*\*|\*\*:)\s*(?=\S)/,"").replace(/[*#>`]/g,"").trim()).filter(Boolean);
  return lines.find(l=>l.length>14)||lines[0]||"";
};
const stamp=s=>[Math.floor(s/3600),Math.floor(s/60)%60,Math.floor(s%60)].map(n=>String(n).padStart(2,"0")).join(":");

function options(payload){
  const count=Number(payload.count??limits.films),seconds=payload.seconds??limits.seconds,brief=String(payload.brief||"").trim();
  if(!Number.isInteger(count)||count<1||count>limits.films)fail("만들 편수를 확인해 주세요.");
  if(!Array.isArray(seconds)||seconds.length!==2||seconds.some(n=>!Number.isInteger(n)||n<5||n>limits.longest)||seconds[0]>seconds[1])fail("영상 길이를 확인해 주세요.");
  if(brief.length>2000)fail("요청은 2,000자 이내로 입력해 주세요.");
  return {count,seconds,brief,filmId:payload.filmId?String(payload.filmId):""};
}
function spoken(rows,duration){
  if(rows===undefined)return;
  if(!Array.isArray(rows)||rows.length>50000)fail("받아쓴 대사를 확인해 주세요.");
  return rows.flatMap(row=>{
    const [from,to,text,voice]=Array.isArray(row)?row:[];
    if(!(from>=0&&to>from&&to<=duration+5000)||typeof text!=="string"||!text.trim())return [];
    return [{from:from/1000,to:to/1000,text:text.trim().slice(0,1000),...(Number.isInteger(voice)&&voice>0?{voice}:{})}];
  });
}

class Films{
  // `speech()` is the recogniser the rest of the editor already uses.
  constructor({root,projects,storage,speech}){
    Object.assign(this,{projects,storage,speech,materials:new Materials(root),tickets:new WeakMap(),links:new Map()});
  }
  folder(clipId){
    const root=path.join(this.projects.directory,"films");
    fs.mkdirSync(root,{recursive:true});
    if(fs.lstatSync(root).isSymbolicLink())fail("영상 작업 폴더를 확인해 주세요.");
    const folder=path.join(root,clipId);
    fs.mkdirSync(folder,{recursive:true});
    return folder;
  }
  sealed(file){
    return {
      read:async()=>JSON.parse(this.storage.decryptString(await fs.promises.readFile(file))),
      write:async value=>{
        const temp=file+"."+randomUUID()+".tmp";
        await fs.promises.writeFile(temp,this.storage.encryptString(JSON.stringify(value)),{mode:0o600});
        await fs.promises.rename(temp,file);
      },
    };
  }
  // What was seen and heard, kept so the next film can start right away.
  overview(clip){
    return this.sealed(path.join(this.folder(clip.id),"overview-"+clip.size+"-"+clip.modified+".enc"));
  }
  link(clipId,file){
    const old=this.links.get(file);
    if(old&&this.projects.streams.has(old))return "streamer-video://clip/"+old;
    let stat;
    try{stat=fs.statSync(file);}catch{return;}
    const token=randomUUID();
    this.projects.streams.set(token,{id:"film:"+clipId,file,size:stat.size,modified:Math.round(stat.mtimeMs)});
    this.links.set(file,token);
    return "streamer-video://clip/"+token;
  }
  list(clip){
    const folder=this.folder(clip.id);
    return (clip.films||[]).flatMap(({text,...film})=>{
      const url=this.link(clip.id,path.join(folder,film.id+".mp4"));
      return url?[{...film,about:gist(text),url}]:[];
    });
  }
  remove(clipId,films){
    const folder=this.folder(clipId);
    for(const film of films)for(const ending of [".mp4",".enc"]){
      const file=path.join(folder,film.id+ending),token=this.links.get(file);
      if(token)this.projects.streams.delete(token);
      this.links.delete(file);
      fs.rmSync(file,{force:true});
    }
  }
  async handle(action,{projects,session,payload,caller,dialog,check,valid,service}){
    const clip=projects.clip(projects.read(session),payload.clipId);
    if(action==="video-films"){
      let known=false;
      try{await fs.promises.access(path.join(this.folder(clip.id),"overview-"+clip.size+"-"+clip.modified+".enc"));known=true;}catch{}
      return {films:this.list(clip),known,most:limits.films,seconds:limits.seconds,longest:limits.longest};
    }
    if(action==="video-films-ask")return this.ask({clip,session,payload,caller,dialog,check,service});
    if(action==="video-films-run")return this.run({clip,session,payload,caller,valid,service});
    const film=clip.films?.find(f=>f.id===payload.filmId)||moved();
    if(action==="video-films-remove"){
      const {response}=await dialog.showMessageBox(caller,{type:"question",buttons:["취소","삭제"],defaultId:0,cancelId:0,
        message:"“"+film.title+"”을 삭제할까요?",detail:"다시 만들 수 없습니다. 원본 영상은 유지됩니다."});
      if(response!==1)return {canceled:true};
      check();
      const latest=projects.read(session),current=projects.clip(latest,clip.id);
      current.films=(current.films||[]).filter(f=>f.id!==film.id);
      projects.save(session,latest);
      this.remove(clip.id,[film]);
      return {films:this.list(current)};
    }
    if(action==="video-films-export"){
      const name=film.title.replace(/[<>:"/\\|?*\x00-\x1f]/g," ").trim().slice(0,80)||"영상";
      const result=await dialog.showSaveDialog(caller,{title:"영상 저장",defaultPath:name+".mp4",filters:[{name:"MP4 영상",extensions:["mp4"]}]});
      if(result.canceled||!result.filePath)return {canceled:true};
      if(path.extname(result.filePath).toLowerCase()!==".mp4")fail(".mp4 형식으로 저장해 주세요.");
      try{await pipeline(fs.createReadStream(path.join(this.folder(clip.id),film.id+".mp4")),fs.createWriteStream(result.filePath,{flags:"wx",mode:0o600}));}
      catch(error){fail(error.code==="EEXIST"?"같은 이름의 파일이 있습니다. 다른 이름으로 저장해 주세요.":"저장할 공간과 폴더 권한을 확인해 주세요.");}
      return {saved:true};
    }
    fail("지원하지 않는 영상 요청입니다.");
  }
  request(){return {functionId:"broadcast.video"};}
  // Everything the user has to know is asked once, before hours of work.
  async ask({clip,session,payload,caller,dialog,check,service}){
    if(service.currentJob())fail("다른 AI 작업이 진행 중입니다.");
    if(!clip.duration)fail("영상 길이를 먼저 확인해 주세요.");
    const wanted=options(payload),film=wanted.filmId&&(clip.films?.find(f=>f.id===wanted.filmId)||moved());
    if(film&&!wanted.brief)fail("어떻게 고칠지 적어 주세요.");
    const {provider,config}=service.connection(this.request()),signature=JSON.stringify([provider.id,config.mode,config.model,config.effort]);
    const missing=(await this.materials.missing()).length;
    const {response}=await dialog.showMessageBox(caller,{type:"question",title:"영상 만들기",buttons:["취소","만들기"],defaultId:0,cancelId:0,
      message:film?provider.name+" · "+config.model+"에게 “"+film.title+"” 수정을 맡길까요?":
        provider.name+" · "+config.model+"에게 영상 "+wanted.count+"편의 편집을 맡길까요?",
      detail:[
        "방송 전체("+stamp(clip.duration/1000)+")를 고르게 뽑은 장면과 이 PC에서 받아쓴 대사, 소리 크기와 종류를 보냅니다. 만드는 동안 AI가 필요한 장면과 완성 영상의 화면을 여러 번 더 봅니다.",
        "화면에 보이는 채팅과 개인정보도 함께 보입니다. 원본 파일, 음성, 파일 경로와 이름은 보내지 않습니다.",
        "한 편에 대화가 수십 번 오가 사용량이 많습니다. 제공자 요금과 보관 정책이 적용됩니다.",
        missing?"글꼴, 악기 소리, 소리 분류 모델을 처음 한 번 내려받습니다 (최대 "+megabytes+"MB).":"",
      ].filter(Boolean).join("\n\n")});
    if(response!==1)return {canceled:true};
    check();
    const ticket=randomUUID();
    this.tickets.set(caller.webContents,{ticket,wanted,signature,clipId:clip.id,sessionId:session?.id||""});
    return {ticket};
  }
  run({clip,session,payload,caller,valid,service}){
    const given=this.tickets.get(caller.webContents);
    this.tickets.delete(caller.webContents);
    if(!given||given.ticket!==payload.ticket||given.clipId!==clip.id||given.sessionId!==(session?.id||""))moved();
    const {provider,config}=service.connection(this.request());
    if(JSON.stringify([provider.id,config.mode,config.model,config.effort])!==given.signature)fail("AI 연결이 변경되었습니다. 다시 확인해 주세요.");
    const lines=spoken(payload.dialogue,clip.duration);
    return service.startWork(this.request(),{videoId:clip.id,work:job=>this.work({...job,clip,session,valid,lines,wanted:given.wanted})});
  }
  async work({signal,talk,report,job,clip,session,valid,lines,wanted}){
    const state={stage:"materials",progress:0,films:[]},tell=change=>report(Object.assign(state,change));
    const folder=this.folder(clip.id),desk=path.join(folder,"work-"+job.id);
    let sounds,bench;
    try{
      tell({});
      await this.materials.fetch(signal,progress=>tell({progress}));
      sounds=new SoundNames(this.materials.path("tagger"),this.materials.path("labels"));
      bench=await this.speech().bench(signal);
      const studio=new Studio({file:clip.file,lines,directory:desk,talk,signal,keep:this.overview(clip),
        parts:{projects:this.projects,materials:this.materials,sounds,bench},
        report:({film,version,...value})=>{
          if(film===undefined)return tell(value);
          const row=state.films[film];
          Object.assign(row,value);
          if(version)row.url=this.link(clip.id,version.file);
          tell({});
        }});
      let concepts,change;
      if(wanted.filmId){
        const film=clip.films.find(f=>f.id===wanted.filmId);
        concepts=[{title:film.title,text:film.text,seconds:film.seconds}];
        change={code:(await this.sealed(path.join(folder,film.id+".enc")).read()).code,wish:wanted.brief};
      }else concepts=await studio.concepts(wanted);
      state.films=concepts.map(c=>({title:c.title,about:gist(c.text),stage:"make"}));
      tell({stage:"films"});
      const waiting=concepts.map((_,i)=>i),errors=[];
      const one=async()=>{
        for(let i;(i=waiting.shift())!==undefined;){
          try{
            const made=await studio.make(concepts[i],{name:i,...change});
            await this.keep({made,clip,session,valid,job,row:state.films[i],folder});
          }catch(error){
            signal.throwIfAborted();
            errors.push(error);
            state.films[i].stage="failed";state.films[i].error=error.message;
          }
          tell({});
        }
      };
      await Promise.all(Array.from({length:Math.min(limits.together,concepts.length)},one));
      if(errors.length===concepts.length)throw errors[0];
    }finally{
      sounds?.close();
      await bench?.close();
      for(const file of this.links.keys())if(file.startsWith(desk+path.sep)){this.projects.streams.delete(this.links.get(file));this.links.delete(file);}
      await fs.promises.rm(desk,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
    }
  }
  // The window may have been closed meanwhile; the finished film is still kept.
  async keep({made,clip,session,valid,job,row,folder}){
    valid();
    const {file,code,said,duration,width,height,fps}=made.versions[made.best],id=randomUUID();
    await fs.promises.copyFile(file,path.join(folder,id+".mp4"),fs.constants.COPYFILE_EXCL);
    await this.sealed(path.join(folder,id+".enc")).write({code,verdicts:made.versions.map(v=>v.verdict)});
    const project=this.projects.read(session),current=this.projects.clip(project,clip.id);
    const {title,text,seconds}=made.concept;
    (current.films??=[]).unshift({id,title,text,seconds,said,duration,width,height,fps,versions:made.versions.length,model:job.model,createdAt:new Date().toISOString()});
    this.projects.save(session,project);
    Object.assign(row,{stage:"done",id,url:this.link(clip.id,path.join(folder,id+".mp4"))});
  }
}
// The whole folder holds only what this app made from the recording.
function forget(projects,clipId){
  if(!/^[a-f0-9-]{36}$/.test(clipId))return;
  projects.forget("film:"+clipId);
  try{fs.rmSync(path.join(projects.directory,"films",clipId),{recursive:true,force:true,maxRetries:3});}catch{}
}
module.exports={Films,forget,options,spoken};
