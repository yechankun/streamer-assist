"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {pipeline} = require("node:stream/promises");
const {schedule,textRuns}=require("./video-timing.mjs");
const {timeline}=require("./video-timeline.cjs");
const {ZipFile} = require("yazl");
const {normalizePlan,planFor} = require("./video-plan.cjs");

const pad = n => String(n).padStart(2,"0");
function time(ms) {
  const sec = Math.floor(ms/1000);
  return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(pad).join(":")+","+String(ms%1000).padStart(3,"0");
}

function editFiles(plan,extension,sources,montageText,audio,fps=30,dialogue=[]){
  const rows=["clip,source,source_in_ms,source_out_ms,draft_in_ms,draft_out_ms,broadcast_in_ms,broadcast_out_ms,zoom,focus_x,focus_y,fade,speed,transition,overlap_ms,gain_db,mute,music,chapter"];
  const titles=[], labeled=[], speech=[], cuts=[], selected=new Map();
  let hasNames=false;
  const timing=schedule(plan.cuts);
  let pos=0;
  for(const [index,cut] of plan.cuts.entries()){
    const src=sources.find(s=>s.id===cut.source);
    const offset=src.offset;
    const text=src.cuts?.some(c=>c.start===cut.start && c.end===cut.end)?src.text:undefined;
    if(!selected.has(cut.source))selected.set(cut.source,{key:"S"+pad(selected.size+1),text});
    const source=selected.get(cut.source).key;
    const {span,blend,end:stop}=timing[index];
    const broadcast=ms=>offset==null?"":ms+offset;
    const clip="clips/"+pad(index+1)+"."+extension;
    rows.push([clip,source,cut.start,cut.end,pos,stop,broadcast(cut.start),broadcast(cut.end),cut.zoom,cut.x,cut.y,Number(!!cut.fade),cut.speed??1,cut.transition||"",blend,cut.gainDb??0,Number(!!cut.mute),cut.music??1,cut.chapter??""].join(","));
    cuts.push({...cut,source,clip,in:pos,out:stop,overlap:blend,clipDuration:timing[index].duration});
    for(const cue of textRuns(cut,span)){
      const header=[titles.length+1,time(pos+cue.start)+" --> "+time(pos+cue.end)];
      const tag=cue.speaker?"["+cue.speaker+"] ":"";
      if(tag)hasNames=true;
      titles.push([...header,cue.text,""].join("\r\n"));
      labeled.push([...header,tag+cue.text,""].join("\r\n"));
    }
    // Keep speech separate from creative captions. Only export fully heard
    // lines, retimed onto the final sequence after trims and speed changes.
    if(!cut.mute){
      const timeInCut=t=>pos+Math.min(span,Math.round((t-cut.start)/(cut.speed||1)));
      for(const [id,a,b,words] of dialogue){
        if(id!==cut.source||a<cut.start||b>cut.end||timeInCut(a)>=timeInCut(b))continue;
        speech.push([speech.length+1,time(timeInCut(a))+" --> "+time(timeInCut(b)),words,""].join("\r\n"));
      }
    }
    pos=stop;
  }
  const ideas=[...selected.values()].filter(row=>row.text).map(row=>row.key+"\r\n"+row.text);
  const files=new Map([
    ["timeline.otio",timeline(cuts,audio,fps,!!plan.score)],
    ["timeline.csv",Buffer.from("\ufeff"+rows.join("\r\n"))],
    ["edit.json",Buffer.from(JSON.stringify({unit:"ms",fps,...plan,cuts},null,2))],
  ]);
  const notes=montageText||ideas.join("\r\n\r\n");
  const cues=cuts.flatMap((c,i)=>c.direction?["["+time(c.in)+"] 컷 "+(i+1)+" · "+c.direction]:[]);
  if(cues.length||plan.musicReason){
    const sheet=["최종 편집 · 컷별 연출",...(plan.musicReason?["음악 · "+plan.musicReason]:[]),...cues];
    if(notes)sheet.push("","초기 편집안 · 연출 적용 전",notes);
    files.set("idea.txt",Buffer.from(sheet.join("\r\n")));
  }else if(notes)files.set("idea.txt",Buffer.from(notes));
  if(titles.length)files.set("captions.srt",Buffer.from("\ufeff"+titles.join("\r\n")));
  if(hasNames)files.set("speakers.srt",Buffer.from("\ufeff"+labeled.join("\r\n")));
  if(speech.length)files.set("dialogue.srt",Buffer.from("\ufeff"+speech.join("\r\n")));
  const cards=[];
  const first=cuts[0],last=cuts.at(-1);
  if(plan.title)cards.push([1,time(0)+" --> "+time(Math.round(Math.min(2500,first.out*.45))),plan.title,""].join("\r\n"));
  if(plan.ending)cards.push([cards.length+1,time(pos-Math.round(Math.min(2500,(last.out-last.in)*.45)))+" --> "+time(pos),plan.ending,""].join("\r\n"));
  if(cards.length)files.set("titles.srt",Buffer.from("\ufeff"+cards.join("\r\n")));
  return files;
}

