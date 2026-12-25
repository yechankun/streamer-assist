"use strict";

// One continuing conversation with a model. Editing means looking, trying and
// looking again, so the model has to remember what it already saw and wrote.
const {spawn}=require("node:child_process");
const {StringDecoder}=require("node:string_decoder");
const fs=require("node:fs");
const path=require("node:path");
const {AgentTalk}=require("./agent-talk.cjs");

const minutes=25; // one answer may contain a whole film's worth of code
const failed=message=>Object.assign(Error(message),{talk:true});

class ClaudeTalk{
  // `web` lets this one conversation search; the addresses it was shown are kept.
  constructor({executable,env,cwd,model,effort,system,web=false,signal,spawnImpl=spawn,onUsage,onLimit}){
    Object.assign(this,{web,signal,onUsage,onLimit,seen:new Set()});
    env={...env};
    // A CLI started from inside another CLI session must not inherit it.
    for(const name of Object.keys(env))if(/^CLAUDE(?:CODE$|_CODE_(?!OAUTH|GIT))/.test(name))delete env[name];
    const args=["--restricted","--safe-mode","--setting-sources","","--settings",JSON.stringify({disableAllHooks:true}),
      "--strict-mcp-config","--mcp-config",JSON.stringify({mcpServers:{}}),"--no-session-persistence","--permission-mode","dontAsk",
      "--print","--input-format","stream-json","--output-format","stream-json","--verbose","--tools",web?"WebSearch":"",...(web?["--allowedTools","WebSearch"]:[]),"--disallowedTools","mcp__*",
      "--system-prompt",system,...(model?["--model",model]:[]),...(effort&&effort!=="default"?["--effort",effort]:[])];
    const child=this.child=spawnImpl(executable,args,{cwd,env,shell:false,windowsHide:true,stdio:["pipe","pipe","pipe"]});
    const decoder=new StringDecoder("utf8");
    let rest="";
    child.stdout.on("data",chunk=>{
      rest+=decoder.write(chunk);
      for(let i;(i=rest.indexOf("\n"))>=0;rest=rest.slice(i+1))this.line(rest.slice(0,i));
    });
    child.stderr.on("data",()=>{});
    child.stdin.on("error",()=>{});
    child.on("error",()=>{this.over??=!child.pid;this.end(failed("AI 프로그램을 시작하지 못했습니다."));});
    child.on("close",()=>{this.over=true;this.end(failed("AI와의 연결이 끊어졌습니다. 로그인과 사용 한도를 확인해 주세요."));});
    this.abort=()=>{this.end(failed("작업을 취소했습니다."));this.child.kill();};
    signal?.addEventListener("abort",this.abort,{once:true});
  }
  line(text){
    let event;
    try{event=JSON.parse(text);}catch{return;}
    if(event.type==="rate_limit_event")this.onLimit?.(event.rate_limit_info);
    if(event.type==="assistant"&&!event.error)
      for(const part of event.message?.content||[]){
        if(part.type==="text")this.said+=part.text;
        if(part.type==="tool_use"&&part.input?.query)this.onSearch?.(String(part.input.query));
      }
    if(event.type==="user"&&this.web)
      for(const [url] of JSON.stringify(event.message?.content||"").matchAll(/https:\/\/[^\s"'<>\\)\]]+/g))this.seen.add(url);
    if(event.type!=="result")return;
    if(event.usage)this.onUsage?.(event.usage,event);
    if(event.is_error||event.subtype!=="success")this.end(failed("AI가 답하지 못했습니다: "+String(event.result||event.subtype).slice(0,300)));
    else this.end(null,this.said||event.result||"");
  }
  end(error,text){
    const wait=this.wait;
    if(error)this.dead??=error;
    this.wait=undefined;
    if(!wait)return;
    clearTimeout(wait.timer);
    if(error)wait.reject(error);else wait.resolve(text);
  }
  send({text,images=[]}){
    if(this.dead)return Promise.reject(this.dead);
    if(this.wait)return Promise.reject(Error("The previous answer is still being written."));
    this.said="";
    const content=[...images.map(data=>({type:"image",source:{type:"base64",media_type:"image/jpeg",data}})),{type:"text",text}];
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.end(failed("AI의 답이 너무 오래 걸려 중단했습니다."));this.child.kill();},minutes*60000);
      this.wait={resolve,reject,timer};
      this.child.stdin.write(JSON.stringify({type:"user",message:{role:"user",content}})+"\n");
    });
  }
  close(){
    this.signal?.removeEventListener("abort",this.abort);
    this.dead??=failed("대화가 끝났습니다.");
    if(this.over)return Promise.resolve();
    return new Promise(done=>{
      const timer=setTimeout(()=>this.child.kill(),1500),late=setTimeout(done,5000);
      this.child.once("close",()=>{clearTimeout(timer);clearTimeout(late);done();});
      this.child.stdin.end();
    });
  }
}

