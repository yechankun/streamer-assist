// The recording side of the editor: adding, playing, aligning and annotating a
// source, and what stays available when the connected AI cannot make films.
const {app,clipboard,dialog}=require("electron");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {waitFor,settleUI}=require("./layout-check.cjs");
const {fakeComponentManager,loadTestAdapters}=require("./ai-test-adapters.cjs");
const {makeVideo}=require("./fixtures/video.cjs");
const {VideoProjects}=require("../electron/video-projects.cjs");
const handleVideo=VideoProjects.prototype.handle;
let projects;
VideoProjects.prototype.handle=function(...args){projects=this;return handleVideo.apply(this,args);};
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath("userData",profile);
fs.writeFileSync(path.join(profile,"preferences.json"),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT="CommandOrControl+Alt+Shift+F24";
require("../electron/oauth.cjs").AuthManager.prototype.monitoringChannels=()=>[];
let engine,service,phase="renderer",copied="",remove=0;
const platforms=require("../electron/platforms.cjs");
platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
const file=path.join(profile,"하늘 여행 · 3라운드.webm"),coast=path.join(profile,"등대 너머 · 4라운드.webm");
let chosen=[file];
clipboard.writeText=text=>{copied=text;};
dialog.showOpenDialog=async()=>({canceled:false,filePaths:chosen});
dialog.showMessageBox=async()=>({response:remove});
const watchdog=setTimeout(()=>{console.error("timeout",phase);app.exit(1);},60000);
(async()=>{
  const adapters=await loadTestAdapters();
  const ai=require("../electron/ai-service.cjs");
  ai.CommonAiService=class extends ai.CommonAiService{
    constructor(options){
      super({...options,components:fakeComponentManager(adapters),api:{listModels:async()=>[{id:"sample"}],runApi:async()=>{throw Error("nothing may be sent");}}});
      service=this;
    }
  };
  app.once("browser-window-created",(_e,win)=>{
    win.setOpacity(0);win.setContentSize(1280,800);win.webContents.setBackgroundThrottling(false);
    win.webContents.once("did-finish-load",async()=>{
      const js=(fn,...args)=>win.webContents.executeJavaScript("("+fn+")(..."+JSON.stringify(args)+")");
      const call=async(action,payload={})=>{const result=await js((a,p)=>window.assist.call(a,p),action,payload);assert.ok(result.ok,action+": "+result.error);return result.data;};
      const click=async selector=>{await js(s=>{const el=document.querySelector(s);if(!el||el.disabled)throw Error("disabled "+s);el.click();},selector);await settleUI(win);};
      const until=async selector=>{phase=selector;await waitFor(()=>js(s=>!!document.querySelector(s),selector),selector,12000);};
      const time=()=>js(()=>document.querySelector(".video-monitor video").currentTime);
      const capture=async name=>{
        if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS!=="1")return;
        await settleUI(win);await new Promise(resolve=>setTimeout(resolve,350));
        fs.mkdirSync("release",{recursive:true});
        fs.writeFileSync(path.join("release","video-"+name+".png"),(await win.webContents.capturePage()).toPNG());
      };
      const fits=async()=>assert.deepEqual(await js(()=>[...document.querySelectorAll(".video-work,.video-grid,.video-source,.video-controls,.video-left,.video-right,.vs-studio")]
        .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
      try{
        fs.writeFileSync(file,await makeVideo(win));
        const original=fs.readFileSync(file);
        await call("ai-state");await service.componentsReady;
        await call("ai-provider-add",{providerId:"openai"});
        await call("ai-key-save",{providerId:"openai",key:"test-only-invalid-key"});
        await call("ai-models",{providerId:"openai",mode:"api"});
        const binding={providerId:"openai",mode:"api",model:"sample",effort:"default"};
        await call("ai-save",{...binding,enabled:true});await call("ai-assignment-save",{scope:"default",binding});
        await call("start",{title:"하늘 여행 챌린지",offset:90});
        const sessionId=engine.current.id,load=()=>call("video-load",{sessionId});
        await js(()=>window.assist.workspace("open",{id:"timeline"}));
        await until(".telemetry-tabs");
        const tab=title=>js(t=>[...document.querySelectorAll(".telemetry-tabs button")].find(el=>el.textContent===t).click(),title);
        await tab("영상 편집");await until(".video-empty button");await click(".video-empty button");
        // An API key cannot make films, so the screen says what is needed instead of offering it.
        await until(".vs-connect");
        assert.match(await js(()=>document.querySelector(".vs-connect").innerText),/Claude, Codex, Antigravity 가운데 하나의 로그인/);
        assert.equal(await js(()=>document.querySelector(".vs-offer")),null);
        phase="length";await waitFor(async()=>(await load()).current.duration===24000,"the player reads the length");
        const initial=await load();
        assert.equal(initial.current.file,undefined);assert.ok(!JSON.stringify(initial).includes(profile));
        assert.deepEqual(await call("video-index",{sessionId:""}),[sessionId]);

        await until(".v-film img");
        // What the app says after renewing the graphics process: the player loads again, in place.
        const player=()=>js(()=>{const v=document.querySelector(".video-monitor video");return {at:Math.round(v.currentTime*10)/10,ready:v.readyState>=2&&!v.seeking,paused:v.paused};});
        await js(()=>{const v=document.querySelector(".video-monitor video");v.currentTime=7;v.addEventListener("emptied",()=>{window.loadedAgain=true;});});
        phase="seek";await waitFor(async()=>{const now=await player();return now.ready&&now.at===7;},"the player moves",12000);
        win.webContents.send("assist:graphics-renewed");
        phase="reload";await waitFor(async()=>await js(()=>window.loadedAgain)&&(await player()).ready,"the player loads again",12000);
        assert.deepEqual(await player(),{at:7,ready:true,paused:true});
        assert.equal(await js(()=>document.querySelector(".v-media-error,.video-warning")?.textContent),undefined);
        await js(()=>{document.querySelector(".video-monitor video").currentTime=0;});
        await waitFor(async()=>{const now=await player();return now.ready&&now.at===0;},"the player goes back",12000);
        const boxes=await js(()=>[".video-monitor video",".vs-studio"].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,width:r.width};}));
        assert.ok(boxes[0].width>500&&boxes[1].width>300&&boxes[0].right<=boxes[1].left,"films are made in the panel beside the recording");
        const panel=async name=>{await js(name=>[...document.querySelectorAll(".video-tabs button")].find(b=>b.textContent.startsWith(name)).click(),name);await settleUI(win);},notes=()=>panel("메모"),studio=()=>panel("영상 만들기");
        assert.equal(await js(()=>document.querySelectorAll(".v-film img").length),12);
        const strip=await js(()=>{const r=document.querySelector(".v-film").getBoundingClientRect();return {x:r.x,y:Math.round(r.y+r.height/2),width:r.width};});
        const mouse=(type,part,pressed)=>win.webContents.sendInputEvent({type,x:Math.round(strip.x+strip.width*part),y:strip.y,button:"left",clickCount:1,modifiers:pressed?["leftButtonDown"]:[]});
        mouse("mouseMove",.25,false);mouse("mouseDown",.25,true);mouse("mouseUp",.25,false);
        phase="seek";await waitFor(async()=>Math.abs(await time()-6)<.1,"seeking on the strip");
        await js(async()=>{const video=document.querySelector(".video-monitor video");video.muted=true;await video.play();});
        phase="play";await waitFor(async()=>await time()>6.4,"playback");
        await js(()=>document.querySelector(".video-monitor video").pause());

        await click(".v-align");await click(".video-sync button:nth-of-type(2)");
        phase="align";await waitFor(async()=>(await load()).current.origin==="manual","aligned to the broadcast");
        const write=text=>js(value=>{const el=document.querySelector(".v-note input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,value);el.dispatchEvent(new Event("input",{bubbles:true}));},text);
        await notes();await write("색 전환에 효과음");await click(".v-note button");
        phase="note";await waitFor(async()=>(await load()).current.notes.length===1,"note");
        await mouse("mouseDown",.75,true);mouse("mouseUp",.75,false);
        await waitFor(async()=>Math.abs(await time()-18)<.1,"moved away");
        await click(".v-note-line .v-jump");
        await waitFor(async()=>await time()<10,"a note leads back to its scene");
        await click('[aria-label="현재 위치 확대"]');
        await waitFor(()=>js(()=>document.querySelector(".v-ruler span:last-child").textContent!=="00:00:24"),"zoomed strip");
        await capture("source");

        // Ideas saved by earlier versions have no screen of their own any more, but are kept and can be taken out.
        const session=engine.current,kept=projects.read(session);
        kept.clips[0].ideas.push({id:"22222222-2222-4222-8222-222222222222",start:0,end:24000,question:"예전 질문",model:"m",createdAt:new Date().toISOString(),text:"[00:00:08] 예전에 받은 제안",times:[0],count:12});
        projects.save(session,kept);
        await tab("개요");await until(".telemetry-session");await tab("영상 편집");
        await until(".vs-connect");await notes();await until(".video-tabs .v-quiet");
        assert.match(await js(()=>document.querySelector(".video-tabs .v-quiet").textContent),/아이디어/);
        await click(".video-tabs .v-quiet");
        phase="copy";await waitFor(()=>copied.includes("예전에 받은 제안")&&copied.includes("색 전환에 효과음"),"notes and earlier ideas copied");

        win.setContentSize(900,650);await call("text-scale-set",{scale:150});
        phase="compact";await waitFor(()=>js(()=>document.documentElement.dataset.textScale==="150"),"text scale");
        await settleUI(win);await fits();await capture("source-small");
        await studio();await fits();
        await call("text-scale-set",{scale:100});win.setContentSize(1280,800);await settleUI(win);

        fs.writeFileSync(coast,await makeVideo(win,true));chosen=[coast];
        await click(".video-source>button");
        phase="second";await waitFor(async()=>{const now=await load();return now.clips.length===2&&now.current.duration>0;},"a second recording");
        assert.equal((await call("video-load",{sessionId:""})).clips.length,0,"recordings stay with their broadcast");
        const remover=()=>js(()=>[...document.querySelectorAll(".video-source button")].find(el=>el.textContent==="작업 삭제").click());
        await remover();await settleUI(win);assert.equal((await load()).clips.length,2);
        remove=1;await remover();
        phase="remove";await waitFor(async()=>(await load()).clips.length===1,"removed from the app");
        assert.ok(fs.existsSync(coast));assert.deepEqual(fs.readFileSync(file),original,"the recording is untouched");
        assert.equal((await load()).current.ideas.length,1);
        console.log("PASS: source length, playback, seeking, alignment, notes, kept ideas, unsupported connection, layout, separate projects and removal.");
        clearTimeout(watchdog);app.exit(0);
      }catch(error){
        console.error("FAIL video",phase,error);
        console.error(await js(()=>document.querySelector(".video-work")?.innerText.slice(0,900)).catch(()=>""));
        app.exit(1);
      }
    });
  });
  require("../electron/main.cjs");
})().catch(error=>{console.error(error);app.exit(1);});
