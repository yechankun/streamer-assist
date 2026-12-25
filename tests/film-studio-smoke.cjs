// The whole way from the button to a finished file with the real renderer. Only
// the AI's words are scripted; downloads and the sound classifier are left out.
const {app,dialog,shell}=require("electron");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {waitFor,settleUI}=require("./layout-check.cjs");
const {fakeComponentManager,loadTestAdapters}=require("./ai-test-adapters.cjs");
const {makeVideo}=require("./fixtures/video.cjs");
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath("userData",profile);
fs.writeFileSync(path.join(profile,"preferences.json"),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT="CommandOrControl+Alt+Shift+F24";
require("../electron/oauth.cjs").AuthManager.prototype.monitoringChannels=()=>[];

const {Materials}=require("../electron/studio/materials.cjs"),{SoundNames}=require("../electron/studio/sounds.cjs");
Materials.prototype.missing=async()=>[];Materials.prototype.path=()=>"";
SoundNames.prototype.read=async()=>[];
const {VideoSpeech}=require("../electron/video-speech.cjs");
VideoSpeech.prototype.missing=()=>undefined;VideoSpeech.prototype.fetch=async()=>{};VideoSpeech.prototype.bench=async()=>undefined;

// Two searches, months apart.
const {Library}=require("../electron/studio/library.cjs"),{learn}=Library.prototype;
let today=new Date("2026-08-14T03:00:00Z");
Library.prototype.learn=function(found){return learn.call(this,found,today);};
const film=(title,color)=>`<film>
export default {
  width:320,height:180,fps:10,duration:6,
  async prepare(kit){
    // Real decoding: going backwards must show the same moments as going forwards.
    const pixels=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
    const far=(a,b)=>{let sum=0;for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1]);return sum;};
    const times=Array.from({length:16},(_,i)=>12.05+i/10),ahead=[];
    for(const at of times)ahead.push(pixels(await kit.still(at,{width:320})).slice());
    for(let i=times.length-1;i>=0;i--){
      const back=pixels(await kit.shot(times[i],{width:320})),gaps=ahead.map(p=>far(p,back));
      if(gaps.indexOf(Math.min(...gaps))!==i)throw Error("reverse playback showed another moment at "+times[i]);
    }
    kit.state.tint=kit.shader("uniform sampler2D a;uniform vec3 mixColor;void main(){vec4 c=texture(a,uv);color=vec4(mix(c.rgb,mixColor,.12),c.a);}");
  },
  async frame(ctx,t,kit){
    // Exercise both forward and backward source playback through a WebGL2 shader.
    const src=t<4?8+t:16-t;
    const shot=await kit.shot(src,{width:320});
    ctx.drawImage(kit.state.tint({a:shot},{mixColor:[.1,.2,.4]}),0,0,320,180);
    ctx.fillStyle=${JSON.stringify(color)};ctx.fillRect(0,150,320*t/6,30);
    if(t>=1&&t<3){ctx.fillStyle="#ffffff";ctx.font="bold 26px sans-serif";ctx.fillText("해가 먼저일까?",24,50);}
  },
  async sound(audio,kit){
    // Rewriting received samples must not change what the source sounds like next time.
    const spoiled=(await kit.sound(2,3)).getChannelData(0),heard=spoiled.slice();
    if(!heard.some(v=>Math.abs(v)>.01))throw Error("the source is silent");
    spoiled.fill(0);
    const again=(await kit.sound(2,3)).getChannelData(0);
    if(heard.some((v,i)=>v!==again[i]))throw Error("a film changed the source sound");
    const clip=await kit.sound(-0.2,1.5);
    const src=audio.createBufferSource();src.buffer=clip;src.connect(audio.destination);src.start(0);
    const tone=audio.createOscillator(),gain=audio.createGain();
    gain.gain.value=.1;tone.frequency.value=330;tone.connect(gain).connect(audio.destination);tone.start();
  },
}
</film>`;
const verdict='<verdict>{"about":"열기구","stop":null,"fun":50,"slop":20,"professional":40,"against":"","problems":[{"at":[1,2],"weight":"중간","what":"막대가 뜻 없이 자란다","why":"무엇을 세는지 알 수 없다"}],"keep":["하늘"]}</verdict>';
const {ClaudeTalk}=require("../electron/studio/talk.cjs"),asked=[];
let offered=0,hold;
const ideas=[
  ["해보다 먼저","열기구가 산을 넘기 전에 해가 먼저 질까요? 점수가 오를 때마다 해는 한 뼘씩 내려갑니다. 마지막 능선에서 둘 중 하나가 사라집니다.","한 번도 끊지 않는 긴 화면. 음악 없이 바람 소리로 시작해 해가 닿는 순간에만 화음이 들어옵니다.","해와 열기구가 같은 능선에서 만나는 판은 이번 3라운드뿐입니다.","2,8,12"],
  ["조종사는 말이 없다","24초 동안 아무도 말하지 않습니다. 그런데 열기구가 두 번 멈칫합니다. 그때 조종사가 무엇을 봤는지 거꾸로 찾아갑니다.","멈칫한 순간마다 화면이 되감기고, 자막은 질문 하나만 남깁니다.","조종사가 두 번 고도를 낮춘 까닭이 화면 구석에 그대로 남아 있습니다.","4,10,15"],
  ["달이 켜지는 자리","해가 지는 자리와 달이 뜨는 자리는 같습니다. 낮에 지나친 풍경이 밤에 어떻게 달라지는지 같은 자리에서 겹쳐 봅니다.","낮과 밤을 반씩 나눈 화면이 천천히 하나로 합쳐집니다.","해와 달이 정확히 같은 높이에 걸립니다.","6,13,20"],
  ["01950점의 하루","점수판만 보면 평범한 한 판입니다. 숫자 사이에 끼어 있던 하늘을 꺼내 하루짜리 일기로 읽습니다.","숫자가 넘어가는 박자에 맞춰 컷이 바뀌고, 글씨는 점수판 서체를 그대로 씁니다.","점수가 하늘색이 바뀔 때마다 멈춥니다.","1,9,18"],
];
ClaudeTalk.prototype.send=async function({text,images=[]}){
  asked.push({text,images:images.length});
  this.signal?.throwIfAborted();
  if(/원본 방송입니다/.test(text))return "봤습니다";
  if(/고른 참고 영상입니다/.test(text)){assert.ok(images.length&&!/참고 비행/.test(text));return "가운데 창과 고정 제목.";}
  if(/찾은 흐름을 하나씩/.test(text)){
    assert.ok(this.web,"only the one who searches is asked for trends");
    this.seen.add("https://real.example/slow");
    if(/2023년/.test(text)){
      assert.match(text,/1\. 느린 도입 \(2023년쯤 유행, 질려 함, 2026-08-14 확인\)/);
      return '<trend title="천천히 여는 화면" again="1" url="https://real.example/slow" source="해 질 녘 비행 일기" date="2026-12" when="2023년쯤 유행하고 지금 다시" state="다시 뜨는 중">말하기 전에 풍경부터 보여 준다. 첫 5초에 자막도 목소리도 없이 장소만 두고, 소리가 먼저 말을 건다. 빠른 컷에 지친 시청자가 숨을 고르게 해서 다시 쓰인다.</trend>'+
        '<trend title="같은 자리 두 번 보기" url="https://real.example/slow" source="낮과 밤 사이" date="2026-11" when="2026년 하반기" state="떠오르는 중">결말을 먼저 짧게 보여 주고, 그 자리로 돌아왔을 때 다른 뜻이 되게 한다.</trend>'+
        '<trend title="모든 말에 효과음" url="https://real.example/slow" source="요즘 편집 이야기" date="2026-10" when="2024–2025년" state="질려 함">문장이 끝날 때마다 효과음을 붙인다. 웃을 자리를 정해 주는 것처럼 느껴진다는 반응이 많다.</trend>';
    }
    return '<trend title="느린 도입" url="https://real.example/slow" source="편집자 블로그" date="2026-07" when="2023년쯤 유행" state="질려 함">말하기 전에 풍경부터 보여 준다.</trend><trend title="지어낸 것" url="https://made.example/up" source="없음" date="">근거 없음</trend>';
  }
  assert.ok(!this.web,"the one who searches never sees the recording");
  if(/<kind>서너 문장/.test(text))return "<kind>열기구를 타는 풍경 영상</kind>";
  if(/source 8–12초/.test(text))await hold;
  if(/컨셉 4가지를 제안해/.test(text))return '<look of="source" at="8,12"/>';
  if(/source 8–12초/.test(text)){
    const batch=++offered;
    return ideas.map(([title,pitch,style,fit,at],i)=>'<concept title="'+title+(batch>1?" "+batch:"")+'" at="'+at+'"'+(i&&batch<3||batch>3?"":' trend="1"')+'>\n<pitch>'+pitch+'</pitch><style>'+style+'</style><fit>'+fit+'</fit>\n'+"해 질 녘에서 시작해 산을 넘고 밤으로 끝난다. ".repeat(6)+'</concept>').join("\n");
  }
  if(/이 컨셉으로 영상을 만들어/.test(text))return film("a","#ff7357");
  if(/film.js가 열립니다/.test(text))return this.checked?"<done>마쳤습니다.</done>":(this.checked=true,'<look of="film" count="4"/><hear of="film" from="0" to="5"/>');
  if(/^\[그림/.test(text)||/^film 0/.test(text))return "<done>처음 판입니다.</done>";
  if(/상관없는 사람이 보고/.test(text))return '<edit><find>#ff7357</find><with>#4477ff</with></edit><done>막대 색을 바꿨습니다.</done>';
  if(/film.js가 그대로 열려/.test(text))return '<code/><edit><find>150,320*t/6</find><with>170,320*t/6</with></edit><done>막대를 내렸습니다.</done>';
  if(/영상 [AB]\n/.test(text))return "봤습니다";
  if(/better/.test(text))return '<choice>{"better":"A","why":"더 차분하다"}</choice>';
  if(/<verdict>/.test(text))return verdict;
  return "<done>열기구가 하늘을 지나간다.</done>";
};
const ai=require("../electron/ai-service.cjs");
const cli={id:"claude",status:"ready",version:"test"};
let service;
(async()=>{
const {anthropic}=await loadTestAdapters();
ai.CommonAiService=class extends ai.CommonAiService{
  constructor(options){
    super({...options,components:fakeComponentManager({anthropic}),
      runtime:{snapshot:()=>({components:[cli],byId:{claude:cli}}),detect:async()=>cli,pin:async()=>"claude",release(){}}});
    service=this;
  }
  envFor(){return {};}
  hasCliSession(){return true;}
};
const source=path.join(profile,"하늘 여행.webm"),saved=path.join(profile,"저장한 영상.mp4"),dialogs=[];
const parts=path.join(profile,"편집 폴더");
let agree=0,phase="start",choice=source;const opened=[],folders=[];
shell.openExternal=async url=>{opened.push(url);};shell.openPath=async file=>{folders.push(file);return "";};
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[choice]});
dialog.showSaveDialog=async()=>({canceled:false,filePath:saved});
dialog.showMessageBox=async(_win,options)=>{dialogs.push(options);return {response:agree};};
const watchdog=setTimeout(async()=>{
  const job=service?.jobs.get(service.latestJobId);
  console.error("timeout",phase,job?.status,job?.error,job?.work,JSON.stringify(asked.slice(-2)).slice(0,800));
  console.error(await app.window.webContents.executeJavaScript("document.querySelector('.vs-studio')?.innerText"));
  app.exit(1);
},150000);
app.once("browser-window-created",(_e,win)=>{
  app.window=win;win.setOpacity(0);win.setContentSize(1280,800);win.webContents.setBackgroundThrottling(false);
  win.webContents.once("did-finish-load",async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript("("+fn+")(..."+JSON.stringify(args)+")");
    const call=async(action,payload={})=>{const result=await js((a,p)=>window.assist.call(a,p),action,payload);assert.ok(result.ok,action+": "+result.error);return result.data;};
    const click=async selector=>{await js(s=>{const el=document.querySelector(s);if(!el||el.disabled)throw Error("disabled "+s);el.click();},selector);await settleUI(win);};
    const until=async(selector,time=20000)=>{phase=selector;await waitFor(()=>js(s=>{const el=document.querySelector(s);return !!el&&!el.disabled;},selector),selector,time);};
    const films=()=>js(()=>document.querySelectorAll(".vs-films>li").length);
    const press=(text,row=0)=>js((text,row)=>[...document.querySelectorAll(".vs-films>li")[row].querySelectorAll("button")].find(b=>b.textContent===text).click(),text,row);
    const set=(selector,value)=>js((s,value)=>{const el=document.querySelector(s);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));},selector,value);
    try{
      fs.writeFileSync(source,await makeVideo(win));
      const original=fs.readFileSync(source);
      await call("ai-state");await service.componentsReady;
      await call("ai-provider-add",{providerId:"anthropic"});
      service.settings.modelCache={...service.settings.modelCache,anthropic:{cli:{source:"cli",componentVersion:"test-verified",queriedAt:new Date().toISOString(),models:[{id:"sample"}]}}};
      const binding={providerId:"anthropic",mode:"cli",model:"sample",effort:"default"};
      await call("ai-save",{...binding,enabled:true});await call("ai-assignment-save",{scope:"default",binding});
      await js(()=>window.assist.workspace("open",{id:"timeline"}));
      await until(".telemetry-tabs");
      await js(()=>[...document.querySelectorAll(".telemetry-tabs button")].find(el=>el.textContent==="영상 편집").click());
      await until(".video-empty button");await click(".video-empty button");
      await until(".vs-offer");
      const shot=async(name,size)=>{
        if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS!=="1")return;
        fs.mkdirSync("release",{recursive:true});
        if(size){win.setContentSize(...size);await settleUI(win);}
        await new Promise(resolve=>setTimeout(resolve,350));
        fs.writeFileSync(path.join("release",name+".png"),(await win.webContents.capturePage()).toPNG());
        if(size){win.setContentSize(1280,800);await settleUI(win);}
      };
      // Reading a narrow column must never need sideways scrolling, however long the words are.
      const sizes=[[1280,800,1],[900,650,1],[900,650,1.5]];
      const fits=async(name,at=sizes)=>{
        for(const [width,height,text] of at){
          win.setContentSize(width,height);await js(text=>{document.documentElement.style.fontSize=text===1?"":text*100+"%";},text);await settleUI(win);
          const wide=await js(()=>{
            const panel=document.querySelector(".video-right"),edge=panel.getBoundingClientRect().right+1;
            return [panel,...panel.querySelectorAll("*")].filter(el=>el.checkVisibility()&&(el.getBoundingClientRect().right>edge||/auto|scroll/.test(getComputedStyle(el).overflowX)&&el.scrollWidth>el.clientWidth+1))
              .map(el=>el.tagName+"."+el.className+" "+Math.round(el.scrollWidth)+">"+el.clientWidth).slice(0,6);
          });
          assert.deepEqual(wide,[],name+" is wider than its panel at "+[width,height,text]);
        }
        win.setContentSize(1280,800);await js(()=>{document.documentElement.style.fontSize="";});await settleUI(win);
      };
      await fits("asking");await shot("video-ask");
      await click(".vs-offer");
      await waitFor(()=>dialogs.length===1,"consent");
      await until(".vs-offer");
      assert.equal(asked.length,0,"nothing is sent when the user declines");
      const cards=()=>js(()=>[...document.querySelectorAll(".vs-concepts>li")].map(el=>({title:el.querySelector("strong").textContent,trends:[...el.querySelectorAll(".vs-trends button")].map(b=>b.textContent),picture:el.querySelector("img").naturalWidth,made:!!el.querySelector("em")})));
      const idle=()=>js(()=>!document.querySelector(".vs-work"));
      agree=1;await click(".vs-offer");
      phase="concepts";await waitFor(async()=>(await cards()).length===4&&await idle(),"concepts",40000);
      assert.equal(await films(),0,"nothing is made before the user chooses");
      const choices=await cards();
      assert.deepEqual(choices.map(c=>c.title),ideas.map(row=>row[0]));
      assert.deepEqual(choices.map(c=>c.trends),[["느린 도입"],[],[],[]],"only a source the search returned is shown");
      assert.ok(choices.every(c=>c.picture>600),"each concept shows its scenes");
      await js(()=>document.querySelector(".vs-trends button").click());
      await waitFor(()=>opened.length===1,"trend source");assert.deepEqual(opened,["https://real.example/slow"]);
      const player=()=>js(()=>[...document.querySelectorAll(".video-monitor video")].filter(v=>v.offsetParent).map(v=>({at:v.currentTime,film:v.controls,url:v.src})));
      await js(()=>document.querySelectorAll(".vs-strip button")[1].click());
      phase="scene";await waitFor(async()=>(await player())[0].at>0,"a proposed scene opens in the player");
      await fits("concepts");await shot("video-concepts");await shot("store-video-concepts",[1600,900]);

      const pick=i=>js(i=>document.querySelectorAll(".vs-concepts input")[i].click(),i);
      await pick(0);await pick(1);await pick(2);
      assert.equal(await js(()=>document.querySelectorAll(".vs-concepts input:disabled").length),1,"a fourth film waits for the next go");
      await pick(2);await until(".vs-go .v-primary");
      assert.match(await js(()=>document.querySelector(".vs-go .v-primary").textContent),/2편 만들기/);
      await click(".vs-go .v-primary");
      await until(".vs-work-row .vs-watch",60000);await fits("films being made",[[1280,800,1]]);await shot("video-work");
      phase="two films";await waitFor(async()=>await films()===2&&await js(()=>!document.querySelector(".vs-work")),"two films",120000);
      assert.equal(await js(()=>document.querySelector(".video-warning")?.textContent||""),"");
      assert.equal(dialogs.filter(d=>/맡길까요|제안받을까요/.test(d.message)).length,2,"choosing does not ask for the same consent again");
      assert.deepEqual((await cards()).map(c=>c.made),[true,true,false,false]);
      assert.match(await js(()=>document.querySelector(".vs-films p").textContent),/^(열기구가 산을 넘기 전에|24초 동안)/);
      assert.ok(asked.some(a=>/막대가 뜻 없이 자란다/.test(a.text)),"the viewer's notes reach the editor");
      assert.ok(asked.every(a=>!a.text.includes(profile)&&!a.text.includes("하늘 여행")),"paths and names stay here");
      const played=await js(async()=>{
        const video=document.querySelector(".vs-films video");
        if(video.readyState<2)await new Promise((ok,no)=>{video.onloadeddata=ok;video.onerror=()=>no(Error("cannot play"));video.preload="auto";video.load();});
        return [video.videoWidth,video.videoHeight,Math.round(video.duration)];
      });
      assert.deepEqual(played,[320,180,6]);
      await click(".vs-films .vs-watch");
      phase="watch";await waitFor(async()=>{const now=await player();return now.length===1&&now[0].film&&now[0].at>0;},"a film plays in the large player");
      await js(()=>document.querySelector(".vs-films").scrollIntoView());await fits("finished films");await shot("video-films");
      await js(()=>document.querySelector(".vs-strip button").click());
      await waitFor(async()=>{const now=await player();return now.length===1&&!now[0].film;},"a scene brings the recording back");
      await press("파일로 저장");phase="export";
      await waitFor(()=>fs.existsSync(saved)&&fs.statSync(saved).size>1000,"export");

      // Everything an editor needs, made on this PC without asking an AI.
      const quiet=asked.length,handed=path.join(parts,(await js(()=>document.querySelector(".vs-films strong").textContent))+" 편집 재료");
      fs.mkdirSync(parts);choice=parts;
      await press("편집 재료 저장");phase="parts";
      await until(".vs-work progress");
      assert.match(await js(()=>document.querySelector(".vs-films").innerText),/재료 정리 중 \d+%/,"the pressed button shows how far it is");
      await fits("parts being saved",[[900,650,1.5]]);await shot("video-parts");
      await waitFor(async()=>await idle()&&await js(()=>[...document.querySelectorAll(".vs-films button")].some(b=>b.textContent==="재료 폴더 열기")),"parts",60000);
      assert.equal(await js(()=>document.querySelector(".video-warning")?.textContent||""),"");
      await fits("saved parts");
      await press("재료 폴더 열기");await waitFor(()=>folders.length===1,"the folder opens");assert.deepEqual(folders,[handed]);
      assert.equal(asked.length,quiet,"no AI is asked");
      const inside=fs.readdirSync(handed,{recursive:true}).map(f=>f.replace(/\\/g,"/")).filter(f=>/\.\w+$/.test(f));
      for(const file of ["먼저 읽어 주세요.txt","타임라인.xml","자막.srt","장면표.csv","완성본.mp4","글자 없는 영상.mp4","글자/001 해가 먼저일까.mov","글자/001 해가 먼저일까.png","소리/원본 소리.wav","소리/효과음.wav","소리/전체 소리.wav"])assert.ok(inside.includes(file),file+" is missing from "+inside);
      assert.ok(inside.some(f=>/^원본 클립\/001 /.test(f)));
      assert.match(fs.readFileSync(path.join(handed,"자막.srt"),"utf8"),/00:00:01,000 --> 00:00:03,000\r\n해가 먼저일까\?/);
      const table=fs.readFileSync(path.join(handed,"장면표.csv"),"utf8");
      assert.match(table,/"화면","00:00:00\.000","00:00:04\.100","00:00:08\.000","00:00:12\.100","100%"/);
      assert.match(table,/"화면","00:00:04\.100","00:00:06\.000",.*"거꾸로 100%"/);
      assert.match(table,/"소리","00:00:00\.200","00:00:01\.700","00:00:00\.000","00:00:01\.500"/);
      assert.deepEqual(fs.readdirSync(parts),[path.basename(handed)]);
      // The letters alone, over the picture without them, are the finished picture.
      const letters=await js(async data=>{
        const image=new Image();image.src="data:image/png;base64,"+data;await image.decode();
        const c=document.createElement("canvas");c.width=image.width;c.height=image.height;
        const g=c.getContext("2d");g.drawImage(image,0,0);
        const px=g.getImageData(0,0,c.width,c.height).data;let solid=0,clear=0,bar=0;
        for(let i=0;i<px.length;i+=4){if(px[i+3]>250&&px[i]>250&&px[i+1]>250)solid++;else if(!px[i+3])clear++;if(px[i+3]&&i/4/c.width>=150)bar++;}
        return {width:c.width,solid,clear:clear/(px.length/4),bar};
      },fs.readFileSync(path.join(handed,"글자/001 해가 먼저일까.png")).toString("base64"));
      assert.equal(letters.width,320);assert.ok(letters.solid>200&&letters.clear>.85&&letters.bar===0,JSON.stringify(letters));
      choice=source;

      const before=asked.length;
      await press("고치기");await until(".vs-films textarea");
      await set(".vs-films textarea","막대를 아래로");await click(".vs-films form .v-primary");
      phase="revision";await waitFor(async()=>await films()===3&&await js(()=>!document.querySelector(".vs-work")),"revision",90000);
      assert.ok(asked.slice(before).some(a=>/막대를 아래로/.test(a.text)));
      assert.ok(!asked.slice(before).some(a=>/가지를 제안해/.test(a.text)),"a revision keeps the concept");
      await click(".vs-films .vs-watch");
      phase="remove";await press("삭제");
      await waitFor(async()=>await films()===2&&!(await player())[0].film,"remove");
      const wishes=()=>asked.filter(a=>/가지를 제안해/.test(a.text)),origin=()=>js(()=>document.querySelectorAll(".vs-ask select")[1].value);
      const searches=()=>asked.filter(a=>/찾은 흐름을 하나씩/.test(a.text)).length;
      assert.equal(searches(),1);assert.equal(await origin(),"library","once something is kept, searching again is a choice");
      phase="more concepts";await click(".vs-offer");
      await waitFor(async()=>(await cards()).length===8&&await idle(),"more concepts",40000);
      assert.equal(searches(),1,"kept trends are used without searching");
      assert.match(wishes().at(-1).text,/1\. 느린 도입/);
      assert.ok(asked.some(a=>/이미 제안한 것입니다[\s\S]*해보다 먼저/.test(a.text)),"new offers avoid the earlier ones");
      assert.deepEqual((await cards()).slice(0,1).map(c=>c.title),["해보다 먼저 2"]);
      await js(()=>document.querySelector(".vs-choices details").open=true);

      phase="trends";await js(()=>[...document.querySelectorAll(".video-tabs button")].find(b=>b.textContent==="트렌드").click());
      await until(".vt-shelf");
      const rows=()=>js(()=>[...document.querySelectorAll(".vt-shelf>ul>li")].map(el=>[el.querySelector("strong").textContent,el.querySelector("b")?.textContent,el.querySelectorAll("details li").length]));
      assert.deepEqual(await rows(),[["느린 도입","질려 함",1]]);
      const consents=dialogs.length;today=new Date("2026-12-20T03:00:00Z");
      await set(".vs-ask textarea","2023년에 유행한 풍경 영상");await click(".vs-ask button");
      await waitFor(async()=>(await rows()).length===3&&await idle(),"a search of its own",20000);
      assert.equal(dialogs.length,consents,"nothing of the recording is sent");
      assert.deepEqual((await rows())[0],["느린 도입","질려 함 → 다시 뜨는 중",2],"a comeback joins its earlier record");
      await set(".vt-shelf select","2026년 8월");await settleUI(win);
      assert.deepEqual(await rows(),[["느린 도입","질려 함",1]],"a month shows trends as they stood then");
      await js(()=>document.querySelector(".vt-shelf details button").click());
      await waitFor(()=>opened.length===2,"trend source");
      await set(".vt-shelf select","");await settleUI(win);
      await set(".vt-shelf input[type=search]","떠오르는");await settleUI(win);
      assert.deepEqual((await rows()).map(r=>r[0]),["같은 자리 두 번 보기"]);
      await js(()=>document.querySelector(".vt-shelf li input").click());
      await set(".vt-shelf input[type=search]","");await settleUI(win);
      await fits("trends");
      await js(()=>document.querySelector(".vt-shelf details").open=true);await fits("an opened trend");await shot("video-trends");
      await js(()=>document.querySelector(".vt-shelf details").open=false);
      // The button does what it says, and it is clear what it is doing and from what.
      phase="concepts from a chosen trend";let go;hold=new Promise(done=>{go=done;});
      const agreed=dialogs.length,panel=()=>js(()=>document.querySelector(".vs-work")?.innerText||"");
      agree=0;await click(".vt-shelf .v-primary");await waitFor(()=>dialogs.length===agreed+1,"consent for a chosen trend");
      await settleUI(win);assert.ok(await js(()=>!!document.querySelector(".vt-shelf")),"declining changes nothing");
      agree=1;await until(".vt-shelf .v-primary");await click(".vt-shelf .v-primary");
      await waitFor(async()=>/방송 장면 확인: 00:00:08, 00:00:12/.test(await panel()),"what was looked at is shown",20000);
      assert.match(dialogs.at(-1).detail,/^참고할 트렌드: 같은 자리 두 번 보기\n영상 길이: 1–2분/);
      assert.match(await panel(),/컨셉 구상 중[\s\S]*초째[\s\S]*참고 트렌드: 같은 자리 두 번 보기 · 길이 1–2분[\s\S]*전에 훑어본 방송 장면/);
      assert.match(await js(()=>document.querySelector(".vs-batch").innerText),/^전에 제안받은 컨셉/,"older offers are not taken for the new ones");
      assert.equal(await js(()=>document.querySelector(".vs-studio").scrollTop),0,"the progress is in sight");
      await fits("concepts being thought up",[[900,650,1.5]]);await shot("video-thinking");
      await js(()=>[...document.querySelectorAll(".video-tabs button")].find(b=>b.textContent==="트렌드").click());await settleUI(win);
      assert.match(await panel(),/같은 자리 두 번 보기/);go();hold=undefined;
      await until(".vs-outcome button");assert.match(await js(()=>document.querySelector(".vs-outcome").innerText),/컨셉 4개를 제안받았습니다/);
      await fits("what came of it");await shot("video-outcome");
      await click(".vs-outcome button");await waitFor(async()=>(await cards()).length>0,"the offers open");
      assert.equal(await js(()=>document.querySelector(".vs-outcome")),null);
      assert.match(await js(()=>document.querySelector(".vs-batch").innerText),/제안받은 컨셉 4개[\s\S]*참고 트렌드: 같은 자리 두 번 보기/);
      assert.equal(await origin(),"chosen");
      assert.ok(await js(()=>{const a=document.querySelector(".vs-batch").getBoundingClientRect(),b=document.querySelector(".vs-studio").getBoundingClientRect();return a.top>=b.top-1&&a.bottom<b.bottom;}),"and are in sight");
      await shot("video-ask-chosen");
      await waitFor(async()=>/ 3$/.test((await cards())[0].title)&&await idle(),"concepts from a chosen trend",40000);
      assert.match(wishes().at(-1).text,/1\. 같은 자리 두 번 보기[\s\S]*사용자가 직접 고른 것/);assert.ok(!/모든 말에 효과음/.test(wishes().at(-1).text));
      assert.deepEqual((await cards())[0].trends,["같은 자리 두 번 보기"]);assert.equal(searches(),2);
      // A finished film to edit like: seen once, then kept with what was offered.
      const model=path.join(profile,"참고 비행 "+"아주긴이름".repeat(12)+".webm");fs.copyFileSync(source,model);choice=model;
      phase="reference";await click(".vs-refer");
      await waitFor(()=>js(()=>/00:00:2\d/.test(document.querySelector(".vs-reference")?.innerText||"")),"the reference and its length");
      assert.deepEqual(await js(()=>[...document.querySelectorAll(".vs-ask select")].map(el=>el.selectedOptions[0].textContent)),["30초–1분","내가 고른 1개 참고"]);
      await click(".vs-reference [aria-label='참고 영상 빼기']");assert.equal(await js(()=>document.querySelector(".vs-reference")),null);
      await click(".vs-refer");await until(".vs-reference .vs-watch");
      await set(".vs-ask select:last-of-type","none").catch(()=>{});
      await js(()=>{const el=document.querySelectorAll(".vs-ask select")[1];Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,"none");el.dispatchEvent(new Event("change",{bubbles:true}));});
      await js(()=>document.querySelector(".vs-studio").scrollTop=0);await fits("a reference");await shot("video-reference");
      await click(".vs-offer");
      await waitFor(async()=>/ 4$/.test((await cards())[0].title)&&await idle(),"concepts like the reference",40000);
      assert.match(dialogs.at(-1).detail,/^참고 영상: 참고 비행/);
      assert.match(await js(()=>document.querySelector(".vs-batch").innerText),/참고 영상: 참고 비행/);await fits("concepts like the reference");
      await js(()=>document.querySelector("[aria-label='참고 영상 빼기']").click());
      await settleUI(win);fs.rmSync(model,{maxRetries:10,retryDelay:200});
      const shown=()=>asked.filter(a=>/고른 참고 영상입니다/.test(a.text)).length;assert.equal(shown(),1);
      await pick(0);await until(".vs-go .v-primary");await click(".vs-go .v-primary");
      await waitFor(async()=>await films()===3&&await idle(),"a film like the reference",60000);
      assert.equal(shown(),2,"whoever makes it sees the reference too, even with the file gone");
      const kept=fs.readdirSync(path.join(profile,"video-projects","films"));
      const files=fs.readdirSync(path.join(profile,"video-projects","films",kept[0]));
      assert.equal(files.filter(f=>f.endsWith(".mp4")).length,3);
      assert.ok(!files.some(f=>f.startsWith("work-")),"working files are cleaned up");
      assert.deepEqual(fs.readFileSync(source),original,"the recording is untouched");
      console.log("PASS: consent, trends and their history, offered concepts, two chosen films from one recording, blind notes, playback, export, parts for an editor, revision, a reference to edit like, removal and cleanup.");
      clearTimeout(watchdog);app.exit(0);
    }catch(error){
      console.error(phase,error,JSON.stringify(asked.slice(-3)).slice(0,1500));
      console.error((await js(()=>document.querySelector(".vs-studio")?.innerText).catch(()=>""))||"");
      app.exit(1);
    }
  });
});
require("../electron/main.cjs");
})().catch(error=>{console.error(error);app.exit(1);});
