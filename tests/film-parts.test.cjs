"use strict";
// What an editor receives with a finished film: where every moment came from,
// captions, a project file, and a folder that never replaces an earlier one.
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {runs,stretches,srt,csv,project,clock}=require("../electron/studio/timeline.cjs");
const {pack}=require("../electron/studio/handoff.cjs"),{Stage}=require("../electron/studio/stage.cjs");
const {Films}=require("../electron/studio/films.cjs"),{CommonAiService}=require("../electron/ai-service.cjs");
const folder=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),"parts-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
const count=(n,make)=>Array.from({length:n},(_,i)=>make(i));

test("frames become shots: a jump, slow motion, a still, a split screen and reverse play",()=>{
  const shots=[
    ...count(30,i=>[10+i/30]),               // as recorded
    ...count(30,i=>[50+i/60]),               // half speed elsewhere
    ...count(15,()=>[70]),                   // a still
    ...count(30,i=>[100+i/30,200+i/30]),     // two places at once
    ...count(5,()=>[]),                      // nothing of the recording
    ...count(30,i=>[90-i/30]),               // backwards
  ];
  const rows=runs(shots,30).map(r=>[r.from,r.to,+r.low.toFixed(2),+r.high.toFixed(2),r.speed]);
  assert.deepEqual(rows,[[0,30,10,11,1],[30,60,50,50.52,.5],[60,75,70,70.03,0],[75,105,100,101,1],[75,105,200,201,1],[110,140,89.03,90.03,-1]]);
  // Two neighbouring frames blended together are one shot, and small steps of a
  // 60 fps recording in a 30 fps film are not jumps.
  assert.equal(runs(count(60,i=>[5+i/60,5+i/60+1/30]),60).length,1);
  assert.equal(runs(count(60,i=>[5+Math.round(i*2)/60]),30).length,1);
  assert.deepEqual(runs([...count(40,i=>[8+i/10]),...count(20,i=>[12-i/10])],10).map(r=>[r.from,r.to,r.speed]),[[0,41,1],[41,60,-1]]);
  // Twelve pictures a second in a 60 fps film, at normal and at half speed.
  for(const speed of [1,.5]){
    const held=runs([...count(120,i=>[5+Math.floor(i/5)/12*speed]),...count(60,i=>[30+Math.floor(i/5)/12])],60);
    assert.deepEqual(held.map(r=>[r.from,r.to,r.speed,r.steady]),[[0,120,speed,true],[120,180,1,true]]);
  }
  assert.equal(runs([...count(60,()=>[5]),...count(60,()=>[5.4])],60).length,2,"a second still is another shot");
  assert.deepEqual(runs([],30),[]);
});
test("clips cover every stretch used once, with room to trim, inside the recording",()=>{
  assert.deepEqual(stretches([[10,12],[13,14],[1,2],[100,101],[0,5000]],102,{handle:2,longest:600}),[[0,4],[8,16],[98,102]]);
  assert.equal(stretches(count(200,i=>[i*5,i*5+5]),2000,{handle:2,longest:600}).every(([a,b])=>b-a<=600),true);
});
test("captions and tables survive quotes, line breaks and formulas",()=>{
  assert.equal(clock(3661.5),"01:01:01,500");
  assert.equal(srt([{from:0,to:15,texts:[]},{from:30,to:75,texts:["첫 줄","둘째"]}],30),"1\r\n00:00:01,000 --> 00:00:02,500\r\n첫 줄\r\n둘째\r\n");
  assert.equal(csv([['=HYPERLINK("x")',"가,\"나\"",-1.5]]),'\ufeff"\'=HYPERLINK(""x"")","가,""나""","-1.5"\r\n');
});
test("the project points at real files and keeps names from breaking it",()=>{
  const clip={name:"001 <원본> & 1.mp4",path:"D:\\편집 #1\\001 100%.mp4",duration:10,fps:59.94,width:1920,height:1080,sound:true};
  const xml=project({name:"제목 & <이름>",fps:30,width:1920,height:1080,frames:90,video:[[{media:clip,start:0,end:30,in:2},{media:clip,start:30,end:90,in:5}]],audio:[[{media:clip,start:0,end:90,in:0,off:true}]]});
  assert.match(xml,/<name>제목 &amp; &lt;이름&gt;<\/name>/);
  assert.match(xml,/file:\/\/localhost\/D%3a\/%ED[%A-F0-9]+%20%231\/001%20100%25\.mp4/);
  assert.equal(xml.match(/<pathurl>/g).length,1,"one file is described once");
  assert.match(xml,/<timebase>60<\/timebase><ntsc>TRUE<\/ntsc>/);
  assert.match(xml,/<in>120<\/in><out>180<\/out>/);assert.match(xml,/<enabled>FALSE<\/enabled>/);
  // Every element that opens closes again, in order.
  const open=[];
  for(const [,end,name,,alone] of xml.replace(/^.*?<xmeml/s,"<xmeml").matchAll(/<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g)){
    if(end)assert.equal(open.pop(),name);else if(!alone)open.push(name);
  }
  assert.deepEqual(open,[]);
  assert.match(project({name:"n",fps:30,width:2,height:2,frames:1,video:[[{media:{...clip,path:"\\\\nas\\방송\\a.mp4"},start:0,end:1,in:0}]],audio:[]}),/file:\/\/nas\/%EB/);
});

