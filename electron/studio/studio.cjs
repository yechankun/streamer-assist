"use strict";

// From one recording to finished films: take it all in, think of different
// works, make each one, show it to someone who knows nothing, make it better.
const fs=require("node:fs");
const path=require("node:path");
const {Table}=require("./table.cjs");
const {converse}=require("./converse.cjs");
const {limits}=require("./limits.cjs");
const editor=require("./editor.cjs");
const judge=require("./judge.cjs");

class Studio{
  // `talk(role,system)` opens a conversation; `parts` are the local tools.
  // `keep` reads and writes what was learned about the recording.
  constructor({file,lines,directory,talk,parts,signal,report,record,keep}){
    Object.assign(this,{file,lines,directory,talk,parts,signal,report:report||(()=>{}),record,keep});
    fs.mkdirSync(directory,{recursive:true});
  }
  table(file,lines){return new Table({...this.parts,signal:this.signal,file,lines,language:this.language});}
  async survey(){
    if(this.seen)return this.seen;
    const table=this.table(this.file,this.lines);
    this.language=table.language;
    // Another film from the same recording should not start by reading it again.
    const kept=await this.keep?.read().catch(()=>{});
    if(kept){
      table.close();
      this.lines=kept.lines;
      return this.seen=kept;
    }
    try{
      await table.source();
      const {duration}=table.info,every=Math.min(limits.still,Math.max(1,duration/300));
      this.seen=await table.survey({every,columns:6,cells:42,step:5,transcribe:!this.lines,
        progress:p=>this.report({stage:"survey",progress:p})});
      this.lines=this.seen.lines;
      await this.keep?.write(this.seen);
      return this.seen;
    }finally{table.close();}
  }
  async begin(name){
    const survey=await this.survey(),talk=await this.talk("editor",editor.system(this.parts.materials.fonts()));
    const message={text:editor.overview(survey),images:survey.images};
    await converse(talk,message,{signal:this.signal,onTurn:this.record?.(name)});
    return talk;
  }
  async concepts({count=limits.films,seconds=limits.seconds,brief=""}={}){
    const {lines}=await this.survey();
    this.report({stage:"concepts"});
    const table=this.table(this.file,lines),talk=await this.begin("concepts");
    try{
      return await converse(talk,{text:editor.wish({count,seconds,brief})},{until:"concept",answer:calls=>table.answer(calls),signal:this.signal,
        onTurn:this.record?.("concepts"),accept:rows=>{
          if(rows.length!==count||rows.some(r=>!r.title||!r.body))throw Error("<concept title=\"…\">를 정확히 "+count+"개 써 주세요.");
          return rows.map(r=>({title:r.title,text:r.body,seconds}));
        }});
    }finally{talk.close();table.close();}
  }
  // With `code` and `wish` an earlier film is changed the way its owner asked.
  async make(concept,{name="film",rounds=limits.rounds,code="",wish=""}={}){
    const report=value=>this.report({film:name,...value});
    report({stage:"make",round:1});
    const table=this.table(this.file,(await this.survey()).lines),talk=await this.begin(name);
    const versions=[];
    table.code=code;
    try{
      let message={text:code?editor.change(concept,wish):editor.make(concept)};
      for(let round=0;;round++){
        const file=path.join(this.directory,name+"-"+(round+1)+".mp4");
        try{
          const said=await converse(talk,message,{until:"done",answer:calls=>table.answer(calls),signal:this.signal,onTurn:turn=>{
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
          report({stage:"watch",round:round+1,progress:0});
          version.verdict=await this.judge(file,name+"-judge-"+(round+1),progress=>report({stage:"watch",round:round+1,progress}));
          versions.push(version);
          report({stage:"version",round:round+1,version});
          if(round>=rounds)break;
          message={text:editor.again(judge.notes(version.verdict))};
        }catch(error){
          // A failed later revision must not discard an already finished and judged film.
          if(this.signal?.aborted||!versions.length)throw error;
          break;
        }
      }
    }finally{talk.close();table.close();}
    return {concept,versions,best:await this.best(versions,name)};
  }
  // A later version is not automatically a better one.
  async best(versions,name){
    let kept=0;
    for(let i=1;i<versions.length;i++){
      this.report({film:name,stage:"compare"});
      const flip=i%2===1,rows=flip?[versions[i],versions[kept]]:[versions[kept],versions[i]];
      const {better}=await this.compare(rows[0].file,rows[1].file,name+"-compare-"+i);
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
