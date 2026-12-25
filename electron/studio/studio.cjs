"use strict";

// From one recording to finished films: take it all in, find out how such videos
// are edited now, offer different works, make the chosen ones, show each to
// someone who knows nothing, make it better.
const fs=require("node:fs");
const path=require("node:path");
const {Table}=require("./table.cjs");
const {converse}=require("./converse.cjs");
const {limits}=require("./limits.cjs");
const {told}=require("./doing.cjs");
const editor=require("./editor.cjs");
const judge=require("./judge.cjs");
const trends=require("./trends.cjs");

class Studio{
  // `talk(role,system)` opens a conversation; `parts` are the local tools.
  // `keep` reads and writes what was learned about the recording.
  constructor({file,directory,talk,parts,signal,report,record,keep,rest=20000}){
    Object.assign(this,{file,directory,talk,parts,signal,rest,report:report||(()=>{}),record,keep,spoken:{words:[],heard:[]}});
    fs.mkdirSync(directory,{recursive:true});
  }
  table(file){return new Table({...this.parts,signal:this.signal,file,...(file===this.file?{spoken:this.spoken}:{language:this.spoken.language})});}
  async survey(){
    if(this.seen)return this.seen;
    // Another film from the same recording should not start by reading it again.
    const kept=await this.keep?.read().catch(()=>{});
    if(kept){this.report({did:"전에 훑어본 방송 장면을 그대로 씀"});return this.seen=kept;}
    const table=this.table(this.file);
    try{
      await table.source();
      const {duration}=table.info,every=Math.min(limits.still,Math.max(1,duration/300));
      this.seen=await table.survey({every,columns:6,cells:42,step:5,hop:10,
        progress:p=>this.report({stage:"survey",progress:p})});
      // Read again next time if something could not be made out.
      if(!this.seen.unnamed)await this.keep?.write(this.seen);
      this.report({did:"방송 전체를 훑어봄"+(this.seen.unnamed?" (이 PC에서는 소리 종류를 구분할 수 없음)":"")});
      return this.seen;
    }finally{table.close();}
  }
  // A film to edit like, watched the way a viewer would and only once. It may
  // speak another language than the recording.
  model(reference){return new Table({...this.parts,signal:this.signal,file:reference.file});}
  like(reference,report){
    const seen=this.models??=new Map();
    if(!seen.has(reference.id))seen.set(reference.id,this.regard(reference,report).catch(error=>{seen.delete(reference.id);throw error;}));
    return seen.get(reference.id);
  }
  async regard(reference,report){
    const kept=await reference.keep.read().catch(()=>{});
    // Watched again if something could not be made out and the file is still there.
    if(kept&&(!kept.partial||!await reference.same()))return kept;
    if(!await reference.same())throw Error("참고 영상을 찾을 수 없거나 바뀌었습니다. 다시 골라 주세요.");
    report({stage:"reference",progress:0});
    const table=this.model(reference);
    try{
      await table.source();
      if(table.info.duration>limits.reference)throw Error("참고 영상은 "+limits.reference/60+"분 이내로 골라 주세요.");
      const {text,images,survey}=await judge.watch(table,progress=>report({stage:"reference",progress})),seen={text,images,partial:!!(survey.unnamed||survey.deaf)};
      await reference.keep.write(seen);
      report({did:"참고 영상을 처음부터 끝까지 봄"});
      return seen;
    }finally{table.close();}
  }
  async begin(name,reference,report=value=>this.report(value)){
    const survey=await this.survey(),like=reference&&await this.like(reference,report),talk=await this.talk("editor",editor.system(this.parts.materials.fonts()));
    const message={text:editor.overview(survey),images:survey.images};
    try{
      await converse(talk,message,{signal:this.signal,onTurn:this.record?.(name)});
      if(like)await converse(talk,{text:editor.reference(like.text),images:like.images},{signal:this.signal,onTurn:this.record?.(name)});
    }catch(error){talk.close();throw error;}
    return talk;
  }
  // Offers to choose from. `trends` may be used, or must be when the user
  // `chose` them; `search` looks for newer ones first and `learn` keeps those.
  async propose({count=limits.choices,seconds=limits.seconds,brief="",earlier=[],trends:kept=[],chose=false,search=false,learn,reference}={}){
    await this.survey();
    const {signal}=this,table=this.table(this.file),talk=await this.begin("concepts",reference),model=reference&&this.model(reference),onTurn=this.record?.("concepts");
    table.quota=limits.listen;
    try{
      const found=search?await this.research(talk,kept):[],given=found.length?await learn(found):kept;
      this.report({stage:"concepts"});
      const stage=await table.source(),{duration}=table.info;
      const concepts=await converse(talk,{text:editor.wish({count,seconds,brief,trends:given,chose,search,earlier})},{until:"concept",answer:this.watched(table,model),signal,onTurn,
        accept:rows=>editor.offers(rows,{count,seconds,duration,trends:given,chose})});
      for(const concept of concepts){
        const [strip]=[await stage.ask("look",{of:"source",times:concept.at,columns:3,width:400,clock:true})].flat();
        concept.strip=Buffer.from(strip).toString("base64");
      }
      return {found,concepts};
    }finally{talk.close();table.close();model?.close();}
  }
  // The tools, telling whoever waits what was just looked at.
  watched(table,model,report=value=>this.report(value)){
    return async calls=>{
      const other=model?calls.filter(c=>c.of==="reference"):[],did=told(calls);
      const got=await table.answer(calls.filter(c=>!other.includes(c)));
      if(other.length){
        // Its own numbering would clash with the pictures already in this reply.
        const before=got.images.length,more=await model.answer(other.map(c=>({...c,of:"source"})));
        got.images=[...got.images,...more.images];got.failed||=more.failed;
        got.text=[got.text,"참고 영상:\n"+more.text.replace(/\[그림 (\d+)\]/g,(_,n)=>"[그림 "+(+n+before)+"]")].filter(Boolean).join("\n\n");
      }
      if(did)report({did});
      return got;
    };
  }
  // Looks up how videos are edited, knowing nothing of any recording but `about`.
  async study(about,known=[]){
    const {signal}=this,scout=await this.talk("scout",trends.system(new Date().toISOString().slice(0,10)),{web:true});
    try{
      if(!scout.web)throw Error("이 연결에서는 웹을 검색할 수 없습니다.");
      scout.onSearch=query=>this.report({did:"“"+query.slice(0,120)+"” 검색"});
      return await converse(scout,{text:trends.ask(about,known)},{until:"trend",answer:()=>({text:"",images:[]}),signal,turns:6,
        onTurn:this.record?.("trends"),accept:rows=>trends.read(rows,scout.seen,signal,known)});
    }finally{scout.close();}
  }
  // Someone else searches, told only what kind of recording this is. Without the
  // web the offers still come, and say so instead of passing old habits off as new.
  async research(editorTalk,known){
    this.report({stage:"trends"});
    const {signal}=this;
    try{
      const about=await converse(editorTalk,{text:trends.kind},{until:"kind",answer:()=>({text:"지금은 도구를 쓰지 말고 <kind>만 써 주세요.",images:[]}),signal,
        onTurn:this.record?.("concepts"),accept:c=>c.at(-1).body||Promise.reject(Error("어떤 방송인지 써 주세요."))});
      const found=await this.study("이런 방송을 편집하려고 합니다.\n"+about,known);
      this.report({did:"트렌드 "+found.length+"개를 찾음"});
      return found;
    }catch(error){
      signal?.throwIfAborted();
      if(editorTalk.dead)throw error;
      this.report({did:"새 트렌드를 찾지 못함"});
      return [];
    }
  }
  // Looking at a film may fail for a passing reason, such as a PC short of memory.
  async twice(work){
    try{return await work();}
    catch{
      this.signal?.throwIfAborted();
      await new Promise(done=>setTimeout(done,this.rest));
      this.signal?.throwIfAborted();
      return work();
    }
  }
  // With `code` and `wish` an earlier film is changed the way its owner asked.
  // Every version is handed to `finished` before anything else can go wrong.
  async make(concept,{name="film",rounds,code="",wish="",finished,reference}={}){
    const report=value=>this.report({film:name,...value});
    report({stage:"make",round:1});
    const table=this.table(this.file),talk=await this.begin(name,reference,report),model=reference&&this.model(reference);
    const versions=[];
    rounds??=talk.slow?limits.patience:limits.rounds;
    table.code=code;
    try{
      let message={text:code?editor.change(concept,wish):editor.make(concept)};
      for(let round=0;;round++){
        const file=path.join(this.directory,name+"-"+(round+1)+".mp4");
        try{
          const said=await converse(talk,message,{until:"done",answer:this.watched(table,model,report),signal:this.signal,onTurn:turn=>{
            report({stage:round?"revise":"make",round:round+1,turn:turn.turn});
            this.record?.(name)(turn);
          },accept:async calls=>{
            await table.build();
            report({stage:"render",round:round+1,progress:0});
            const stage=await table.stage("film");
            await fs.promises.rm(file,{force:true});
            await stage.render(file,progress=>report({stage:"render",round:round+1,progress}));
            return calls.at(-1).body;
          }});
          const version={file,code:table.code,said,...table.film};
          versions.push(version);
          await finished?.(version,versions);
          // The comparison below settles which version stays; nobody waits for notes no one will use.
          if(talk.slow&&round&&round>=rounds)break;
          report({stage:"watch",round:round+1,progress:0,version});
          version.verdict=await this.twice(()=>this.judge(file,name+"-judge-"+(round+1),progress=>report({stage:"watch",round:round+1,progress})));
          report({stage:"version",round:round+1});
          if(round>=rounds)break;
          message={text:editor.again(judge.notes(version.verdict),!!reference)};
        }catch(error){
          // Whatever fails later must not discard an already finished film.
          if(this.signal?.aborted||!versions.length)throw error;
          break;
        }
      }
    }finally{talk.close();table.close();model?.close();}
    return {concept,versions,best:await this.best(versions,name)};
  }
  // A later version is not automatically a better one.
  async best(versions,name){
    let kept=0;
    for(let i=1;i<versions.length;i++){
      this.report({film:name,stage:"compare"});
      const flip=i%2===1,rows=flip?[versions[i],versions[kept]]:[versions[kept],versions[i]];
      // Nobody could compare them: the newer one at least answers the notes.
      const {better}=await this.twice(()=>this.compare(rows[0].file,rows[1].file,name+"-compare-"+i)).catch(()=>{this.signal?.throwIfAborted();return {better:"same"};});
      if(better==="A"&&flip||better==="B"&&!flip||better==="same")kept=i;
    }
    return kept;
  }
  async judge(file,name="judge",progress){
    const table=this.table(file),talk=await this.talk("judge",judge.system),onTurn=this.record?.(name);
    try{
      const seen=await judge.watch(table,progress),answer=calls=>table.answer(calls.map(c=>({...c,of:"source"}))),{signal}=this;
      // The first impression is written before anyone asks for a craft review.
      await converse(talk,{text:seen.text+"\n\n"+judge.first+"\n\n답은 <done>답</done>으로 감싸 주세요.",images:seen.images},{until:"done",answer,signal,onTurn,accept:c=>c.at(-1).body});
      return await converse(talk,{text:judge.second},{until:"verdict",answer,signal,onTurn,accept:c=>judge.readVerdict(c.at(-1).body)});
    }finally{talk.close();table.close();}
  }
  async compare(a,b,name="compare"){
    const tables={A:this.table(a),B:this.table(b)},talk=await this.talk("judge",judge.system+"\n\n"+judge.pair),onTurn=this.record?.(name),{signal}=this;
    try{
      for(const key of ["A","B"]){
        const seen=await judge.watch(tables[key]);
        await converse(talk,{text:"영상 "+key+"\n"+seen.text+"\n\n다 봤으면 \"봤습니다\"라고만 답하세요.",images:seen.images},{signal,onTurn});
      }
      const answer=async calls=>{
        const text=[],images=[];
        for(const call of calls){
          const table=tables[call.film];
          if(!table){text.push("film=\"A\" 또는 film=\"B\"를 함께 써 주세요.");continue;}
          const got=await table.answer([{...call,of:"source"}]);
          images.push(...got.images);text.push("영상 "+call.film+", 그림 "+images.length+"번까지: "+got.text);
        }
        return {text:text.join("\n\n"),images};
      };
      return await converse(talk,{text:judge.choose},{until:"choice",answer,signal,onTurn,accept:c=>{
        const body=c.at(-1).body,value=JSON.parse(body.slice(body.indexOf("{"),body.lastIndexOf("}")+1));
        if(!["A","B","same"].includes(value.better))throw Error("better는 A, B, same 중 하나입니다.");
        return value;
      }});
    }finally{talk.close();tables.A.close();tables.B.close();}
  }
}
module.exports={Studio};
