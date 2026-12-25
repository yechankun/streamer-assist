"use strict";

// Antigravity does the work itself: it is given the job once, reaches for the
// app's tools as often as it likes and comes back when it is finished. Only the
// tools registered in this one folder are open to it; nothing of the user's own
// Antigravity settings is changed. It does not see pictures a tool hands back,
// so they are laid in the folder and it opens them there.
const {spawn}=require("node:child_process");
const {StringDecoder}=require("node:string_decoder");
const fs=require("node:fs");
const path=require("node:path");
const {Desk}=require("./desk.cjs");
const {serve,endless}=require("./converse.cjs");

const quiet=25; // minutes without any sign of life
const busy=240; // minutes one request to the tools may take; they watch over themselves
const open=new Set(); // conversations going on now
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const failed=message=>Object.assign(Error(message),{talk:true});
const manner=`이 대화에서 도구를 쓰는 법
위에서 말한 태그는 답에 쓰지 말고 desk 도구의 request에 그대로 넣어 부르세요. 결과는 도구의 답으로 바로 옵니다. 여러 태그를 한 번에 넣어도 됩니다. 다 됐을 때 쓰라는 마지막 태그도 desk로 보내야 끝난 것입니다. 받아들여졌다는 답이 오면 한마디로 마치세요.
그림은 파일로 전달됩니다. 메시지나 도구의 답에 그림 파일이 적혀 있으면 read_file로 하나도 빠짐없이 열어 본 다음 이어서 하세요. 여러 개를 한꺼번에 여는 편이 빠릅니다. 열지 않은 그림은 보지 못한 것입니다.
film.js를 길게 다시 쓰면 사용자가 몇 분씩 기다립니다. 되풀이되는 것은 함수로 묶어 짧게 쓰고, 한 번 쓴 뒤에는 <edit>로 바뀌는 곳만 고치세요. 이야기나 화면을 통째로 갈아엎을 때만 <film>으로 다시 쓰세요.
그 그림 말고는 어떤 파일도 열거나 쓰지 말고 명령을 실행하지 마세요. 중간에 멈춰 묻거나 보고하지 말고 끝날 때까지 스스로 이어서 하세요.`;