async function writeDraft(destination,job,sources,bundle){
  let handle;
  try {
    handle=await fs.promises.open(destination,"wx",0o600);
    if(bundle){
      const zip=new ZipFile();
      zip.on("error",error=>zip.outputStream.destroy(error));
      for(const [name,file] of job.files)zip.addFile(file,name,{compress:false});
      for(const [name,bytes] of editFiles(job.plan,job.extension,sources,job.montageText,job.files.has("audio.wav"),job.fps,job.dialogue))zip.addBuffer(bytes,name,{compress:false});
      zip.end();
      await pipeline(zip.outputStream,handle.createWriteStream());
    } else await pipeline(fs.createReadStream(job.files.get("preview."+job.extension)),handle.createWriteStream());
    await handle.close();
  }catch(error){
    if(handle){
      await handle.close().catch(()=>{});
      await fs.promises.unlink(destination).catch(()=>{});
    }
    if(error.code==="EEXIST")throw Error("같은 이름의 파일이 있습니다. 다른 이름으로 저장해 주세요.");
    throw Error("저장할 공간과 폴더 권한을 확인해 주세요.");
  }
}

const changed=()=>{throw Error("영상 작업이 변경되었습니다. 시안을 다시 열어 주세요.");};

function board({projects,session,payload,check}){
  check();
  const project=projects.read(session);
  const single=payload.itemId?projects.clip(project,payload.clipId):null;
  const item=single?.ideas.find(row=>row.id===payload.itemId);
  if(single && !item)changed();
  const sources=(single?[single]:project.clips).map(clip=>{
    const idea=item || clip.ideas[0], ideaPlan=idea && planFor(idea);
    const {url,name,offset}=projects.view(session,project,clip.id).current;
    const source=clip.id;
    const start=item?.start??0,end=item?.end??clip.duration;
    const suggest=ideaPlan?.plan?.cuts || [{start:clip.start,end:clip.end}];
    const cuts=suggest.map(c=>({source,start:c.start,end:c.end,zoom:1,x:.5,y:.5,fade:false,caption:"",...c}));
    // Only timing hints stay with the local scanner. Never copy chat, marker
    // labels, identities, or reaction data into the AI prompt or handoff.
    const cues=[];
    if(session && clip.origin!=="unknown"){
      const allowAuto=!(session.sources||[]).some(s=>s.platform==="youtube");
      for(const marker of session.markers||[]){
        if(marker.kind!=="manual" && !allowAuto)continue;
        const at=marker.at-offset-(marker.kind==="manual"?0:2000);
        if(at>=start && at<end)cues.push(at);
      }
    }
    return {id:source,name,url,start,end,cues,selection:[clip.start,clip.end],cuts,ideaId:idea?.id,text:idea?.text,
      origin:ideaPlan?.origin,format:ideaPlan?.plan?.format,title:ideaPlan?.plan?.title,ending:ideaPlan?.plan?.ending,
      offset:session && clip.origin!=="unknown"?offset:null};
  });
  if(!sources.length)changed();
  const prior=!single && normalizePlan(project.montage,sources);
  const initial={...(single && item?.plan?normalizePlan(item.plan,item):{}),format:single && sources[0].format?sources[0].format:sources.every(s=>s.format==="vertical")?"vertical":"source",
    title:sources[0].title,ending:sources.at(-1).ending,cuts:sources.flatMap(s=>s.cuts)};
  const plan=prior||normalizePlan(initial,sources);
  const origin=single?sources[0].origin:prior?"manual":"assembly";
  return {project,item,sources,plan,origin};
}

