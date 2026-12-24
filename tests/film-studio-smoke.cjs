// The whole way from the button to a finished file with the real renderer. Only
// the AI's words are scripted; downloads and the sound classifier are left out.
const {app,dialog}=require("electron");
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
require("../electron/video-speech.cjs").VideoSpeech.prototype.bench=async()=>undefined;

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
ClaudeTalk.prototype.send=async function({text,images=[]}){
  asked.push({text,images:images.length});
  this.signal?.throwIfAborted();
  if(/원본 방송입니다/.test(text))return "봤습니다";
  if(/작품 2편을 구상/.test(text))return '<look of="source" at="8,12"/>';
  if(/source 8–12초/.test(text))return ["하늘길","밤으로"].map(t=>'<concept title="'+t+'">\n**무엇인가**\n열기구가 산을 넘어 밤을 만나는 이야기입니다.\n</concept>').join("\n");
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
let agree=0,phase="start";
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});
dialog.showSaveDialog=async()=>({canceled:false,filePath:saved});
dialog.showMessageBox=async(_win,options)=>{dialogs.push(options);return {response:agree};};
const watchdog=setTimeout(async()=>{
  const job=service?.jobs.get(service.latestJobId);
  console.error("timeout",phase,job?.status,job?.error,job?.work,JSON.stringify(asked.slice(-2)).slice(0,800));
  console.error(await app.window.webContents.executeJavaScript("document.querySelector('.vs-studio')?.innerText"));
  app.exit(1);
},60000);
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
      await until(".v-auto-edit");await click(".v-auto-edit");await until(".vs-ask .v-primary");

      await set(".vs-ask select","2");await click(".vs-ask .v-primary");
      await waitFor(()=>dialogs.length===1,"consent");
      await until(".vs-ask .v-primary");
      assert.equal(asked.length,0,"nothing is sent when the user declines");
      agree=1;await click(".vs-ask .v-primary");
      phase="two films";await waitFor(async()=>await films()===2&&await js(()=>!document.querySelector(".vs-work")),"two films",120000);
      assert.equal(await js(()=>document.querySelector(".video-warning")?.textContent||""),"");
      assert.match(await js(()=>document.querySelector(".vs-films p").textContent),/^열기구가 산을 넘어/);
      assert.ok(asked.some(a=>/막대가 뜻 없이 자란다/.test(a.text)),"the viewer's notes reach the editor");
      assert.ok(asked.every(a=>!a.text.includes(profile)&&!a.text.includes("하늘 여행")),"paths and names stay here");
      const played=await js(async()=>{
        const video=document.querySelector(".vs-films video");
        if(video.readyState<2)await new Promise((ok,no)=>{video.onloadeddata=ok;video.onerror=()=>no(Error("cannot play"));video.preload="auto";video.load();});
        return [video.videoWidth,video.videoHeight,Math.round(video.duration)];
      });
      assert.deepEqual(played,[320,180,6]);
      if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==="1"){
        fs.mkdirSync("release",{recursive:true});
        await new Promise(resolve=>setTimeout(resolve,350));
        fs.writeFileSync(path.join("release","video-films.png"),(await win.webContents.capturePage()).toPNG());
      }
      await press("파일로 저장");phase="export";
      await waitFor(()=>fs.existsSync(saved)&&fs.statSync(saved).size>1000,"export");

      const before=asked.length;
      await press("고치기");await until(".vs-films textarea");
      await set(".vs-films textarea","막대를 아래로");await click(".vs-films form .v-primary");
      phase="revision";await waitFor(async()=>await films()===3&&await js(()=>!document.querySelector(".vs-work")),"revision",90000);
      assert.ok(asked.slice(before).some(a=>/막대를 아래로/.test(a.text)));
      assert.ok(!asked.slice(before).some(a=>/작품 \d편을 구상/.test(a.text)),"a revision keeps the concept");
      phase="remove";await press("삭제");
      await waitFor(async()=>await films()===2,"remove");
      const kept=fs.readdirSync(path.join(profile,"video-projects","films"));
      const files=fs.readdirSync(path.join(profile,"video-projects","films",kept[0]));
      assert.equal(files.filter(f=>f.endsWith(".mp4")).length,2);
      assert.ok(!files.some(f=>f.startsWith("work-")),"working files are cleaned up");
      assert.deepEqual(fs.readFileSync(source),original,"the recording is untouched");
      console.log("PASS: consent, two films from one recording, blind notes, playback, export, revision, removal and cleanup.");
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