// The drawing itself is checked with the real window in film-studio-smoke.cjs.
function table(t,over={}){
  const root=folder(t),parent=path.join(root,"저장할 곳"),source=path.join(root,"방송.mp4"),finished=path.join(root,"film.mp4"),asked=[];
  fs.mkdirSync(parent);fs.writeFileSync(source,"original");fs.writeFileSync(finished,"finished");
  fs.writeFileSync(path.join(root,"Jua.ttf"),"font");
  t.mock.method(Stage.prototype,"start",async()=>{});
  t.mock.method(Stage.prototype,"open",async()=>({duration:60}));
  t.mock.method(Stage.prototype,"collect",async function(raw,name,payload){
    asked.push(name);await over[name]?.(raw);
    const put=file=>fs.writeFileSync(path.join(raw,file),file);
    if(name==="cut"){put(payload.name);return {from:Math.max(0,payload.from-1),to:payload.to,copied:true,rate:30,width:1920,height:1080,sound:true};}
    for(const file of ["clean.mp4","text-1.mov","text-1.png","sound-source.wav","sound-music.wav","sound-all.wav"])put(file);
    return {width:1920,height:1080,fps:30,duration:2,lettered:true,sounds:["source","music"],shots:count(60,i=>[i<30?10+i/30:40+i/30]),
      heard:[{at:0,from:10,length:1,rate:1},{at:1,from:-.25,length:1,rate:1},{at:1.5,from:59.75,length:.5,rate:1},{at:1.9,from:70,length:.1,rate:1}],cues:[{name:"text-1",from:10,to:40,texts:["어디로: 가?","산으로"]}]};
  });
  const materials={fonts:()=>[{family:"Jua",name:"Jua.ttf"},{family:"Other",name:"Other.ttf"}],file:name=>path.join(root,name),fetch:async()=>{}};
  const run=(more={})=>pack({film:{title:'총만: 있으면?',about:"소개"},code:'ctx.font="40px Jua"',finished,source,materials,projects:{},parent,rest:0,report(){},...more});
  return {root,parent,source,finished,asked,run,materials};
}
test("the folder holds everything the film was made of and explains itself",async t=>{
  const {parent,source,run}=table(t),{folder:made}=await run();
  assert.equal(path.basename(made),"총만 있으면 편집 재료");
  const files=fs.readdirSync(made,{recursive:true}).map(f=>f.replace(/\\/g,"/")).filter(f=>/\.\w+$/.test(f)).sort();
  for(const file of ["먼저 읽어 주세요.txt","타임라인.xml","자막.srt","장면표.csv","완성본.mp4","글자 없는 영상.mp4","글자/001 어디로 가 산으로.mov","글자/001 어디로 가 산으로.png","소리/원본 소리.wav","소리/음악.wav","소리/전체 소리.wav","서체/Jua.ttf"])assert.ok(files.includes(file),file+" in "+files);
  assert.ok(!files.includes("서체/Other.ttf"));
  assert.equal(files.filter(f=>f.startsWith("원본 클립/")).length,4);
  const xml=fs.readFileSync(path.join(made,"타임라인.xml"),"utf8"),linked=[...xml.matchAll(/<pathurl>file:\/\/localhost\/(.*?)<\/pathurl>/g)].map(m=>decodeURIComponent(m[1]));
  assert.equal(linked.length,8);for(const file of linked)assert.ok(fs.existsSync(file),file);
  const guide=fs.readFileSync(path.join(made,"먼저 읽어 주세요.txt"),"utf8");
  assert.match(guide,/V1 원본 클립[\s\S]*V2 글자 없는 영상[\s\S]*V3 글자[\s\S]*A1 원본 소리[\s\S]*A2 음악/);
  assert.ok(!guide.includes("undefined")&&!guide.includes("false"));
  assert.match(fs.readFileSync(path.join(made,"장면표.csv"),"utf8"),/"00:00:10\.000"[\s\S]*"00:00:41\.000"[\s\S]*"소리","00:00:01\.250","00:00:02\.000","00:00:00\.000","00:00:00\.750"[\s\S]*"00:00:59\.750","00:01:00\.000"/);
  assert.doesNotMatch(xml,/<(in|start)>-/);
  assert.equal(fs.readFileSync(path.join(made,"완성본.mp4"),"utf8"),"finished");
  assert.equal(fs.readFileSync(source,"utf8"),"original");
  assert.deepEqual(fs.readdirSync(parent),["총만 있으면 편집 재료"],"working files are gone");
});
test("an earlier folder is never touched, and stopping leaves nothing behind",async t=>{
  const {parent,run}=table(t),mine=path.join(parent,"총만 있으면 편집 재료");
  fs.mkdirSync(mine);fs.writeFileSync(path.join(mine,"내가 고친 것.txt"),"소중함");
  assert.equal(path.basename((await run()).folder),"총만 있으면 편집 재료 2");
  assert.deepEqual(fs.readdirSync(mine),["내가 고친 것.txt"]);
  t.mock.restoreAll();
  let short=1;
  const passing=table(t,{split:()=>{if(short--)throw Error("Encoding of the source image has failed.");}});
  await passing.run();assert.deepEqual(fs.readdirSync(passing.parent),["총만 있으면 편집 재료"],"a passing shortage is tried again");
  t.mock.restoreAll();
  const full=table(t,{split:()=>{throw Error("ENOSPC: no space left on device");}});
  await assert.rejects(full.run(),/ENOSPC/);assert.deepEqual(full.asked,["split"],"a full disk is not tried twice");
  t.mock.restoreAll();
  const stopped=table(t,{cut:()=>{throw Error("취소");}});
  fs.writeFileSync(path.join(stopped.parent,"다른 파일.txt"),"그대로");
  await assert.rejects(stopped.run(),/취소/);
  assert.deepEqual(fs.readdirSync(stopped.parent),["다른 파일.txt"]);
});
test("the hidden page can only add new files of known kinds to the open folder",async t=>{
  const root=folder(t),stage=Object.create(Stage.prototype);
  stage.ask=async()=>{
    await stage.part("text-1.mov");assert.equal(stage.part("text-1.mov"),stage.part("text-1.mov"));
    for(const name of ["../x.mp4","a/b.mp4","C:x.mp4","x.exe","text-1.mp4.cmd",""])assert.throws(()=>stage.part(name),/folder/);
    return "됨";
  };
  assert.equal(await stage.collect(root,"split",{}),"됨");
  assert.throws(()=>stage.part("text-2.mov"),/folder/,"nothing can be written afterwards");
  assert.deepEqual(fs.readdirSync(root),["text-1.mov"]);
  stage.ask=()=>stage.part("text-1.mov");
  await assert.rejects(stage.collect(root,"split",{}),/EEXIST/);
});
test("work on this PC needs no connection, shares the one place for work, and can be stopped",async()=>{
  const value=Object.create(CommonAiService.prototype);
  Object.assign(value,{jobs:new Map(),latestJobId:null,emit(){},connection(){throw Error("no connection");}});
  let go;
  const {id}=value.startLocal({videoId:"v",work:({signal,report})=>new Promise((done,stop)=>{report({stage:"parts"});go=done;signal.addEventListener("abort",()=>stop(signal.reason));})}),job=value.jobs.get(id);
  assert.equal(value.currentJob(),job);assert.equal(job.work.stage,"parts");
  assert.throws(()=>value.startLocal({videoId:"v",work:async()=>{}}),/진행 중/);
  value.cancel(id);await job.completion;
  assert.equal(job.status,"canceled");assert.equal(value.currentJob(),null);
  const next=value.jobs.get(value.startLocal({videoId:"v",work:async()=>{throw Error("저장할 공간이 없습니다.");}}).id);
  await next.completion;assert.equal(next.status,"failed");assert.match(next.error,/공간/);
  const last=value.jobs.get(value.startLocal({videoId:"v",work:async()=>{}}).id);
  await last.completion;assert.equal(last.status,"completed");
});
test("parts are saved where the user chooses, only while the recording is the same one",async t=>{
  const {root,parent,source,materials}=table(t),{VideoProjects}=require("../electron/video-projects.cjs");
  const storage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>String(b)},projects=new VideoProjects(root,storage);
  const id="11111111-1111-4111-8111-111111111111",film="22222222-2222-4222-8222-222222222222",stat=fs.statSync(source);
  projects.save(null,{clips:[{id,file:source,size:stat.size,modified:Math.round(stat.mtimeMs),duration:60000,notes:[],ideas:[],films:[{id:film,title:"제목",text:"소개",createdAt:"2026-12-25T00:00:00Z"}]}],active:id,revision:0});
  const films=new Films({root,projects,storage,speech:{}});
  films.materials=materials;
  fs.writeFileSync(path.join(films.folder(id),film+".mp4"),"finished");
  await films.sealed(path.join(films.folder(id),film+".enc")).write({code:"Jua"});
  let picked={canceled:true,filePaths:[]},work,busy=null;const opened=[],stages=[];
  const service={currentJob:()=>busy,startLocal:job=>{work=job;return {id:"job"};}};
  const call=action=>films.handle(action,{projects,session:null,payload:{clipId:id,filmId:film},dialog:{showOpenDialog:async()=>picked},check(){},service,shell:{openPath:async f=>{opened.push(f);}}});
  assert.deepEqual(await call("video-films-parts"),{canceled:true});assert.equal(work,undefined);
  await assert.rejects(call("video-films-folder"),/다시 저장/);
  picked={canceled:false,filePaths:[parent]};
  assert.deepEqual(await call("video-films-parts"),{id:"job"});assert.equal(work.videoId,id);
  await work.work({signal:new AbortController().signal,report:row=>stages.push(row)});
  assert.ok(stages.length&&stages.every(s=>s.stage==="parts"&&s.filmId===film));assert.deepEqual(stages.at(-1).result,{parts:true});
  const {films:[row]}=await call("video-films");
  assert.equal(row.handed,true);assert.ok(!JSON.stringify(row).includes(path.basename(parent)),"the page never learns where it was saved");
  await call("video-films-folder");assert.deepEqual(opened,[path.join(parent,"제목 편집 재료")]);
  busy={};await assert.rejects(call("video-films-parts"),/진행 중/);busy=null;
  fs.appendFileSync(source,"!");await assert.rejects(call("video-films-parts"),/바뀌었습니다/);
});
