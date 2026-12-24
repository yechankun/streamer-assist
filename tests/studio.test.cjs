"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {EventEmitter}=require("node:events"),{PassThrough}=require("node:stream");
const {parse,change,moments,Table,unknownFonts}=require("../electron/studio/table.cjs");
const {converse}=require("../electron/studio/converse.cjs");
const {ClaudeTalk,RepeatedTalk,open,supports}=require("../electron/studio/talk.cjs");
const {Studio}=require("../electron/studio/studio.cjs");
const {Films,options,spoken,forget}=require("../electron/studio/films.cjs");
const judge=require("../electron/studio/judge.cjs");
const trends=require("../electron/studio/trends.cjs"),editor=require("../electron/studio/editor.cjs");
const {limits}=require("../electron/studio/limits.cjs");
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
test("check flags blank frames, silent or clipped audio, loudness jumps, speech cuts, and unknown fonts",async()=>{
  const table=new Table({materials:{fonts:()=>[{family:"Noto Sans KR"}]}});
  table.lines=[{from:10,to:14,text:"안녕하세요 여러분 반갑습니다"}];
  table.code='export default {frame(ctx){ctx.font="bold 40px \'Missing Font\', sans-serif";}, async sound(a){}}';
  table.build=async()=>table.film={width:1920,height:1080,fps:30,duration:6};
  table.stage=async()=>({ask:async name=>{
    if(name==="probe")return {blank:12,total:12};
    if(name==="heard")return [[12,15]];
    if(name==="levels")return {lufs:-80,peakDb:0,clipped:80,step:1,curve:[-40,-20,-18,-18,-18,-18]};
  }});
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
  await talk.send({text:"찾아 주세요"});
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
test("only connections that can keep looking are offered",()=>{
  assert.ok(supports(claude,"cli"));
  assert.ok(!supports(claude,"api"));assert.ok(!supports({provider:{id:"google",cliId:"agy"}},"cli"));assert.ok(!supports(undefined,"cli"));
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
    file:"src.mp4",lines:[],directory:dir,parts:{materials:{fonts:()=>[]}},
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
  assert.throws(()=>editor.offers(rows(offer("하나"),offer("둘").replace("3,9,20","3,9,99")),wanted),/시각 세 곳/);
  assert.throws(()=>editor.offers(rows(offer("하나"),offer("둘").replace(/<fit>.*<\/fit>/,"")),wanted),/<fit>/);
});
function proposing(t,{web=true,search}={}){
  const talks={},stages=[];
  const work=new Studio({file:"비밀 경로.mp4",lines:[],directory:folder(t),parts:{materials:{fonts:()=>[]}},report:v=>stages.push(v.stage),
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
  work.seen={images:[],duration:30,width:2,height:2,sound:false,every:5,cells:6,step:5,lines:[{from:1,to:2,text:"비밀 대사"}]};
  work.table=()=>({info:{duration:30},async source(){return {ask:async(_n,o)=>[Buffer.from("strip:"+o.times)]};},async answer(){return {text:"",images:[]};},close(){}});
  return {work,talks,stages};
}
test("the recording is seen first, then trends are searched knowing only its kind, then concepts are offered",async t=>{
  const {work,talks,stages}=proposing(t),{trends:found,concepts}=await work.propose({count:2,earlier:[{title:"전에 낸 것",pitch:"다른 이야기"}]});
  assert.deepEqual(stages,["trends","concepts"]);
  assert.deepEqual(talks.scout.options,{web:true});assert.deepEqual(talks.editor.options,{});
  assert.match(talks.scout.heard[0],/넷이 하는 게임 방송/);
  assert.doesNotMatch(talks.scout.system+talks.scout.heard.join(),/비밀/);
  assert.match(talks.editor.heard.at(-1),/느린 도입[\s\S]*전에 낸 것/);
  assert.equal(found.length,1);assert.equal(concepts[0].trends[0].title,"느린 도입");
  assert.equal(Buffer.from(concepts[0].strip,"base64").toString(),"strip:3,9,20");
});
test("without the web concepts are still offered, and fresh findings are not searched again",async t=>{
  for(const options of [{web:false},{search:"검색 실패"}]){
    const {work,talks}=proposing(t,options),result=await work.propose({count:2});
    assert.deepEqual(result.trends,[]);assert.equal(result.concepts.length,2);
    assert.match(talks.editor.heard.at(-1),/조사하지 못했습니다/);
  }
  const {work,talks,stages}=proposing(t),known=[{title:"느린 도입",url:"https://real.example/a",source:"s",date:"",text:"화면부터"}];
  assert.equal((await work.propose({count:2,known})).trends,known);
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

test("a request is bounded and speech keeps only usable lines",()=>{
  assert.deepEqual(options({}).seconds,[60,120]);
  assert.throws(()=>options({picks:Array.from({length:limits.films+1},(_,i)=>i)}));assert.deepEqual(options({picks:["a","a"]}).picks,["a"]);assert.throws(()=>options({seconds:[90,30]}));assert.throws(()=>options({seconds:[60,99999]}));
  assert.throws(()=>options({brief:"가".repeat(2001)}));
  assert.deepEqual(spoken([[0,1500," 안녕 ",2],[5,2,"x"],[1000,2000,""],[0,9e9,"x"]],10000),[{from:0,to:1.5,text:"안녕",voice:2}]);
  assert.equal(spoken(undefined,1),undefined);
});
const storage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from("sealed:"+Buffer.from(s).toString("base64")),decryptString:b=>Buffer.from(String(b).slice(7),"base64").toString()};
function shelf(t){
  const root=folder(t),{VideoProjects}=require("../electron/video-projects.cjs"),projects=new VideoProjects(root,storage);
  const source=path.join(root,"방송.mp4");
  fs.writeFileSync(source,"original");
  const id="11111111-1111-4111-8111-111111111111";
  projects.save(null,{clips:[{id,file:source,size:8,modified:1,duration:60000,notes:[],ideas:[]}],active:id,revision:0});
  const films=new Films({root,projects,storage,speech(){}});
  const made=path.join(root,"made.mp4");
  fs.writeFileSync(made,"film");
  const film={concept:{title:"제목",text:"**무엇인가.** 산타를 기다리는 네 사람의 **그림책**입니다.",seconds:[60,120]},best:0,versions:[{file:made,code:"비밀 코드",said:"끝",duration:70,width:2,height:2,fps:30,verdict:{}}]};
  return {root,projects,films,id,source,film,clip:()=>projects.read(null).clips[0]};
}
test("a finished film is kept beside the project, sealed, and never by path",async t=>{
  const {projects,films,id,source,film,clip}=shelf(t),row={};
  await films.keep({made:film,clip:clip(),session:null,valid(){},job:{model:"m"},row,folder:films.folder(id)});
  const {films:list,known}=await films.handle("video-films",{projects,session:null,payload:{clipId:id}});
  assert.equal(known,false);assert.equal(list.length,1);assert.equal(list[0].about,"산타를 기다리는 네 사람의 그림책입니다.");assert.equal(list[0].url,row.url);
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
const idea=(title,extra={})=>({title,pitch:title+" 소개",style:"느낌",fit:"이유",at:[1,2,3],seconds:[60,120],strip:"eA==",trends:[{title:"흐름",url:"https://real.example/a",source:"s",date:""}],text:"비밀 계획",...extra});
const found=[{title:"흐름",url:"https://real.example/a",source:"s",date:"",text:"설명"}];
test("offered concepts are kept sealed, newest first, and recent findings are reused",async t=>{
  const {projects,films,id,clip}=shelf(t),asked=[];
  const studio={propose:async wanted=>{asked.push(wanted);return {trends:found,concepts:[idea("컨셉"+asked.length)]};}};
  const offerOnce=()=>films.offer({studio,clip:clip(),valid(){},wanted:options({brief:"차분하게"}),signature:"s"});
  await offerOnce();await offerOnce();
  assert.equal(asked[0].known,undefined);assert.deepEqual(asked[1].known,found);
  assert.equal(asked[1].earlier[0].title,"컨셉1");assert.equal(asked[1].brief,"차분하게");
  const {concepts}=await films.handle("video-films",{projects,session:null,payload:{clipId:id}});
  assert.deepEqual(concepts.map(c=>c.title),["컨셉2","컨셉1"]);
  assert.ok(concepts[0].searched&&!concepts[0].made);assert.ok(!JSON.stringify(concepts).includes("비밀 계획"));
  const file=path.join(films.folder(id),"concepts-8-1.enc");
  assert.ok(!fs.readFileSync(file,"utf8").includes("컨셉1"));
  const shelfFile=films.offers(clip()),kept=await shelfFile.read();
  await shelfFile.write({...kept,searchedAt:new Date(Date.now()-(limits.fresh+1)*86400000).toISOString()});
  for(let i=0;i<limits.offered;i++)await offerOnce();
  assert.equal(asked[2].known,undefined,"old findings are looked up again");
  assert.equal((await films.choices(clip())).length,limits.offered);
});
test("a source opens only from what was found, and choosing asks again only for another connection",async t=>{
  const {projects,films,id,clip,film}=shelf(t),caller={webContents:{}},boxes=[],opened=[];
  films.materials.missing=async()=>[];
  let model="m";
  const service={currentJob:()=>null,connection:()=>({provider:{id:"anthropic",name:"Claude"},config:{mode:"cli",model,effort:"default"}})};
  const call=(action,payload={})=>films.handle(action,{projects,session:null,caller,check(){},valid(){},service,payload:{clipId:id,...payload},
    shell:{openExternal:async url=>opened.push(url)},dialog:{showMessageBox:async(_w,box)=>{boxes.push(box);return {response:1};}}});
  const signature=JSON.stringify(["anthropic","cli","m","default"]);
  await films.offer({studio:{propose:async()=>({trends:found,concepts:[idea("하나"),idea("둘")]})},clip:clip(),valid(){},wanted:options({}),signature});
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
  await films.keep({made:{...film,concept:offered},clip:clip(),session:null,valid(){},job:{model:"m"},row:{},folder:films.folder(id)});
  const shown=await call("video-films");
  assert.deepEqual(shown.concepts.map(c=>c.made),[true,false]);assert.equal(shown.films[0].about,"하나 소개");
});
test("nothing is sent before consent, and consent covers one connection",async t=>{
  const {projects,films,id}=shelf(t),caller={webContents:{}},messages=[];
  films.materials.missing=async()=>["x"];
  let response=0,model="m",started=0;
  const service={currentJob:()=>null,connection:()=>({provider:{id:"anthropic",name:"Claude"},config:{mode:"cli",model,effort:"default"}}),startWork:()=>{started++;return {id:"job"};}};
  const call=(action,payload={})=>films.handle(action,{projects,session:null,caller,check(){},valid(){},service,payload:{clipId:id,...payload},
    dialog:{showMessageBox:async(_w,box)=>{messages.push(box);return {response};}}});
  assert.deepEqual(await call("video-films-ask"),{canceled:true});
  await assert.rejects(call("video-films-run",{ticket:"x"}),/변경/);
  response=1;
  let {ticket}=await call("video-films-ask");
  assert.match(messages[1].detail,/장면[\s\S]*대사[\s\S]*개인정보[\s\S]*음성[\s\S]*어떤 종류의 방송인지만[\s\S]*내려받습니다/);
  model="other";
  await assert.rejects(call("video-films-run",{ticket}),/연결이 변경/);
  model="m";
  ({ticket}=await call("video-films-ask"));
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