class AgentTalk{
  constructor({ledger,executable,env,cwd,model,effort,system,web=false,signal,spawnImpl=spawn,onUsage}){
    Object.assign(this,{ledger,executable,env,cwd,model,effort,system,web,signal,spawnImpl,onUsage,seen:new Set(),laid:0,slow:true});
    this.abort=()=>{this.end(failed("작업을 취소했습니다."));this.kill();};
    signal?.addEventListener("abort",this.abort,{once:true});
  }
  start(){return this.started??=this.launch();}
  async launch(){
    void this.sweep();
    const text={type:"string"};
    this.desk=await new Desk([
      {name:"desk",description:"Runs the request tags described in your instructions (look, hear, film, edit, code and the closing tag) and returns text and the picture files to open.",
        inputSchema:{type:"object",properties:{request:{...text,description:"One or more tags, exactly as described"}},required:["request"]},call:({request})=>this.serve(String(request||""))},
    ]).open();
    const own=path.join(this.cwd,".agents");
    this.pictures=path.join(this.cwd,"pictures");
    fs.mkdirSync(this.pictures,{recursive:true});
    fs.mkdirSync(path.join(own,"agents"),{recursive:true});
    fs.writeFileSync(path.join(own,"mcp_config.json"),JSON.stringify({mcpServers:{app:{serverUrl:this.desk.url,headers:{Authorization:this.desk.secret},timeoutSeconds:busy*60,tools:{desk:{eager:true}}}}}),{mode:0o600});
    fs.writeFileSync(path.join(own,"agents","film-desk.md"),"---\nname: film-desk\ndescription: Works at the film desk\nexcludeDefaultComponents: true\nsubagent: false\ntools:\n  - read_file\n"+(this.web?"  - search_web\n":"")+"---\n"+this.system+"\n\n---\n\n"+manner+"\n");
    const settings={permissions:{allow:["mcp(app/*)","read_file("+this.pictures.replaceAll("\\","/")+")"],deny:["command(*)","write_file(*)","execute_url(*)","download_url(*)","read_url(*)"]}};
    const args=["--input-format","stream-json","--output-format","stream-json","--no-server","--disable-slash-commands",
      // Anything not allowed above is refused; the usual mode would let it read the whole PC.
      "--mode","accept-edits","--agent","film-desk","--settings",JSON.stringify(settings),
      ...(this.model?["--model",this.model]:[]),...(this.effort&&this.effort!=="default"?["--effort",this.effort]:[])];
    this.signal?.throwIfAborted();
    const child=this.child=this.spawnImpl(this.executable,args,{cwd:this.cwd,env:this.env,shell:false,windowsHide:true,stdio:["pipe","pipe","pipe"]});
    const decoder=new StringDecoder("utf8");
    let rest="";
    child.stdout.on("data",chunk=>{
      rest+=decoder.write(chunk);
      for(let i;(i=rest.indexOf("\n"))>=0;rest=rest.slice(i+1))this.line(rest.slice(0,i));
    });
    child.stderr.on("data",chunk=>this.onNote?.(String(chunk)));
    child.stdin.on("error",()=>{});
    child.on("error",()=>{this.over??=!child.pid;this.end(failed("AI 프로그램을 시작하지 못했습니다."));});
    child.on("close",()=>{this.over=true;this.end(failed("AI와의 연결이 끊어졌습니다. 로그인과 사용 한도를 확인해 주세요."));});
  }
  line(text){
    let event;
    try{event=JSON.parse(text);}catch{return;}
    this.onEvent?.(event);
    this.wait?.timer?.refresh();
    if(!this.id)this.enter(event.conversation_id||event.result?.conversation_id);
    const kind=event.event||event.type,tool=event.step_update?.tool_info;
    if(this.web&&tool?.name==="search_web"&&event.step_update.state==="DONE"){
      if(tool.parameters?.query)this.onSearch?.(String(tool.parameters.query));
      for(const [url] of String(tool.output||"").matchAll(/https:\/\/[^\s"'<>\\)\]]+/g))this.seen.add(url);
    }
    if(kind!=="result")return;
    const {status,response,error,usage}=event.result||event;
    if(usage){
      // The numbers count from the start of the conversation.
      const before=this.used||{};
      this.used=usage;
      this.onUsage?.(Object.fromEntries(Object.entries(usage).filter(([,n])=>Number.isFinite(n)).map(([name,n])=>[name,Math.max(0,n-(before[name]||0))])),event);
    }
    if(status&&status!=="SUCCESS")this.end(failed("AI가 답하지 못했습니다: "+String(error?.message||error||status).slice(0,300)));
    else this.end(null,response||"");
  }
  end(error,text){
    const {wait}=this;
    if(error)this.dead??=error;
    this.wait=undefined;
    if(!wait)return;
    clearTimeout(wait.timer);
    if(error)wait.reject(error);else wait.resolve(text);
  }
  // Lays the pictures out and says where each one is.
  lay({text,images=[]}){
    const rows=images.map((data,i)=>{
      const file=path.join(this.pictures,String(++this.laid).padStart(4,"0")+".jpg");
      fs.writeFileSync(file,Buffer.from(data,"base64"),{mode:0o600});
      return "그림 "+(i+1)+": "+file;
    });
    return text+(rows.length?"\n\n그림 파일 (read_file로 모두 여세요)\n"+rows.join("\n"):"");
  }
  // One thing at a time, in the order asked: every request may change the film.
  serve(request){return this.busy=(this.busy||Promise.resolve()).catch(()=>{}).then(()=>this.attend(request));}
  async attend(request){
    const {job}=this;
    this.signal?.throwIfAborted();
    if(!job)return {text:"지금은 도구를 쓸 차례가 아닙니다. 답을 마치세요."};
    if(++job.turn>job.turns){
      this.end(failed(endless));this.kill();
      throw Error(endless);
    }
    job.onTurn?.({turn:job.turn,sent:job.sent,said:request});
    // Rendering on a slow PC may take longer than the AI may stay silent.
    const alive=setInterval(()=>this.wait?.timer.refresh(),60000);
    let next;
    try{next=await serve(request,job,job.turns-job.turn);}finally{clearInterval(alive);}
    if(next.done){
      this.job=undefined;job.result=next;
      return {text:"받았습니다. 끝났으니 한마디로 마치세요."};
    }
    job.sent=next.message;
    return {text:this.lay(next.message)};
  }
  async send({text,images=[]}){
    if(this.dead)throw this.dead;
    if(this.wait)throw Error("The previous answer is still being written.");
    await this.start();
    if(this.dead)throw this.dead;
    const content=this.lay({text,images});
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.end(failed("AI의 답이 너무 오래 걸려 중단했습니다."));this.kill();},quiet*60000);
      this.wait={resolve,reject,timer};
      this.child.stdin.write(JSON.stringify({event:"user",message:{content}})+"\n");
    });
  }
  async work(message,options){
    const job=this.job={...options,turn:0,sent:message};
    try{
      for(let tries=0;tries<4;tries++){
        let said,lost;
        try{said=await this.send(message);}catch(error){lost=error;}
        await this.busy?.catch(()=>{});
        options.signal?.throwIfAborted();
        // What was accepted counts, even if the line breaks before the goodbye.
        if(job.result)return job.result.value;
        if(lost)throw lost;
        message={text:"아직 끝나지 않았습니다. desk 도구로 이어서 하고, 다 됐으면 <"+options.until+">을 desk로 보내 끝내세요."};
        this.onIdle?.(said);
      }
      throw failed("AI가 작업을 끝내지 않고 멈췄습니다.");
    }finally{this.job=undefined;}
  }
  kill(){
    const {child}=this;
    if(!child?.pid||this.over)return;
    if(process.platform==="win32")this.spawnImpl(path.join(process.env.SystemRoot||"C:\\Windows","System32","taskkill.exe"),["/PID",String(child.pid),"/T","/F"],{windowsHide:true,stdio:"ignore",shell:false}).on("error",()=>{});
    else child.kill();
  }
  close(){return this.closing??=this.leave();}
  async leave(){
    this.signal?.removeEventListener("abort",this.abort);
    this.dead??=failed("대화가 끝났습니다.");
    await this.started?.catch(()=>{});
    if(this.child&&!this.over)await new Promise(done=>{
      const timer=setTimeout(()=>this.kill(),3000),late=setTimeout(done,8000);
      this.child.once("close",()=>{clearTimeout(timer);clearTimeout(late);done();});
      this.child.stdin.end();
    });
    this.desk?.close();
    await this.forget();
  }
  home(...parts){const home=this.env.USERPROFILE||this.env.HOME;return home&&path.join(home,".gemini","antigravity-cli",...parts);}
  // Written down first, so that it can still be removed if the app is closed meanwhile.
  enter(id){
    if(!uuid.test(id||""))return;
    this.id=id;open.add(id);
    if(this.ledger)try{fs.mkdirSync(this.ledger,{recursive:true});fs.writeFileSync(path.join(this.ledger,id),"");}catch{}
  }
  async sweep(){
    const left=this.ledger?await fs.promises.readdir(this.ledger).catch(()=>[]):[];
    for(const id of left)if(uuid.test(id)&&!open.has(id)){
      open.add(id);
      await this.erase(id,1).finally(()=>open.delete(id));
    }
  }
  clean(id){
    return new Promise(done=>{
      // Not from the job's folder, which is about to be removed.
      const child=this.spawnImpl(this.executable,["conversations","clean","--yes",id],{cwd:path.dirname(this.executable),env:this.env,shell:false,windowsHide:true,stdio:"ignore"});
      const timer=setTimeout(()=>{child.kill();done(false);},15000);
      child.once("close",code=>{clearTimeout(timer);done(code===0);});
      child.once("error",()=>{clearTimeout(timer);done(false);});
    });
  }
  // Antigravity keeps every conversation. This one holds pictures and words of a
  // recording, so exactly this one is removed again.
  async forget(){
    const {id}=this;
    if(id)await this.erase(id,4).finally(()=>open.delete(id));
  }
  async erase(id,tries){
    const kept=this.home("conversations",id+".db");
    // Right after it was stopped the conversation may still count as in use.
    let gone=false;
    for(let i=0;i<tries&&!gone;i++){
      if(i)await new Promise(done=>setTimeout(done,1000*i));
      gone=await this.clean(id)||!!kept&&!fs.existsSync(kept);
    }
    // Its own command leaves the written log of the conversation behind.
    const log=this.home("brain",id);
    if(log)await fs.promises.rm(log,{recursive:true,force:true,maxRetries:3}).catch(()=>{gone=false;});
    if(gone&&this.ledger)await fs.promises.rm(path.join(this.ledger,id),{force:true}).catch(()=>{});
  }
}
module.exports={AgentTalk};