function verify(job,options){
  const state=board(options);
  if(job.sessionId!==options.payload.sessionId || job.itemId!==options.payload.itemId ||
     JSON.stringify(state.plan)!==JSON.stringify(job.expected) ||
     !normalizePlan(job.plan,state.sources) ||
     job.references.some(ref=>!state.sources.some(s=>s.id===ref.id&&s.ideaId===ref.ideaId&&s.offset===ref.offset&&s.url===ref.url)))changed();
  return state;
}

async function handleDraft(action,options) {
  const {projects,session,payload,dialog,caller}=options, owner=caller.webContents;
  const store=projects.drafts;
  if(action==="video-draft-write")return store.write(owner,payload);
  if(action==="video-draft-close"){
    store.get(owner,payload.id);
    store.drop(payload.id);
    return true;
  }
  if(action==="video-plan"){
    const {sources,plan,origin,project}=board(options);
    return {sources:sources.map(({text,...source})=>source),plan,origin,montageId:project.montageIdea?.id};
  }
  if(action==="video-draft-begin"){
    const state=board(options);
    const plan=normalizePlan(payload.plan,state.sources);
    if(!plan || JSON.stringify(state.plan)!==JSON.stringify(payload.expected))changed();
    if(![24,25,30,48,50,60].includes(payload.fps))changed();
    const id=store.begin(owner,plan,payload.extension,payload.audio);
    const references=state.sources.filter(s=>plan.cuts.some(c=>c.source===s.id));
    const idea=state.project.montageIdea;
    const montageText=!payload.local && !state.item && idea?.sources?.length===references.length && references.every(s=>idea.sources.includes(s.id)) && idea.text;
    const dialogue=payload.local?undefined:state.item?.dialogue??(montageText?idea.dialogue:undefined);
    Object.assign(store.get(owner,id),{references,montageText,dialogue,fps:payload.fps,expected:state.plan,itemId:payload.itemId,sessionId:payload.sessionId});
    return {id};
  }
  const job=store.get(owner,payload.id);
  const {project,item,sources}=verify(job,options);
  if(action==="video-draft-finish"){
    const url=store.finish(owner,payload.id);
    if(JSON.stringify(job.expected)!==JSON.stringify(job.plan) || (!item && !project.montage)){
      if(item){
        item.plan=normalizePlan(job.plan,item);
        item.edited=true;
      }else{
        project.montage=job.plan;
        if(!job.montageText)delete project.montageIdea;
      }
      projects.save(session,project);
    }
    job.expected=job.plan;
    return {url,plan:job.plan};
  }
  if(action!=="video-draft-export" || !job.ready)changed();
  const bundle=payload.bundle===true;
  const ext=bundle?"zip":job.extension;
  const kind=bundle?"편집 에셋":"완성 영상";
  const result=await dialog.showSaveDialog(caller,{
    title:kind+" 저장",defaultPath:kind+" "+Date.now()+"."+ext,filters:[{name:kind,extensions:[ext]}],
  });
  if(result.canceled || !result.filePath)return {canceled:true};
  if(path.extname(result.filePath).toLowerCase()!=="."+ext)throw Error("."+ext+" 형식으로 저장해 주세요.");
  store.get(owner,payload.id);
  verify(job,options);
  await writeDraft(result.filePath,job,sources,bundle);
  return {saved:true};
}
module.exports={handleDraft,editFiles};
