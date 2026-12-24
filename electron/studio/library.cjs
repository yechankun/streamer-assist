"use strict";

// Every editing trend found so far, shared by all recordings. A trend is one
// entry with a dated record for each time it was looked up, so one that faded
// and came back shows both.
const {randomUUID}=require("node:crypto");
const plain=title=>title.replace(/\s+/g," ").trim().toLowerCase();

class Library{
  // `sealed` reads and writes the encrypted file.
  constructor(sealed){this.sealed=sealed;this.turn=Promise.resolve();}
  // Most recently confirmed first.
  async read(){
    try{return (await this.sealed.read()).trends;}
    catch(error){
      if(error.code==="ENOENT")return [];
      throw Error("트렌드 보관함을 읽지 못했습니다. 저장된 파일은 그대로 있습니다.");
    }
  }
  // One change at a time, and never over a file that could not be read.
  change(edit){
    const next=this.turn.then(async()=>{
      const trends=edit(await this.read());
      await this.sealed.write({trends});
      return trends;
    });
    this.turn=next.catch(()=>{});
    return next;
  }
  learn(found,now=new Date()){
    return this.change(kept=>{
      for(const {title,again,...rest} of found){
        const record={at:now.toISOString(),...rest},old=kept.find(t=>t.id===again)||kept.find(t=>plain(t.title)===plain(title));
        if(old)old.seen.unshift(record);else kept.push({id:randomUUID(),title,seen:[record]});
      }
      return kept.sort((a,b)=>b.seen[0].at.localeCompare(a.seen[0].at));
    });
  }
  remove(id){return this.change(kept=>kept.filter(t=>t.id!==id));}
}
// As the AI reads it: the latest record, and what earlier ones said.
const latest=({id,title,seen:[now,...before]})=>({id,title,...now,before:before.map(({at,when,state})=>({at,when,state}))});
module.exports={Library,latest};