// Connections that answer one request at a time get the whole exchange again.
class RepeatedTalk{
  constructor({system,ask,images=60,web=false}){this.system=system;this.ask=ask;this.most=images;this.web=web;this.seen=new Set();this.turns=[];}
  async send({text,images=[]}){
    this.turns.push({text,images});
    // The first pictures are the overview; when room runs out, middle ones go first.
    const all=this.turns.flatMap((turn,t)=>turn.images.map(data=>({t,data})));
    const drop=Math.max(0,all.length-this.most),head=Math.min(this.turns[0].images.length,Math.floor(this.most/2));
    const kept=[...all.slice(0,head),...all.slice(head+drop)];
    let lastFilm=-1,lastCode=-1;
    this.turns.forEach((turn,t)=>{
      if(t%2&&/<film>[\s\S]*?<\/film>/.test(turn.text))lastFilm=t;
      if(!(t%2)&&/(?:^|\n)1\t/.test(turn.text)&&/(?:^|\n)20\t/.test(turn.text))lastCode=t;
    });
    const user=this.turns.map((turn,t)=>{
      const numbers=kept.flatMap((image,i)=>image.t===t?[i+1]:[]);
      const span=numbers.length===1?String(numbers[0]):numbers.length>1?numbers[0]+"–"+numbers.at(-1):"";
      let body=turn.text;
      if(t%2&&t<lastFilm)body=body.replace(/<film>[\s\S]*?<\/film>/g,"<film>/* 이전 판 생략 (현재 코드는 <code/>로 확인) */</film>");
      if(!(t%2)&&t<Math.max(lastFilm,lastCode)&&/(?:^|\n)1\t/.test(body)&&/(?:^|\n)20\t/.test(body))
        body=body.replace(/(?:^|\n)1\t[\s\S]*?(?=\n\n(?:film\.js|\[그림|<)|$)/,"\n(이전 film.js 코드 출력 생략)");
      return "### "+(t%2?"내 답":"받은 것")+(span?" (첨부 그림 "+span+")":"")+"\n"+body;
    }).join("\n\n");
    const answer=await this.ask({system:this.system,user:this.turns.length>1?user+"\n\n### 이어서 답할 차례입니다.":text,images:kept.map(i=>i.data)});
    this.turns.push({text:answer,images:[]});
    return answer;
  }
  async close(){this.turns=[];}
}

// Editing needs a model that sees many pictures and remembers the exchange.
const kinds={anthropic:"claude",openai:"codex",google:"agy"};
const supports=(adapter,mode)=>mode==="cli"&&!!kinds[adapter?.provider?.id]&&adapter.provider.cliId===kinds[adapter.provider.id];
const unsupported="영상 만들기에는 Claude Code, OpenAI Codex, Antigravity 가운데 하나의 CLI 연결이 필요합니다. AI 설정에서 선택해 주세요.";
const closed='web_search="disabled"'; // how the Codex adapter keeps the web shut
let folders=0;
function open({service,adapter,provider,key,model,effort,executable,directory,signal,system,web,onUsage}){
  const env=service.envFor(provider,key,adapter.provider,adapter);
  if(adapter.provider.id==="anthropic")
    return new ClaudeTalk({executable,env,cwd:directory,model,effort,system,web,signal,spawnImpl:service.spawnImpl,onUsage});
  const cwd=path.join(directory,"talk-"+(++folders));
  fs.mkdirSync(cwd);
  if(adapter.provider.id==="google")
    return new AgentTalk({ledger:path.join(service.directory,"agent-chats"),executable,env,cwd,model,effort,system,web,signal,spawnImpl:service.spawnImpl,onUsage});
  const ask=async({system,user,images})=>{
    const prompt=system+"\n\n"+user;
    const plan=adapter.cli.analysisPlan({model,effort,prompt,jobDirectory:cwd,verifiedModels:service.modelRows(provider,"cli")});
    service.writeAdapterFiles(cwd,plan.files||[]);
    const args=[...plan.args],shut=args.indexOf(closed);
    if(web&&shut<0)throw failed("이 연결에서는 웹을 검색할 수 없습니다.");
    if(web)args[shut]='web_search="live"';
    images.forEach((data,i)=>{
      fs.writeFileSync(path.join(cwd,"frame-"+i+".jpg"),Buffer.from(data,"base64"),{mode:0o600});
      args.splice(-1,0,"--image","frame-"+i+".jpg");
    });
    return service.runCli({executable,args,cwd,env,prompt:plan.promptMode==="stdin"?prompt:null,adapter,signal,jobDirectory:cwd,minutes,onUsage});
  };
  return new RepeatedTalk({system,web,ask});
}
module.exports={ClaudeTalk,RepeatedTalk,open,supports,unsupported};
