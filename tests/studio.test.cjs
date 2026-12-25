"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {EventEmitter}=require("node:events"),{PassThrough}=require("node:stream");
const {parse,change,moments,Table,unknownFonts}=require("../electron/studio/table.cjs");
const {converse}=require("../electron/studio/converse.cjs");
const {ClaudeTalk,RepeatedTalk,open,supports}=require("../electron/studio/talk.cjs");
const {AgentTalk}=require("../electron/studio/agent-talk.cjs");
const {Desk}=require("../electron/studio/desk.cjs");
const {Studio}=require("../electron/studio/studio.cjs");
const {Films,options,spoken,forget}=require("../electron/studio/films.cjs");
const judge=require("../electron/studio/judge.cjs");
const trends=require("../electron/studio/trends.cjs"),{latest}=require("../electron/studio/library.cjs"),editor=require("../electron/studio/editor.cjs");
const {limits}=require("../electron/studio/limits.cjs");
const {told}=require("../electron/studio/doing.cjs");
const {SoundNames}=require("../electron/studio/sounds.cjs");
const {CommonAiService}=require("../electron/ai-service.cjs");

const folder=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),"studio-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
const claude={provider:{id:"anthropic",cliId:"claude"}};

test("an answer's requests are read in order, code untouched",()=>{
  const calls=parse('보겠습니다.\n<look of=\'source\' at="1,2.5" count=4/>\n<film>\nexport default {frame(ctx,t){if(t<2&&t>1)ctx.fillText("<b>",0,0);}}\n</film><done>끝</done>');
  assert.deepEqual(calls.map(c=>c.name),["look","film","done"]);
  assert.equal(calls[0].of,"source");
  assert.equal(calls[0].at,"1,2.5");
  assert.equal(calls[0].count,"4");
  assert.match(calls[1].body,/t<2&&t>1\)ctx\.fillText\("<b>"/);
});
test("whoever waits is told what was looked at, never what was in it",async()=>{
  assert.equal(told(parse('<look of="source" at="3700, 12,99.5"/><hear of="source" from="60" to="90"/>')),"방송 장면 확인: 01:01:40, 00:00:12 등 3곳 / 방송 소리 확인: 00:01:00–00:01:30");
  assert.equal(told(parse('<edit><find>비밀</find><with>b</with></edit><look of="film" count="4"/>')),"영상을 1군데 고침 / 만든 화면 확인");
  assert.equal(told(parse('<look of="source" at="x"/><done>비밀</done>')),"방송 장면 확인");assert.equal(told(parse("<done>비밀</done>")),"");
});
test("an edit replaces one exact passage and refuses to guess",()=>{
  const pair=(a,b)=>"<find>"+a+"</find><with>"+b+"</with>";
  assert.equal(change("a=1;b=1;",pair("a=1","a=$&2")),"a=$&2;b=1;");
  assert.throws(()=>change("a=1;b=1;",pair("=1","=2")),/2곳/);
  assert.throws(()=>change("a=1;",pair("c","d")),/없습니다/);
  assert.throws(()=>change("a=1;","c"),/<find>/);
});
test("moments cover a range, and the range stays inside the film",()=>{
  assert.deepEqual(moments({from:"0",to:"99",count:"3"},10),[0,5,10]);
  assert.deepEqual(moments({at:"1, 2.5"},10),[1,2.5]);
  assert.equal(moments({every:"0.001"},10).length,64);
});
test("a broken film is reported instead of ending the work",async()=>{
  const asked=[],table=new Table({});
  table.check=async()=>{asked.push(table.code);throw Error("x is not defined");};
  const first=await table.answer(parse("<film>x</film>"));
  assert.ok(first.failed);assert.match(first.text,/x is not defined/);
  let renders=0;
  const talk={said:["<film>x</film><done>끝</done>","<edit><find>x</find><with>y</with></edit><done>끝</done>"],send(){return this.said.shift();}};
  table.check=async()=>{if(table.code.includes("x"))throw Error("x is not defined");return "ok";};
  await converse(talk,{text:""},{until:"done",answer:calls=>table.answer(calls),accept:()=>{renders++;}});
  assert.equal(renders,1);assert.equal(table.code,"y\n");
});
test("an answer that leads nowhere is met with what is expected",async()=>{
  const got=[],said=["<done>끝</done>","음","<concept title=\"a\">b</concept>"],talk={send(message){got.push(message.text);return said.shift();}};
  await converse(talk,{text:"구상"},{until:"concept",answer:calls=>new Table({}).answer(calls)});
  assert.equal(got.length,3);assert.match(got[1],/<concept>/);assert.match(got[2],/<concept>/);
});
test("without a recogniser the sound can still be examined",async()=>{
  const seen={};
  const table=new Table({sounds:{read:async(pcm,from,opts)=>{seen.pcm=pcm;seen.opts=opts;return [{at:from,to:from+4,sounds:[["Laughter",.8]]}];}}});
  table.info={duration:20};
  table.stage=async()=>({ask:async(name,payload)=>{
    if(name==="pcm")return new Uint8Array(16);
    if(name==="levels")return {lufs:-20,peakDb:-3,step:.5,curve:[-20]};
    seen.graph=payload;
    return new Uint8Array(4);
  }});
  const out=await table.hear({from:"1",to:"5"});
  assert.ok(seen.pcm instanceof ArrayBuffer);
  assert.deepEqual(seen.opts,{length:4,hop:2});
  assert.match(out.text,/받아쓸 수 없음/);
  assert.match(out.text,/1–5 Laughter/);
});
test("a PC that cannot name sounds still gets its film, and the editor is told",async()=>{
  let tries=0;
  const table=new Table({sounds:{read:async()=>{tries++;throw Error("소리를 분류하지 못했습니다.");}}});
  table.source=table.stage=async()=>{table.info={duration:120,width:2,height:2,sound:true};return {ask:async name=>
    name==="levels"?{lufs:-20,peakDb:-3,step:5,curve:[-20]}:new Uint8Array(4)};};
  const seen=await table.survey({every:10,columns:6,cells:42,step:5,hop:10}),first=tries;
  assert.equal(seen.unnamed,true);assert.deepEqual(seen.sounds,[]);assert.equal(seen.images.length,1);
  assert.match(editor.overview(seen),/알아내지 못했습니다/);
  assert.match((await table.hear({from:"1",to:"5"})).text,/크기 -20 LUFS[\s\S]*소리 종류: 이 PC에서 알아낼 수 없음/);
  assert.equal(tries,first,"it is not asked again");
  const stopped=new Table({signal:AbortSignal.abort(Error("취소")),sounds:{read:async()=>{throw Error("x");}}});
  await assert.rejects(stopped.named(),/취소/);assert.equal(stopped.unnamed,undefined);
  // Nothing half known is kept for the next film.
  const kept=[],make=unnamed=>{const studio=new Studio({file:"a",directory:os.tmpdir(),parts:{},report(){},keep:{read:async()=>{},write:async seen=>kept.push(seen)}});
    studio.table=()=>({info:{duration:60},source(){},close(){},survey:async()=>({unnamed})});return studio.survey();};
  await make(true);assert.equal(kept.length,0);await make(false);assert.equal(kept.length,1);
});
// A table on a long recording where these words are spoken.
function listening(words,parts={}){
  const heard=[],table=new Table({...parts,bench:Promise.resolve({words:async(pcm,options)=>{
    const from=pcm.from;heard.push([from,from+pcm.seconds,options]);
    return words.filter(w=>w.at>=from&&w.at<from+pcm.seconds).map(w=>({sure:1,...w,at:w.at-from,last:w.last-from}));}})});
  table.info={duration:9000};table.asked=heard;
  table.stage=table.source=async()=>({ask:async(_name,{from,to})=>Object.assign(new ArrayBuffer(2),{from,seconds:to-from})});
  return table;
}
test("only the asked stretch is written down, once, and a cut elsewhere is listened to before it is judged",async()=>{
  const korean=Array.from({length:30},(_,i)=>({at:100+i*3,last:101+i*3,text:"말"+i})),table=listening([{at:20,last:23,text:"먼저"},...korean]);
  assert.equal((await table.listen(95,200)).length,30);
  assert.deepEqual(table.asked,[[94,201,{}]]);assert.equal(table.spoken.language,"ko");
  assert.deepEqual((await table.around([150])).length,30);assert.equal(table.asked.length,1,"known speech is not written down again");
  const lines=await table.around([21,24,150]);
  assert.deepEqual(table.asked[1],[16,29,{language:"ko"}]);assert.equal(table.asked.length,2);
  assert.ok(lines.some(l=>l.from<21&&l.to>21));
  await table.listen(0,130);assert.equal(table.asked.length,4,"long stretches go in blocks");
  assert.equal(table.spoken.words.length,31,"hearing it twice does not double the words");
  table.quota=70;table.listen=async()=>{throw Error("들었다");};
  await assert.rejects(table.hear({from:"0",to:"60"}),/들었다/);await assert.rejects(table.hear({from:"0",to:"20"}),/10초만 더/);
  const deaf=new Table({});assert.deepEqual(await deaf.around([5]),[]);
});
test("several places are looked at together, a film one moment at a time, and the reply keeps the order",async()=>{
  const table=new Table({}),count=async xml=>{
    let now=0,most=0;
    table.run=async({name,at})=>{most=Math.max(most,++now);await new Promise(ok=>setTimeout(ok,20-at));now--;if(at==="3")throw Error("없음");return {text:name+at,images:["그림"+at]};};
    return {...await table.answer(parse(xml)),most};
  };
  const seen=await count([1,2,3,4,5].map(at=>'<look at="'+at+'"/>').join(""));
  assert.equal(seen.most,3);assert.ok(seen.failed);
  assert.deepEqual(seen.text.split("\n\n"),["[그림 1] look1","[그림 2] look2","<look> 오류: 없음","[그림 3] look4","[그림 4] look5"]);assert.deepEqual(seen.images,["그림1","그림2","그림4","그림5"]);
  assert.equal((await count('<look of="film" at="1"/><look of="film" at="2"/>')).most,1);
  const many=await count('<look at="1"/>'.repeat(limits.pictures+2));
  assert.equal(many.images.length,limits.pictures);assert.match(many.text,/넘었습니다/);
});
test("the overview reads pictures and sound together and writes nothing down",async()=>{
  const asked=[],progress=[],table=new Table({bench:{words:()=>assert.fail("nobody asked to listen")},sounds:{read:async(_pcm,from,{hop})=>[{at:from,to:from+hop,sounds:[["Laughter",.9]]}]}});
  table.source=async()=>{table.info={duration:2000,width:2,height:2,sound:true};return {ask:async(name,{from,to,times})=>{asked.push(name);
    if(name==="look")return Uint8Array.of(times.length);
    if(name==="levels")return {curve:Array.from({length:Math.ceil((to-from)/5)},(_,i)=>from+i*5)};
    return new ArrayBuffer(2);}};};
  const seen=await table.survey({every:10,columns:6,cells:42,step:5,hop:10,progress:p=>progress.push(p)});
  assert.deepEqual(seen.images.map(b=>Buffer.from(b,"base64")[0]),[42,42,42,42,32]);
  assert.deepEqual(seen.curve,Array.from({length:400},(_,i)=>i*5),"levels stay in order without gaps or repeats");
  assert.equal(seen.sounds.length,34);assert.deepEqual(seen.lines,[]);assert.equal(progress.at(-1),1);
  assert.match(editor.overview(seen),/아직 받아쓰지 않았습니다/);
});
test("check flags blank frames, silent or clipped audio, loudness jumps, speech cuts, and unknown fonts",async()=>{
  const table=listening([{at:10,last:11.6,text:"안녕하세요"},{at:12.2,last:14,text:"여러분"}],{materials:{fonts:()=>[{family:"Noto Sans KR"}]}});
  const {source}=table;
  table.code='export default {frame(ctx){ctx.font="bold 40px \'Missing Font\', sans-serif";}, async sound(a){}}';
  table.build=async()=>table.film={width:1920,height:1080,fps:30,duration:6};
  table.stage=async()=>({ask:async name=>{
    if(name==="probe")return {blank:12,total:12};
    if(name==="heard")return [[12,15]];
    if(name==="levels")return {lufs:-80,peakDb:0,clipped:80,step:1,curve:[-40,-20,-18,-18,-18,-18]};
  }});
  table.source=source;
  const report=await table.check();
  assert.match(report,/모두 검은 화면/);
  assert.match(report,/거의 무음/);
  assert.match(report,/80표본 클리핑/);
  assert.match(report,/1초\(-40→-20\)/);
  assert.match(report,/Missing Font/);
  assert.match(report,/대사 한가운데/);
  assert.deepEqual(unknownFonts('ctx.font="24px \'Noto Sans KR\', sans-serif"',[{family:"Noto Sans KR"}]),[]);
});

