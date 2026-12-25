"use strict";

// The app's side of film making: permission, the running job, and the concepts
// and films kept with a recording. The recording itself is only ever read.
const fs=require("node:fs");
const path=require("node:path");
const {randomUUID,createHash}=require("node:crypto");
const {pipeline}=require("node:stream/promises");
const {Materials,megabytes}=require("./materials.cjs");
const {SoundNames}=require("./sounds.cjs");
const {Studio}=require("./studio.cjs");
const {limits}=require("./limits.cjs");
const {Library,latest}=require("./library.cjs");
const {pack}=require("./handoff.cjs");
const {fileInfo,formats}=require("../video-projects.cjs");

const fail=message=>{throw Error(message);};
const moved=()=>fail("영상 작업이 변경되었습니다. 다시 시도해 주세요.");
// The concept's opening sentence; short lines before it are headings.
const gist=text=>{
  const lines=text.split("\n").map(l=>l.replace(/^\s*\*\*[^*]{1,14}(?:[.:]\*\*|\*\*:)\s*(?=\S)/,"").replace(/[*#>`]/g,"").trim()).filter(Boolean);
  return lines.find(l=>l.length>14)||lines[0]||"";
};
const stamp=s=>[Math.floor(s/3600),Math.floor(s/60)%60,Math.floor(s%60)].map(n=>String(n).padStart(2,"0")).join(":");

const span=([a,b])=>a%60||b%60?a+"–"+b+"초":a/60+"–"+b/60+"분";

// One request is one of four things: look up editing trends, offer concepts,
// make chosen ones, or change a finished film. Offers take their trends from a
// new `search`, the whole `library`, the listed entries, or `none`.
function options(payload){
  const picks=[...new Set(payload.picks||[])].map(String),seconds=payload.seconds??limits.seconds,brief=String(payload.brief||"").trim();
  if(picks.length>limits.films)fail("한 번에 "+limits.films+"편까지 만들 수 있습니다.");
  if(!Array.isArray(seconds)||seconds.length!==2||seconds.some(n=>!Number.isInteger(n)||n<5||n>limits.longest)||seconds[0]>seconds[1])fail("영상 길이를 확인해 주세요.");
  if(brief.length>2000)fail("요청은 2,000자 이내로 입력해 주세요.");
  let {trends="library",study}=payload;
  if(Array.isArray(trends))trends=[...new Set(trends)].map(String);
  if(Array.isArray(trends)?!trends.length||trends.length>limits.shown:!["search","library","none"].includes(trends))fail("참고할 트렌드를 1–"+limits.shown+"개 골라 주세요.");
  if(study!==undefined)study=String(study).trim();
  if(study?.length>500)fail("조사할 내용은 500자 이내로 입력해 주세요.");
  return {picks,seconds,brief,trends,study,filmId:payload.filmId?String(payload.filmId):"",reference:payload.reference?String(payload.reference):""};
}

class Films{
  constructor({root,projects,storage,speech}){
    Object.assign(this,{projects,storage,speech,materials:new Materials(root),tickets:new WeakMap(),links:new Map(),handed:new Map(),references:new Map(),working:""});
    this.library=new Library(this.sealed(path.join(root,"editing-trends.enc")));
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
  // Concepts offered for this exact file, newest first.
  offers(clip){
    const {read,write}=this.sealed(path.join(this.folder(clip.id),"concepts-"+clip.size+"-"+clip.modified+".enc"));
    return {write,read:async()=>{
      try{return await read();}catch(error){if(error.code==="ENOENT")return {concepts:[]};throw error;}
    }};
  }
  // A finished film the user wants this recording edited like. What was seen of it
  // stays with the concepts, so they can still be made after the file is gone.
  async chooseReference({clip,caller,dialog,check}){
    const {canceled,filePaths}=await dialog.showOpenDialog(caller,{title:"참고할 영상",buttonLabel:"참고하기",properties:["openFile"],filters:[{name:"영상",extensions:Object.keys(formats).map(ext=>ext.slice(1))}]});
    if(canceled||!filePaths?.[0])return {canceled:true};
    check();
    const {file,size,modified,sample}=fileInfo(filePaths[0]),id=createHash("sha256").update(JSON.stringify([file,size,modified,sample])).digest("hex").slice(0,32);
    this.references.set(id,{id,name:path.basename(file),file,size,modified});
    return {id,name:path.basename(file),url:this.link(clip.id,file),longest:limits.reference};
  }
  async reference(clip,id){
    if(!id)return;
    const {read,write}=this.sealed(path.join(this.folder(clip.id),"reference-"+id+".enc"));
    const info=this.references.get(id)||(await read().catch(()=>fail("참고 영상의 기록을 열 수 없습니다. 참고 영상을 넣고 컨셉을 다시 제안받아 주세요."))).info;
    return {...info,keep:{read:async()=>(await read()).seen,write:seen=>write({info,seen})},same:async()=>{
      const stat=await fs.promises.stat(info.file).catch(()=>{});
      return !!stat&&stat.size===info.size&&Math.round(stat.mtimeMs)===info.modified;
    }};
  }
  async choices(clip){
    const {concepts}=await this.offers(clip).read().catch(()=>({concepts:[]}));
    return concepts.map(({text,signature,...concept})=>({...concept,made:(clip.films||[]).some(f=>f.conceptId===concept.id)}));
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
    // Versions of a film still being made are shown with the work itself.
    return (clip.films||[]).filter(film=>!film.draft||film.draft!==this.working).flatMap(({text,pitch,conceptId,draft,...film})=>{
      const url=this.link(clip.id,path.join(folder,film.id+".mp4"));
      return url?[{...film,about:pitch||gist(text),url,draft:!!draft,handed:this.handed.has(film.id)}]:[];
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
  // Versions that gave way to a better one but could not go at once, because
  // someone was still watching them, and work a sudden shutdown left behind.
  async tidy(clipId,session){
    if(this.working)return;
    try{
      const folder=this.folder(clipId),names=await fs.promises.readdir(folder);
      const listed=new Set((this.projects.clip(this.projects.read(session),clipId).films||[]).map(f=>f.id));
      if(this.working)return;
      for(const name of names){
        const id=name.match(/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(?:mp4|enc)$/)?.[1];
        if(id?listed.has(id):!name.startsWith("work-"))continue;
        const file=path.join(folder,name);
        if(this.links.has(file)){this.projects.streams.delete(this.links.get(file));this.links.delete(file);}
        await fs.promises.rm(file,{recursive:true,force:true}).catch(()=>{});
      }
    }catch{/* nothing here is needed; it is tried again next time */}
  }
  async handle(action,{projects,session,payload,caller,dialog,check,valid,service,shell}){
    const clip=projects.clip(projects.read(session),payload.clipId);
    if(action==="video-films"){
      await this.tidy(clip.id,session);
      let trends=[],trouble="";
      try{trends=(await this.library.read()).map(({seen,...trend})=>({...trend,seen:seen.map(({url,...record})=>record)}));}catch(error){trouble=error.message;}
      return {films:this.list(clip),concepts:await this.choices(clip),most:limits.films,trends,trouble};
    }
    if(action==="video-films-ask")return this.ask({clip,session,payload,caller,dialog,check,service});
    if(action==="video-films-reference")return this.chooseReference({clip,caller,dialog,check});
    if(action==="video-films-run")return this.run({clip,session,payload,caller,valid,service});
    if(action==="video-films-source"){
      const records=payload.trendId?(await this.library.read()).find(t=>t.id===payload.trendId)?.seen:(await this.offers(clip).read()).concepts.find(c=>c.id===payload.conceptId)?.trends;
      const url=records?.[payload.index]?.url||moved();
      if(new URL(url).protocol!=="https:")moved();
      await shell.openExternal(url);
      return {opened:true};
    }
    if(action==="video-films-forget"){
      const trend=(await this.library.read()).find(t=>t.id===payload.trendId)||moved();
      const {response}=await dialog.showMessageBox(caller,{type:"question",buttons:["취소","삭제"],defaultId:0,cancelId:0,
        message:"“"+trend.title+"” 기록을 삭제할까요?",detail:"언제 어떤 상태였는지 쌓인 기록이 모두 지워집니다. 제안받은 컨셉과 영상은 유지됩니다."});
      if(response!==1)return {canceled:true};
      await this.library.remove(trend.id);
      return {removed:true};
    }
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
    if(action==="video-films-folder"){
      const folder=this.handed.get(film.id);
      if(!folder||!fs.existsSync(folder)){this.handed.delete(film.id);fail("저장한 폴더를 찾을 수 없습니다. 편집 재료를 다시 저장해 주세요.");}
      await shell.openPath(folder);
      return {opened:true};
    }
    if(action==="video-films-parts")return this.parts({clip,film,caller,dialog,check,service});
    fail("지원하지 않는 영상 요청입니다.");
  }
  // Hands a finished film over to an editor. Nothing leaves this PC, so no AI
  // connection is needed and films made earlier work just as well.
  async parts({clip,film,caller,dialog,check,service}){
    if(service.currentJob())fail("다른 작업이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.");
    const {canceled,filePaths}=await dialog.showOpenDialog(caller,{title:"편집 재료를 저장할 폴더",buttonLabel:"여기에 저장",properties:["openDirectory","createDirectory"]});
    const parent=filePaths?.[0];
    if(canceled||!parent)return {canceled:true};
    check();
    const own=this.folder(clip.id),finished=path.join(own,film.id+".mp4"),need=3*(await fs.promises.stat(finished)).size+1e9;
    const {bavail,bsize}=await fs.promises.statfs(parent).catch(()=>({bavail:Infinity,bsize:1}));
    if(bavail*bsize<need)fail("저장할 공간이 부족합니다. "+Math.ceil(need/1e9)+"GB 이상 비어 있는 곳을 골라 주세요.");
    const stat=await fs.promises.stat(clip.file).catch(()=>{});
    if(!stat||stat.size!==clip.size||Math.round(stat.mtimeMs)!==clip.modified)fail("원본 영상을 찾을 수 없거나 바뀌었습니다. 다시 연결해 주세요.");
    return service.startLocal({videoId:clip.id,work:async({signal,report})=>{
      const tell=progress=>report({stage:"parts",progress,filmId:film.id,films:[]});
      tell(0);
      await this.materials.fetch(signal);
      const {code}=await this.sealed(path.join(own,film.id+".enc")).read();
      const {folder}=await pack({film:{title:film.title,about:film.pitch||gist(film.text)},code,finished,source:clip.file,parent,signal,report:tell,materials:this.materials,projects:this.projects})
        .catch(error=>{throw /ENOSPC/.test(error.message)?Error("저장할 공간이 부족해 멈췄습니다. 만들던 파일은 지웠습니다."):/EACCES|EPERM|EROFS/.test(error.message)?Error("이 폴더에 저장할 수 없습니다. 다른 폴더를 골라 주세요."):
          signal.aborted||/[가-힣]/.test(error.message)?error:Error("편집 재료를 만들지 못했습니다. 메모리를 많이 쓰는 다른 프로그램을 닫고 다시 시도해 주세요. ("+error.message.slice(0,200)+")");});
      this.handed.set(film.id,folder);
      report({stage:"parts",progress:1,filmId:film.id,films:[],result:{parts:true}});
    }});
  }
  request(){return {functionId:"broadcast.video"};}
  // Everything the user has to know is asked once, before hours of work.
  async ask({clip,session,payload,caller,dialog,check,service}){
    if(service.currentJob())fail("다른 AI 작업이 진행 중입니다.");
    const wanted=options(payload),studying=wanted.study!==undefined;
    if(!clip.duration&&!studying)fail("영상 길이를 먼저 확인해 주세요.");
    const film=wanted.filmId&&(clip.films?.find(f=>f.id===wanted.filmId)||moved());
    if(film&&!wanted.brief)fail("어떻게 고칠지 적어 주세요.");
    const {provider,config}=service.connection(this.request()),signature=JSON.stringify([provider.id,config.mode,config.model,config.effort]);
    const chosen=wanted.picks.length?(await this.offers(clip).read()).concepts.filter(c=>wanted.picks.includes(c.id)):[];
    if(chosen.length!==wanted.picks.length)moved();
    const model=wanted.reference&&(this.references.get(wanted.reference)||moved());
    if(model&&!await (await this.reference(clip,model.id)).same())fail("참고 영상을 찾을 수 없거나 바뀌었습니다. 다시 골라 주세요.");
    const like=model||film?.reference||chosen.some(c=>c.reference);
    // Agreeing to be offered concepts already covered making the chosen ones
    // with the same connection; asking again would only be another click.
    // Looking up trends sends nothing of the recording, only what was typed.
    if(!studying&&(!chosen.length||chosen.some(c=>c.signature!==signature))){
      const named=Array.isArray(wanted.trends)?(await this.library.read()).filter(t=>wanted.trends.includes(t.id)).map(t=>t.title):[];
      const missing=(await this.materials.missing()).length?megabytes:0,ears=this.speech.missing(),who=provider.name+" · "+config.model;
      const {response,checkboxChecked}=await dialog.showMessageBox(caller,{type:"question",title:"영상 만들기",buttons:["취소",film||chosen.length?"만들기":"제안받기"],defaultId:0,cancelId:0,
        ...(ears?.faster?{checkboxLabel:"말을 더 정확하고 빠르게 받아쓰기 (NVIDIA 그래픽카드 사용, "+ears.faster+"MB)",checkboxChecked:false}:{}),
        message:film?who+"에게 “"+film.title+"” 수정을 맡길까요?":chosen.length?who+"에게 고른 영상 "+chosen.length+"편의 편집을 맡길까요?":
          who+"에게 방송을 보여 주고 컨셉을 제안받을까요?",
        detail:[
          film||chosen.length?"":[model?"참고 영상: "+model.name:"",named.length?"참고할 트렌드: "+named.join(", "):"","영상 길이: "+span(wanted.seconds),wanted.brief?"바라는 점: "+wanted.brief.slice(0,200):""].filter(Boolean).join("\n"),
          "방송 전체("+stamp(clip.duration/1000)+")를 고르게 뽑은 장면과 소리 크기, 종류를 보냅니다. AI가 더 볼 장면과 들을 곳을 고르면 그 장면과, 이 PC에서 받아쓴 그 부분의 말을 보냅니다. 고른 컨셉을 만드는 동안에는 완성 영상의 화면도 보냅니다.",
          like?"참고 영상도 고르게 뽑은 장면과 소리 측정값, 이 PC에서 받아쓴 말을 보냅니다. 편집 방식만 따르고 화면과 음악은 가져오지 않습니다.":"",
          "화면에 보이는 채팅과 개인정보도 함께 보입니다. 원본 파일, 음성, 파일 경로와 이름은 보내지 않습니다.",
          film||chosen.length||wanted.trends!=="search"?"":"요즘 유튜브에서 어떤 편집이 통하는지는 AI가 웹 검색으로 찾아봅니다. 검색하는 쪽에는 어떤 종류의 방송인지만 알려 줍니다.",
          "영상 한 편에 대화가 수십 번 오가 사용량이 많습니다. 제공자 요금과 보관 정책이 적용됩니다.",
          missing||ears?"필요한 도구를 처음 한 번 내려받습니다: "+[missing&&"글꼴, 악기 소리, 소리 분류 모델 (최대 "+missing+"MB)",ears&&"받아쓰기 ("+ears.megabytes+"MB)"].filter(Boolean).join(", ")+".":"",
        ].filter(Boolean).join("\n\n")});
      if(response!==1)return {canceled:true};
      check();
      wanted.faster=!!checkboxChecked;
    }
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
    return service.startWork(this.request(),{videoId:clip.id,work:job=>this.work({...job,clip,session,valid,wanted:given.wanted,signature:given.signature})});
  }
  async work({signal,talk,report,job,clip,session,valid,wanted,signature}){
    const studying=wanted.study!==undefined,state={stage:studying?"trends":"materials",progress:0,films:[],...(studying?{basis:{study:wanted.study}}:{})};
    // What was done is kept as a short list; everything else is only the latest.
    const note=(row,{did,...value})=>{
      Object.assign(row,value);
      if(did)row.steps=[...row.steps||[],{at:new Date().toISOString(),text:did}].slice(-limits.steps);
    };
    const tell=change=>{note(state,change);report(state);};
    const folder=this.folder(clip.id),desk=path.join(folder,"work-"+job.id);
    let sounds,bench;
    this.working=job.id;
    try{
      tell({});
      // What a sudden shutdown left behind; finished versions are kept elsewhere.
      for(const name of await fs.promises.readdir(folder))if(name.startsWith("work-")&&name!==path.basename(desk))await fs.promises.rm(path.join(folder,name),{recursive:true,force:true}).catch(()=>{});
      if(studying){
        const studio=new Studio({directory:desk,talk,signal,report:tell}),known=(await this.library.read()).map(latest);
        const now=new Date(),all=await this.library.learn(await studio.study(wanted.study?"이것을 알고 싶습니다.\n"+wanted.study:"인터넷 방송을 편집한 영상 전반에서 지금 통하는 편집을 알고 싶습니다.",known),now);
        const fresh=all.filter(t=>t.seen[0].at===now.toISOString());
        return tell({result:{trends:fresh.map(t=>t.id),again:fresh.filter(t=>t.seen.length>1).length}});
      }
      await this.materials.fetch(signal,progress=>tell({progress}));
      await this.speech.fetch(signal,wanted.faster);
      sounds=new SoundNames(this.materials.path("tagger"),this.materials.path("labels"));
      // Unpacked while the pictures are read; nobody listens before that.
      bench=this.speech.bench(signal);
      bench.then(able=>able||tell({did:"이 PC에서는 말을 받아쓸 수 없어 장면과 소리 크기로 만듦"}),()=>{});
      const studio=new Studio({file:clip.file,directory:desk,talk,signal,keep:this.overview(clip),
        parts:{projects:this.projects,materials:this.materials,sounds,bench},
        report:({film,version,...value})=>{
          if(film===undefined)return tell(value);
          const row=state.films[film];
          note(row,value);
          if(version)row.url=this.link(clip.id,version.file);
          tell({});
        }});
      let concepts,change;
      if(wanted.filmId){
        const film=clip.films.find(f=>f.id===wanted.filmId);
        concepts=[{id:film.conceptId,title:film.title,pitch:film.pitch,text:film.text,seconds:film.seconds,...(film.reference?{reference:film.reference}:{})}];
        change={code:(await this.sealed(path.join(folder,film.id+".enc")).read()).code,wish:wanted.brief};
      }else if(wanted.picks.length){
        const offered=(await this.offers(clip).read()).concepts;
        concepts=wanted.picks.map(id=>offered.find(c=>c.id===id)||moved());
      }else return tell({result:{concepts:await this.offer({studio,clip,valid,wanted,signature,tell})}});
      state.films=concepts.map(c=>({title:c.title,about:c.pitch||gist(c.text),stage:"make"}));
      tell({stage:"films"});
      const waiting=concepts.map((_,i)=>i),errors=[];
      const one=async()=>{
        for(let i;(i=waiting.shift())!==undefined;){
          try{
            const put=(version,versions,draft)=>this.keep({concept:concepts[i],version,versions,draft,clip,session,valid,job,row:state.films[i],folder});
            const {versions,best}=await studio.make(concepts[i],{name:i,...change,reference:await this.reference(clip,concepts[i].reference?.id),finished:(version,versions)=>put(version,versions,true)});
            await put(versions[best],versions);
            state.films[i].stage="done";
          }catch(error){
            signal.throwIfAborted();
            errors.push(error);
            state.films[i].stage="failed";state.films[i].error=error.message;
          }
          tell({});
        }
      };
      // A cancelled job may still be putting a finished film away; nothing is tidied before that is done.
      const ended=await Promise.allSettled(Array.from({length:Math.min(limits.together,concepts.length)},one)),stopped=ended.find(e=>e.status==="rejected");
      if(stopped)throw stopped.reason;
      if(errors.length===concepts.length)throw errors[0];
      tell({result:{films:concepts.length-errors.length}});
    }finally{
      this.working="";
      sounds?.close();
      await (await bench?.catch(()=>{}))?.close();
      for(const file of this.links.keys())if(file.startsWith(desk+path.sep)){this.projects.streams.delete(this.links.get(file));this.links.delete(file);}
      await fs.promises.rm(desk,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
      await this.tidy(clip.id,session);
    }
  }
  async offer({studio,clip,valid,wanted,signature,tell=()=>{}}){
    const shelf=this.offers(clip),kept=await shelf.read().catch(()=>({concepts:[]})),{trends:from}=wanted;
    const chose=Array.isArray(from),search=from==="search",all=from==="none"?[]:(await this.library.read()).map(latest);
    const trends=chose?from.map(id=>all.find(t=>t.id===id)||moved()):all;
    const model=await this.reference(clip,wanted.reference),reference=model&&{id:model.id,name:model.name};
    // Shown while waiting, and kept with what came of it.
    const basis={from:chose?"chosen":from,titles:chose?trends.map(t=>t.title):[],count:trends.length,seconds:wanted.seconds,brief:wanted.brief,...(model?{reference:model.name}:{})};
    tell({basis});
    const {found,concepts}=await studio.propose({...wanted,search,chose,earlier:kept.concepts,trends,reference:model,
      learn:async rows=>(await this.library.learn(rows)).map(latest)});
    valid();
    const createdAt=new Date().toISOString(),missed=search&&!found.length;
    const offered=[...concepts.map(c=>({...c,id:randomUUID(),createdAt,missed,signature,basis,...(reference?{reference}:{})})),...kept.concepts].slice(0,limits.offered);
    await shelf.write({concepts:offered});
    // What was seen of a reference goes once nothing here was made like it.
    const used=new Set([...offered,...clip.films||[]].flatMap(row=>row.reference?["reference-"+row.reference.id+".enc"]:[])),folder=this.folder(clip.id);
    for(const name of await fs.promises.readdir(folder))if(/^reference-[a-f0-9]{32}\.enc$/.test(name)&&!used.has(name))await fs.promises.rm(path.join(folder,name),{force:true}).catch(()=>{});
    return concepts.length;
  }
  // Each version takes the place of the one before as soon as it is finished, so
  // a crash, a cancelled job or a power cut never costs more than the last step.
  // The window may have been closed meanwhile; the film is still kept.
  async keep({concept,version,versions,draft,clip,session,valid,job,row,folder}){
    valid();
    const {file,code,said,duration,width,height,fps}=version,id=randomUUID();
    await fs.promises.copyFile(file,path.join(folder,id+".mp4"),fs.constants.COPYFILE_EXCL);
    await this.sealed(path.join(folder,id+".enc")).write({code,verdicts:versions.map(v=>v.verdict)});
    const project=this.projects.read(session),current=this.projects.clip(project,clip.id);
    const {id:conceptId,title,pitch,text,seconds,reference}=concept,films=current.films??=[],before=films.findIndex(f=>f.id===row.id);
    const made={id,...(conceptId?{conceptId}:{}),title,...(pitch?{pitch}:{}),text,seconds,...(reference?{reference}:{}),said,duration,width,height,fps,versions:versions.length,model:job.model,createdAt:new Date().toISOString(),...(draft?{draft:job.id}:{})};
    const old=before<0?[]:films.splice(before,1);
    films.splice(Math.max(0,before),0,made);
    this.projects.save(session,project);
    Object.assign(row,{id,url:this.link(clip.id,path.join(folder,id+".mp4"))});
    try{this.remove(clip.id,old);}catch{/* still being played; tidy() takes it away later */}
  }
}
// The whole folder holds only what this app made from the recording.
function forget(projects,clipId){
  if(!/^[a-f0-9-]{36}$/.test(clipId))return;
  projects.forget("film:"+clipId);
  try{fs.rmSync(path.join(projects.directory,"films",clipId),{recursive:true,force:true,maxRetries:3});}catch{}
}
module.exports={Films,forget,options};
