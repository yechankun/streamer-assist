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
// Words close together read as one line of speech.
function sentences(words){
  const lines=[];
  for(const w of words){
    const line=lines.at(-1);
    if(line&&w.at-line.to<.9&&line.text.length<70&&!/[.!?]$/.test(line.text)){line.text+=" "+w.text;line.to=w.last;}
    else lines.push({from:w.at,to:w.last,text:w.text});
  }
  return lines;
}

class Table{
  // `bench` may still be getting ready. `spoken` holds the words heard in this
  // file so far; tables on the same recording share it.
  constructor({projects,materials,sounds,bench,signal,file,spoken,language}){
    Object.assign(this,{projects,materials,sounds,bench,signal,file,code:"",quota:Infinity,spoken:spoken||{words:[],heard:[],language}});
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
    const bench=await this.bench;
    if(!bench)return [];
    const words=await bench.words(pcm,{...(this.spoken.language?{language:this.spoken.language}:{}),...options});
    return words.map(w=>({...w,at:w.at+from,last:w.last+from}));
  }
  // A PC may lack what the classifier needs to start. The film is then made from
  // what can be seen and measured, and whoever edits is told what is missing.
  async named(pcm,from,options){
    if(this.unnamed)return [];
    try{return await this.sounds.read(pcm,from,options);}
    catch{this.signal?.throwIfAborted();this.unnamed=true;return [];}
  }
  // Writes down one stretch of the source. Blocks begin and end a second outside
  // it, so no word is cut in half, and the language is settled once it is clear.
  async listen(from,to,options){
    const stage=await this.source(),{duration}=this.info,{spoken}=this,words=[];
    for(let at=from;at<to;at+=120){
      const end=Math.min(to,at+120),a=Math.max(0,at-1);
      const pcm=pcmBuffer(await stage.ask("pcm",{of:"source",from:a,to:Math.min(duration,end+1)}));
      words.push(...(await this.words(pcm,a,options)).filter(w=>w.at>=at&&w.at<end));
    }
    if(await this.bench)spoken.heard.push([from,to]);
    spoken.words=[...spoken.words.filter(w=>w.at<from||w.at>=to),...words].sort((a,b)=>a.at-b.at);
    if(!spoken.language&&spoken.words.length>=20&&spoken.words.filter(w=>/[가-힣]/.test(w.text)).length>spoken.words.length/2)spoken.language="ko";
    return words;
  }
  // Lines around the given moments, listening only where nobody has yet.
  async around(moments){
    if(!await this.bench)return [];
    await this.source();
    const {duration}=this.info,{spoken}=this,spans=[];
    const known=t=>spoken.heard.some(([a,b])=>a<=Math.max(0,t-1)&&b>=Math.min(duration,t+1));
    for(const t of moments.filter(t=>!known(t)).sort((a,b)=>a-b)){
      const from=Math.max(0,t-4),to=Math.min(duration,t+4),last=spans.at(-1);
      if(last&&from<=last[1])last[1]=to;else spans.push([from,to]);
    }
    for(const [from,to] of spans)await this.listen(from,to);
    return sentences(spoken.words);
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
    // Listening is slow, so there may be only so much of it.
    if(of==="source"&&(this.quota-=to-from)<0){
      this.quota+=to-from;
      throw Error("지금은 "+time(this.quota)+"초만 더 들을 수 있습니다. 나머지는 보고 들은 것으로 정하세요.");
    }
    const options=ask.hint?{hint:ask.hint}:{};
    const span={of,from,to},pcm=pcmBuffer(await stage.ask("pcm",span)),level=await stage.ask("levels",{...span,step:to-from>20?1:.5});
    const words=of==="source"?await this.listen(from,to,options):await this.words(pcm.slice(0),from,options);
    const rawSounds=await this.named(pcm,from,{length:4,hop:2});
    const found=spans(rawSounds,.2).map(s=>time(s.from)+"–"+time(s.to)+" "+s.name+(s.p>.6?"":"?"));
    const picture=await stage.ask("graph",{...span,marks:words.map(w=>({at:w.at,text:w.text,...(w.last>w.at?{to:w.last}:{})}))});
    return {images:[base64(picture)],text:of+" "+time(from)+"–"+time(to)+"초 소리. 받아쓴 단어(시작 시각, ?는 불확실): "+
      (words.map(w=>time(w.at)+" "+w.text+(w.sure<.45?"?":"")).join(" / ")||(await this.bench?"없음":"이 PC에서 받아쓸 수 없음"))+
      "\n크기 "+level.lufs+" LUFS, 최고 "+level.peakDb+" dB, "+level.step+"초마다 "+level.curve.join(" ")+
      "\n소리 종류: "+(found.join(", ")||(this.unnamed?"이 PC에서 알아낼 수 없음":"뚜렷한 것 없음"))};
  }
  build(){return this.building=(this.building||Promise.resolve()).catch(()=>{}).then(()=>this.load());}
  async load(){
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
    let lines=[];
    try{lines=await this.around(heard.flat());}
    catch(error){this.signal?.throwIfAborted();notes.push("대사가 잘리는지 확인하지 못했습니다: "+error.message);}
    for(const [from,to] of heard)for(const [edge,label] of [[from,"시작"],[to,"끝"]]){
      const line=lines.find(l=>l.from+.25<edge&&l.to-.25>edge);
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
  // Runs everything in one answer and gathers one reply in the order asked. The
  // recording may be looked at and listened to in several places at once; a film
  // draws one moment at a time, and changes to it are made in order.
  async answer(asks){
    const text=[],images=[],writes=ask=>ask.name==="film"||ask.name==="edit";
    let changed=false,failed=false,pictures=0;
    const wrong=(name,error)=>{this.signal?.throwIfAborted();failed=true;text.push((name?"<"+name+">":"film.js")+" 오류: "+error.message);};
    const test=async()=>{
      if(!changed)return;
      changed=false;
      try{text.push(await this.check());}catch(error){wrong("",error);}
    };
    for(let i=0;i<asks.length;){
      if(writes(asks[i])){
        try{await this.run(asks[i]);changed=true;}catch(error){wrong(asks[i].name,error);}
        i++;continue;
      }
      await test();
      const rows=[],got=[];
      while(i<asks.length&&!writes(asks[i]))rows.push(asks[i++]);
      let next=0;
      const hand=async()=>{
        for(let k;(k=next++)<rows.length;){
          const {name}=rows[k];
          try{
            if((name==="look"||name==="hear")&&++pictures>limits.pictures)throw Error("한 번에 받을 수 있는 그림을 넘었습니다. 다음 차례에 다시 요청하세요.");
            got[k]=await this.run(rows[k]);
          }catch(error){got[k]={error};}
        }
      };
      await Promise.all(Array.from({length:rows.some(r=>r.of==="film")?1:3},hand));
      got.forEach((one,k)=>{
        if(one.error)return wrong(rows[k].name,one.error);
        images.push(...one.images||[]);
        if(one.text)text.push((one.images?"[그림 "+images.length+"] ":"")+one.text);
      });
    }
    await test();
    return {text:text.join("\n\n"),images,failed};
  }
  // Everything there is to see and hear, coarse enough to take in at once. The
  // pictures and the sound are read side by side. Speech is written down only
  // when asked: a long broadcast is understood from its scenes first.
  async survey({every,columns,cells,step,progress,transcribe,length=10,hop=5}){
    const stage=await this.source(),{duration,width,height,sound}=this.info;
    const count=Math.max(1,Math.floor(duration/every)),times=Array.from({length:count},(_,i)=>(i+.5)*duration/count);
    const images=[],sheets=[],parts=[],block=60; // short enough for the page to decode it once for both answers
    for(let i=0;i<times.length;i+=cells)sheets.push(times.slice(i,i+cells));
    const blocks=sound?Math.ceil(duration/block-1/block):0,all=sheets.length+blocks;
    let done=0,next=0;
    const tick=()=>progress?.(++done/all);
    const look=async()=>{
      for(const some of sheets){
        images.push(base64(await stage.ask("look",{of:"source",times:some,columns})));
        tick();
      }
    };
    const listen=async()=>{
      for(let i;(i=next++)<blocks;){
        // Overlap keeps the sliding windows complete across blocks.
        const from=i*block,to=Math.min(duration,from+block),span={of:"source",from,to:Math.min(duration,to+length-hop)};
        const {curve}=await stage.ask("levels",{...span,step}),pcm=pcmBuffer(await stage.ask("pcm",span));
        parts[i]={curve:curve.slice(0,Math.ceil((to-from)/step)),windows:await this.named(pcm,from,{length,hop})};
        tick();
      }
    };
    const whole=sound&&duration<=1800?await stage.ask("levels",{of:"source",from:0,to:duration,step}):undefined;
    await Promise.all([look(),listen(),listen()]);
    const lines=transcribe&&sound?sentences(await this.listen(0,duration)):[];
    return {images,duration,width,height,sound,every:duration/count,cells,step,lines,deaf:transcribe&&!await this.bench,lufs:whole?.lufs,peakDb:whole?.peakDb,
      curve:whole?.curve||parts.flatMap(p=>p.curve),sounds:spans(parts.flatMap(p=>p.windows)),unnamed:!!this.unnamed};
  }
  close(){for(const stage of Object.values(this.stages))void stage.then(s=>s.close(),()=>{});}
}
module.exports={Table,sentences,parse,change,moments,time,unknownFonts};
