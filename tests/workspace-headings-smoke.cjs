"use strict";
const fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict");
const {app}=require("electron");
const {waitFor,settleUI,assertLayout}=require("./layout-check.cjs");
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;
assert.ok(profile);
fs.mkdirSync(profile,{recursive:true});
app.setPath("userData",profile);
fs.writeFileSync(path.join(profile,"preferences.json"),JSON.stringify({autoRecord:false,trayEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT="CommandOrControl+Alt+Shift+F24";
require("../electron/oauth.cjs").AuthManager.prototype.monitoringChannels=()=>[];
const screenshots=process.env.STREAMER_ASSIST_TEST_SCREENSHOTS==="1";
const dir=path.resolve("release/ui-review-after");
if(screenshots)fs.mkdirSync(dir,{recursive:true});
const watchdog=setTimeout(()=>app.exit(1),85000);
app.once("browser-window-created",(_,win)=>{
  win.setOpacity(0);
  win.setContentSize(1280,800);
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once("did-finish-load",async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")");
    const task=async (action,data={},api="workspace")=>{
      const result=await js((api,action,data)=>window.assist[api](action,data),api,action,data);
      assert.ok(result.ok,result.error);
    };
    const open=async id=>{
      await task("open",{id});
      await waitFor(()=>js(id=>!!document.querySelector('main:not([hidden])[data-workspace-page="'+id+'"]'),id),id);
      await settleUI(win);
    };
    const view=async title=>{
      await js(t=>[...document.querySelectorAll('main:not([hidden]) .telemetry-tabs button')].find(row=>row.textContent===t).click(),title);
      await settleUI(win);
    };
    const capture=async name=>{
      await settleUI(win);
      const row=await js(()=>{
        const m=document.querySelector("main:not([hidden])"),title=m.querySelector(".workspace-title");
        const y=sel=>Math.round(m.querySelector(sel)?.getBoundingClientRect().top??-1);
        const tabs=m.querySelector(".telemetry-tabs");
        const tab=document.querySelector('.app-header .nav.active');
        return {label:tab?.innerText,heading:title?.innerText,h:title?.getBoundingClientRect().height??0,y:y(".telemetry-toolbar,.poll-question,.tool-heading,.tool-composer>label,.settings-tabs"),film:y(".video-monitor,.video-empty"),clipped:tabs?Math.round(tabs.scrollWidth-tabs.clientWidth):0};
      });
      console.log(name,JSON.stringify(row));
      await assertLayout(win,name);
      assert.equal(row.label,row.heading,"selected tab identifies its page");
      if(name==="hidden")assert.ok(row.h>20,"auto-hidden bar keeps a visible heading");
      else assert.ok(row.h<=1,"pinned bar does not duplicate its label");
      if(name==="large" || name==="compact" || name==="recording"){
        const aligned=await js(()=>{
          const toolbar=document.querySelector(".telemetry-toolbar");
          const centers=[...toolbar.children].map(e=>{const b=e.getBoundingClientRect();return b.y+b.height/2;});
          return Math.max(...centers)-Math.min(...centers);
        });
        assert.ok(aligned<=1,"recording controls stay on the tab row");
        assert.equal(row.clipped,0,"all tabs fit at this scale");
      }
      if(screenshots){
        const image=await win.webContents.capturePage();
        fs.writeFileSync(path.join(dir,name+".png"),image.toPNG());
        if (["timeline","video","raffle","roulette","recording","donation","poll","settings"].includes(name))
          fs.writeFileSync(path.join(dir,name+"-top.png"),image.crop({x:0,y:0,width:image.getSize().width,height:240}).toPNG());
      }
      return row;
    };
    try{
      await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"] main:not([hidden])')),"startup");
      for(const id of ["timeline","raffle","poll","donation","roulette","settings"]){
        await open(id);
        if(id==="timeline") await waitFor(()=>js(()=>!!document.querySelector(".telemetry-toolbar")),"timeline loaded");
        await capture(id);
      }
      for(const [id,label] of [["raffle","추첨 제목"],["poll","투표 질문"],["donation","도네 투표 질문"]]){
        await open(id);
        const initial=await js(label=>{
          const main=document.querySelector("main:not([hidden])");
          const input=main.querySelector('input[aria-label="'+label+'"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"연결 전 작성한 내용");
          input.dispatchEvent(new Event("input",{bubbles:true}));
          return Array.from(main.querySelectorAll(".setup-connect"),b=>b.innerText.trim());
        },label);
        assert.deepEqual(initial,["플랫폼 연결"],id+" has one direct setup action");
        const summaryVisibility=await js(()=>{
          const preview=document.querySelector('main:not([hidden]) :is(.tool-settings-summary,.poll-settings-summary)');
          const summary=preview.closest("summary");
          summary.click();
          const expanded=preview.getClientRects().length;
          summary.click();
          return [expanded,preview.getClientRects().length>0];
        });
        assert.deepEqual(summaryVisibility,[0,true],id+" repeats no summary above its expanded controls");
        await js(()=>document.querySelector("main:not([hidden]) .setup-connect").click());
        await waitFor(()=>js(()=>!!document.querySelector("main:not([hidden]) #settings-platforms")),id+" opens connection settings");
        await open(id);
        assert.equal(await js(label=>document.querySelector('main:not([hidden]) input[aria-label="'+label+'"]').value,label),
          "연결 전 작성한 내용",id+" retains the draft");
      }
      await open("timeline");
      for (const section of ["채팅·후원","채팅 통계","다시보기 수집"]) {
        await view(section);
        const empty=await js(()=>{
          const main=document.querySelector("main:not([hidden])");
          return {
            actions:[...main.querySelectorAll(".recording-empty button")].map(b=>b.textContent),
            inactive:!!main.querySelector(".telemetry-analysis,.history-panel,.replay-sources,.replay-numbers"),
            pending:main.innerText.includes("조회 중")
          };
        });
        assert.deepEqual(empty,{actions:["방송 기록 준비"],inactive:false,pending:false},section);
        await js(()=>document.querySelector("main:not([hidden]) .recording-empty button").click());
        await waitFor(()=>js(()=>!!document.querySelector(".timeline-preparation")),"back to recording setup");
      }
      await open("settings");
      await js(()=>document.querySelector('main:not([hidden]) [aria-controls="settings-platforms"]').click());
      win.setContentSize(900,650);
      await settleUI(win);
      const platforms=await js(()=>{
        const root=document.querySelector("main:not([hidden]) #settings-platforms");
        const tabs=[...root.querySelectorAll(".platform-overview button")];
        return [tabs.length,new Set(tabs.map(b=>b.getBoundingClientRect().top)).size,
          tabs.some(b=>b.innerText.includes("미연결")||b.innerText.includes("미확인")),
          !!root.querySelector(".connection-actions"),!!root.querySelector(".account-status:not([hidden])")];
      });
      assert.deepEqual(platforms,[3,1,false,false,false],"no inactive connection matrix in the initial setup");
      await assertLayout(win,"unlinked platforms");
      win.setContentSize(1280,800);
      await js(()=>document.querySelector('main:not([hidden]) [aria-controls="settings-ai"]').click());
      await waitFor(()=>js(()=>!!document.querySelector(".ai-empty-settings .primary")),"empty service list");
      assert.equal(await js(()=>document.querySelectorAll('#settings-ai [aria-label="AI 연결 추가"]').length),1);
      await js(()=>document.querySelector("#settings-ai nav button:last-child").click());
      await waitFor(()=>js(()=>!!document.querySelector(".ai-assignments-settings .ai-empty-settings")),"no unavailable function rows");
      assert.equal(await js(()=>document.querySelectorAll(".ai-function-row,.ai-group-binding").length),0);
      await js(()=>document.querySelector(".ai-assignments-settings .ai-empty-settings button").click());
      await waitFor(()=>js(()=>!!document.querySelector(".ai-provider-picker[open]")),"direct add from assignment page");
      await js(()=>document.querySelector('[aria-label="AI 추가 선택 닫기"]').click());
      await js(()=>document.querySelector('main:not([hidden]) [aria-controls="settings-capture"]').click());
      assert.deepEqual(await js(()=>[...document.querySelectorAll('#settings-capture input[type="radio"]')].map(el=>el.value)),["live","deferred","replay"]);
      await assertLayout(win,"capture settings");
      await open("timeline");
      await task("start",{title:"주말 방송 · 신작 체험",offset:350},"call");
      await waitFor(()=>js(()=>!!document.querySelector(".export-actions button:enabled")),"active recording");
      await capture("recording");
      await view("영상 편집");
      await waitFor(()=>js(()=>!!document.querySelector(".video-empty button")),"video ready");
      await capture("video");
      await task("hide-topbar",{enabled:true}); await capture("hidden");
      await task("hide-topbar",{enabled:false});
      win.setContentSize(900,650);
      await view("개요");await capture("compact");
      await task("text-scale-set",{scale:150},"call");
      await waitFor(()=>js(()=>document.documentElement.dataset.textScale==="150"),"large text");
      await capture("large");
      assert.equal(await js(()=>document.querySelector('.telemetry-tabs [aria-selected="true"]').textContent),"개요");
      assert.equal(await js(()=>!!document.querySelector('.viewer-kpis')),false);
      await view("영상 편집");await capture("video-large");
      await task("stop",{},"call");
      await view("개요");
      await waitFor(()=>js(()=>!!document.querySelector(".recent-record")),"recording saved");
      await js(()=>document.querySelector(".recent-record").click());
      await waitFor(()=>js(()=>!!document.querySelector(".telemetry-marker-area")),"archive visible");
      await view("영상 편집");
      await waitFor(()=>js(()=>!!document.querySelector(".video-empty")),"archived video picker");
      const picker=await js(()=>{
        const picker=document.querySelector('[aria-label="방송 기록 선택"]');
        return {items:picker.options.length, selected:picker.selectedOptions[0]?.textContent};
      });
      assert.equal(picker.items,2,"one recording and the standalone workspace, with no duplicate recent broadcast");
      assert.ok(picker.selected.startsWith("주말 방송"),"the title appears before the timestamp");
      await view("개요");
      await task("start",{title:"다음 방송"},"call");
      await waitFor(()=>js(()=>!!document.querySelector(".telemetry-session .text-button")),"archive while recording");
      await capture("archive");
      assert.equal(await js(()=>!!document.querySelector(".session-label .green, .marker-form, .telemetry-marker-area .telemetry-pagination:not([hidden])")),false);
      await task("stop",{},"call");
      console.log("PASS: workspace headings and recording controls");
      clearTimeout(watchdog);app.quit();
    }catch(e){console.error(e.message,e.stack?.slice(0,450));app.exit(1);}
  });
});
require("../electron/main.cjs");
