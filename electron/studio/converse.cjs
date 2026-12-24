"use strict";
const {parse}=require("./table.cjs");
const {limits}=require("./limits.cjs");

// Exchanges messages until the model hands over the wanted result. `accept` may
// refuse it by throwing; the model reads why and goes on.
async function converse(talk,message,{answer,until,accept=calls=>calls,signal,turns=limits.turns,onTurn}){
  for(let turn=1;turn<=turns;turn++){
    signal?.throwIfAborted();
    const said=await talk.send(message);
    signal?.throwIfAborted();
    onTurn?.({turn,sent:message,said});
    if(!until)return said;
    const calls=parse(said),end=calls.filter(c=>c.name===until),asked=calls.filter(c=>c.name!==until);
    const got=asked.length?await answer(asked):{text:"",images:[]};
    if(end.length&&!got.failed){
      try{return await accept(end,said);}
      catch(error){
        signal?.throwIfAborted();
        message={text:(got.text?got.text+"\n\n":"")+"아직 끝낼 수 없습니다: "+error.message,images:got.images};
        continue;
      }
    }
    message=got.text||got.images.length?got:{text:"요청 태그가 보이지 않습니다. 더 확인할 것이 있으면 도구를 쓰고, 다 됐으면 <"+until+">으로 끝내 주세요."};
    if(turns-turn===5)message={...message,text:message.text+"\n\n앞으로 다섯 번 안에 마무리해 주세요."};
  }
  throw Error("AI가 정해진 횟수 안에 작업을 끝내지 못했습니다.");
}
module.exports={converse};