function child(answer){
  const process=Object.assign(new EventEmitter(),{pid:1,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),killed:false,
    kill(){this.killed=true;this.emit("close");}});
  process.stdin.on("data",chunk=>answer(JSON.parse(chunk),rows=>process.stdout.write(rows.map(r=>JSON.stringify(r)+"\n").join(""))));
  process.stdin.on("finish",()=>process.emit("close"));
  return process;
}
test("one Claude process carries the whole conversation",async()=>{
  const seen=[],usage=[];let started=0,args,env;
  const fake=child((message,reply)=>{seen.push(message);reply([
    {type:"assistant",message:{content:[{type:"text",text:"답"+seen.length}]}},{type:"result",subtype:"success",result:"",usage:{input_tokens:1}}]);});
  const talk=new ClaudeTalk({executable:"claude",env:{CLAUDECODE:"1",CLAUDE_CONFIG_DIR:"kept"},system:"s",spawnImpl:(_exe,a,o)=>{started++;args=a;env=o.env;return fake;},onUsage:u=>usage.push(u)});
  assert.equal(await talk.send({text:"하나",images:["QUJD"]}),"답1");
  assert.equal(await talk.send({text:"둘"}),"답2");
  assert.equal(started,1);assert.equal(usage.length,2);
  assert.equal(seen[0].message.content[0].source.data,"QUJD");
  assert.deepEqual(env,{CLAUDE_CONFIG_DIR:"kept"});
  assert.equal(args[args.indexOf("--tools")+1],"");
  await talk.close();
  await assert.rejects(talk.send({text:"셋"}),/끝났습니다/);
});
test("only a conversation opened for the web can search, and it remembers what it was shown",async()=>{
  let args;
  const fake=child((_message,reply)=>reply([
    {type:"assistant",message:{content:[{type:"tool_use",name:"WebSearch",input:{query:"https://made.up/page"}}]}},
    {type:"user",message:{content:[{type:"tool_result",content:'Links: [{"title":"a","url":"https://real.example/post?id=1"}]'}]}},
    {type:"assistant",message:{content:[{type:"text",text:"답"}]}},{type:"result",subtype:"success"}]));
  const talk=new ClaudeTalk({env:{},system:"s",web:true,spawnImpl:(_exe,a)=>{args=a;return fake;}});
  const looked=[];talk.onSearch=query=>looked.push(query);
  await talk.send({text:"찾아 주세요"});
  assert.deepEqual(looked,["https://made.up/page"]);
  assert.equal(args[args.indexOf("--tools")+1],"WebSearch");
  assert.equal(args[args.indexOf("--allowedTools")+1],"WebSearch");
  assert.deepEqual([...talk.seen],["https://real.example/post?id=1"]);
  await talk.close();
});
test("cancelling stops the process and the waiting answer",async()=>{
  const controller=new AbortController(),fake=child(()=>{});
  const talk=new ClaudeTalk({env:{},system:"",signal:controller.signal,spawnImpl:()=>fake});
  const waiting=talk.send({text:"하나"});
  controller.abort();
  await assert.rejects(waiting,/취소/);assert.ok(fake.killed);
});
test("a connection without memory is given the exchange again, overview first",async()=>{
  const asked=[],replies=["<film>old-code</film>","<film>new-code</film>","답"];
  const talk=new RepeatedTalk({system:"s",images:4,ask:async q=>{asked.push(q);return replies.shift();}});
  await talk.send({text:"전체",images:["a","b"]});
  await talk.send({text:"더",images:["c","d"]});
  await talk.send({text:"또",images:["e","f"]});
  assert.deepEqual(asked[2].images,["a","b","e","f"]);
  assert.match(asked[2].user,/전체[\s\S]*이전 판 생략[\s\S]*new-code[\s\S]*또/);
  assert.doesNotMatch(asked[2].user,/old-code/);
});
// An agent as Antigravity behaves: it reads its folder's settings, then calls the tools itself.
function agent(directory,play){
  const calls=[],cleaned=[],messages=[];let args,running;
  const spawnImpl=(_exe,a)=>{
    if(a[0]==="conversations"){cleaned.push(a);const gone=new EventEmitter();setImmediate(()=>gone.emit("close",cleaned.length>1?0:1));return gone;}
    args=a;
    const {app}=JSON.parse(fs.readFileSync(path.join(directory,".agents","mcp_config.json"),"utf8")).mcpServers;
    const use=async(name,given={})=>{
      const reply=await fetch(app.serverUrl,{method:"POST",headers:{...app.headers,"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:given}})});
      const {result}=JSON.parse((await reply.text()).split("\n").find(l=>l.startsWith("data: ")).slice(6));
      calls.push([name,given,result]);
      return result;
    };
    const id="00000000-0000-4000-8000-000000000001";
    return running=child(async(message,reply)=>{
      messages.push(message.message.content);
      const response=await play(messages.length,use);
      reply([{event:"result",result:{conversation_id:id,status:"SUCCESS",response,usage:{input_tokens:messages.length*10}}}]);
    });
  };
  return {spawnImpl,calls,cleaned,messages,get args(){return args;},get running(){return running;}};
}
test("an agent works with the app's tools by itself until its result is accepted",async t=>{
  const cwd=folder(t),home=folder(t),usage=[],turns=[];
  const kept=path.join(home,".gemini","antigravity-cli","brain"),own=path.join(kept,"00000000-0000-4000-8000-000000000001"),other=path.join(kept,"someone-else");
  fs.mkdirSync(own,{recursive:true});fs.mkdirSync(other);
  const conversations=path.join(home,".gemini","antigravity-cli","conversations"),ledger=path.join(home,"chats");
  fs.mkdirSync(conversations);fs.writeFileSync(path.join(conversations,path.basename(own)+".db"),"");
  const it=agent(cwd,async(n,use)=>{
    if(n===1)return "봤습니다";
    if(n===2){await use("desk",{request:'<look at="1"/>'});return "쉬겠습니다";} // gave up half-way
    await use("desk",{request:"<done>아직</done>"});await use("desk",{request:"<done>끝</done>"});
    return "끝";
  });
  const talk=new AgentTalk({ledger,executable:"agy",env:{USERPROFILE:home},cwd,system:"체계",spawnImpl:it.spawnImpl,onUsage:u=>usage.push(u.input_tokens)});
  assert.equal(await converse(talk,{text:"전체",images:Array(9).fill("QUJD")},{}),"봤습니다");
  assert.deepEqual(fs.readdirSync(ledger),[path.basename(own)]);
  const files=text=>text.match(/^그림 \d+: .+$/gm).map(l=>l.replace(/^그림 \d+: /,""));
  assert.equal(files(it.messages[0]).length,9);
  for(const file of files(it.messages[0])){assert.equal(fs.readFileSync(file,"latin1"),"ABC");assert.equal(path.dirname(file),path.join(cwd,"pictures"));}
  const got=await converse(talk,{text:"만들어 주세요"},{until:"done",answer:async()=>({text:"화면",images:["QUJD"]}),onTurn:x=>turns.push(x.said),
    accept:c=>c.at(-1).body==="끝"?"완성":Promise.reject(Error("다시 보세요"))});
  assert.equal(got,"완성");
  assert.equal(fs.readFileSync(files(it.calls[0][2].content[0].text)[0],"latin1"),"ABC");
  assert.match(it.messages[2],/아직 끝나지 않았습니다/);
  assert.match(it.calls[1][2].content[0].text,/다시 보세요/);
  assert.deepEqual(turns,['<look at="1"/>',"<done>아직</done>","<done>끝</done>"]);
  assert.deepEqual(usage,[10,10,10]);
  // Nothing but the app's own tools, and no trace of the conversation.
  const {permissions}=JSON.parse(it.args[it.args.indexOf("--settings")+1]);
  assert.deepEqual(permissions.allow,["mcp(app/*)","read_file("+path.join(cwd,"pictures").replaceAll("\\","/")+")"]);
  assert.equal(it.args[it.args.indexOf("--mode")+1],"accept-edits");
  for(const name of ["command(*)","write_file(*)"])assert.ok(permissions.deny.includes(name));
  assert.ok(!it.args.some(a=>a.includes("skip-permissions")));
  await Promise.all([talk.close(),talk.close()]);
  // The first try fails, as it does while the conversation still counts as in use.
  assert.deepEqual(it.cleaned,Array(2).fill(["conversations","clean","--yes","00000000-0000-4000-8000-000000000001"]));
  assert.ok(!fs.existsSync(own));assert.ok(fs.existsSync(other));assert.deepEqual(fs.readdirSync(ledger),[]);
});
test("a result that was accepted survives a broken goodbye",async t=>{
  const cwd=folder(t),it=agent(cwd,async(_n,use)=>{await use("desk",{request:"<done>끝</done>"});it.running.kill();return "";});
  const talk=new AgentTalk({executable:"agy",env:{},cwd,system:"",spawnImpl:it.spawnImpl});
  t.after(()=>talk.close());
  assert.equal(await converse(talk,{text:"일"},{until:"done",answer:async()=>({text:"",images:[]}),accept:c=>c.at(-1).body}),"끝");
});
test("a conversation left by a closed app is removed the next time",async t=>{
  const cwd=folder(t),home=folder(t),ledger=path.join(home,"chats"),left="00000000-0000-4000-8000-00000000000a",log=path.join(home,".gemini","antigravity-cli","brain",left);
  fs.mkdirSync(ledger);fs.writeFileSync(path.join(ledger,left),"");fs.mkdirSync(log,{recursive:true});
  const it=agent(cwd,async()=>"네"),talk=new AgentTalk({ledger,executable:"agy",env:{USERPROFILE:home},cwd,system:"",spawnImpl:it.spawnImpl});
  await talk.send({text:"하나"});await talk.close();
  for(let i=0;i<50&&fs.existsSync(path.join(ledger,left));i++)await new Promise(done=>setTimeout(done,20));
  assert.ok(it.cleaned.some(a=>a.at(-1)===left));assert.ok(!fs.existsSync(log));assert.deepEqual(fs.readdirSync(ledger),[]);
});
test("an agent that never finishes is stopped",async t=>{
  const cwd=folder(t),it=agent(cwd,async(_n,use)=>{for(let i=0;i<3;i++)await use("desk",{request:'<look at="1"/>'});return "";});
  const talk=new AgentTalk({executable:"agy",env:{},cwd,system:"",spawnImpl:it.spawnImpl});
  t.after(()=>talk.close());
  await assert.rejects(converse(talk,{text:"일"},{until:"done",turns:2,answer:async()=>({text:"화면",images:[]})}),/정해진 횟수/);
});
test("the tools answer only whoever was given the secret",async t=>{
  const desk=await new Desk([{name:"a",description:"",inputSchema:{type:"object"},call:async()=>({text:"안"})}]).open();
  t.after(()=>desk.close());
  const ask=headers=>fetch(desk.url,{method:"POST",headers,body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}).then(async r=>{await r.text();return r.status;});
  assert.equal(await ask({}),403);
  assert.equal(await ask({authorization:"Bearer x"}),403);
  assert.equal(await ask({authorization:desk.secret,origin:"https://evil.example"}),403);
  assert.equal(await ask({authorization:desk.secret}),200);
});
test("only connections that can keep looking are offered",()=>{
  assert.ok(supports(claude,"cli"));
  assert.ok(!supports(claude,"api"));assert.ok(supports({provider:{id:"google",cliId:"agy"}},"cli"));assert.ok(!supports({provider:{id:"google",cliId:"agy"}},"api"));assert.ok(!supports({provider:{id:"xai",cliId:"grok"}},"cli"));assert.ok(!supports(undefined,"cli"));
});

test("the sound classifier starts only when needed and is never cut off while loading",async()=>{
  // Ending the thread from outside at that moment used to end the whole app.
  const idle=new SoundNames("","");idle.close();assert.equal(idle.worker,undefined);
  await Promise.all([0,20,60].map(async late=>{
    const names=new SoundNames("",""),asked=names.read(new Int16Array(16000),0),{worker}=names;
    const left=new Promise(done=>worker.on("exit",done));
    worker.terminate=()=>assert.fail("cut off");
    asked.catch(()=>{});await new Promise(done=>setTimeout(done,late));names.close();
    await assert.rejects(asked,/분류/);await assert.rejects(names.read(new Int16Array(16000),0),/분류/);
    await left;
  }));
});
test("a verdict is about the film alone",()=>{
  const verdict=judge.readVerdict('말\n{"about":"a","stop":3,"fun":30,"slop":70,"professional":20,"against":"b","problems":[{"at":[1,2],"weight":"큼","what":"c","why":"d"}],"keep":["e"],"unknown":["음성 믹스 세밀함"]}');
  const note=judge.notes(verdict);
  assert.match(note,/1–2초, 큼\] c → d/);
  assert.match(note,/확인하지 못한 점[\s\S]*음성 믹스 세밀함/);
  assert.throws(()=>judge.readVerdict('{"fun":1,"slop":1,"professional":120,"problems":[]}'));
  const text=judge.facts({duration:10,width:1920,height:1080,every:.5,sound:true,lufs:-14,peakDb:-1,step:1,curve:[-15,-60,-62,-61,-14,-32,-14],sounds:[],lines:[{from:1,to:3.5,text:"안녕"}]},{cuts:[2,5],still:[],black:[],flashes:[]});
  assert.match(text,/소리가 거의 없는 구간\(2초 이상\): 1–4/);
  assert.match(text,/소리 크기가 급격히 변하는 지점: 5초\(-14→-32\), 6초\(-32→-14\)/);
  assert.match(text,/1–3\.5 안녕/);
});
test("a failed later revision keeps the already judged version instead of discarding it",async t=>{
  const dir=folder(t);
  let round=0;
  const work=new Studio({
    file:"src.mp4",directory:dir,parts:{materials:{fonts:()=>[]}},
    talk:async()=>({
      async send(msg){
        if(/원본 방송입니다/.test(msg.text))return "봤습니다";
        if(round===0){round++;return "<film>ok</film><done>첫 판</done>";}
        throw Error("CLI 일시 끊김");
      },
      async close(){},
    }),
  });
  work.seen={images:[],duration:30,width:1280,height:720,sound:false,every:5,cells:16,step:5,lines:[]};
  work.table=()=>({
    code:"",film:{width:320,height:180,fps:30,duration:10},
    async answer(){return {text:"ok",images:[],failed:false};},
    async build(){return this.film;},
    async stage(){return {async render(file){fs.writeFileSync(file,"mp4");}};},
    close(){},
  });
  work.judge=async()=>({about:"첫 판",stop:null,fun:70,slop:20,professional:65,against:"",problems:[{at:"전체",weight:"작음",what:"x",why:"y"}],keep:[],unknown:[]});
  const made=await work.make({title:"t",text:"body",seconds:[10,20]},{rounds:2});
  assert.equal(made.versions.length,1);
  assert.equal(made.best,0);
  assert.equal(made.versions[0].said,"첫 판");
});
test("a slow connection gets fewer rounds and no notes that nobody will use",async t=>{
  for(const [slow,versions,notes] of [[true,limits.patience+1,limits.patience],[false,limits.rounds+1,limits.rounds+1]]){
    const work=new Studio({file:"source.mp4",directory:folder(t),rest:0,parts:{materials:{fonts:()=>[]}},
      talk:async()=>({slow,async send({text}){return /원본 방송입니다/.test(text)?"봤습니다":"<done>끝</done>";},async close(){}})});
    work.seen={images:[],duration:30,width:2,height:2,sound:false,every:5,cells:6,step:5};
    work.table=()=>({code:"c",film:{duration:3},async answer(){return {text:"",images:[]};},async build(){},async stage(){return {async render(file){fs.writeFileSync(file,"mp4");}};},close(){}});
    let judged=0,compared=0;
    work.judge=async()=>{judged++;return {about:"",stop:null,fun:1,slop:1,professional:1,against:"",problems:[],keep:[],unknown:[]};};
    work.compare=async()=>{compared++;return {better:"same"};};
    const made=await work.make({title:"t",text:"body",seconds:[10,20]},{code:"c"});
    assert.deepEqual([made.versions.length,judged,compared],[versions,notes,versions-1]);
  }
});
test("a version is handed over before anyone looks at it, and a crash afterwards costs nothing",async t=>{
  const work=new Studio({file:"source.mp4",directory:folder(t),rest:0,parts:{materials:{fonts:()=>[]}},
    talk:async()=>({async send({text}){return /원본 방송입니다/.test(text)?"봤습니다":"<done>끝</done>";},async close(){}})});
  work.seen={images:[],duration:30,width:2,height:2,sound:false,every:5,cells:6,step:5};
  work.table=()=>({code:"c",film:{duration:3},async answer(){return {text:"",images:[]};},async build(){},async stage(){return {async render(file){fs.writeFileSync(file,"mp4");}};},close(){}});
  const seen=[];let looks=0;
  work.judge=async()=>{looks++;throw Error("창이 멈췄습니다");};
  const made=await work.make({title:"t",text:"body",seconds:[10,20]},{code:"c",finished:async v=>{seen.push([v.code,looks]);}});
  assert.deepEqual(seen,[["c",0]]);assert.equal(looks,2,"a passing failure is tried once more");
  assert.deepEqual([made.versions.length,made.best],[1,0]);
  work.compare=async()=>{throw Error("창이 멈췄습니다");};
  assert.equal(await work.best([{file:"1"},{file:"2"},{file:"3"}],"f"),2,"without a comparison the version that answered the notes stays");
  work.signal=AbortSignal.abort(Error("취소"));
  await assert.rejects(work.best([{file:"1"},{file:"2"}],"f"),/취소/);
});
const offer=(title,extra="")=>'<concept title="'+title+'" at="3,9,20" '+extra+'><pitch>누가 무엇을 기다린다</pitch><style>조용한 화면</style><fit>이 방송에만 있는 일</fit>\n'+"처음부터 끝까지의 계획. ".repeat(12)+"</concept>";
test("a trend counts only when its address came from the search or is a real video",async t=>{
  const row=url=>({title:"느린 도입",url,source:"",date:"2026-11",body:"말하기 전에 화면부터 보여 준다."}),seen=new Set(["https://real.example/a","http://plain.example/b"]);
  const asked=[];
  t.mock.method(globalThis,"fetch",async url=>{asked.push(new URL(url).searchParams.get("url"));return {ok:url.includes("realvideo01"),status:404};});
  const found=await trends.read([row("https://real.example/a"),row("https://invented.example/c"),row("http://plain.example/b"),row("없음"),
    row("https://youtu.be/realvideo01?t=3"),row("https://www.youtube.com/shorts/fakevideo01"),row("https://www.youtube.com.evil.example/watch?v=realvideo01"),row("https://www.youtube.com/@channel")],seen);
  assert.deepEqual(found.map(t=>[t.url,t.source]),[["https://real.example/a","real.example"],["https://youtu.be/realvideo01?t=3","youtu.be"]]);
  assert.deepEqual(asked,["https://www.youtube.com/watch?v=realvideo01","https://www.youtube.com/watch?v=fakevideo01"],"only YouTube is asked, and only about videos");
  await assert.rejects(trends.read([row("https://invented.example/c")],seen),/검색 결과/);
  const known=[{id:"x"},{id:"y"}],again=async n=>(await trends.read([{...row("https://real.example/a"),again:n}],seen,undefined,known))[0].again;
  assert.deepEqual([await again("2"),await again(""),await again("9"),await again("없음")],["y",undefined,undefined,undefined]);
});
test("Codex reaches the web only in the conversation that searches",async t=>{
  const runs=[],directory=folder(t),args=["-c",'web_search="disabled"',"exec","-"];
  const service={envFor:()=>({}),modelRows:()=>[],writeAdapterFiles(){},runCli:async run=>{runs.push(run.args);return "답";}};
  const start=(web,plan=args)=>open({service,adapter:{provider:{id:"openai"},cli:{analysisPlan:()=>({args:plan,promptMode:"stdin"})}},provider:{},directory,system:"s",web});
  const editor=start(),scout=start(true);
  assert.equal(editor.web,false);assert.equal(scout.web,true);
  await editor.send({text:"a"});await scout.send({text:"b"});
  assert.deepEqual(runs.map(r=>r[1]),['web_search="disabled"','web_search="live"']);
  assert.equal(args[1],'web_search="disabled"');
  await assert.rejects(start(true,["exec","-"]).send({text:"c"}),/검색할 수 없습니다/);
});
test("each offer has what the chooser reads, what the maker needs, and a real scene",()=>{
  const wanted={count:2,seconds:[60,120],duration:30,trends:[{title:"느린 도입",url:"https://real.example/a",source:"s",date:"",text:"화면부터"}]};
  const rows=(...texts)=>parse(texts.join("\n"));
  const [first,second]=editor.offers(rows(offer("하나",'trend="1"'),offer("둘")),wanted);
  assert.equal(first.pitch,"누가 무엇을 기다린다");assert.deepEqual(first.at,[3,9,20]);assert.equal(first.trends[0].url,"https://real.example/a");
  assert.match(first.text,/계획[\s\S]*화면부터/);assert.deepEqual(second.trends,[]);
  assert.throws(()=>editor.offers(rows(offer("하나")),wanted),/2개/);
  assert.throws(()=>editor.offers(rows(offer("하나"),offer("둘",'trend="7"')),wanted),/없는 번호/);
  assert.throws(()=>editor.offers(rows(offer("하나",'trend="1"'),offer("둘")),{...wanted,chose:true}),/“둘”이 쓴 흐름이 없습니다/);
  assert.throws(()=>editor.offers(rows(offer("하나"),offer("둘").replace("3,9,20","3,9,99")),wanted),/시각 세 곳/);
  assert.throws(()=>editor.offers(rows(offer("하나"),offer("둘").replace(/<fit>.*<\/fit>/,"")),wanted),/<fit>/);
});
function proposing(t,{web=true,search}={}){
  const talks={},stages=[],did=[];
  const work=new Studio({file:"비밀 경로.mp4",directory:folder(t),parts:{materials:{fonts:()=>[]}},report:v=>v.did?did.push(v.did):stages.push(v.stage),
    talk:async(role,system,options={})=>{
      const talk=talks[role]={role,system,options,heard:[],seen:new Set(["https://real.example/a"]),...(role==="scout"&&web?{web:true}:{}),async close(){},
        async send({text}){
          talk.heard.push(text);
          if(role==="scout"){if(search)throw Error(search);return '<trend title="느린 도입" url="https://real.example/a" source="s" date="2026-11">화면부터</trend>';}
          if(/원본 방송입니다/.test(text))return "봤습니다";
          if(/<kind>/.test(text))return "<kind>넷이 하는 게임 방송</kind>";
          return offer("하나",/느린 도입/.test(text)?'trend="1"':"")+offer("둘");
        }};
      return talk;
    }});
  work.seen={images:[],duration:30,width:2,height:2,sound:false,every:5,cells:6,step:5};
  work.table=()=>({info:{duration:30},async source(){return {ask:async(_n,o)=>[Buffer.from("strip:"+o.times)]};},async answer(){return {text:"",images:[]};},close(){}});
  return {work,talks,stages,did};
}
test("the recording is seen first, then trends are searched knowing only its kind, then concepts are offered",async t=>{
  const {work,talks,stages,did}=proposing(t),kept={id:"k",title:"빠른 컷",at:"2025-03-02T00:00:00Z",when:"2025년 봄",state:"널리 쓰임",text:"쉬지 않는 컷",before:[]};
  const {found,concepts}=await work.propose({count:2,search:true,trends:[kept],learn:async rows=>[{...rows[0],id:"n",at:"2026-12-01T00:00:00Z",before:[]},kept],earlier:[{title:"전에 낸 것",pitch:"다른 이야기"}]});
  assert.deepEqual(stages,["trends","concepts"]);assert.deepEqual(did,["트렌드 1개를 찾음"]);
  talks.scout.onSearch("토크 편집");assert.equal(did.at(-1),"“토크 편집” 검색");
  assert.deepEqual(talks.scout.options,{web:true});assert.deepEqual(talks.editor.options,{});
  assert.match(talks.scout.heard[0],/넷이 하는 게임 방송[\s\S]*1\. 빠른 컷 \(2025년 봄, 널리 쓰임, 2025-03-02 확인\)/);
  assert.doesNotMatch(talks.scout.system+talks.scout.heard.join(),/비밀/);
  assert.match(talks.editor.heard.at(-1),/느린 도입[\s\S]*빠른 컷[\s\S]*전에 낸 것/);
  assert.equal(found.length,1);assert.equal(concepts[0].trends[0].title,"느린 도입");
  assert.equal(Buffer.from(concepts[0].strip,"base64").toString(),"strip:3,9,20");
});
test("without the web concepts are still offered, and nothing is searched unless asked",async t=>{
  for(const options of [{web:false},{search:"검색 실패"}]){
    const {work,talks}=proposing(t,options),result=await work.propose({count:2,search:true,learn:()=>assert.fail("nothing was found")});
    assert.deepEqual(result.found,[]);assert.equal(result.concepts.length,2);
    assert.match(talks.editor.heard.at(-1),/조사하지 못했습니다/);
  }
  const {work,talks,stages}=proposing(t),kept=[{id:"k",title:"느린 도입",at:"2026-12-01T00:00:00Z",state:"다시 뜨는 중",text:"화면부터",before:[{at:"2024-05-01T00:00:00Z",when:"2024년",state:"질려 함"}]}];
  assert.equal((await work.propose({count:2,trends:kept,chose:false})).concepts[0].trends[0].title,"느린 도입");
  assert.match(talks.editor.heard.at(-1),/다시 뜨는 중[\s\S]*지난 기록: 2024년, 질려 함, 2024-05-01 확인/);
  assert.equal(talks.scout,undefined);assert.deepEqual(stages,["concepts"]);
});
function studio(t,choice){
  const work=Object.create(Studio.prototype);
  Object.assign(work,{report(){},compared:[]});
  work.compare=async(a,b)=>{work.compared.push([a,b]);return {better:choice(a,b)};};
  return work;
}
test("a revision replaces the film only when a viewer prefers it",async t=>{
  const files=[{file:"1"},{file:"2"},{file:"3"}];
  assert.equal(await studio(t,(a,b)=>a==="1"?"A":b==="1"?"B":"same").best(files,"f"),0);
  assert.equal(await studio(t,(a,b)=>a==="2"?"A":b==="2"?"B":"same").best(files,"f"),1);
  const work=studio(t,()=>"A");
  await work.best(files,"f");
  assert.notEqual(work.compared[0][0],"1","the newer film is not always shown second");
});

test("a film to edit like is watched once, shown after the recording, and can be looked at again",async t=>{
  const {work,talks,stages,did}=proposing(t),asked=[];let kept,watched=0;
  const judging=require("../electron/studio/judge.cjs"),{watch}=judging;t.after(()=>{judging.watch=watch;});
  judging.watch=async()=>{watched++;return {text:"36초, 받아쓴 말",images:["ref"],survey:{}};};
  work.model=reference=>({info:{duration:reference.long||36},async source(){},close(){},async answer(calls){asked.push(...calls);return {text:"[그림 1] source 0–2초",images:["r1"]};}});
  const reference={id:"r",keep:{read:async()=>kept||Promise.reject(Error("없음")),write:async seen=>{kept=seen;}},same:async()=>true};
  await work.propose({count:2,reference});
  assert.match(talks.editor.heard[0],/원본 방송입니다/);assert.match(talks.editor.heard[1],/36초, 받아쓴 말[\s\S]*방식이지 내용이 아닙니다/);
  assert.match(talks.editor.heard[2],/컨셉 2가지/);assert.deepEqual(stages.slice(0,1),["reference"]);assert.match(did.join(),/참고 영상을 처음부터/);
  // Kept with the concepts: neither watched again nor needed on disk.
  work.models.clear();reference.same=async()=>false;await work.propose({count:2,reference});assert.equal(watched,1);
  const both=await work.watched({async answer(calls){assert.deepEqual(calls.map(c=>c.of),["source"]);return {text:"[그림 1] source 5초",images:["s1"]};}},work.model(reference))(
    [{name:"look",of:"reference"},{name:"look",of:"source",at:"5"}]);
  assert.deepEqual(both.images,["s1","r1"]);assert.match(both.text,/\[그림 1\] source 5초[\s\S]*참고 영상:\n\[그림 2\]/);
  assert.equal(asked[0].of,"source");assert.match(did.at(-1),/방송 장면 확인: 00:00:05 \/ 참고 영상 확인/);
  // A PC that could not write the words down tries again only while the file is there.
  kept={...kept,partial:true};work.models.clear();await work.propose({count:2,reference});assert.equal(watched,1);
  reference.same=async()=>true;work.models.clear();await work.propose({count:2,reference});assert.deepEqual([watched,kept.partial],[2,false]);reference.same=async()=>false;
  await assert.rejects(work.propose({count:2,reference:{...reference,id:"gone",keep:{read:async()=>{throw Error("없음");}}}}),/찾을 수 없거나/);
  await assert.rejects(work.propose({count:2,reference:{...reference,id:"long",long:9999,same:async()=>true,keep:{read:async()=>{}}}}),/10분 이내/);
  assert.match(editor.again("말",true),/참고 영상의 방식은 지키세요/);assert.doesNotMatch(editor.again("말"),/참고 영상/);
});
test("a request is bounded",()=>{
  assert.deepEqual(options({}).seconds,[60,120]);
  assert.throws(()=>options({picks:Array.from({length:limits.films+1},(_,i)=>i)}));assert.deepEqual(options({picks:["a","a"]}).picks,["a"]);assert.throws(()=>options({seconds:[90,30]}));assert.throws(()=>options({seconds:[60,99999]}));
  assert.throws(()=>options({brief:"가".repeat(2001)}));
  assert.deepEqual([options({}).trends,options({trends:["a","a"]}).trends,options({}).study,options({study:" "}).study],["library",["a"],undefined,""]);
  for(const wrong of ["모두",[],{},null,Array.from({length:limits.shown+1},(_,i)=>i)])assert.throws(()=>options({trends:wrong}),/트렌드/);
  assert.throws(()=>options({study:"가".repeat(501)}));
});
const storage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from("sealed:"+Buffer.from(s).toString("base64")),decryptString:b=>Buffer.from(String(b).slice(7),"base64").toString()};
function shelf(t){
  const root=folder(t),{VideoProjects}=require("../electron/video-projects.cjs"),projects=new VideoProjects(root,storage);
  const source=path.join(root,"방송.mp4");
  fs.writeFileSync(source,"original");
  const id="11111111-1111-4111-8111-111111111111";
  projects.save(null,{clips:[{id,file:source,size:8,modified:1,duration:60000,notes:[],ideas:[]}],active:id,revision:0});
  const films=new Films({root,projects,storage,speech:{missing(){},fetch:async()=>{},bench:async()=>{}}});
  const made=path.join(root,"made.mp4");
  fs.writeFileSync(made,"film");
  const version={file:made,code:"비밀 코드",said:"끝",duration:70,width:2,height:2,fps:30,verdict:{}};
  const film={concept:{title:"제목",text:"**무엇인가.** 산타를 기다리는 네 사람의 **그림책**입니다.",seconds:[60,120]},version,versions:[version]};
  return {root,projects,films,id,source,film,clip:()=>projects.read(null).clips[0]};
}
test("what was tried on the way to a film is taken away, never the film or the recording",async t=>{
  const {projects,films,id,source,film,clip}=shelf(t),row={},own=films.folder(id);
  await films.keep({...film,clip:clip(),session:null,valid(){},job:{model:"m"},row,folder:own});
  const first=row.id,remove=films.remove;
  // Someone is watching the first version when the better one arrives.
  films.remove=()=>{throw Error("EBUSY");};
  await films.keep({...film,clip:clip(),session:null,valid(){},job:{model:"m"},row,folder:own});
  films.remove=remove;
  fs.mkdirSync(path.join(own,"work-old"));fs.writeFileSync(path.join(own,"work-old","film-1.mp4"),"try");
  for(const name of ["overview-8-1.enc","concepts-8-1.enc","reference-"+"a".repeat(32)+".enc"])fs.writeFileSync(path.join(own,name),"kept");
  const list=()=>films.handle("video-films",{projects,session:null,payload:{clipId:id}});
  films.working="job";await list();assert.ok(fs.existsSync(path.join(own,first+".mp4")),"nothing goes while a film is being made");
  films.working="";
  assert.deepEqual((await list()).films.map(f=>f.id),[row.id]);
  assert.deepEqual(fs.readdirSync(own).sort(),[row.id+".enc",row.id+".mp4","concepts-8-1.enc","overview-8-1.enc","reference-"+"a".repeat(32)+".enc"].sort());
  assert.equal(fs.readFileSync(source,"utf8"),"original");
});
test("a finished film is kept beside the project, sealed, and never by path",async t=>{
  const {projects,films,id,source,film,clip}=shelf(t),row={};
  await films.keep({...film,clip:clip(),session:null,valid(){},job:{model:"m"},row,folder:films.folder(id)});
  const {films:list}=await films.handle("video-films",{projects,session:null,payload:{clipId:id}});
  assert.equal(list.length,1);assert.equal(list[0].about,"산타를 기다리는 네 사람의 그림책입니다.");assert.equal(list[0].url,row.url);
  assert.ok(!JSON.stringify(list).includes(path.basename(path.dirname(source))));
  assert.equal(await (await projects.stream(new Request(list[0].url))).text(),"film");
  assert.ok(!("films" in projects.view(null,projects.read(null)).current));
  assert.notEqual(projects.view(null,projects.read(null)).current.url,list[0].url);
  assert.ok(!fs.readFileSync(path.join(films.folder(id),list[0].id+".enc"),"utf8").includes("비밀"));
  const saved=path.join(path.dirname(source),"out.mp4"),dialog={showSaveDialog:async()=>({filePath:saved}),showMessageBox:async()=>({response:1})};
  const call=action=>films.handle(action,{projects,session:null,payload:{clipId:id,filmId:list[0].id},dialog,check(){}});
  await call("video-films-export");
  assert.equal(fs.readFileSync(saved,"utf8"),"film");
  await assert.rejects(call("video-films-export"),/같은 이름/);
  assert.deepEqual((await call("video-films-remove")).films,[]);
  assert.equal((await projects.stream(new Request(list[0].url))).status,404);
  forget(projects,id);
  assert.ok(!fs.existsSync(path.join(projects.directory,"films",id)));
  forget(projects,"..");
  assert.equal(fs.readFileSync(source,"utf8"),"original");
});
test("work that stops halfway leaves the last finished version, and finished work leaves only the best",async t=>{
  const {projects,films,id,clip,film}=shelf(t),row=()=>projects.read(null).clips[0].films||[];
  films.materials.fetch=async()=>{};films.materials.path=()=>"";films.speech.bench=async()=>{};
  await films.offers(clip()).write({concepts:[{...idea("하나"),id:"c"}]});
  const stale=path.join(films.folder(id),"work-gone");fs.mkdirSync(stale);fs.writeFileSync(path.join(stale,"0-1.mp4"),"x");
  const versions=["첫 판 코드","둘째 판 코드"].map(code=>({...film.version,code})),shown=[];
  let end;
  t.mock.method(Studio.prototype,"make",async(_concept,{finished})=>{
    for(let i=0;i<2;i++){await finished(versions[i],versions.slice(0,i+1));shown.push(films.list(clip()).length);}
    return end();
  });
  const run=signal=>films.work({signal,talk:null,report(){},job:{id:"j"+shown.length,model:"m"},clip:clip(),session:null,valid(){},wanted:options({picks:["c"]}),signature:"s"});
  const files=()=>fs.readdirSync(films.folder(id)).filter(f=>f.endsWith(".mp4")).length;
  const code=async()=>(await films.sealed(path.join(films.folder(id),row()[0].id+".enc")).read()).code;
  end=()=>{throw Error("메모리가 부족합니다");};
  await assert.rejects(run(new AbortController().signal),/메모리/);
  assert.deepEqual(shown,[0,0],"a version still being worked on is not listed as a finished film");
  assert.deepEqual([row().length,files(),films.list(clip())[0].draft,await code()],[1,1,true,"둘째 판 코드"]);
  const stop=new AbortController();end=()=>{stop.abort(Error("취소"));stop.signal.throwIfAborted();};
  await assert.rejects(run(stop.signal),/취소/);assert.equal(row().length,2);
  end=()=>({versions,best:0});await run(new AbortController().signal);
  assert.deepEqual([row().length,files(),films.list(clip())[0].draft,await code()],[3,3,false,"첫 판 코드"]);
  assert.ok(!fs.readdirSync(films.folder(id)).some(f=>f.startsWith("work-")),"leftovers of a sudden shutdown are cleared");
});
test("cancelling while another film is being put away loses nothing",async t=>{
  const {projects,films,id,clip,film}=shelf(t);
  films.materials.fetch=async()=>{};films.materials.path=()=>"";films.speech.bench=async()=>{};
  await films.offers(clip()).write({concepts:["a","b"].map(id=>({...idea(id),id}))});
  const stop=new AbortController(),keep=films.keep;let copied,go;
  const midway=new Promise(done=>copied=done),later=new Promise(done=>go=done);
  // The file is there, but the project does not name it yet.
  films.keep=async function(args){await fs.promises.copyFile(args.version.file,path.join(args.folder,"22222222-2222-4222-8222-222222222222.mp4"));copied();await later;
    const present=fs.existsSync(path.join(args.folder,"22222222-2222-4222-8222-222222222222.mp4"));await keep.call(this,args);assert.ok(present,"the copy was taken away while it was being kept");kept=present;};
  let kept=false;
  t.mock.method(Studio.prototype,"make",async({id},{finished})=>{
    if(id==="a"){await finished(film.version,[film.version]);stop.signal.throwIfAborted();}
    await midway;stop.abort(Error("취소"));stop.signal.throwIfAborted();
  });
  const work=films.work({signal:stop.signal,talk:null,report(){},job:{id:"j",model:"m"},clip:clip(),session:null,valid(){},wanted:options({picks:["a","b"]}),signature:"s"});
  const over=assert.rejects(work,/취소/);
  await midway;await new Promise(done=>setTimeout(done,50));
  await films.handle("video-films",{projects,session:null,payload:{clipId:id}});
  go();await over;await new Promise(done=>setTimeout(done,50));
  assert.ok(kept);assert.equal(clip().films.length,1);
  assert.ok(fs.existsSync(path.join(films.folder(id),clip().films[0].id+".mp4")));
});
const idea=(title,extra={})=>({title,pitch:title+" 소개",style:"느낌",fit:"이유",at:[1,2,3],seconds:[60,120],strip:"eA==",trends:[{title:"흐름",url:"https://real.example/a",source:"s",date:""}],text:"비밀 계획",...extra});
const found=[{title:"흐름",url:"https://real.example/a",source:"s",date:"",text:"설명"}];
test("trends pile up by date for every recording, so a comeback shows",async t=>{
  const {projects,films,id,root}=shelf(t),{library}=films,on=(title,state,extra)=>[{title,state,url:"https://real.example/"+state,source:"s",date:"",when:"",text:state,...extra}];
  await library.learn(on("느린 도입","널리 쓰임"),new Date("2024-03-01"));
  await library.learn(on("빠른 컷","떠오르는 중"),new Date("2025-06-01"));
  const [,slow]=await library.read();
  await library.learn(on("느린  도입","질려 함"),new Date("2025-01-01"));
  // The one who searches may call it something else and point at the entry.
  await Promise.all([library.learn(on("풍경부터","다시 뜨는 중",{again:slow.id}),new Date("2026-12-01")),library.learn(on("긴 정적","떠오르는 중"),new Date("2026-12-02"))]);
  const kept=await library.read();
  assert.deepEqual(kept.map(t=>[t.title,t.seen.map(s=>s.state).join()]),[["긴 정적","떠오르는 중"],["느린 도입","다시 뜨는 중,질려 함,널리 쓰임"],["빠른 컷","떠오르는 중"]]);
  assert.deepEqual(latest(kept[1]).before.map(b=>b.state),["질려 함","널리 쓰임"]);assert.equal(latest(kept[1]).text,"다시 뜨는 중");
  const file=path.join(root,"editing-trends.enc");
  assert.ok(!fs.readFileSync(file,"utf8").includes("느린"));
  const opened=[],call=(action,payload,response=1)=>films.handle(action,{projects,session:null,payload:{clipId:id,...payload},shell:{openExternal:async url=>opened.push(url)},dialog:{showMessageBox:async()=>({response})}});
  const {trends:listed}=await call("video-films");
  assert.equal(listed.length,3);assert.ok(!JSON.stringify(listed).includes("https:"));
  await call("video-films-source",{trendId:slow.id,index:2});assert.deepEqual(opened,["https://real.example/널리 쓰임"]);
  await call("video-films-forget",{trendId:slow.id},0);assert.equal((await library.read()).length,3);
  await call("video-films-forget",{trendId:slow.id});assert.equal((await library.read()).length,2);
  forget(projects,id);assert.equal((await library.read()).length,2,"removing a recording's work keeps the trends");
  fs.writeFileSync(file,"sealed:broken");
  await assert.rejects(library.learn(on("새것","x")),/읽지 못했습니다/);assert.equal(fs.readFileSync(file,"utf8"),"sealed:broken");
  const unread=await call("video-films");assert.deepEqual(unread.trends,[]);assert.match(unread.trouble,/그대로 있습니다/);
});
test("looking up trends on their own tells the one who searches nothing of the recording",async t=>{
  const {films,id,clip}=shelf(t),heard=[],stages=[],boxes=[];
  const talk=async(role,system,options)=>({web:true,seen:new Set(["https://real.example/a"]),async close(){},async send({text}){
    heard.push(role+JSON.stringify(options)+system+text);return '<trend title="느린 도입" url="https://real.example/a" source="s" when="2026년" state="떠오르는 중">화면부터</trend>';}});
  films.materials.fetch=()=>assert.fail("nothing to download");
  const service={currentJob:()=>null,connection:()=>({provider:{id:"anthropic",name:"Claude"},config:{}})};
  assert.ok((await films.ask({clip:{...clip(),duration:0},session:null,payload:{study:"2023년 토크 편집"},caller:{webContents:{}},dialog:{showMessageBox:async()=>{boxes.push(1);return {response:0};}},check(){},service})).ticket);
  assert.equal(boxes.length,0,"nothing of the recording is sent, so there is nothing to agree to");
  let last;
  const run=study=>films.work({talk,report:s=>{last=s;stages.push(s.stage);},job:{id:"j"},clip:clip(),session:null,valid(){},wanted:options({study}),signature:"s"});
  await run("2023년 토크 편집");assert.deepEqual([last.basis,last.result.trends.length,last.result.again],[{study:"2023년 토크 편집"},1,0]);
  await run("");assert.deepEqual([last.result.trends.length,last.result.again],[1,1]);
  assert.match(heard[0],/^scout\{"web":true\}[\s\S]*2023년 토크 편집/);assert.match(heard[1],/1\. 느린 도입 \(2026년, 떠오르는 중/);
  assert.ok(!/방송\.mp4/.test(heard.join())&&stages.every(s=>s==="trends"));
  assert.equal((await films.library.read())[0].seen.length,2);
  assert.ok(!fs.readdirSync(films.folder(id)).some(f=>f.startsWith("work-")));
});
test("offered concepts are kept sealed, newest first, with the trends the user asked for",async t=>{
  const {projects,films,id,clip}=shelf(t),asked=[];
  const studio={propose:async wanted=>{asked.push(wanted);if(wanted.search)await wanted.learn(found);return {found:wanted.search?found:[],concepts:[idea("컨셉"+asked.length)]};}};
  const offerOnce=trends=>films.offer({studio,clip:clip(),valid(){},wanted:options({brief:"차분하게",trends}),signature:"s"});
  await offerOnce("search");await offerOnce();
  const [{id:one}]=await films.library.read();
  await offerOnce("none");await offerOnce([one]);await assert.rejects(offerOnce(["없는 것"]),/변경/);
  assert.deepEqual(asked.map(a=>[a.search,a.chose,a.trends.map(t=>t.title).join()]),[[true,false,""],[false,false,"흐름"],[false,false,""],[false,true,"흐름"]]);
  assert.equal(asked[1].earlier[0].title,"컨셉1");assert.equal(asked[1].brief,"차분하게");
  const {concepts}=await films.handle("video-films",{projects,session:null,payload:{clipId:id}});
  assert.deepEqual(concepts.map(c=>c.title),["컨셉4","컨셉3","컨셉2","컨셉1"]);
  assert.deepEqual(concepts.map(c=>[c.basis.from,c.basis.titles.join(),c.basis.count]),[["chosen","흐름",1],["none","",0],["library","",1],["search","",0]]);assert.equal(concepts[0].basis.brief,"차분하게");
  assert.ok(!concepts[0].missed&&!concepts[0].made);assert.ok(!JSON.stringify(concepts).includes("비밀 계획"));
  const file=path.join(films.folder(id),"concepts-8-1.enc");
  assert.ok(!fs.readFileSync(file,"utf8").includes("컨셉1"));
  for(let i=0;i<limits.offered;i++)await offerOnce();
  assert.equal((await films.choices(clip())).length,limits.offered);
});
test("what was seen of a reference stays with its concepts and films, sealed, and leaves with the last of them",async t=>{
  const {root,projects,films,id,clip,film}=shelf(t),caller={webContents:{}},boxes=[],picked=path.join(root,"비밀 참고.mp4");fs.writeFileSync(picked,"reference");
  films.materials.missing=async()=>[];
  const service={currentJob:()=>null,connection:()=>({provider:{id:"anthropic",name:"Claude"},config:{mode:"cli",model:"m",effort:"default"}})};
  const call=(action,payload={})=>films.handle(action,{projects,session:null,caller,check(){},valid(){},service,payload:{clipId:id,...payload},
    dialog:{showOpenDialog:async()=>({filePaths:[picked]}),showMessageBox:async(_w,box)=>{boxes.push(box);return {response:1};}}});
  const chosen=await call("video-films-reference");
  assert.equal(chosen.name,"비밀 참고.mp4");assert.ok(!JSON.stringify(chosen).includes(path.basename(root)));
  assert.equal(await (await projects.stream(new Request(chosen.url))).text(),"reference");
  await assert.rejects(call("video-films-ask",{reference:"../x"}),/변경/);
  await call("video-films-ask",{reference:chosen.id});assert.match(boxes[0].detail,/^참고 영상: 비밀 참고\.mp4[\s\S]*참고 영상도[\s\S]*받아쓴 말/);
  const studio={propose:async({reference})=>{await reference?.keep.write({text:"본 것",images:[]});return {found:[],concepts:[idea("닮은 것")]};}};
  const offer=reference=>films.offer({studio,clip:clip(),valid(){},wanted:options({trends:"none",reference}),signature:"s"});
  await offer(chosen.id);
  const files=()=>fs.readdirSync(films.folder(id)).filter(f=>f.startsWith("reference-")),[concept]=await films.choices(clip());
  assert.deepEqual([concept.reference.name,concept.basis.reference,files().length],["비밀 참고.mp4","비밀 참고.mp4",1]);
  assert.ok(!fs.readFileSync(path.join(films.folder(id),files()[0]),"utf8").includes("비밀"));
  // Another day, and the file has been moved away.
  films.references.clear();fs.rmSync(picked);
  const again=await films.reference(clip(),concept.reference.id);assert.equal((await again.keep.read()).text,"본 것");assert.equal(await again.same(),false);
  await films.keep({...film,concept:{...idea("닮은 것"),id:concept.id,reference:concept.reference},clip:clip(),session:null,valid(){},job:{model:"m"},row:{},folder:films.folder(id)});
  for(let i=0;i<limits.offered;i++)await offer();
  assert.equal(files().length,1,"a finished film may still be changed");
  await call("video-films-remove",{filmId:clip().films[0].id});await offer();assert.equal(files().length,0);
});
test("a source opens only from what was found, and choosing asks again only for another connection",async t=>{
  const {projects,films,id,clip,film}=shelf(t),caller={webContents:{}},boxes=[],opened=[];
  films.materials.missing=async()=>[];
  let model="m";
  const service={currentJob:()=>null,connection:()=>({provider:{id:"anthropic",name:"Claude"},config:{mode:"cli",model,effort:"default"}})};
  const call=(action,payload={})=>films.handle(action,{projects,session:null,caller,check(){},valid(){},service,payload:{clipId:id,...payload},
    shell:{openExternal:async url=>opened.push(url)},dialog:{showMessageBox:async(_w,box)=>{boxes.push(box);return {response:1};}}});
  const signature=JSON.stringify(["anthropic","cli","m","default"]);
  await films.offer({studio:{propose:async()=>({found:[],concepts:[idea("하나"),idea("둘")]})},clip:clip(),valid(){},wanted:options({}),signature});
  const [first]=await films.choices(clip());
  await call("video-films-source",{conceptId:first.id,index:0});
  assert.deepEqual(opened,["https://real.example/a"]);
  await assert.rejects(call("video-films-source",{conceptId:first.id,index:5}),/변경/);
  assert.ok((await call("video-films-ask",{picks:[first.id]})).ticket);assert.equal(boxes.length,0);
  model="other";
  assert.ok((await call("video-films-ask",{picks:[first.id]})).ticket);assert.match(boxes[0].message,/고른 영상 1편/);
  await assert.rejects(call("video-films-ask",{picks:["없는 것"]}),/변경/);
  // The film remembers which concept it came from.
  const offered=(await films.offers(clip()).read()).concepts[0];
  await films.keep({...film,concept:offered,clip:clip(),session:null,valid(){},job:{model:"m"},row:{},folder:films.folder(id)});
  const shown=await call("video-films");
  assert.deepEqual(shown.concepts.map(c=>c.made),[true,false]);assert.equal(shown.films[0].about,"하나 소개");
});
test("nothing is sent before consent, and consent covers one connection",async t=>{
  const {projects,films,id}=shelf(t),caller={webContents:{}},messages=[];
  films.materials.missing=async()=>["x"];films.speech.missing=()=>({megabytes:200,faster:1310});
  let response=0,model="m",started=0;
  const service={currentJob:()=>null,connection:()=>({provider:{id:"anthropic",name:"Claude"},config:{mode:"cli",model,effort:"default"}}),startWork:()=>{started++;return {id:"job"};}};
  const call=(action,payload={})=>films.handle(action,{projects,session:null,caller,check(){},valid(){},service,payload:{clipId:id,...payload},
    dialog:{showMessageBox:async(_w,box)=>{messages.push(box);return {response};}}});
  assert.deepEqual(await call("video-films-ask"),{canceled:true});
  await assert.rejects(call("video-films-run",{ticket:"x"}),/변경/);
  response=1;
  let {ticket}=await call("video-films-ask",{trends:"search"});
  assert.match(messages[1].detail,/장면[\s\S]*받아쓴 그 부분의 말[\s\S]*개인정보[\s\S]*음성[\s\S]*어떤 종류의 방송인지만[\s\S]*내려받습니다[\s\S]*받아쓰기 \(200MB\)/);
  assert.match(messages[1].checkboxLabel,/NVIDIA[\s\S]*1310MB/);
  model="other";
  await assert.rejects(call("video-films-run",{ticket}),/연결이 변경/);
  model="m";
  ({ticket}=await call("video-films-ask"));
  assert.doesNotMatch(messages.at(-1).detail,/웹 검색/,"a search is mentioned only when there is one");
  assert.deepEqual(await call("video-films-run",{ticket}),{id:"job"});
  await assert.rejects(call("video-films-run",{ticket}),/변경/);
  assert.equal(started,1);
});

function service(t,extra={}){
  const jobsDirectory=folder(t),released=[],value=Object.create(CommonAiService.prototype);
  Object.assign(value,{jobs:new Map(),jobsDirectory,released,emit(){},trimJobs(){},redact:s=>s,envFor:()=>({}),
    connection:()=>({selection:{functionId:"broadcast.video"},provider:{id:"anthropic",name:"Claude"},binding:{componentId:"anthropic"},descriptor:claude,mode:"cli",model:"m",effort:"default"}),
    components:{pin:async()=>({version:"1",adapter:{...claude,api:{normalizeUsage:()=>null}}}),release:()=>released.push("adapter")},
    runtime:{pin:async()=>"claude",release:()=>released.push("cli")},
    removeJobDirectory:dir=>fs.rmSync(dir,{recursive:true}),
    spawnImpl:()=>child((_m,reply)=>reply([{type:"assistant",message:{content:[{type:"text",text:"답"}]}},{type:"result",subtype:"success"}])),...extra});
  return value;
}
test("long work borrows the chosen connection and gives everything back",async t=>{
  const value=service(t);let said;
  const {id}=value.startWork({},{videoId:"v",work:async({talk,report})=>{said=await talk("editor","s").send({text:"하나"});report({stage:"films"});}});
  const job=value.jobs.get(id);
  await job.completion;
  assert.equal(said,"답");assert.equal(job.status,"completed");assert.equal(job.work.stage,"films");
  assert.deepEqual(value.released.sort(),["adapter","cli"]);
  assert.deepEqual(fs.readdirSync(value.jobsDirectory),[]);
});
test("failed work says why and still cleans up",async t=>{
  const value=service(t),{id}=value.startWork({},{work:async()=>{throw Error("글꼴을 받지 못했습니다.");}});
  await value.jobs.get(id).completion;
  assert.equal(value.jobs.get(id).status,"failed");assert.match(value.jobs.get(id).error,/글꼴/);
  assert.equal(value.released.length,2);
  value.connection=()=>({descriptor:claude,mode:"api"});
  assert.throws(()=>value.startWork({},{}),/CLI 연결/);
});
