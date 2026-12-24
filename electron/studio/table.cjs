"use strict";

// The work table an AI sits at: it asks in plain tags, the app looks, listens,
// builds or changes the film and answers. Any model that writes text can use it.
const {Stage}=require("./stage.cjs");
const {spans}=require("./sounds.cjs");
const {limits}=require("./limits.cjs");

const base64=bytes=>Buffer.from(bytes).toString("base64");
const time=t=>String(+Number(t).toFixed(2));
const names=["look","hear","code","film","edit","done","kind","trend","concept","verdict","choice"];
const shape=RegExp("<("+names.join("|")+")(\\s[^<>]*?)?(?:/>|>([\\s\\S]*?)</\\1>)","g");

function parse(answer){
  return [...answer.matchAll(shape)].map(([,name,attributes="",body])=>({name,body:body?.trim(),
    ...Object.fromEntries([...attributes.matchAll(/([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)].map(([,key,a,b,c])=>[key,a??b??c]))}));
}
const pcmBuffer=raw=>raw instanceof ArrayBuffer?raw:ArrayBuffer.isView(raw)?raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength):raw;
const genericFonts=new Set(["sans-serif","serif","monospace","cursive","fantasy","system-ui","ui-sans-serif","ui-serif","ui-monospace","emoji","math","fangsong"]);
function unknownFonts(code,available){
  if(!available?.length)return [];
  const known=new Set(available.map(f=>f.family.toLowerCase()));
  const missed=new Set();
  for(const match of code.matchAll(/\.font\s*=\s*(?:"([^"\n;]+)"|'([^'\n;]+)'|`([^`\n;]+)`)/g)){
    const expr=match[1]??match[2]??match[3];
    const tail=expr.replace(/^[\s\S]*?\d+(?:\.\d+)?(?:px|pt|em|rem|%)(?:\/[\d.a-z%]+)?\s+/i,"");
    for(const raw of tail.split(",")){
      const name=raw.replace(/^\s*['"]?|['"]?\s*$/g,"").trim();
      if(!name||/[${}]/.test(name)||genericFonts.has(name.toLowerCase()))continue;
      if(!known.has(name.toLowerCase()))missed.add(name);
    }
  }
  return [...missed];
}
const unfenced=code=>code.replace(/^```\w*\r?\n/,"").replace(/\r?\n```$/,"")+"\n";
// Replaces one exact passage; ambiguity is an error the author has to resolve.
function change(code,body){
  const pairs=[...body.matchAll(/<find>\r?\n?([\s\S]*?)\r?\n?<\/find>\s*<with>\r?\n?([\s\S]*?)\r?\n?<\/with>/g)];
  if(!pairs.length)throw Error("<edit> 안에 <find>…</find><with>…</with>가 필요합니다.");
  for(const [,find,put] of pairs){
    const count=find?code.split(find).length-1:0;
    if(count!==1)throw Error((count?"같은 부분이 "+count+"곳에 있어 어디를 바꿀지 알 수 없습니다":"찾는 부분이 film.js에 없습니다")+": "+find.slice(0,160));
    code=code.replace(find,()=>put);
  }
  return code;
}
function moments(ask,duration){
  if(ask.at)return ask.at.split(/[,\s]+/).filter(Boolean).map(Number);
  const from=Math.max(0,+(ask.from||0)),to=Math.min(duration,+(ask.to||duration));
  const count=Math.round(Math.max(1,Math.min(limits.frames,ask.every?(to-from)/+ask.every+1:+(ask.count||16))));
  return Array.from({length:count},(_,i)=>count===1?from:from+(to-from)*i/(count-1));
}
const mostly=lines=>lines.filter(l=>/[가-힣]/.test(l.text)).length>lines.length/2;

class Table{
  constructor({projects,materials,sounds,bench,signal,file,lines,language}){
    Object.assign(this,{projects,materials,sounds,bench,signal,file,lines:lines||[],code:""});
    this.language=language||(this.lines.length&&mostly(this.lines)?"ko":"auto");
    this.stages={};
  }
  // Reading the source and running generated code never share a window.
  async stage(of){
    const old=this.stages[of];
    if(old&&!(await old).closed)return old;
    return this.stages[of]=(async()=>{
      const stage=await new Stage(this.projects,{materials:this.materials,signal:this.signal,quiet:of==="film"?90000:240000}).start();
      this.info=await stage.open(this.file);
      return stage;
    })().catch(error=>{delete this.stages[of];throw error;});
  }
  async source(){return this.stage("source");}
  async words(pcm,from,options){
    if(!this.bench)return [];
    const words=await this.bench.words(pcm,{language:this.language,...options});
    return words.map(w=>({...w,at:w.at+from,last:w.last+from}));
  }
  async look(ask){
    const of=ask.of==="film"?"film":"source",stage=await this.stage(of);
    if(of==="film")await this.build();
    const times=moments(ask,of==="film"?this.film.duration:this.info.duration);
    if(!times.length||times.some(t=>!Number.isFinite(t))||times.length>limits.frames)throw Error("볼 시각을 확인하세요. 한 번에 "+limits.frames+"장까지 볼 수 있습니다.");
    const box=ask.box&&ask.box.split(/[,\s]+/).map(Number);
    if(box&&(box.length!==4||box.some(n=>!(n>=0&&n<=1))||!box[2]||!box[3]))throw Error("box는 0–1 사이의 x,y,너비,높이입니다.");
    const image=await stage.ask("look",{of,times,...(box?{box}:{}),...(+ask.columns?{columns:Math.min(10,Math.round(+ask.columns))}:{})});
    return {text:of+" "+(times.length>1?time(times[0])+"–"+time(times.at(-1))+"초, "+times.length+"장":time(times[0])+"초")+(box?", 확대 "+box:""),images:[base64(image)]};
  }
  async hear(ask){
    const of=ask.of==="film"?"film":"source",stage=await this.stage(of);
    if(of==="film")await this.build();
    const end=of==="film"?this.film.duration:this.info.duration,from=Math.max(0,+(ask.from||0)),to=Math.min(end,+(ask.to||from+15));
    if(!(to-from>=.3&&to-from<=60))throw Error("hear는 한 번에 0.3–60초를 들을 수 있습니다.");
    const span={of,from,to},pcm=pcmBuffer(await stage.ask("pcm",span)),level=await stage.ask("levels",{...span,step:to-from>20?1:.5});
    const words=await this.words(pcm.slice(0),from,ask.hint?{hint:ask.hint}:{});
    const rawSounds=await this.sounds.read(pcm,from,{length:4,hop:2});
    const found=spans(rawSounds,.2).map(s=>time(s.from)+"–"+time(s.to)+" "+s.name+(s.p>.6?"":"?"));
    const picture=await stage.ask("graph",{...span,marks:words.map(w=>({at:w.at,text:w.text,...(w.last>w.at?{to:w.last}:{})}))});
    return {images:[base64(picture)],text:of+" "+time(from)+"–"+time(to)+"초 소리. 받아쓴 단어(시작 시각, ?는 불확실): "+
      (words.map(w=>time(w.at)+" "+w.text+(w.sure<.45?"?":"")).join(" / ")||(this.bench?"없음":"이 PC에서 받아쓸 수 없음"))+
      "\n크기 "+level.lufs+" LUFS, 최고 "+level.peakDb+" dB, "+level.step+"초마다 "+level.curve.join(" ")+
      "\n소리 종류: "+(found.join(", ")||"뚜렷한 것 없음")};
  }
  async build(){
    const stage=await this.stage("film");
    if(!this.code)throw Error("film.js가 아직 없습니다.");
    if(this.built!==this.code||this.on!==stage){
      this.film=undefined;this.built=undefined;
      this.film=await stage.ask("film",{code:this.code});
      this.built=this.code;this.on=stage;
    }
    return this.film;
  }
  // Loads the code, tries moments across it and checks where speech is cut into.
  async check(){
    const film=await this.build(),stage=await this.stage("film");
    const tries=Array.from({length:12},(_,i)=>film.duration*(i+.5)/12);
    const probe=await stage.ask("probe",{times:tries});
    const notes=[],heard=await stage.ask("heard"),level=await stage.ask("levels",{of:"film",from:0,to:film.duration,step:1});
    if(probe&&probe.total>0&&probe.blank===probe.total)
      notes.push("샘플 "+probe.total+"장이 모두 검은 화면입니다. frame()에서 그리는 좌표와 불투명도를 확인하세요.");
    if(/\bsound\s*(?:\(|:)/.test(this.code)&&level.lufs<=-70)
      notes.push("sound()가 있지만 전체 소리가 거의 무음입니다 ("+level.lufs+" LUFS). audio.destination 연결과 게인을 확인하세요.");
    if(level.clipped>50)
      notes.push("소리가 찢어지는 구간이 있습니다 ("+level.clipped+"표본 클리핑).");
    const jumps=[];
    for(let i=1;i<level.curve.length;i++){
      const a=level.curve[i-1],b=level.curve[i];
      if(a>-55&&b>-55&&Math.abs(b-a)>=15)jumps.push(i+"초("+a+"→"+b+")");
    }
    if(jumps.length)notes.push("소리 크기가 급격히 뛰는 지점이 있습니다: "+jumps.slice(0,8).join(", "));
    const missed=unknownFonts(this.code,this.materials?.fonts?.());
    if(missed.length)notes.push("준비되지 않은 서체 이름이 쓰였습니다 (기본 글꼴로 대체될 수 있음): "+missed.join(", "));
    for(const [from,to] of heard)for(const [edge,label] of [[from,"시작"],[to,"끝"]]){
      const line=this.lines.find(l=>l.from+.25<edge&&l.to-.25>edge);
      if(line)notes.push("소리 "+time(from)+"–"+time(to)+"의 "+label+"이 대사 한가운데입니다: "+time(line.from)+"–"+time(line.to)+" “"+line.text.slice(0,60)+"”");
    }
    return "film.js가 열립니다: "+film.width+"×"+film.height+", "+film.fps+"fps, "+time(film.duration)+"초. 1초마다 소리 크기(LUFS): "+level.curve.join(" ")+
      (notes.length?"\n확인할 곳 (의도했다면 그대로 두세요):\n- "+notes.join("\n- "):"");
  }
  async run(ask){
    if(ask.name==="look")return this.look(ask);
    if(ask.name==="hear")return this.hear(ask);
    if(ask.name==="code")return {text:this.code.split("\n").map((l,i)=>i+1+"\t"+l).join("\n")||"film.js가 아직 없습니다."};
    if(ask.name==="film"){if(!ask.body)throw Error("<film> 안에 film.js 전체를 써 주세요.");this.code=unfenced(ask.body);}
    if(ask.name==="edit")this.code=change(this.code,ask.body||"");
    return {text:""};
  }
  // Runs everything in one answer in order and gathers one reply.
  async answer(asks){
    const text=[],images=[];
    let changed=false,failed=false;
    const test=async()=>{
      if(!changed)return;
      changed=false;
      try{text.push(await this.check());}catch(error){this.signal?.throwIfAborted();failed=true;text.push("film.js 오류: "+error.message);}
    };
    for(const ask of asks){
      const writing=ask.name==="film"||ask.name==="edit";
      if(!writing)await test();
      try{
        if(images.length>=limits.pictures&&(ask.name==="look"||ask.name==="hear"))throw Error("한 번에 받을 수 있는 그림을 넘었습니다. 다음 차례에 다시 요청하세요.");
        const got=await this.run(ask);
        for(const image of got.images||[])images.push(image);
        if(got.text)text.push((got.images?"[그림 "+images.length+"] ":"")+got.text);
        changed||=writing;
      }catch(error){
        this.signal?.throwIfAborted();
        failed=true;text.push("<"+ask.name+"> 오류: "+error.message);
      }
    }
    await test();
    return {text:text.join("\n\n"),images,failed};
  }
  // Everything there is to see and hear, coarse enough to take in at once.
  async survey({every,columns,cells,step,progress,transcribe,soundWindow}){
    const stage=await this.source(),{duration,width,height,sound}=this.info;
    const count=Math.max(1,Math.floor(duration/every)),times=Array.from({length:count},(_,i)=>(i+.5)*duration/count);
    const images=[],curve=[],windows=[];
    const sheets=[];
    for(let i=0;i<times.length;i+=cells)sheets.push(times.slice(i,i+cells));
    const block=120,blocks=sound?Math.ceil(duration/block):0,all=sheets.length+blocks*(transcribe&&this.bench?2:1);
    let done=0;
    for(const some of sheets){
      images.push(base64(await stage.ask("look",{of:"source",times:some,columns})));
      progress?.(++done/all);
    }
    let whole;
    if(sound)whole=duration<=1800?await stage.ask("levels",{of:"source",from:0,to:duration,step}):undefined;
    const lines=transcribe?[]:this.lines;
    const overlap=soundWindow?.hop||5;
    for(let from=0;from<(sound?duration:0);from+=block){
      const to=Math.min(duration,from+block);
      if(to-from<1)break;
      if(!whole)curve.push(...(await stage.ask("levels",{of:"source",from,to,step})).curve);
      // Extra overlap keeps the sliding windows complete across blocks.
      windows.push(...(await this.sounds.read(pcmBuffer(await stage.ask("pcm",{of:"source",from,to:Math.min(duration,to+overlap)})),from,soundWindow)));
      progress?.(++done/all);
      if(transcribe&&this.bench){
        const a=Math.max(0,from-1),words=(await this.words(pcmBuffer(await stage.ask("pcm",{of:"source",from:a,to:Math.min(duration,to+1)})),a)).filter(w=>w.at>=from&&w.at<to);
        for(const w of words){
          const line=lines.at(-1);
          if(line&&w.at-line.to<.9&&line.text.length<70&&!/[.!?]$/.test(line.text)){line.text+=" "+w.text;line.to=w.last;}
          else lines.push({from:w.at,to:w.last,text:w.text});
        }
        progress?.(++done/all);
      }
    }
    if(transcribe)this.lines=lines;
    return {images,duration,width,height,sound,every:duration/count,cells,step,lines,deaf:transcribe&&!this.bench,lufs:whole?.lufs,peakDb:whole?.peakDb,curve:whole?.curve||curve,sounds:spans(windows)};
  }
  close(){for(const stage of Object.values(this.stages))void stage.then(s=>s.close(),()=>{});}
}
module.exports={Table,parse,change,moments,time,unknownFonts};
