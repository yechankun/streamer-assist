// Exercise the four-tool UI in an isolated profile, without real accounts/payments.
const { app } = require("electron");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { assertLayout, waitFor, renderFixture, settleUI, rendered } = require("./layout-check.cjs");
require("./demo-clock.cjs").installDemoClock();
const platformModule = require("../electron/platforms.cjs"), OriginalPlatforms = platformModule.Platforms;
let engine;
platformModule.Platforms = class extends OriginalPlatforms {
  constructor(...args) { super(...args); engine = this.engine; }
};
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE || path.join(
  __dirname,
  "../release/audience-profile-" + Date.now(),
);
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F15";
let stage = "initializing";
const deadline = setTimeout(() => {
  console.error("Audience smoke timed out at " + stage);
  app.exit(1);
}, 240000);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
app.on("browser-window-created", (_event, window) => {
  window.webContents.once("did-finish-load", async () => {
    const js = (fn, ...args) =>
      window.webContents.executeJavaScript(
        "(" +
          fn.toString() +
          ")(" +
          args.map((v) => JSON.stringify(v)).join(",") +
          ")",
      );
    const call = async (action, payload = {}) => {
      stage = "call " + action;
      const r = await js((a, p) => window.assist.call(a, p), action, payload);
      assert.ok(r.ok, r.error);
      return r.data;
    };
    const state = () =>
      js(async () => {
        let value, seen, late;
        const arrived = new Promise((resolve) => (seen = resolve));
        const off = window.assist.subscribe((s) => { value = s; seen(); });
        const reply = await window.assist.call("state");
        // On a busy PC the reply can overtake the state it asked for by a moment.
        await Promise.race([arrived, new Promise((_, fail) => { late = setTimeout(() => fail(Error("State never arrived: " + JSON.stringify(reply))), 5000); })]);
        clearTimeout(late);
        off();
        return value;
      });
    let restoreReelPackets;
    const freezeReelClock = async () => {
      const id=engine.audience.raffle.id, previousDraw=engine.audience.raffle.latestDraw?.id;
      const clocks = engine.roundClocks, now = clocks.now;
      // A slow capture must not let main release the reel while the renderer
      // is still inspecting its opening pose. Only pause the round under test.
      clocks.now = function (round) {
        const draw = engine.audience.raffle?.latestDraw;
        if (round?.id === id && draw && draw.id !== previousDraw) return draw.startedAt;
        return now.call(this, round);
      };
      const send=window.webContents.send;
      window.webContents.send=function(channel,...args){
        if(channel==='assist:state'){
          const draw=engine.audience.raffle?.latestDraw;
          args[0]={...args[0],roundClocks:args[0].roundClocks?.flatMap(row=>row.id!==id?[row]:draw&&draw.id!==previousDraw?[{...row,time:draw.startedAt}]:[])};
        }
        return send.call(this,channel,...args);
      };
      restoreReelPackets=()=>{window.webContents.send=send;clocks.now=now;};
      // Production round clocks now use monotonic time. Freeze both renderer
      // clock inputs and the target round's snapshot sample, not the OS clock.
      await js(()=>{
        window.__raffleTestClock=Date.now;const at=Date.now();Date.now=()=>at;
        window.__reelMonoBase=performance.now();window.__reelWallBase=at;window.__reelPerfOwn=Object.getOwnPropertyDescriptor(performance,'now');
        Object.defineProperty(performance,'now',{configurable:true,value:()=>window.__reelMonoBase+Math.max(0,Date.now()-window.__reelWallBase)});
      });
    };
    const seekReelClock = (draw,offset) => js((at,offset)=>{window.__reelWallBase=at;Date.now=()=>at+offset;},draw.startedAt,offset);
    const releaseReelClock = async () => {
      restoreReelPackets?.();restoreReelPackets=null;
      await js(()=>{
        Date.now=window.__raffleTestClock;delete window.__raffleTestClock;
        if(window.__reelPerfOwn)Object.defineProperty(performance,'now',window.__reelPerfOwn);else delete performance.now;
        delete window.__reelPerfOwn;delete window.__reelMonoBase;delete window.__reelWallBase;
      });
      await call('state');
    };
    const click = async (selector) => {
      stage = "click " + selector;
      await waitFor(() => js(s => !!document.querySelector(s), selector), "control ready: " + selector);
      await js((s) => document.querySelector(s).click(), selector);
      await settleUI(window);
    };
    const tab = async (label) => {
      stage = "tab " + label;
      await js(
        (l) =>
          [...document.querySelectorAll("nav button")]
            .find((b) => b.textContent.includes(l))
            .click(),
        label,
      );
      await settleUI(window);
    };
    const input = async (selector, value) => {
      stage = "input " + selector;
      await waitFor(() => js(s => !!document.querySelector(s), selector), "input ready: " + selector);
      await js(
        (s, v) => {
          const element = document.querySelector(s);
          Object.getOwnPropertyDescriptor(
            element.tagName === "SELECT"
              ? HTMLSelectElement.prototype
              : HTMLInputElement.prototype,
            "value",
          ).set.call(element, v);
          element.dispatchEvent(
            new Event(element.tagName === "SELECT" ? "change" : "input", {
              bubbles: true,
            }),
          );
        },
        selector,
        value,
      );
      await rendered(window);
    };
    const capture = async (name) => {
      stage = "capture " + name;
      await settleUI(window);
      await assertLayout(window, name);
      if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS !== "0") fs.writeFileSync(
        path.join(__dirname, "../release/" + name + ".png"),
        (await window.webContents.capturePage()).toPNG(),
      );
    };
    const checkReel = async (draw, count) => {
      await waitFor(() => js(() => document.querySelector('.raffle-reel-track')?.dataset.animating === 'true'), "vertical raffle reel running");
      const roster = await call("raffle-reel", { id: draw.id });
      assert.equal(draw.participantCount, count);
      assert.equal(roster.length, count);
      const measured = await js(() => {
        const track = document.querySelector('.raffle-reel-track');
        return {
          keys: [...track.querySelectorAll('.raffle-reel-row')].map(row => row.dataset.participantKey),
          indices: [...track.querySelectorAll('.raffle-reel-row')].map(row => Number(row.dataset.index)),
          total:Number(track.dataset.total),
          angles: [...track.querySelectorAll('.raffle-reel-row')].map(row => Number(row.dataset.angle)),
          start: Number(track.dataset.startAngle),
          end: Number(track.dataset.endAngle),
          visible: [...track.children].filter(row => row.style.display !== "none").length,
        };
      });
      assert.equal(measured.total,count,"the virtual reel retains the complete logical candidate ring");
      assert.deepEqual(measured.keys, measured.indices.map(index=>roster[count-1-index].key), "each mounted face uses its original frozen identity, with no filler repeats");
      assert.equal(new Set(measured.keys).size, measured.keys.length);
      assert.ok(measured.keys.length<=count);
      assert.equal(measured.keys[0], draw.winner.key, "rotation stops on the winner's face");
      assert.deepEqual(measured.angles, measured.indices.map(index => index * 360 / count), "virtual faces retain their equal positions in the complete N-face ring");
      const traveledSlots = (measured.start - measured.end) / (360 / count);
      assert.ok(Math.abs(traveledSlots - (Math.min(count * 6, 36) + 0.5)) < 0.001, "slot travel is bounded so large rosters scroll smoothly");
      assert.equal(Math.abs(measured.end % 360), 0, "the winner faces forward at rest");
      assert.ok(measured.visible > 0, "the front of the drum always displays a name for " + count + " entries");
      return measured.keys;
    };
    try {
      window.webContents.setBackgroundThrottling(false);
      window.webContents.debugger.attach("1.3");
      await window.webContents.debugger.sendCommand(
        "Emulation.setEmulatedMedia",
        {
          features: [
            { name: "prefers-reduced-motion", value: "no-preference" },
          ],
        },
      );
      await delay(150);
      window.setSize(900, 650);
      assert.deepEqual(
        await js(() =>
          [...document.querySelectorAll(".tool-card h2")].map(
            (h) => h.textContent,
          ),
        ),
        ["시청자 추첨", "숫자 투표", "도네 투표", "룰렛"],
      );
      await capture("audience-home");
      assert.deepEqual(await js(() => [...document.querySelectorAll(".workspace-connect button")].map(el => el.textContent.trim())), ["플랫폼 연결","방송 타임라인"]);
      assert.equal(await js(() => !!document.querySelector(".workspace-bottom, .broadcast-profile-trigger")), false, "the disconnected home offers one connection entry");
      await click(".workspace-connect .primary");
      await waitFor(() => js(() => !!document.querySelector('.settings-tabs [aria-controls="settings-platforms"][aria-selected="true"]')), "home connection opens platform settings");
      await click(".brand");
      await click('[data-tool="raffle"]');
      await waitFor(() => js(() => !!document.querySelector('[aria-label="추첨 제목"]')), "raffle setup ready");
      assert.equal(
        await js(
          () => document.querySelector('[aria-label="추첨 제목"]').value,
        ),
        "",
      );
      assert.equal(
        await js(
          () =>
            document.querySelectorAll(".raffle-page .audience-platform").length,
        ),
        0,
      );
      await assertLayout(window, "raffle without connected accounts");
      await call("start", { title: "audience testing" });
      await call("demo");
      await input('[aria-label="추첨 제목"]', "오늘 함께할 시청자");
      await click(".raffle-page .tool-settings > summary");
      await click(".raffle-page .segmented-buttons button:nth-child(2)");
      await input('[aria-label="추첨 참여 키워드"]', "!입장");
      await click(".raffle-filters label:first-child input");
      await click(".raffle-page .audience-timer .check-label input");
      await input('.raffle-page [aria-label="자동 종료 시간"]', "60");
      await capture("audience-raffle-settings");
      await click(".raffle-page .audience-form-bottom .primary");
      await waitFor(
        () => js(() => !!document.querySelector(".raffle-stage")),
        "automatic recruitment view",
      );
      await waitFor(
        async () => (await state()).audience.raffle.candidateCount === 4,
        "keyword subscribers enter once",
      );
      assert.equal((await state()).audience.raffle.eligibleCount, 4);
      assert.deepEqual(await js(() => [...document.querySelectorAll('.raffle-platform-toggles button')].map(el => el.getAttribute('aria-label'))), ['테스트 추첨 대상']);
      await capture("audience-raffle-live");
      await freezeReelClock();
      // Capture the running reel before waiting for unrelated view transitions.
      await js(() => document.querySelector(".raffle-draw").click());
      const first = (await state()).audience.raffle.latestDraw;
      assert.ok(first);
      // Inspect the moving drum at a fixed renderer time. Screenshot capture must
      // not consume the real three-second draw and accidentally inspect its result.
      await seekReelClock(first,30);
      const reelKeys = await checkReel(first, 4);
      stage = "measure four-face reel direction";
      const direction = await js(async (startedAt) => {
        const track = document.querySelector('.raffle-reel-track'), row = track.querySelector('.raffle-reel-row');
        const start = Number(track.dataset.startAngle), end = Number(track.dataset.endAngle), original = Date.now;
        const frame = () => new Promise(resolve => document.visibilityState === "hidden" ? setTimeout(resolve, 0) : requestAnimationFrame(resolve));
        const position = async angle => { const progress = 1 - Math.cbrt(1 - (angle - start) / (end - start)); Date.now = () => startedAt + progress * 3000; await frame(); await frame(); const rect = row.getBoundingClientRect(); return rect.top + rect.height / 2; };
        try {
          const before = await position(360 + 15), after = await position(360 - 15), rest = await position(start + (end - start) * (1 - .01 ** 3));
          const viewport = document.querySelector('.raffle-reel').getBoundingClientRect();
          return { before, after, rest, center: viewport.top + viewport.height / 2 };
        } finally { Date.now = original; }
      }, first.startedAt);
      assert.ok(direction.after > direction.before, "a face rotates from top to bottom across the front of the drum");
      assert.ok(Math.abs(direction.rest - direction.center) < 1, "the winner's face rests at the center");
      await capture("audience-raffle-reel");
      assert.equal(
        await js(() => document.querySelector(".raffle-draw").disabled),
        true,
      );
      assert.equal(
        await js(() => !!document.querySelector(".raffle-winners")),
        false,
      );
      await tab("숫자 투표");
      await tab("시청자 추첨");
      assert.deepEqual(await js(() => [...document.querySelectorAll('.raffle-reel-row')].map(row => row.dataset.participantKey)), reelKeys, "switching tabs keeps the same frozen roster");
      await releaseReelClock();
      await waitFor(
        () => js(() => !!document.querySelector(".raffle-stage[data-draw-state=revealed]")),
        "winner revealed after changing tabs",
      );
      assert.equal(
        await js(
          () =>
            document.querySelector(".winner-identity .participant-display-name")
              .textContent,
        ),
        first.winner.name,
      );
      await capture("audience-raffle-winner");
      await waitFor(() => js(() => document.querySelector('.raffle-winner-dialog')?.open), "winner chat dialog opens after the reel finishes");
      const lastWinnerChat = (await state()).audience.raffle.winnerChat.lastMessage.text;
      assert.ok(lastWinnerChat);
      assert.deepEqual(await js(() => [...document.querySelectorAll('.winner-chat-messages li p')].map(element => element.textContent)), [lastWinnerChat], "last chat is already in the stream before any new message arrives");
      assert.equal(await js(() => /당첨 직전 마지막 채팅|당첨 후 실시간 채팅|기다리고 있어요|최근 50개/.test(document.querySelector('.winner-panel').textContent)), false, "the chat stream has no explanatory headings or waiting text");
      await waitFor(() => js(() => {
        const canvas = document.querySelector('.winner-fireworks canvas');
        return canvas?.width > 0 && canvas?.height > 0 && document.querySelector('.winner-celebration')?.dataset.running === 'true';
      }), "fireworks paint on the visible result dialog");
      assert.equal(await js(() => document.querySelector('.winner-celebration').dataset.effects), "fireworks confetti");
      assert.equal(await js(() => document.querySelector('.winner-celebration').dataset.libraries), "fireworks-js canvas-confetti");
      await waitFor(() => js(() => {
        const canvas = document.querySelector('.winner-fireworks canvas');
        return canvas?.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0);
      }), "celebration particles are visibly painted");
      await waitFor(() => js(() => document.querySelector('.winner-confetti')?.width === innerWidth), "confetti worker starts on the full viewport");
      assert.equal(await js(() => {
        try { document.querySelector('.winner-confetti').getContext('2d'); return false; }
        catch { return true; }
      }), true, "confetti canvas is owned by its rendering worker");
      if (process.env.STREAMER_ASSIST_EFFECT_PREVIEW === "1") {
        engine.audience.ingest({ platform: first.winner.platform, userId: first.winner.userId, id: "winner-preview", text: "와! 제가 당첨됐네요. 감사합니다 🎉", timestamp: Date.now() });
        await state();
        const directory = path.join(__dirname, "../release/winner-effect-preview");fs.mkdirSync(directory, { recursive: true });
        for (let i = 0; i < 30; i++) {
          fs.writeFileSync(path.join(directory, "frame-" + String(i).padStart(3, "0") + ".png"), (await window.webContents.capturePage()).toPNG());
          await delay(90);
        }
      }
      await call("raffle-stop");
      await waitFor(
        async () => !(await state()).audience.raffle.active,
        "recruitment ends",
      );
      engine.audience.ingest({ platform: first.winner.platform, userId: first.winner.userId, id: "winner-live-1", text: "당첨 감사합니다! <img src=x onerror=alert(1)>", timestamp: Date.now() });
      engine.audience.ingest({ platform: first.winner.platform, userId: "other-viewer", name: first.winner.name, id: "other-live-1", text: "다른 사람의 채팅", timestamp: Date.now() });
      await state();
      await waitFor(() => js(() => document.querySelector('.winner-chat-messages')?.textContent.includes('당첨 감사합니다!')), "winner's chat updates after recruitment closes");
      assert.equal(await js(() => document.querySelector('.winner-chat-messages li:first-child p').textContent), lastWinnerChat, "last chat stays at the start of the same stream");
      const checkChatColors = async () => {
        assert.equal(await js(() => {
          const before = document.querySelector('.winner-chat-before p'), current = document.querySelector('.winner-chat-current p'), time = document.querySelector('.winner-chat-before time');
          return getComputedStyle(before).color === getComputedStyle(time).color && getComputedStyle(before).color !== getComputedStyle(current).color;
        }), true, "the initial message is muted gray and incoming messages use a different color");
      };
      await checkChatColors();
      assert.equal(await js(() => document.querySelector('.winner-chat-messages').textContent.includes('다른 사람')), false);
      assert.equal(await js(() => document.querySelectorAll('.winner-chat-messages img').length), 0, "chat is rendered as text");
      await capture("audience-raffle-winner-chat");
      await click(".theme-toggle");
      await checkChatColors();
      await capture("audience-raffle-winner-chat-light");
      await click(".theme-toggle");
      await click(".raffle-winner-close");
      assert.equal((await state()).audience.raffle.winnerChat, null);
      await waitFor(() => js(() => !document.querySelector('.raffle-winner-dialog')), "closing the result dismisses its dialog");
      await window.webContents.debugger.sendCommand(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-reduced-motion", value: "reduce" }] },
      );
      await freezeReelClock();await js(()=>document.querySelector('.raffle-draw').click());
      const second = (await state()).audience.raffle.latestDraw;
      await seekReelClock(second,200);
      assert.notEqual(second.winner.key, first.winner.key);
      assert.equal(second.endsAt-second.startedAt,3000,'broadcast reel retains its duration with Windows reduced motion');
      await waitFor(()=>js(()=>document.querySelector('.raffle-reel-track')?.dataset.animating==='true'),'slot reel animates with Windows reduced motion');
      await capture('audience-raffle-system-reduced');
      await releaseReelClock();
      await waitFor(() => js(() => document.querySelector('.raffle-winner-dialog')?.open), "system reduced motion still plays the reel before winner chat",5000);
      await waitFor(() => js(() => document.querySelector('.winner-celebration')?.dataset.running === 'true'), "winner celebration follows the enabled app setting with Windows reduced motion");
      await click(".raffle-winner-close");
      await call('draw-animations-set',{enabled:false});
      await click('.raffle-draw');
      const instant=(await state()).audience.raffle.latestDraw;
      assert.equal(instant.endsAt,instant.startedAt,'explicit app setting skips the reel');
      await waitFor(()=>js(()=>document.querySelector('.raffle-winner-dialog')?.open&&!document.querySelector('.raffle-reel')),'disabled draw animation reveals the winner immediately');
      assert.equal(await js(() => document.querySelector('.winner-celebration')?.dataset.running === 'true'),false,'disabled app setting also skips winner celebration');
      await click('.raffle-winner-close');
      await call('draw-animations-set',{enabled:true});
      await click(".raffle-reset");
      await waitFor(async () => (await state()).audience.raffle === null, "reset clears the closed raffle");
      await waitFor(() => js(() => !!document.querySelector('.raffle-page .audience-editor')), "empty setup after reset");
      assert.equal(await js(() => document.querySelector('[aria-label="추첨 제목"]').value), "");
      await click(".raffle-page .tool-settings > summary");
      await click('.raffle-page .audience-timer input[type="checkbox"]');
      await input('.raffle-page [aria-label="자동 종료 시간"]', "1");
      await click(".raffle-page .audience-form-bottom .primary");
      await waitFor(
        async () => !(await state()).audience.raffle.active,
        "recruitment timer ends automatically",
      );
      const timed = (await state()).audience.raffle;
      assert.equal(timed.closedAt, timed.endsAt);
      assert.equal(timed.draws.length, 0);
      await window.webContents.debugger.sendCommand(
        "Emulation.setEmulatedMedia",
        {
          features: [
            { name: "prefers-reduced-motion", value: "no-preference" },
          ],
        },
      );
      for (const count of [1, 2, 137]) {
        engine.audience.startRaffle({ ...timed.config, title: "이름 " + count + "개 추첨", platforms: ["demo"], entryMode: "any", subscribersOnly: false, timerSeconds: null });
        for (let i = 0; i < count; i++) engine.audience.ingest({ platform: "demo", userId: "exact-" + i, name: "시청자 " + (i + 1), text: "참여", timestamp: Date.now() });
        engine.audience.stopRaffle();
        await freezeReelClock();
        const draw = await call("raffle-draw", { reducedMotion: false });
        // At zero a two-person draw is exactly halfway between its two faces.
        await seekReelClock(draw,0);
        if (count === 2) {
          await checkReel(draw, count);
          assert.ok(await js(() => {
            const roster = document.querySelector('.raffle-participants');
            return roster.inert && getComputedStyle(roster).visibility === 'hidden' &&
              !document.querySelector('.raffle-count .eligible-count');
          }), 'the next draw pool and newly excluded winner must not peek through the current spin');
          const heights = await js(() => [...document.querySelectorAll('.raffle-reel-row .participant-display-name')]
            .map(label => label.getBoundingClientRect().height / label.offsetHeight));
          assert.ok(heights.length === 2 && heights.some(ratio => ratio > 0.55),
            'the opening pair must retain readable glyph heights: ' + heights.join(', '));
          await capture("audience-raffle-reel-pair");
        }
        await seekReelClock(draw,60);
        await checkReel(draw, count);
        if (count === 137) {
          const live = (await state()).audience.raffle;
          assert.equal(live.candidateCount, 137);
          assert.equal(live.hasDemoCandidates, true);
          assert.equal(Object.hasOwn(live, "candidates"), false, "routine snapshots omit names requested through the paged roster");
          await call("text-scale-set", { scale: 150 });
          await waitFor(() => js(() => document.documentElement.dataset.textScale === "150"), "larger font applied during draw");
          await checkReel(draw, count);
          assert.equal(await js(() => Number(document.querySelector('.raffle-reel-track').dataset.startedAt)), draw.startedAt, "font resizing keeps the same draw clock");
          await capture("audience-raffle-reel-137-large");
          const geometry = await js(async endsAt => {
            const track = document.querySelector('.raffle-reel-track');
            Date.now = () => endsAt - 3;
            await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
            const viewport = document.querySelector('.raffle-reel').getBoundingClientRect();
            const winner = track.firstElementChild.getBoundingClientRect();
            const faces = [...track.children].filter(row => getComputedStyle(row).display !== "none").map(row => {
              const matrix = new DOMMatrixReadOnly(getComputedStyle(row).transform);
              return { perspective: !matrix.is2D && Math.abs(matrix.m34) > 0, depth: matrix.m43, tilt: Math.abs(matrix.m23), opacity: Number(getComputedStyle(row).opacity) };
            });
            return { winner: winner.top + winner.height / 2, center: viewport.top + viewport.height / 2, faces };
          }, draw.endsAt);
          assert.ok(Math.abs(geometry.winner - geometry.center) < 1, "enlarged drum stops with its winner centered");
          assert.ok(geometry.faces.every(face => face.perspective), "visible names use actual browser 3D perspective");
          assert.ok(geometry.faces.some(face => face.depth < -5 && face.tilt > 0.2 && face.opacity < 0.95), "large rosters retain visibly curved, receding names beside the winner");
          await capture("audience-raffle-reel-137-rest");
        }
        await releaseReelClock();
        await waitFor(() => js(() => !!document.querySelector('.raffle-stage[data-draw-state=revealed]')), "winner revealed for " + count + " names", 4000);
        assert.equal(await js(() => document.querySelector('.winner-identity .participant-display-name').textContent), draw.winner.name);
        assert.equal(await js(() => document.querySelectorAll('.raffle-reel-row').length), 0, "finished reel rows are released");
        await waitFor(() => js(() => document.querySelector('.raffle-winner-dialog')?.open), "winner dialog for " + count + " names");
        if (count === 137) await capture("audience-raffle-winner-large");
        await click(".raffle-winner-close");
        if (count === 2) assert.ok(await js(() => {
          const roster = document.querySelector('.raffle-participants');
          return !roster.inert && getComputedStyle(roster).visibility === 'visible';
        }), 'the same roster is interactive after the reveal');
        if (count === 137) await call("text-scale-set", { scale: 100 });
      }
      await tab("도네 투표");
      assert.equal(
        await js(
          () => document.querySelector('[aria-label="도네 투표 질문"]').value,
        ),
        "",
      );
      assert.equal(
        await js(
          () => document.querySelectorAll(".donation-options li").length,
        ),
        2,
      );
      await input('[aria-label="도네 투표 질문"]', "다음 콘텐츠를 골라주세요");
      await input('[aria-label="도네 선택지 1"]', "마인크래프트");
      await input('[aria-label="도네 선택지 2"]', "발로란트");
      await js(() =>
        document.querySelector('[aria-label="도네 선택지 1"]').dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            isComposing: true,
            bubbles: true,
          }),
        ),
      );
      assert.equal(
        await js(
          () => document.querySelectorAll(".donation-options li").length,
        ),
        2,
      );
      await js(() =>
        document
          .querySelector('[aria-label="도네 선택지 1"]')
          .dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
          ),
      );
      assert.equal(await js(() => document.activeElement.getAttribute("aria-label")), "도네 선택지 2", "Enter advances to the next choice");
      for (const [index, name] of [[3, "리그 오브 레전드"], [4, "스타듀 밸리"]]) {
        await click('[aria-label="도네 선택지 추가"]');
        // Hidden native windows can defer the application's animation-frame
        // focus request beyond settleUI's zero-delay renderer callbacks.
        const focusedAt=performance.now();
        await waitFor(()=>js(index=>document.activeElement.getAttribute('aria-label')==='도네 선택지 '+index,index),'new donation choice receives focus',1500);
        console.log('Donation add focus: '+JSON.stringify({index,nativeVisible:window.isVisible(),waitMs:Math.round(performance.now()-focusedAt)}));
        assert.equal(await js(() => document.activeElement.getAttribute("aria-label")), "도네 선택지 " + index);
        await input('[aria-label="도네 선택지 ' + index + '"]', name);
      }
      await settleUI(window);
      assert.equal(
        await js(
          () => document.querySelectorAll(".donation-options li").length,
        ),
        4,
      );
      await click(".donation-config > summary");
      await click(".donation-config .segmented-buttons button:nth-child(2)");
      await input('[aria-label="도네 투표 접두어"]', "!도네");
      await click('.donation-config .poll-timer-settings input[type="checkbox"]');
      await input('.donation-config [aria-label="자동 종료 분"]', "2");
      await input('.donation-config [aria-label="자동 종료 초"]', "30");
      await capture("audience-donation-settings");
      await click(".donation-editor .audience-form-bottom .primary");
      await waitFor(
        () =>
          js(() => !!document.querySelector(".donation-page .broadcast-poll")),
        "automatic donation presentation",
      );
      await waitFor(
        async () => (await state()).audience.donationPoll.acceptedEvents >= 4,
        "generated paid messages counted",
      );
      assert.equal(
        (await state()).poll,
        null,
        "donation events have independent vote storage",
      );
      assert.equal(
        await js(
          () =>
            document.querySelector(".donation-page .broadcast-option > span")
              .textContent,
        ),
        "!도네1",
      );
      await capture("audience-donation-live");
      const donationTimer = (await state()).audience.donationPoll;
      assert.equal(donationTimer.endsAt - donationTimer.openedAt, 150000);
      assert.ok(await js(() => document.querySelector('.donation-page .poll-elapsed')?.textContent.includes("남은 시간")));
      await click(".donation-page .broadcast-toolbar button");
      await waitFor(() => js(() => !!document.querySelector('.live-options-dialog[open]')), "live donation settings");
      assert.equal(
        await js(
          () =>
            document.querySelector('[aria-label="진행 중 도네 금액"]').disabled,
        ),
        false,
      );
      assert.equal(
        await js(
          () =>
            document.querySelector('[aria-label="진행 중 투표 접두어"]').disabled,
        ),
        false,
      );
      await click('[aria-label="실시간 설정 닫기"]');
      await js(() =>
        [
          ...document.querySelectorAll(
            ".donation-page .broadcast-controls button",
          ),
        ]
          .find((b) => b.textContent.includes("투표 종료"))
          .click(),
      );
      await waitFor(
        async () => !(await state()).audience.donationPoll.active,
        "donation voting ends",
      );
      const stopped = (await state()).audience.donationPoll;
      assert.ok(
        stopped.counts.every(
          (c, i) => c === ((i + 1) * stopped.acceptedEvents) / 4,
        ),
      );
      await js(() =>
        [
          ...document.querySelectorAll(
            ".donation-page .broadcast-controls button",
          ),
        ]
          .find((b) => b.textContent.includes("결과로 룰렛"))
          .click(),
      );
      await waitFor(
        () => js(() => !!document.querySelector(".roulette-stage")),
        "paid result transfers to roulette",
      );
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await click('.roulette-spin');
      await waitFor(()=>js(()=>document.querySelector('.roulette-disc').getAnimations().some(a=>a.playState==='running'&&a.currentTime>20)),'donation-weighted roulette rotates with Windows reduced motion');
      assert.equal(await js(()=>document.querySelector('.roulette-outcome').dataset.winnerIndex),'');
      await capture('audience-donation-roulette-spinning');
      await waitFor(()=>js(()=>document.querySelector('.roulette-outcome').dataset.winnerIndex!==''&&!document.querySelector('.roulette-spin').disabled),'donation roulette completes visibly',8000);
      const donationWinner=await js(()=>Number(document.querySelector('.roulette-outcome').dataset.winnerIndex));
      assert.equal(await js(()=>document.querySelector('.roulette-outcome strong').textContent),stopped.options[donationWinner]);
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
      await click(".roulette-stage .roulette-stage-heading button");
      assert.deepEqual(
        await js(() =>
          [
            ...document.querySelectorAll(
              '.roulette-item-list input[type="number"]',
            ),
          ].map((e) => Number(e.value)),
        ),
        stopped.counts,
      );
      await capture("audience-donation-roulette");
      await tab("도네 투표");
      await click(".donation-page .broadcast-toolbar button");
      await click(".donation-config > summary");
      await input('.donation-config [aria-label="자동 종료 분"]', "0");
      await input('.donation-config [aria-label="자동 종료 초"]', "0");
      assert.equal(await js(() => document.querySelector('.donation-editor .audience-form-bottom .primary').disabled), true, "zero duration cannot start donation voting");
      await input('.donation-config [aria-label="자동 종료 초"]', "1");
      await click(".donation-editor .audience-form-bottom .primary");
      await waitFor(async () => !(await state()).audience.donationPoll.active, "donation timer automatically finishes");
      const timedDonation = (await state()).audience.donationPoll;
      assert.equal(timedDonation.closedAt, timedDonation.endsAt);
      await tab("숫자 투표");
      await input('[aria-label="투표 질문"]', "자동으로 끝나는 숫자 투표");
      await input('[aria-label="선택지 1"]', "첫 번째");
      await input('[aria-label="선택지 2"]', "두 번째");
      await click('.poll-help > summary');
      await click('.poll-editor .poll-timer-settings input[type="checkbox"]');
      await input('.poll-editor [aria-label="자동 종료 분"]', "1");
      await input('.poll-editor [aria-label="자동 종료 초"]', "60");
      assert.equal(await js(() => document.querySelector('.poll-editor > .primary').disabled), true, "seconds must remain within 0–59");
      await input('.poll-editor [aria-label="자동 종료 분"]', "0");
      await input('.poll-editor [aria-label="자동 종료 초"]', "1");
      await click('.poll-editor > .primary');
      await waitFor(async () => (await state()).poll?.active === false, "number poll timer automatically finishes");
      const timedNumber = (await state()).poll;
      assert.equal(timedNumber.endsAt - timedNumber.openedAt, 1000);
      assert.equal(timedNumber.closedAt, timedNumber.endsAt);
      assert.equal((await state()).current.polls.filter(p => p.id === timedNumber.id).length, 1);
      // Render connected-account/currency and long-name fixtures without contacting APIs.
      const fixture = await state();
      fixture.demo = false;
      fixture.auth.accounts.chzzk.connected = true;
      fixture.auth.accounts.youtube.connected = true;
      fixture.connections = { chzzk: "연결됨", youtube: "연결됨" };
      fixture.audience.raffle = {
        ...timed,
        id: "long-raffle",
        title: "아주 긴 시청자 추첨 제목 ".repeat(5),
        candidateCount: 10000,
        eligibleCount: 9999,
        candidates: Array.from({ length: 100 }, (_, i) => ({
          key: "p" + i,
          userId: "p" + i,
          platform: i % 2 ? "youtube" : "chzzk",
          name: "아주 긴 시청자 닉네임 ".repeat(10),
          subscriber: true,
        })),
        latestDraw: {
          ...first,
          id: "long-winner",
          winner: { ...first.winner, name: "아주 긴 당첨자 이름 ".repeat(10) },
          endsAt: 1,
        },
        draws: [],
      };
      fixture.audience.raffle.winnerChat = {
        drawId: "long-winner",
        lastMessage: { id: "last-long", text: "아주 긴 당첨자의 마지막 채팅입니다. ".repeat(50), timestamp: Date.now(), receivedAt: Date.now() },
        messages: Array.from({ length: 50 }, (_, i) => ({ id: "long-live-" + i, text: "새로운 실시간 채팅입니다. ".repeat(10), timestamp: Date.now() + i, receivedAt: Date.now() + i })),
        messageCount: 80,
      };
      const stopFixture = renderFixture(window, () => fixture);
      try {
        await tab("도네 투표");
        await click(".donation-page .broadcast-toolbar button");
        await click(".donation-config > summary");
        await settleUI(window);
        assert.equal(
          await js(
            () =>
              document.querySelectorAll(".donation-page .audience-platform")
                .length,
          ),
          2,
        );
        await input('[aria-label="도네 투표 통화"]', "USD");
        assert.equal(
          await js(
            () =>
              document.querySelectorAll(".donation-page .audience-platform")
                .length,
          ),
          1,
        );
        assert.equal(
          await js(() =>
            document
              .querySelector(".donation-page .audience-platform")
              .textContent.trim(),
          ),
          "YouTube",
        );
        await assertLayout(window, "currency and connected platform selector");
        await tab("시청자 추첨");
        await waitFor(() => js(() => document.querySelector('.raffle-winner-dialog')?.open), "long winner result dialog");
        await capture("audience-raffle-winner-long");
        fixture.settings.textScale = 150;
        await call("text-scale-set", { scale: 150 });
        await waitFor(() => js(() => document.documentElement.dataset.textScale === '150'), "long result uses actual 150% font size");
        await capture("audience-raffle-winner-long-large");
        assert.ok(await js(() => {
          const label = document.querySelector(".winner-identity .participant-display-name");
          return label.scrollHeight <= label.clientHeight + 1 && label.clientHeight <= 3 * parseFloat(getComputedStyle(label).lineHeight) + 1;
        }), "the long winner name fits in three lines without internal scrolling");
        fixture.settings.textScale = 100;
        await call("text-scale-set", { scale: 100 });
        delete fixture.audience.raffle.winnerChat;
        await state();
        await waitFor(() => js(() => !document.querySelector('.raffle-winner-dialog')), "long result dialog released");
        await capture("audience-raffle-long");
        await click(".theme-toggle");
        await capture("audience-raffle-light");
        await click(".theme-toggle");
        window.setSize(1240, 850);
        await capture("audience-raffle-large");
      } finally {
        stopFixture();
      }
      await call("stop");
      window.webContents.debugger.detach();
      clearTimeout(deadline);
      console.log(
        "PASS: four-tool home, platform filters, keyword/subscriber recruitment, 3D slot reel with N equal faces and bounded downward travel for 1/2/4/137 entrants, winner alignment, fireworks/confetti, frozen last chat and live winner chat until close, shared draw clock across tabs and text resizing, previous winner exclusion, automatic deadline, paid votes, donation-to-roulette, long names, dark/light, no page scroll",
      );
      app.quit();
    } catch (error) {
      clearTimeout(deadline);
      console.error("FAIL " + stage, error);
      console.error(
        await js(() => ({
          visibility: document.visibilityState,
          workspace: document.querySelector('[aria-current="page"]')?.textContent,
          draw: document.querySelector('.raffle-pick')?.className,
          reel: document.querySelector('.raffle-reel-track')?.dataset.animating,
          text: document.querySelector("main").innerText.slice(0, 1400),
        })),
      );
      app.exit(1);
    }
  });
});
require("../electron/main.cjs");
