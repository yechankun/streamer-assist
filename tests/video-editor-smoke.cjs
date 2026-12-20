const {app,dialog}=require("electron");
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const {waitFor,settleUI}=require("./layout-check.cjs");
const {fakeComponentManager,loadTestAdapters}=require("./ai-test-adapters.cjs");
const {makeVideo}=require("./fixtures/video.cjs");
// Hold only the first trim's reply. The edit has reached disk, but the
// renderer hasn't received the updated clip when the user clicks "전체".
const {VideoProjects}=require("../electron/video-projects.cjs");
const handleVideo=VideoProjects.prototype.handle;
let releaseTrim;
const trimReply=new Promise(resolve=>{releaseTrim=resolve;});
VideoProjects.prototype.handle=async function(action,payload,...args){
  const result=await handleVideo.call(this,action,payload,...args);
  if(action==="video-edit" && payload.end!=null && payload.end<24000) await trimReply;
  return result;
};
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath("userData",profile);
fs.writeFileSync(path.join(profile,"preferences.json"),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT="CommandOrControl+Alt+Shift+F24";
require("../electron/oauth.cjs").AuthManager.prototype.monitoringChannels=()=>[];
let engine;
const platforms=require("../electron/platforms.cjs");
platforms.Platforms=class extends platforms.Platforms{constructor(...args){super(...args);engine=this.engine;}};
let service, consent=false, calls=[], phase="renderer";
const file=path.join(profile,"하늘 여행 · 3라운드.webm");
dialog.showOpenDialog=async(_win,options)=>({canceled:false,filePaths:[options.properties.includes("openDirectory")?profile:file]});
dialog.showMessageBox=async(_win,options)=>({response:options.title==="영상 분석"&&consent?1:0});
const watchdog=setTimeout(()=>{console.error("timeout",phase);app.exit(1);},85000);
(async()=>{
  const adapters=await loadTestAdapters();
  const mock={...adapters.openai,api:{...adapters.openai.api,imageInput:"jpeg-v1"}};
  const ai=require("../electron/ai-service.cjs");
  ai.CommonAiService=class extends ai.CommonAiService {
    constructor(options){
      super({...options,components:fakeComponentManager({...adapters,openai:mock}),
        api:{listModels:async()=>[{id:"sample-vision"}],runApi:async({images,prompt})=>{
          calls.push({images,prompt});
          return {text:"[00:00:08] 열기구가 화면 가운데로 이동할 때 점수를 확대해 보세요.\n\n[00:00:15] 하늘색이 바뀌는 순간에 맞춰 다음 컷으로 전환하세요."};
        }}});
      service=this;
    }
  };
  app.once("browser-window-created",(_e,win)=>{
    win.setOpacity(0);win.setContentSize(1280,800);win.webContents.setBackgroundThrottling(false);
    win.webContents.once("did-finish-load",async()=>{
      const js=(fn,...args)=>win.webContents.executeJavaScript("("+fn+")(..."+JSON.stringify(args)+")");
      const call=async(action,payload={})=>{const result=await js((a,p)=>window.assist.call(a,p),action,payload);assert.ok(result.ok,result.error);return result.data;};
      const click=async selector=>{await js(s=>{const el=document.querySelector(s);if(!el||el.disabled)throw Error("disabled "+s);el.click();},selector);await settleUI(win);};
      const until=async selector=>{phase=selector;await waitFor(()=>js(s=>!!document.querySelector(s),selector),selector,12000);};
      const capture=async name=>{
        await settleUI(win);
        if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS!=="1") return;
        const store=process.env.STREAMER_ASSIST_STORE_SCREENSHOTS==="1" && ["workspace","ideas"].includes(name);
        const size=win.getContentSize();
        if (store) { win.setContentSize(1600,900); await settleUI(win); }
        await new Promise(resolve=>setTimeout(resolve,350));
        const out=path.resolve(store?"release/store-assets/screenshots":"release");
        fs.mkdirSync(out,{recursive:true});
        fs.writeFileSync(path.join(out,"video-"+name+".png"),(await win.webContents.capturePage()).toPNG());
        if (store) { win.setContentSize(...size); await settleUI(win); }
      };
      try{
        fs.writeFileSync(file,await makeVideo(win));
        await call("ai-state");await service.componentsReady;
        await call("ai-provider-add",{providerId:"openai"});
        await call("ai-key-save",{providerId:"openai",key:"test-only-invalid-key"});
        await call("ai-models",{providerId:"openai",mode:"api"});
        const binding={providerId:"openai",mode:"api",model:"sample-vision",effort:"default"};
        await call("ai-save",{...binding,enabled:true});await call("ai-assignment-save",{scope:"default",binding});
        await call("start",{title:"하늘 여행 챌린지",offset:90});
        await js(()=>window.assist.workspace("open",{id:"timeline"}));
        await until(".telemetry-tabs");
        const tab=async title=>js(t=>[...document.querySelectorAll(".telemetry-tabs button")].find(el=>el.textContent===t).click(),title);
        await tab("영상 편집");await until(".video-empty button");
        await click(".video-empty button");await until(".v-shots button");
        const sessionId=engine.current.id;
        const load=()=>call("video-load",{sessionId});
        const initial=await load();
        assert.ok(initial.current.duration===24000);
        assert.equal(initial.current.file,undefined);assert.ok(!JSON.stringify(initial).includes(profile));
        assert.equal(await js(()=>document.querySelectorAll(".v-shots img").length),12);
        const endHandle=()=>js(()=>{
          const element=document.querySelector('.v-film [data-handle="end"]');
          const rect=element.getBoundingClientRect();
          const x=Math.round(rect.x+rect.width/2),y=Math.round(rect.y+rect.height/2);
          if(document.elementFromPoint(x,y)!==element)throw Error("Trim handle is not reachable");
          return {x,y,width:document.querySelector(".v-film").getBoundingClientRect().width};
        });
        let handle=await endHandle();
        const mouse=(type,x,pressed)=>win.webContents.sendInputEvent({type,x,y:handle.y,button:"left",clickCount:1,modifiers:pressed?["leftButtonDown"]:[]});
        mouse("mouseMove",handle.x,false);
        mouse("mouseDown",handle.x,true);mouse("mouseUp",handle.x,false);
        await settleUI(win);
        assert.equal((await load()).current.end,initial.current.end,"clicking a trim handle must not cut video");
        const moveBy=Math.round(handle.width/4);
        mouse("mouseDown",handle.x,true);mouse("mouseMove",handle.x-moveBy,true);mouse("mouseUp",handle.x-moveBy,false);
        await waitFor(async()=>(await load()).current.end!==initial.current.end,"trim drag changed selection");
        const trimmed=(await load()).current.end;
        assert.equal(trimmed,initial.current.end+Math.round(-moveBy*initial.current.end/handle.width));
        console.log("Trim handle",initial.current.end,"ms retained on click, dragged to",trimmed,"ms");
        await click(".video-cuts button:nth-last-child(2)");
        const reset=await load();
        releaseTrim();
        assert.equal(reset.current.end,initial.current.end,"resetting before the trim reply must save the full range");
        await until(".v-shots button");
        assert.ok(await js(()=>new Set([...document.querySelectorAll(".v-shots img")].map(el=>el.src)).size>6));
        await click(".v-align");await click(".video-sync button:nth-of-type(2)");
        await click(".v-shots button:nth-child(4)");await click(".video-cuts button");
        await until(".v-shots button");await click(".v-shots button:nth-child(3)");
        handle=await endHandle();
        await js(()=>document.querySelector('.v-film [data-handle="end"]').addEventListener("pointerdown",e=>{
          e.currentTarget.dataset.dragId=String(e.pointerId);
        },{once:true}));
        const originalRange=await js(()=>document.querySelector(".video-cuts .v-stamp").textContent);
        mouse("mouseMove",handle.x,false);mouse("mouseDown",handle.x,true);
        await waitFor(()=>js(()=>{
          const film=document.querySelector(".v-film");
          const id=film.querySelector('[data-handle="end"]').dataset.dragId;
          return !!id && film.hasPointerCapture(Number(id));
        }),"end handle captured the pointer");
        // A hidden renderer may coalesce a native move until mouseup, which
        // would commit the drag. Deliver the move and cancel to the captured
        // pointer explicitly. The preceding drag exercises native mouseup.
        const dragEvent=type=>js((type,handle)=>{
          const film=document.querySelector(".v-film");
          const pointerId=Number(film.querySelector('[data-handle="end"]').dataset.dragId);
          film.dispatchEvent(new PointerEvent(type,{pointerId,pointerType:"mouse",bubbles:true,
            buttons:type==="pointermove"?1:0,clientX:handle.x-Math.round(handle.width/4),clientY:handle.y}));
        },type,handle);
        await dragEvent("pointermove");
        await waitFor(()=>js(original=>document.querySelector(".video-cuts .v-stamp").textContent!==original,originalRange),"temporary trim");
        await dragEvent("pointercancel");
        mouse("mouseUp",handle.x-Math.round(handle.width/4),false);
        await until(".v-shots img");
        assert.equal(await js(()=>document.querySelector(".video-cuts .v-stamp").textContent),originalRange);
        assert.equal(await js(()=>document.querySelectorAll(".v-shots [aria-pressed=false]").length),1);
        assert.equal((await load()).current.end,initial.current.end,"canceling a drag preserves the saved cut");
        assert.deepEqual(await call("video-index",{sessionId:""}),[sessionId]);
        assert.equal((await load()).current.excluded.length,1);
        await capture("workspace");
        win.setContentSize(900,650);await call("text-scale-set",{scale:150});
        await waitFor(()=>js(()=>document.documentElement.dataset.textScale==="150"),"video text scale");
        await capture("compact-review");
        assert.deepEqual(await js(()=>[...document.querySelectorAll(".video-work,.video-grid,.video-source,.video-controls,.video-left,.video-right,.v-composer,.v-shots,.video-tabs")].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
        await call("text-scale-set",{scale:100});win.setContentSize(1280,800);await settleUI(win);
        const editRequest=async text=>js(value=>{
          const area=document.querySelector(".v-composer textarea");
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(area,value);
          area.dispatchEvent(new Event("input",{bubbles:true}));
        },text);
        const request=()=>js(()=>document.querySelector(".v-composer textarea").value);
        await editRequest("첫 장면의 분위기를 살려 줘.");
        await click(".v-presets button:nth-child(2)");
        assert.equal(await request(),"","each preset starts with its own prompt");
        await editRequest("20초로 맞춰 줘.");
        await click(".v-presets button:first-child");
        assert.equal(await request(),"첫 장면의 분위기를 살려 줘.","preserve an unfinished prompt across preset changes");
        await editRequest("");
        await click(".v-export");assert.equal(calls.length,0);
        const dir=fs.readdirSync(profile).find(n=>n.startsWith("Streamer-Assist-"));
        const exported=fs.readdirSync(path.join(profile,dir));
        assert.equal(exported.filter(n=>n.endsWith(".jpg")).length,11);
        assert.ok(!fs.readFileSync(path.join(profile,dir,"편집 요청.txt"),"utf8").includes(path.basename(file)));
        await click(".v-composer .v-primary");assert.equal(calls.length,0);
        consent=true;await click(".v-composer .v-primary");
        await until(".v-answer-text .v-jump");
        assert.equal(calls[0].images.length,11);
        assert.ok(calls[0].images.every(data=>data.startsWith("/9j/")));
        assert.ok(!JSON.stringify(calls).includes(file));
        await click(".v-answer-text .v-jump");
        await waitFor(()=>js(()=>Math.abs(document.querySelector("video").currentTime-8)<.3),"seek answer");
        await click(".video-cuts button:nth-last-child(2)");
        await waitFor(async()=>(await load()).current.start===0,"range reset");
        await click(".v-answer .v-actions button");
        await until(".v-shots img");
        assert.equal(await js(()=>document.querySelectorAll(".v-shots [aria-pressed=false]").length),1);
        await editRequest("다른 자막도 추천해 줘.");
        await click('[aria-label="요청 접기"]');await click(".v-answer .v-actions button");
        assert.equal(await request(),"다른 자막도 추천해 줘.","preserve unsent follow-up when collapsed");
        await until(".v-composer .v-primary:enabled");await click(".v-composer .v-primary");
        await waitFor(async()=>(await load()).current.ideas.length===2,"follow-up saved");
        assert.match(calls[1].prompt.user,/열기구/);
        assert.deepEqual(JSON.parse(calls[1].prompt.user).orderedFrames,JSON.parse(calls[0].prompt.user).orderedFrames);
        await capture("ideas");
        await click(".video-tabs button:nth-child(2)");
        await js(()=>{const el=document.querySelector(".v-note input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"색 전환에 효과음");el.dispatchEvent(new Event("input",{bubbles:true}));});
        await click(".v-note button");assert.equal((await load()).current.notes.length,1);
        await tab("개요");await until(".telemetry-session");
        await tab("영상 편집");await until(".v-answer-text");
        assert.equal((await call("video-load",{sessionId:""})).clips.length,0);
        win.setContentSize(900,650);await settleUI(win);await until(".v-film img");await capture("small");
        assert.ok(await js(()=>!document.querySelector(".v-composer textarea")));
        await click(".v-composer .v-primary");await until(".v-shots img");
        assert.equal(await js(()=>document.querySelectorAll(".v-shots [aria-pressed=false]").length),1);
        await click(".video-cuts button:last-child");await waitFor(()=>js(()=>document.querySelector(".v-ruler span:last-child").textContent!=="00:00:24"),"zoomed timeline");
        assert.ok(await js(()=>[...document.querySelectorAll(".video-work,.video-grid,.video-left,.video-right")].every(e=>e.scrollWidth<=e.clientWidth+2)));
        assert.ok(fs.existsSync(file));clearTimeout(watchdog);
        console.log("PASS: video timeline, 12 distinct scene samples, consent, exclusions, timed answers, follow-up, notes, restoration and separate projects.");
        app.quit();
      } catch(error) {
        await capture("failure").catch(()=>{});
        console.error("FAIL video",phase,error.message,await js(()=>[...document.querySelectorAll(".video-warning,.v-media-error,.v-composer")].map(el=>el.innerText.slice(0,175))));
        app.exit(1);
      }
    });
  });
  require("../electron/main.cjs");
})().catch(e=>{console.error(e.message);app.exit(1);});
