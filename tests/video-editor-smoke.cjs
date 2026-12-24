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
const trends=require("../electron/video-trends.cjs");
trends.research=async()=>[
  {id:"R1",category:"youtube",publisher:"YouTube 한국",title:"이달의 크리에이터 · 느린 호흡의 힐링",date:"2026-12-04",url:"https://blog.youtube/intl/ko-kr/creator-and-artist-stories/creator-of-the-month-dec26/"},
  {id:"R2",category:"editing",publisher:"No Film School",title:"The Strategy Behind Entering a Scene Late and Leaving Early",date:"2026-12-18",url:"https://nofilmschool.com/arrive-late-leave-early"},
  {id:"R3",category:"meme",publisher:"Know Your Meme",title:"Meme Of The Year",date:"2026-12-18",url:"https://knowyourmeme.com/editorials/poll/see-the-winner-of-november-2026s-meme-of-the-month"},
];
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
const coast=path.join(profile,"등대 너머 · 4라운드.webm");
let lastSaved="",multi=false,roundTrip="",invalidSequence=false;
dialog.showSaveDialog=async(_win,options)=>({canceled:false,filePath:lastSaved=path.join(profile,options.defaultPath)});
dialog.showOpenDialog=async(_win,options)=>({canceled:false,filePaths:options.properties.includes("openDirectory")?[profile]:roundTrip?[roundTrip]:multi?[file,coast]:[file]});
dialog.showMessageBox=async(_win,options)=>({response:options.title==="영상 분석"&&consent?1:0});
const watchdog=setTimeout(()=>{console.error("timeout",phase);app.exit(1);},185000);
(async()=>{
  const adapters=await loadTestAdapters();
  const mock={...adapters.openai,api:{...adapters.openai.api,imageInput:"jpeg-v1"}};
  const ai=require("../electron/ai-service.cjs");
  ai.CommonAiService=class extends ai.CommonAiService {
    constructor(options){
      super({...options,components:fakeComponentManager({...adapters,openai:mock}),
        api:{listModels:async()=>[{id:"sample-vision"}],runApi:async({images,prompt})=>{
          calls.push({images,prompt});
          if(JSON.parse(prompt.user).cuts){
            const {cuts}=JSON.parse(prompt.user);
            return {text:JSON.stringify({shots:[
              {cut:2,why:"열기구와 능선을 함께 보여준다",at:50,ms:2300,frame:"push",x:.5,y:.48,zoom:1.5},
              {cut:4,why:"같은 등대의 낮과 밤을 함께 보여준다",at:300,ms:1800,recall:1,layout:"split",sample:cuts[0].frames[0]},
            ]})};
          }
          if(JSON.parse(prompt.user).orderedSources){
            if(invalidSequence)return {text:"편집표를 반환하지 않은 경우"};
            const frames=JSON.parse(prompt.user).orderedSources;
            const proof=(source,start,end)=>frames.find(f=>f.source===source).sheetsMs.flat().find(t=>t>=start&&t<end);
            if(JSON.parse(prompt.user).articles)return {text:JSON.stringify({
              summary:"낮의 등대에서 출발한 열기구가 산을 넘어갑니다. 해가 달로 바뀌고 처음 본 등대가 밤에 다시 나타납니다.",
              structure:[{source:"S2",at:proof("S2",0,3600),label:"등대 옆 출발"},{source:"S1",at:proof("S1",8000,13500),label:"산을 넘는 열기구"},
                {source:"S1",at:proof("S1",15000,18200),label:"달이 뜨는 순간"},{source:"S2",at:proof("S2",19000,24000),label:"다시 만난 등대"}],
              options:[
                {title:"불빛의 정체",logline:"밤바다에 나타난 빛을 단서로, 열기구가 지나온 길을 거슬러 올라갑니다.",question:"달빛 아래 바다를 가로지른 빛은 어디서 왔을까?",format:"vertical",seconds:14,
                  arc:[{heading:"밤바다의 불빛",story:"열기구가 달을 지나는 사이 바다를 긴 빛줄기가 가릅니다.",beats:[4]},
                    {heading:"빛을 거슬러",story:"해가 지기 전까지 시간을 되돌려 산 너머의 해안선을 찾습니다.",beats:[3,2]},
                    {heading:"낮에 본 단서",story:"처음 출발할 때 곁에 있던 등대에서 같은 빛줄기가 뻗어 나옵니다.",beats:[1]}],
                  refs:["R2"],influence:"빛이 지나가는 일부터 보여 주고 출발지의 맥락을 뒤늦게 풀어냅니다."},
                {title:"등대로 돌아오는 열기구",logline:"낮에 바다를 떠난 열기구가 산 너머에서 밤을 맞고, 익숙한 불빛을 다시 만납니다.",question:"해가 진 뒤에도 출발했던 곳을 알아볼 수 있을까?",format:"source",seconds:17,
                  arc:[{heading:"바다를 떠나는 낮",story:"열기구가 물 위를 떠오릅니다. 해안에는 빨간 띠를 두른 등대가 서 있습니다.",beats:[1]},
                    {heading:"산 너머에서 맞은 밤",story:"산이 바다를 가리고 등대도 시야에서 사라집니다. 붉은 하늘이 어두워지고 해가 있던 자리에 달이 뜹니다.",beats:[2,3]},
                    {heading:"익숙한 빛줄기",story:"열기구가 달 앞을 지날 때, 낮에 본 빨간 띠와 바다를 훑는 불빛이 다시 보입니다.",beats:[4]}],
                  refs:["R1"],influence:"풍경의 변화를 따라갈 수 있도록 달 앞을 지나는 동안은 화면을 끊지 않습니다."},
                {title:"두 개의 시계",logline:"점수는 계속 오르고 해는 내려갑니다. 낮과 밤 사이의 거리를 숫자로 따라갑니다.",question:"하늘이 한 번 바뀌는 동안 점수는 얼마나 오를까?",format:"square",seconds:11,
                  arc:[{heading:"출발점",story:"산 능선 위에 해가 걸려 있을 때의 점수를 기억합니다.",beats:[2]},
                    {heading:"시간을 재는 숫자",story:"달이 뜰 때의 점수와 다음 라운드의 낮을 비교합니다.",beats:[3,1]},
                    {heading:"하루의 끝",story:"등대가 켜진 밤의 점수를 처음 본 숫자와 나란히 봅니다.",beats:[4]}],refs:[]}
              ]})};
            const plan={format:"source",title:"등대에서 등대까지",ending:"시청해 주셔서 감사합니다!",vignette:.08,
              musicReason:"해가 달로 바뀔 때 선율을 한 박자 비우고 밤의 등대에서 첫 화음으로 돌아갑니다.",
              score:{bpm:120,mode:"major",root:2,chords:[1,5,6,4,2,5,4,1,1],instrument:"keys",db:-11,drums:.27,
                melody:[3,0,5,6,8,0,0,5,2,0,5,0,7,0,6,5,3,0,5,6,8,0,10,0,9,8,6,0,5,0,0,0,4,0,6,0,9,0,6,5,2,0,5,0,7,0,0,0,8,0,6,5,3,0,2,0,1,0,0,0,0,0,0,0]},
              ideas:[
              {title:"등대로 돌아오는 열기구",reason:"밝은 해안에서 출발해 산맥을 넘고, 어두워진 바다에서 같은 등대를 다시 만나요."},
              {title:"일몰까지 몇 점?",reason:"하늘색이 바뀔 때마다 점수를 비교해요."},
              {title:"한낮과 한밤의 같은 풍경",reason:"같은 장소를 낮과 밤으로 교차해 보여 줘요."},
            ],cuts:[
              {source:"S2",start:0,end:3600,speed:1.2,gainDb:-11,why:"왼쪽 열기구와 오른쪽 등대의 거리를 먼저 보여 준다.",
                evidenceMs:proof("S2",0,3600),grade:{contrast:1.02,warmth:.16,saturation:1.04},caption:"끝까지 보세요!"},
              {source:"S1",start:8000,end:13500,gainDb:-12,why:"산을 넘는 열기구를 따라가다 지는 해를 오른쪽에 남긴다.",
                evidenceMs:proof("S1",8000,13500),
                camera:[{at:0,x:.38,y:.50,zoom:1.32},{at:.58,x:.52,y:.485,zoom:1.36},{at:1,x:.60,y:.51,zoom:1.3}]},
              {source:"S1",start:15000,end:18200,speed:.8,transition:"dissolve",transitionMs:500,gainDb:-11,music:.68,
                why:"방금 해가 있던 자리와 달이 뜨는 위치를 한 번만 겹친다.",evidenceMs:proof("S1",15000,18200),
                captions:[{text:"등대에서 등대까지",from:.25,to:.85,style:"label"}]},
              {source:"S2",start:19000,end:24000,gainDb:-11,why:"열기구가 달 앞을 지나갈 때만 두 원이 만나는 지점을 살린다.",
                evidenceMs:proof("S2",19000,24000),effects:[{kind:"light",from:.13,to:.58,x:.61,y:.23,w:.38,h:.62,shape:"ellipse",strength:.12}],
                sounds:[{kind:"shine",at:.31,db:-22}]},
            ]};
            return {text:"바다에서 출발해 산을 넘고 밤의 등대로 돌아오는 구성입니다.\n\n```edit\n"+JSON.stringify(plan)+"\n```"};
          }
          const answer="[00:00:08] 열기구가 화면 가운데로 이동할 때 점수를 확대해 보세요.\n\n[00:00:15] 하늘색이 바뀌는 순간에 맞춰 다음 컷으로 전환하세요.";
          if(calls.length===1) return {text:answer};
          const plan={format:"source",cuts:[
            {start:8000,end:15000,zoom:1.55,x:.9,y:.1,caption:"구름 위로 더 높이!"},
            {start:15000,end:24000,caption:"밤하늘로 넘어가는 순간"},
          ]};
          return {text:answer+"\n\n```edit\n"+JSON.stringify(plan)+"\n```"};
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
        await click(".v-composer .v-primary");await until(".v-composer .v-primary:enabled");assert.equal(calls.length,0);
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
        const waitDraft=async()=>{
          phase="render draft";
          await waitFor(()=>js(()=>document.querySelector(".vd-monitor video")?.readyState>=2 ||
            !!document.querySelector(".vd-save [role=alert]")),"local rendering",75000);
          const error=await js(()=>document.querySelector(".vd-save [role=alert]")?.textContent);
          if(error)throw Error(error);
        };
        await click(".v-make-draft");await waitDraft();
        assert.equal(calls.length,2);
        assert.equal(await js(()=>document.querySelectorAll(".vd-cut").length),2);
        assert.ok(await js(()=>Math.abs(document.querySelector(".vd-monitor video").duration-16)<.05));
        await click(".vd-cut>button");
        // Check both trimmed ends without sending test sound to the desktop.
        await js(()=>{
          window.edgeBuffers=[];
          window.playEdge=AudioBufferSourceNode.prototype.start;
          AudioBufferSourceNode.prototype.start=function(...args){
            if(this.context instanceof AudioContext){
              this.disconnect();
              window.edgeBuffers.push([this.buffer.duration,this.buffer.getChannelData(0).some(x=>Math.abs(x)>.001)]);
            }
            window.playEdge.apply(this,args);
          };
        });
        try{
          for(const [i,key] of ["시작","끝"].entries()){
            await click('[aria-label="'+key+' 부분 원음 듣기"]');
            await waitFor(()=>js(n=>window.edgeBuffers.length===n,i+1),"trim audition "+key);
            assert.deepEqual(await js(()=>window.edgeBuffers.at(-1)),[2.5,true]);
          }
        }finally{
          await js(()=>{AudioBufferSourceNode.prototype.start=window.playEdge;delete window.playEdge;delete window.edgeBuffers;});
        }
        await js(async()=>{
          const video=document.querySelector(".vd-monitor video");
          video.muted=true;await video.play();
        });
        await waitFor(()=>js(()=>document.querySelector(".vd-monitor video")?.currentTime>.5),"preview playback");
        assert.equal(await js(()=>document.querySelector('.vd-pair [aria-pressed=true]')),null);
        await js(()=>document.querySelector(".vd-monitor video").pause());
        await capture("draft");
        const save=async (selector,label)=>{
          await click(selector);
          await waitFor(()=>js(label=>document.querySelector(".vd-save [role=status]")?.textContent===label ||
            !!document.querySelector(".vd-save [role=alert]"),label),"saving "+label);
          const error=await js(()=>document.querySelector(".vd-save [role=alert]")?.textContent);
          if(error)throw Error(error);
          const data=fs.readFileSync(lastSaved);
          if(process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==="1")
            fs.copyFileSync(lastSaved,path.resolve((multi?"release/video-complete":"release/video-draft")+path.extname(lastSaved)));
          return data;
        };
        const movie=await save(".vd-video","영상 저장됨");
        const archive=await save(".vd-assets","에셋 ZIP 저장됨");
        assert.ok(movie.length>10000 && archive.includes(movie));
        for(const name of ["clips/01.","clips/02.","stills/01.jpg","stills/02.jpg","timeline.csv","idea.txt","edit.json","audio.wav","captions.srt"])assert.ok(archive.includes(name),name);
        assert.ok(!archive.includes(path.basename(file)) && !archive.includes(profile));
        assert.ok(archive.includes("00:00:07,000 --> 00:00:16,000"));
        assert.ok(archive.includes("밤하늘로 넘어가는 순간"));
        assert.ok(!archive.includes("```edit"));
        const wav=archive.indexOf("WAVEfmt ");
        assert.ok(wav>0 && archive.readUInt32LE(wav+32)===16*48000*2);
        assert.ok(archive.subarray(wav+36,wav+4800).some(b=>b>0));
        await click(".vd-back");
        await click(".video-tabs button:nth-child(2)");
        await js(()=>{const el=document.querySelector(".v-note input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"색 전환에 효과음");el.dispatchEvent(new Event("input",{bubbles:true}));});
        await click(".v-note button");assert.equal((await load()).current.notes.length,1);
        await tab("개요");await until(".telemetry-session");
        await tab("영상 편집");await until(".v-answer-text");
        assert.equal((await call("video-load",{sessionId:""})).clips.length,0);
        win.setContentSize(900,650);await settleUI(win);await until(".v-film img");await capture("small");
        assert.ok(await js(()=>!document.querySelector(".v-composer textarea")));
        await click(".v-idea-options button:first-child");await until(".v-shots img");
        assert.equal(await js(()=>document.querySelectorAll(".v-shots [aria-pressed=false]").length),1);
        await click(".video-cuts button:last-child");await waitFor(()=>js(()=>document.querySelector(".v-ruler span:last-child").textContent!=="00:00:24"),"zoomed timeline");
        assert.ok(await js(()=>[...document.querySelectorAll(".video-work,.video-grid,.video-left,.video-right")].every(e=>e.scrollWidth<=e.clientWidth+2)));
        const original=fs.readFileSync(file);
        multi=true;
        win.setContentSize(1280,800);await settleUI(win);
        fs.writeFileSync(coast,await makeVideo(win,true));
        await click(".video-source>button");
        await waitFor(async()=>(await load()).clips.length===2,"adding two videos together");
        await click(".v-assemble");await until(".vd-source select");
        assert.equal(await js(()=>document.querySelectorAll(".vd-source").length),2);
        assert.equal(await js(()=>document.querySelectorAll(".vd-cut").length),3);
        await capture("compose");
        win.setContentSize(900,650);await call("text-scale-set",{scale:150});
        await waitFor(()=>js(()=>document.documentElement.dataset.textScale==="150"),"compact montage");
        await settleUI(win);await capture("compose-small");
        assert.deepEqual(await js(()=>[...document.querySelectorAll(".vd-choose,.vd-studio,.vd-source,.vd-cut,.vd-buttons,.vd-studio .video-right,.vd-studio .video-left")].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
        await call("text-scale-set",{scale:100});win.setContentSize(1280,800);await settleUI(win);
        await click(".vd-back");
        await click(".v-auto-edit");await until(".vd-direct");
        assert.equal(calls.length,3);
        assert.equal(await js(()=>document.querySelectorAll(".vd-options>button").length),3);
        assert.equal(await js(()=>document.querySelectorAll(".vd-narrative li").length),3);
        assert.equal(fs.readdirSync(path.join(profile,"video-draft-cache")).length,0);
        await click(".vd-options>button:nth-child(2)");
        assert.ok(await js(()=>document.querySelector(".vd-narrative")?.innerText.includes("익숙한 빛줄기")));
        assert.ok(await js(()=>[...document.querySelectorAll(".vd-thumbnail img")].every(img=>img.naturalWidth>0)));
        await click(".vd-narrative li:last-child button");
        await waitFor(()=>js(()=>document.querySelector(".vd-directions video")?.currentTime>=19),"jump to source");
        await waitFor(()=>js(()=>{const v=document.querySelector(".vd-directions video");return !v.seeking&&v.readyState>=3;}),"direction shot ready");
        await new Promise(r=>setTimeout(r,750));
        await capture("directions-source");
        await click(".vd-overview .vd-header button:last-child");await capture("directions");
        await click(".vd-show-posts");assert.equal(await js(()=>document.querySelectorAll(".vd-sources button").length),3);
        await click(".vd-show-posts");
        win.setContentSize(900,650);await call("text-scale-set",{scale:150});await settleUI(win);
        await capture("directions-small");
        assert.deepEqual(await js(()=>[...document.querySelectorAll(".vd-directions,.vd-options,.vd-story,.vd-directions .video-right,.vd-directions .video-left")].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
        await call("text-scale-set",{scale:100});win.setContentSize(1280,800);await settleUI(win);
        await js(()=>{const input=document.querySelector(".vd-directions input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"등대를 마지막까지 보여 줘");input.dispatchEvent(new Event("input",{bubbles:true}));});
        await click(".vd-direct");await waitDraft();
        assert.equal(calls.length,5);
        assert.deepEqual(calls[2].images,calls[3].images);
        const finishing=JSON.parse(calls[4].prompt.user);
        assert.equal(finishing.cuts.length,4);
        assert.ok(finishing.cuts.every(c=>c.frames.length&&c.frames.every(t=>t>=0&&t<c.ms)));
        assert.ok(calls[4].images.length>0&&calls[4].images.length<=16);
        assert.ok(await js(()=>document.querySelector(".vd-cut:last-of-type")?.innerText.includes("이전 장면 비교")));
        assert.equal(JSON.parse(calls[3].prompt.user).selected.title,"등대로 돌아오는 열기구");
        assert.equal(JSON.parse(calls[3].prompt.user).selected.arc[1].heading,"산 너머에서 맞은 밤");
        assert.equal(JSON.parse(calls[3].prompt.user).note,"등대를 마지막까지 보여 줘");
        assert.ok(!JSON.stringify(calls).includes(path.basename(coast)));
        const sources=JSON.parse(calls[2].prompt.user).orderedSources;
        assert.equal(sources.length,2);
        assert.ok(sources.flatMap(row=>row.sheetsMs.flat()).length>40);
        assert.ok(await js(()=>document.querySelector(".vd-concept")?.innerText.includes("열기구")));
        assert.equal(await js(()=>document.querySelectorAll(".vd-cut").length),4);
        assert.ok(await js(()=>Math.abs(document.querySelector(".vd-monitor video").duration-17)<.05));
        await click(".vd-timeline button:last-child");
        await waitFor(()=>js(()=>document.querySelector(".vd-monitor video")?.currentTime>=12),"montage seeking");
        await js(()=>{document.querySelector(".vd-monitor video").currentTime=13;});
        await waitFor(()=>js(()=>!document.querySelector(".vd-monitor video").seeking),"montage still");
        await js(async()=>{const video=document.querySelector(".vd-monitor video");video.muted=true;await video.play();});
        await waitFor(()=>js(()=>document.querySelector(".vd-monitor video")?.currentTime>=13.5),"playing second source");
        await js(()=>document.querySelector(".vd-monitor video").pause());
        await capture("complete");
        const complete=await save(".vd-video","영상 저장됨");
        roundTrip=lastSaved;
        const pack=await save(".vd-assets","에셋 ZIP 저장됨");
        assert.ok(pack.includes(complete));
        for(const name of ["titles.srt","timeline.otio","audio.wav"])assert.ok(pack.includes(name),name);
        assert.ok(pack.includes("익숙한 빛줄기")&&pack.includes("산 너머에서 맞은 밤")&&pack.includes("등대를 마지막까지 보여 줘"));
        assert.ok(pack.includes("clips/04.")&&pack.includes("stills/04.jpg"));
        assert.ok(pack.includes("S02,8000,13500,3000,8000,"));
        assert.ok(pack.includes("music.wav")&&pack.includes("effects.wav")&&pack.includes("Transition.1"));
        assert.ok(!pack.includes("captions.srt"));
        assert.ok(!pack.includes("시청해 주셔서")&&!pack.includes("끝까지 보세요"));
        assert.ok(pack.includes("00:00:00,000 --> 00:00:01,350"));
        assert.ok(sources.every(s=>s.peaks.length&&s.peaks.every(p=>p.length===4)));
        assert.equal(JSON.parse(calls[2].prompt.user).format,"auto");
        assert.ok(await js(()=>document.querySelector(".vd-music")?.innerText.includes("120 BPM")));
        assert.ok(pack.includes("S01,19000,24000,12000,17000,"));
        assert.ok(!pack.includes(path.basename(file))&&!pack.includes(path.basename(coast)));
        await click(".vd-back");await click(".v-assemble");await until(".vd-source select");
        assert.equal(await js(()=>document.querySelectorAll(".vd-cut").length),4);
        await click(".vd-rebuild");await until(".vd-progress button");await click(".vd-progress button");await until(".vd-choose");
        await click(".vd-back");
        await waitFor(()=>fs.readdirSync(path.join(profile,"video-draft-cache")).length===0,"removed render cache");
        await click(".video-source>button");
        await waitFor(async()=> (await load()).clips.length===3 && (await load()).current.duration>0,"reimport finished file");
        await click(".v-assemble");await until(".vd-source select");
        await js(()=>{
          const checks=[...document.querySelectorAll(".vd-source input")];
          for(const [i,el] of checks.entries())if(el.checked!==(i===2))el.click();
        });
        await waitFor(()=>js(()=>document.querySelectorAll(".vd-cut").length===1),"only reimported file");
        await click(".vd-cut>button");
        await js(()=>{
          const input=document.querySelectorAll(".vd-pair input")[1];
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"1.5");
          input.dispatchEvent(new Event("input",{bubbles:true}));
          const select=document.querySelector(".vd-header select");
          select.value="vertical";select.dispatchEvent(new Event("change",{bubbles:true}));
        });
        await click(".vd-rebuild");await waitDraft();
        const dimensions=await js(()=>{const video=document.querySelector(".vd-monitor video");return [video.videoWidth,video.videoHeight,video.duration];});
        assert.deepEqual(dimensions.slice(0,2),[1080,1920]);
        assert.ok(Math.abs(dimensions[2]-1.5)<.04,"trimmed vertical output");
        await click(".vd-back");
        invalidSequence=true;
        await click(".v-auto-edit");await until(".vd-direct");await click(".vd-direct");await waitDraft();
        assert.ok(await js(()=>document.querySelector(".vd-method")?.textContent.includes("PC 자동 편집")));
        await click(".vd-back");
        if(process.env.STREAMER_ASSIST_TEST_UHD_SAMPLE){
          roundTrip=process.env.STREAMER_ASSIST_TEST_UHD_SAMPLE;
          await click(".video-source>button");
          await waitFor(async()=> (await load()).clips.length===4 && (await load()).current.duration>0,"UHD input");
          await click(".v-assemble");await until(".vd-source select");
          for(const i of [0,1,2,3]){
            await js(i=>{const el=document.querySelectorAll(".vd-source input")[i];if(el.checked!==(i===3))el.click();},i);
            await settleUI(win);
          }
          await js(()=>{
            const select=document.querySelector(".vd-header select");
            select.value="source";select.dispatchEvent(new Event("change",{bubbles:true}));
          });
          await waitFor(()=>js(()=>document.querySelectorAll(".vd-cut").length===1),"UHD only");
          await click(".vd-rebuild");await waitDraft();
          assert.deepEqual(await js(()=>{const v=document.querySelector(".vd-monitor video");return [v.videoWidth,v.videoHeight];}),[3840,2160]);
          assert.ok(await js(()=>document.querySelector(".vd-header .v-stamp").innerText.includes("60fps")));
          await click(".vd-video");
          await waitFor(()=>js(()=>document.querySelector(".vd-save [role=status]")?.textContent==="영상 저장됨"),"UHD export");
          fs.copyFileSync(lastSaved,path.resolve("release/video-uhd-test"+path.extname(lastSaved)));
          await click(".vd-back");
        }
        assert.deepEqual(fs.readFileSync(file),original);
        clearTimeout(watchdog);
        console.log("PASS: video timeline, 12 distinct scene samples, consent, exclusions, timed answers, follow-up, notes, restoration separate projects, single and multi-video renders, audio, captions, ZIP, cancellation and cleanup.");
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
