"use strict";
const {parse}=require("./table.cjs");
const {limits}=require("./limits.cjs");

// Carries out what one message asks for. Gives back either the wanted result as
// `value`, or the `message` the model has to read next. `accept` may refuse the
// result by throwing; the model reads why and goes on.
async function serve(said,{answer,until,accept=calls=>calls,signal},left){
  const calls=parse(said),end=calls.filter(c=>c.name===until),asked=calls.filter(c=>c.name!==until);
  const got=asked.length?await answer(asked):{text:"",images:[]};
  if(end.length&&!got.failed){
    try{return {done:true,value:await accept(end,said)};}
    catch(error){
      signal?.throwIfAborted();
      return {message:{text:(got.text?got.text+"\n\n":"")+"아직 끝낼 수 없습니다: "+error.message,images:got.images}};
    }
  }
  const message=got.text||got.images.length?got:{text:"요청 태그가 보이지 않습니다. 더 확인할 것이 있으면 도구를 쓰고, 다 됐으면 <"+until+">으로 끝내 주세요."};
  return {message:left===5?{...message,text:message.text+"\n\n앞으로 다섯 번 안에 마무리해 주세요."}:message};
}
const endless="AI가 정해진 횟수 안에 작업을 끝내지 못했습니다.";

// Exchanges messages until the model hands over the wanted result.
async function converse(talk,message,options){
  const {until,signal,turns=limits.turns,onTurn}=options;
  // An agent goes to the table by itself and comes back when it is finished.
  if(until&&talk.work)return talk.work(message,{...options,turns});
  for(let turn=1;turn<=turns;turn++){
    signal?.throwIfAborted();
    const said=await talk.send(message);
    signal?.throwIfAborted();
    onTurn?.({turn,sent:message,said});
    if(!until)return said;
    const next=await serve(said,options,turns-turn);
    if(next.done)return next.value;
    message=next.message;
  }
  throw Error(endless);
}
module.exports={converse,serve,endless};
