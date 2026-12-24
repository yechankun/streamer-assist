"use strict";

// Everything a finished film was made of, in a folder an editor can work from.
// The film's own code is drawn again layer by layer, so nothing is guessed.
const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const {Stage}=require("./stage.cjs");
const {limits}=require("./limits.cjs");
const {runs,stretches,srt,csv,project,clock}=require("./timeline.cjs");

const plain=(text,most=60)=>String(text).replace(/[<>:"/\\|?*\x00-\x1f]/g," ").replace(/\s+/g," ").trim().slice(0,most).replace(/[. ]+$/,"");
const number=n=>String(n).padStart(3,"0");
const sounds={source:"원본 소리",music:"음악",effects:"효과음",all:"전체 소리"};
const licences=path.join(__dirname,"../../dist/licenses/studio-fonts.txt");
// Windows may hold a file it is still scanning.
async function move(from,to){
  for(let tries=0;;tries++){
    try{return await fs.promises.rename(from,to);}
    catch(error){if(tries>9||!["EPERM","EBUSY","EACCES"].includes(error.code))throw error;await new Promise(done=>setTimeout(done,200*(tries+1)));}
  }
}
// Clips that overlap go on tracks above each other.
function stack(rows,most){
  const tracks=[];
  for(const row of rows){
    let track=tracks.find(t=>t.at(-1).end<=row.start);
    if(!track){if(tracks.length>=most)continue;tracks.push(track=[]);}
    track.push(row);
  }
  return tracks;
}
const pace=({speed,steady})=>speed===0?"정지 화면":!steady?"속도 변화":speed<0?"거꾸로 "+Math.round(-speed*100)+"%":speed===1?"":"속도 "+Math.round(speed*100)+"%";

function guide({film,lettered,clips,below,parts,fonts,cues,spoken}){
  const files=[
    "완성본.mp4 — 지금 영상 그대로입니다.",
    lettered&&"글자 없는 영상.mp4 — 확대, 색, 효과까지 끝난 화면에서 글자만 뺀 것입니다. 글자 뒤에 깔린 상자나 그림은 화면에 남아 있습니다.",
    lettered&&"글자 — 자막 "+cues.length+"개. 투명 배경의 움직이는 영상(MOV)과 멈춘 그림(PNG)입니다. “글자 없는 영상” 위 같은 시각에 얹으면 완성본과 같은 화면이 됩니다.",
    cues.some(c=>c.texts.length)&&"자막.srt — 화면에 나온 글자를 다시 쓸 수 있는 자막 파일입니다. 모양 없이 글자와 시각만 있습니다.",
    clips.length&&"원본 클립 — 영상에 쓴 방송 구간입니다. "+(clips.every(c=>c.copied)?"다시 압축하지 않아 원본 화질 그대로이고":"원본 형식이 편집 프로그램과 맞지 않는 것은 다시 압축했고")+", 다듬을 수 있게 앞뒤가 "+limits.handle+"초 이상 더 있습니다.",
    parts.sounds.length&&"소리 — "+parts.sounds.map(k=>sounds[k]).join(", ")+"을 따로 담았고, 모두 합치면 “전체 소리”가 됩니다. 음악과 효과음은 이 영상을 위해 새로 만든 것입니다. 원본 소리에는 방송에 섞인 게임 소리와 음악이 함께 들어 있습니다.",
    "장면표.csv — 영상의 어느 순간이 방송의 몇 시 몇 분인지 적은 표입니다. 엑셀에서 열 수 있습니다.",
    fonts.length&&"서체 — 영상에 쓴 글꼴입니다. 설치하면 자막을 같은 글꼴로 고칠 수 있습니다. 사용 조건도 함께 있습니다.",
  ].filter(Boolean);
  let v=0,a=0;
  const tracks=[...below.map((_,i)=>"V"+(++v)+" 원본 클립"+(i?" (겹쳐 쓴 장면)":" (확대와 효과 없음)")),"V"+(++v)+(lettered?" 글자 없는 영상":" 완성본"),lettered&&"V"+(++v)+" 글자",
    ...parts.sounds.map(k=>"A"+(++a)+" "+sounds[k]),spoken.length&&"A"+(++a)+" 원본 클립의 소리 (꺼 둠)"].filter(Boolean);
  return `${film.title}
${film.about?film.about+"\n":""}
편집 프로그램에서 열기
프리미어 프로: 파일 > 가져오기에서 “타임라인.xml”을 고릅니다.
다빈치 리졸브: 파일 > 가져오기 > 타임라인에서 “타임라인.xml”을 고릅니다.
열면 완성본과 같은 모습으로 놓여 있습니다. 폴더를 옮긴 뒤 파일을 찾지 못한다고 나오면 옮긴 폴더를 골라 주세요.

타임라인
${tracks.join("\n")}
${below.length?`원본 화면으로 다시 편집하려면 V${below.length+1}을 끄세요. 확대와 색은 원본 클립에 들어 있지 않습니다. 이름에 속도가 적힌 클립은 보통 빠르기로 놓여 있으니 그 속도로 바꿔 쓰세요.`:"이 영상에는 방송 화면이 그대로 나오는 곳이 없습니다."}

들어 있는 것
${files.join("\n")}
`;
}

async function take({film,code,finished,source,materials,projects,parent,signal,report}){
  const work=path.join(parent,"."+randomUUID()+".tmp"),raw=path.join(work,"raw"),stage=new Stage(projects,{materials,signal});
  const root=path.join(work,"out"),name=plain(film.title)||"영상",made=(...parts)=>path.join(root,...parts);
  await fs.promises.mkdir(raw,{recursive:true});
  await fs.promises.mkdir(root);
  try{
    await stage.start();
    const {duration}=await stage.open(source);
    const parts=await stage.collect(raw,"split",{code},value=>report(value*.9));
    // Silence asked for before the start or after the end is not in the recording.
    parts.heard=parts.heard.flatMap(({at,from,length,rate})=>{
      const late=Math.max(0,-from)/rate,long=Math.min(length,(duration-from)/rate)-late;
      return long>.02?[{at:at+late,from:from+late*rate,length:long,rate}]:[];
    });
    const {fps,width,height,cues}=parts,frames=parts.shots.length,shots=runs(parts.shots,fps);
    const spans=[...shots.map(s=>[s.low,s.high]),...parts.heard.map(h=>[h.from,h.from+h.length*h.rate])];
    const cuts=stretches(spans,duration,{handle:limits.handle,longest:limits.stretch});
    const clips=[];
    for(const [i,[from,to]] of cuts.entries()){
      const info=await stage.collect(raw,"cut",{name:"clip-"+(i+1)+".mp4",from,to});
      clips.push({...info,raw:"clip-"+(i+1)+".mp4"});
      report(.9+.1*(i+1)/cuts.length);
    }
    const put=async(from,...to)=>{
      await fs.promises.mkdir(path.dirname(made(...to)),{recursive:true});
      await move(path.join(raw,from),made(...to));
    };
    const holding=(from,to)=>clips.find(c=>c.from<=from+.02&&c.to>=to-.05);
    clips.sort((a,b)=>a.from-b.from);
    for(const [i,clip] of clips.entries()){
      clip.name=number(i+1)+" 원본 "+clock(clip.from,".").slice(0,8).replace(/:/g,"-")+".mp4";
      await put(clip.raw,"원본 클립",clip.name);
      clip.media={name:clip.name,path:["원본 클립",clip.name],duration:clip.to-clip.from,fps:clip.rate,width:clip.width,height:clip.height,sound:clip.sound};
    }
    for(const [i,cue] of cues.entries()){
      cue.name0=[number(i+1),plain(cue.texts.join(" "),30)].filter(Boolean).join(" ");
      for(const type of [".mov",".png"])await put(cue.name+type,"글자",cue.name0+type);
    }
    for(const kind of [...parts.sounds,...(fs.existsSync(path.join(raw,"sound-all.wav"))?["all"]:[])])await put("sound-"+kind+".wav","소리",sounds[kind]+".wav");
    const lettered=cues.length>0;
    if(lettered)await put("clean.mp4","글자 없는 영상.mp4");
    await fs.promises.copyFile(finished,made("완성본.mp4"),fs.constants.COPYFILE_EXCL);
    const fonts=materials.fonts().filter(f=>code.includes(f.family));
    if(fonts.length){
      await fs.promises.mkdir(made("서체"));
      for(const font of fonts)await fs.promises.copyFile(materials.file(font.name),made("서체",font.name));
      await fs.promises.copyFile(licences,made("서체","서체 사용 조건.txt")).catch(()=>{});
    }
    if(cues.some(c=>c.texts.length))await fs.promises.writeFile(made("자막.srt"),"\ufeff"+srt(cues,fps));
    const words=(from,to)=>cues.filter(c=>c.from<to&&c.to>from).map(c=>c.texts.join(" ")).filter(Boolean).join(" / ");
    const where=(from,to)=>{const clip=holding(from,to);return clip?[clip.name,clock(from-clip.from,".")]:["너무 길어 자르지 않음",""];};
    await fs.promises.writeFile(made("장면표.csv"),csv([["구분","영상 시작","영상 끝","원본 시작","원본 끝","속도","원본 클립","클립 안에서 시작","화면 글자"],
      ...shots.map(s=>["화면",clock(s.from/fps,"."),clock(s.to/fps,"."),clock(s.start,"."),clock(s.speed<0?s.low:s.end,"."),pace(s)||"100%",...where(s.low,s.high),words(s.from,s.to)]),
      ...parts.heard.sort((a,b)=>a.at-b.at).map(h=>["소리",clock(h.at,"."),clock(h.at+h.length,"."),clock(h.from,"."),clock(h.from+h.length*h.rate,"."),Math.round(h.rate*100)+"%",...where(h.from,h.from+h.length*h.rate),""])]));

    // The project opens looking like the film: recording below, the picture
    // without lettering over it, captions on top, each kind of sound on its own.
    const media=(list,extra)=>({name:list.at(-1),path:list,duration:frames/fps,fps,...extra});
    const picture=media([lettered?"글자 없는 영상.mp4":"완성본.mp4"],{width,height,sound:true});
    const below=stack(shots.flatMap(s=>{
      const clip=holding(s.low,s.high),seconds=Math.min((s.to-s.from)/fps,s.speed>0&&s.steady?s.high-s.low:Infinity),note=pace(s);
      if(!clip||s.to-s.from<2)return [];
      return [{media:clip.media,start:s.from,end:Math.min(s.to,s.from+Math.max(1,Math.round(Math.min(seconds,clip.to-s.low)*fps))),in:s.low-clip.from,name:clip.name+(note?" ("+note+")":"")}];
    }),limits.tracks);
    const marks=[...new Set([0,frames,...(below[0]||[]).map(r=>r.start)])].sort((a,b)=>a-b).filter((n,i,all)=>!i||n===frames||n-all[i-1]>2&&frames-n>2);
    const spoken=stack(parts.heard.flatMap(h=>{
      const clip=holding(h.from,h.from+h.length*h.rate),start=Math.round(h.at*fps),end=Math.min(frames,Math.round((h.at+h.length)*fps));
      return clip&&end>start?[{media:clip.media,start,end,in:h.from-clip.from,off:true,name:clip.name+(Math.abs(h.rate-1)>.01?" (속도 "+Math.round(h.rate*100)+"%)":"")}]:[];
    }),limits.tracks);
    const plan={name,fps,width,height,frames,
      video:[...below,marks.slice(0,-1).map((start,i)=>({media:picture,start,end:marks[i+1],in:start/fps})),
        ...(lettered?[cues.map(c=>({media:media(["글자",c.name0+".mov"],{width,height,duration:(c.to-c.from)/fps,clear:true}),start:c.from,end:c.to,in:0,name:c.name0}))]:[])],
      audio:[...parts.sounds.map(kind=>[{media:media(["소리",sounds[kind]+".wav"],{sound:true,depth:24}),start:0,end:frames,in:0}]),...spoken]};
    await fs.promises.writeFile(made("먼저 읽어 주세요.txt"),"\ufeff"+guide({film,lettered,clips,below,parts,fonts,cues,spoken}).replace(/\n/g,"\r\n"));
    signal?.throwIfAborted();
    // The first free name; an earlier folder is never touched. The project has
    // to point at the files where they will be, so the name is chosen first.
    let folder;
    for(let n=1;!folder||fs.existsSync(folder);n++)folder=path.join(parent,name+" 편집 재료"+(n>1?" "+n:""));
    for(const media of new Set([...plan.video,...plan.audio].flat().map(row=>row.media)))media.path=path.join(folder,...media.path);
    await fs.promises.writeFile(made("타임라인.xml"),project(plan),{flag:"wx"});
    await move(root,folder);
    return {folder,clips:clips.length,cues:cues.length};
  }finally{
    stage.close();
    await fs.promises.rm(work,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
  }
}
// Passing trouble, such as a PC short of memory, is worth a second try. A full
// disk or a folder that may not be written to is not.
async function pack({rest=20000,...job}){
  try{return await take(job);}
  catch(error){
    job.signal?.throwIfAborted();
    if(/\bE[A-Z]{4,}\b/.test(error.message))throw error;
    await wait(rest,undefined,{signal:job.signal});
    return take(job);
  }
}
module.exports={pack};
