// Actual Electron flow, isolated profile and generated chat; never real accounts.
const { app } = require("electron");
// Keep animation coverage deterministic in an unattended Windows desktop.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { assertLayout, waitFor, renderFixture, settleUI, rendered } = require("./layout-check.cjs");
require("./demo-clock.cjs").installDemoClock();
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE || path.join(
  __dirname,
  "../release/presentation-profile-" + Date.now(),
);
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F14";
let stage = "initializing";
const deadline = setTimeout(() => {
  console.error("Presentation smoke timed out at " + stage);
  app.exit(1);
}, 240000);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
app.on("browser-window-created", (_event, window) => {
  window.webContents.once("did-finish-load", async () => {
    // This suite asserts rendered reel/wheel motion, so its native surface
    // must be shown even when the runner uses a hidden-startup profile.
    window.showInactive();
    const js = (fn, ...args) =>
      window.webContents.executeJavaScript(
        "(" +
          fn.toString() +
          ")(" +
          args.map((value) => JSON.stringify(value)).join(",") +
          ")",
      );
    const call = async (action, payload) => {
      stage = "call " + action;
      const reply = await js(
        (action, payload) => window.assist.call(action, payload),
        action,
        payload ?? {},
      );
      assert.ok(reply.ok, reply.error);
      return reply.data;
    };
    const state = () =>
      js(async () => {
        let snapshot;
        const off = window.assist.subscribe((value) => (snapshot = value));
        await window.assist.call("state");
        off();
        return snapshot;
      });
    let rouletteInstance = null;
    const tab = async (label, settle = true) => {
      stage = "tab " + label;
      if(label==='룰렛'&&rouletteInstance)await js(id=>window.assist.workspace('open',{id}),rouletteInstance);
      else await js(
        (label) =>
          [...document.querySelectorAll("nav button")]
            .find((button) => button.textContent.includes(label))
            .click(),
        label,
      );
      if (settle) await settleUI(window);
      else await waitFor(() => js(label => document.querySelector('nav [aria-current="page"]')?.textContent.includes(label), label), "active tab during spin: " + label);
    };
    const click = async (selector) => {
      stage = "click " + selector;
      await js(
        (selector) => (document.querySelector('main:not([hidden])')?.querySelector(selector)||document.querySelector(selector)).click(),
        selector,
      );
      await settleUI(window);
    };
    const input = async (selector, value) => {
      stage = "input " + selector;
      await js(
        (selector, value) => {
          const element = document.querySelector('main:not([hidden])')?.querySelector(selector)||document.querySelector(selector);
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          ).set.call(element, value);
          element.dispatchEvent(new Event("input", { bubbles: true }));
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
    try {
      // Keep the isolated renderer visible even when the test window is occluded.
      window.webContents.setBackgroundThrottling(false);
      // Windows CI may disable animations; exercise both preferences explicitly.
      window.webContents.debugger.attach("1.3");
      await window.webContents.debugger.sendCommand(
        "Emulation.setEmulatedMedia",
        {
          features: [
            { name: "prefers-reduced-motion", value: "no-preference" },
          ],
        },
      );
      assert.equal(
        await js(() => matchMedia("(prefers-reduced-motion: reduce)").matches),
        false,
      );
      window.setSize(900, 650);
      await tab("룰렛");
      assert.equal(
        await js(
          () => document.querySelectorAll("main:not([hidden]) .roulette-item-list li").length,
        ),
        2,
      );
      await assertLayout(window, "empty roulette editor at minimum size");
      assert.equal(await js(() => document.querySelectorAll('main:not([hidden]) .roulette-setup-preview [data-segment]').length), 0, "blank input rows leave the preview empty");
      await input('[aria-label="룰렛 항목 2"]', "두 번째");
      await waitFor(() => js(() => document.querySelector('main:not([hidden]) .roulette-setup-preview .wheel-frame').dataset.morphing !== "true"), "first preview fill finishes");
      assert.equal(await js(() => document.querySelector('[aria-label="룰렛 확률 2"]').textContent), "100%", "empty rows do not change the displayed chance");
      assert.equal(await js(() => getComputedStyle(document.querySelector('main:not([hidden]) .roulette-setup-preview [data-segment="1"] circle')).fill),
        await js(() => getComputedStyle(document.querySelectorAll('main:not([hidden]) .roulette-item-color')[1]).backgroundColor),
        "the preview uses the same item color even when earlier rows are blank");
      await input('[aria-label="룰렛 항목 1"]', "첫 번째");
      await input('[aria-label="룰렛 가중치 1"]', "3");
      await waitFor(() => js(() => document.querySelector('main:not([hidden]) .roulette-setup-preview .wheel-frame').dataset.morphing !== "true"), "preview weight morph finishes");
      assert.equal(await js(() => Number(document.querySelector('main:not([hidden]) .roulette-setup-preview [data-segment="0"]').dataset.middleAngle)), 135, "weight edits immediately update the preview slices");
      await input('[aria-label="룰렛 가중치 1"]', "0");
      await waitFor(() => js(() => document.querySelector('main:not([hidden]) .roulette-setup-preview .wheel-frame').dataset.morphing !== "true"), "preview removal finishes");
      assert.deepEqual(await js(() => [...document.querySelectorAll('main:not([hidden]) .roulette-setup-preview [data-segment]')].map(item => item.dataset.segment)), ["1"], "zero weight is excluded from the preview");
      assert.equal(
        await js(
          () =>
            document.querySelector("main:not([hidden]) .roulette-import").disabled,
        ),
        true,
      );
      await tab("설정");
      await click(".demo-settings button");
      await waitFor(async () => (await state()).demo, "test chat starts without recording");
      await tab("숫자 투표");
      await input('[aria-label="투표 질문"]', "다음에는 어떤 게임을 할까요?");
      const choices = [
        "마인크래프트",
        "리그 오브 레전드",
        "발로란트",
        "스타듀 밸리",
      ];
      for (const [index, name] of choices.entries()) {
        if (index >= 2) await click('.poll-add-option');
        await input(`[aria-label="선택지 ${index + 1}"]`, name);
      }
      await js(() => {
        const startTransition = document.startViewTransition.bind(document);
        window.broadcastTransitions = [];
        document.startViewTransition = (update) => {
          const entry = {
            before: !!document.querySelector(".poll-editor"),
            after: false,
          };
          const transition = startTransition(async () => {
            await update();
            entry.after = !!document.querySelector(".broadcast-poll");
            window.broadcastTransitions.push(entry);
          });
          return transition;
        };
      });
      await click(".poll-editor > .primary");
      await waitFor(
        () => js(() => !!document.querySelector(".broadcast-poll")),
        "automatic broadcast view after starting",
      );
      await settleUI(window);
      assert.ok(
        await js(() =>
          window.broadcastTransitions.some(
            (entry) => entry.before && entry.after,
          ),
        ),
        "a view transition captures the editor before showing the broadcast view",
      );
      assert.equal(
        await js(() => document.querySelector(".broadcast-title h2").innerText),
        "다음에는 어떤 게임을 할까요?",
      );
      assert.equal(
        await js(() => !!document.querySelector(".poll-editor")),
        false,
      );
      const width = await js(() => ({
        rows: document.querySelector(".broadcast-rows").getBoundingClientRect()
          .width,
        content: document.querySelector(".content").clientWidth,
      }));
      assert.ok(width.rows > width.content * 0.85);
      await waitFor(
        async () => (await state()).poll.counts.reduce((a, b) => a + b, 0) > 0,
        "generated votes arrive",
      );
      await capture("presentation-vote");
      await click(".hide-results");
      assert.equal(
        await js(() =>
          document.querySelector(".hide-results").getAttribute("aria-pressed"),
        ),
        "true",
      );
      assert.equal(await js(() => document.querySelector(".broadcast-stats strong").textContent), "비공개");
      assert.ok(await js(() => {
        const rows = [...document.querySelectorAll(".broadcast-tally")];
        return rows.length >= 2 && rows.every(row => row.innerText.trim() === "—");
      }));
      assert.equal(
        await js(() =>
          document
            .querySelector(".broadcast-track")
            .hasAttribute("aria-valuenow"),
        ),
        false,
      );
      await assertLayout(window, "hidden broadcast results");
      await click(".hide-results");
      await js(() =>
        [...document.querySelectorAll(".broadcast-controls button")]
          .find((button) => button.textContent.includes("투표 종료"))
          .click(),
      );
      await waitFor(
        async () => !(await state()).poll.active,
        "poll ends through broadcast controls",
      );
      await call("demo");
      await settleUI(window);
      const ended = await state();
      assert.equal(ended.current, null);
      assert.equal(ended.sessions.length, 0);
      assert.ok(ended.poll.closedAt);
      const stoppedTime = await js(
        () => document.querySelector(".poll-elapsed time").innerText,
      );
      await delay(1100);
      assert.equal(
        await js(() => document.querySelector(".poll-elapsed time").innerText),
        stoppedTime,
      );
      await capture("presentation-final");
      assert.doesNotMatch(await js(() => document.querySelector(".broadcast-poll").innerText), /참여 안내 복사|선택 변경 가능|!투표/);
      assert.equal(await js(() => document.querySelector(".broadcast-row").classList.contains("winner")), true, "final standings put the leading choice first");
      assert.ok(
        await js(() => !!document.querySelector(".broadcast-row.winner")),
      );
      await click(".hide-results");
      assert.equal(
        await js(
          () => document.querySelectorAll(".broadcast-row.winner").length,
        ),
        0,
        "hiding final results also hides the winning row's glow",
      );
      assert.equal(await js(() => document.querySelector(".broadcast-stats strong").textContent), "비공개");
      assert.deepEqual(await js(() => [...document.querySelectorAll(".broadcast-row h3")].map(el => el.textContent)), choices, "hidden standings never disclose ranking by order");
      await click(".hide-results");
      const liveFixture = {
        ...ended,
        connections: { ...ended.connections, chzzk: "연결됨", youtube: "연결됨" },
        poll: {
          ...ended.poll,
          id: "layout-live-fixture",
          active: true,
          mode: "chat",
          platforms: ["chzzk", "youtube"],
          chatPrefix: "!오늘방송다음게임골라요",
          question: "아주 긴 방송용 투표 질문 ".repeat(7),
          options: [
            "아주 긴 선택지 ".repeat(6),
            "두 번째 선택지 ".repeat(5),
            "세 번째 선택지",
            "네 번째 선택지",
          ],
          counts: [10000, 3250, 1000, 750],
          youtubeCounts: null,
          closedAt: undefined,
        },
        notice: "긴 플랫폼 안내 ".repeat(40),
      };
      const stopFixture = renderFixture(window, () => liveFixture);
      try {
        await settleUI(window);
        await capture("presentation-long");
        const choiceLayout = await js(() => {
          const list = document.querySelector(".broadcast-rows");
          return { visible: list.clientHeight, content: list.scrollHeight, rows: getComputedStyle(list).gridTemplateRows,
            commandHeight: list.querySelector(".poll-entry-command").clientHeight };
        });
        assert.ok(choiceLayout.content <= choiceLayout.visible + 1, "all four choices fit: " + JSON.stringify(choiceLayout));
        assert.equal(
          await js(() => document.querySelectorAll(".broadcast-row").length),
          4,
        );
        assert.deepEqual(await js(() => [...document.querySelectorAll(".poll-entry-command")].map(el => ({
          text: el.textContent, fits: el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
        }))), [1,2,3,4].map(n => ({text: liveFixture.poll.chatPrefix + n, fits: true})));
        liveFixture.poll.chatPrefix = "";
        await waitFor(() => js(() => document.querySelector(".poll-entry-command")?.textContent === "1"), "bare number command");
        for (const rowCount of [3, 2]) {
          liveFixture.poll.options = liveFixture.poll.options.slice(
            0,
            rowCount,
          );
          liveFixture.poll.counts = liveFixture.poll.counts.slice(0, rowCount);
          await delay(120);
          await assertLayout(window, rowCount + " broadcast choices");
        }
        liveFixture.poll.mode = "native";
        liveFixture.poll.platforms = ["youtube"];
        liveFixture.poll.youtubeId = "fixture-native";
        liveFixture.poll.youtubeCounts = null;
        await delay(150);
        assert.ok(
          await js(() =>
            document.querySelector(".stage-hint").innerText.includes("득표수"),
          ),
        );
        assert.equal(
          await js(
            () => document.querySelector(".broadcast-option > span").innerText,
          ),
          "OPTION 1",
        );
        assert.ok(
          await js(() =>
            document
              .querySelector(".notice")
              .innerText.includes("긴 플랫폼 안내"),
          ),
        );
        await assertLayout(window, "native tally pending with long notice");
        assert.equal(await js(() => document.querySelector(".broadcast-stats strong").textContent), "집계 대기");
        assert.equal(await js(() => document.querySelector(".broadcast-track[role=meter]")), null);
        liveFixture.poll.youtubeCounts = [200, 100];
        await waitFor(
          () => js(() => document.querySelector(".broadcast-stats strong").textContent.replace(/\s/g,"") === "300표"),
          "native tally animation reaches its value",
        );
        assert.equal(
          await js(() =>
            document
              .querySelector(".broadcast-stats strong")
              .innerText.split(" ")
              .join("")
              .replaceAll(String.fromCharCode(10), ""),
          ),
          "300표",
        );
        await capture("presentation-youtube");
        // Close a mixed vote while only its interim YouTube count is available.
        liveFixture.poll.active = false;
        liveFixture.poll.platforms = ["chzzk", "youtube"];
        liveFixture.poll.counts = [3, 1];
        const pollStage = ".broadcast-poll";
        await waitFor(() => js(() => document.querySelector(".broadcast-stats strong").textContent === "4표"), "only four chat ballots are available");
        assert.match(await js(() => document.querySelector(".broadcast-stats").innerText), /채팅 집계/);
        assert.match(await js(() => document.querySelector(".stage-participation-text").innerText), /최종 집계를 기다리고/);
        assert.equal(await js(() => !!document.querySelector(".broadcast-row.winner,.broadcast-fill,[aria-label$='득표율']")), false);
        assert.doesNotMatch(await js(s => document.querySelector(s).innerText, pollStage), /%|가장 많은 선택|최종 결과/);
        assert.equal(await js(() => document.querySelector(".stage-primary").disabled), true);
        await click(".broadcast-toolbar button");
        await waitFor(() => js(() => !!document.querySelector(".poll-result")), "pending tally in setup");
        assert.match(await js(() => document.querySelector(".poll-total").innerText), /채팅 집계\s*4표/);
        assert.doesNotMatch(await js(() => document.querySelector(".vote-list").innerText), /%/);
        await click(".poll-actions button");
        liveFixture.poll.youtubeCounts = [0, 5];
        liveFixture.poll.youtubeTallyFinal = true;
        await waitFor(() => js(expected => document.querySelector(".broadcast-row:first-child.winner h3")?.textContent === expected &&
          document.querySelector(".broadcast-stats strong")?.textContent === "9표", liveFixture.poll.options[1]), "confirmed YouTube tally reverses the leading choice");
        assert.match(await js(() => document.querySelector(".broadcast-row.winner .broadcast-tally").innerText), /66\.7%/);
        assert.equal(await js(() => document.querySelector(".stage-primary").disabled), false);
        liveFixture.poll.youtubeCounts = [0, 2];
        await waitFor(() => js(() => [...document.querySelectorAll(".poll-rank")].every(el => el.textContent === "공동 1위") && document.querySelectorAll(".broadcast-row.winner").length === 2), "equal final totals share first place");
        liveFixture.poll.counts = [0, 0];
        liveFixture.poll.youtubeCounts = [0, 0];
        await waitFor(() => js(() => !document.querySelector(".poll-rank") && document.querySelector(".broadcast-stats strong").textContent === "0표" && document.querySelector(".stage-primary").textContent === "새 투표"), "a zero-vote result leads to a new poll");
      } finally {
        stopFixture();
        await call("state");
      }
      await delay(100);
      await js(() =>
        [...document.querySelectorAll(".broadcast-controls button")]
          .find((button) => button.textContent.includes("결과로 룰렛"))
          .click(),
      );
      await waitFor(
        () =>
          js(
            () =>
              !!document.querySelector("main:not([hidden]) .roulette-stage"),
          ),
        "import ended poll into roulette",
      );
      rouletteInstance = await js(async()=> (await window.assist.workspace('state')).data.active);
      await settleUI(window);
      assert.deepEqual(
        await js(() =>
          [...document.querySelectorAll("main:not([hidden]) .roulette-legend li > span")].map(
            (element) => element.innerText,
          ),
        ),
        ended.poll.options,
      );
      await capture("presentation-roulette");
      await click("main:not([hidden]) .roulette-stage .roulette-stage-heading button");
      assert.deepEqual(
        await js(() =>
          [
            ...document.querySelectorAll(
              'main:not([hidden]) .roulette-item-list input[type="number"]',
            ),
          ].map((element) => Number(element.value)),
        ),
        ended.poll.counts,
      );
      // Force exactly one nonzero choice: pointer and revealed result must agree.
      for (let index = 0; index < 4; index++)
        await input(
          '[aria-label="룰렛 가중치 ' + (index + 1) + '"]',
          index === 1 ? "4" : "0",
        );
      await click("main:not([hidden]) .roulette-form-bottom .primary");
      await js(() => document.querySelector("main:not([hidden]) .roulette-spin").click());
      await waitFor(() => js(() => document.querySelector("main:not([hidden]) .roulette-spin").disabled), "roulette starts before inspecting its live motion");
      assert.equal(
        await js(() => document.querySelector("main:not([hidden]) .roulette-spin").disabled),
        true,
      );
      assert.equal(
        await js(
          () =>
            document.querySelector(
              "main:not([hidden]) .roulette-stage .roulette-stage-heading button",
            ).disabled,
        ),
        true,
      );
      await assertLayout(window, "spinning roulette at minimum size");
      if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS === "1") fs.writeFileSync(path.join(__dirname, "../release/presentation-roulette-spinning.png"), (await window.webContents.capturePage()).toPNG());
      await tab("방송 타임라인", false);
      await tab("룰렛", false);
      assert.equal(
        await js(() => document.querySelector("main:not([hidden]) .roulette-spin").disabled),
        true,
      );
      const movingWheel = await js(() => {
        const wheel = document.querySelector("main:not([hidden]) .roulette-disc");
        return {
          target: Number(wheel.dataset.wheelAngle),
          matrix: getComputedStyle(wheel).transform,
        };
      });
      assert.notEqual(movingWheel.matrix, "none");
      const matrix = movingWheel.matrix
        .match(/matrix\(([^)]+)\)/)[1]
        .split(",")
        .map(Number);
      const angle = (Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI;
      assert.ok(
        Math.abs(((angle + 360) % 360) - (movingWheel.target % 360)) > 0.01,
        "returning to the tool keeps the spin in progress",
      );
      await waitFor(
        () => js(() => document.querySelector("main:not([hidden]) .roulette-outcome").dataset.winnerIndex === "1"),
        "roulette animation completes", 7000,
      );
      const stoppedWheel = await js(() => ({
        rotation: Number(
          document.querySelector("main:not([hidden]) .roulette-disc").dataset.wheelAngle,
        ),
        middle: Number(
          document.querySelector('main:not([hidden]) [data-segment="1"]').dataset.middleAngle,
        ),
        winner: document.querySelector("main:not([hidden]) .roulette-outcome strong").innerText,
      }));
      assert.equal(stoppedWheel.winner, ended.poll.options[1]);
      assert.ok(
        Math.abs((stoppedWheel.rotation + stoppedWheel.middle) % 360) < 0.0001,
      );
      await capture("presentation-winner");
      // Windows UI motion must not silently remove a deliberately requested draw.
      await window.webContents.debugger.sendCommand(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-reduced-motion", value: "reduce" }] },
      );
      await click("main:not([hidden]) .roulette-spin");
      await waitFor(()=>js(()=>document.querySelector('main:not([hidden]) .roulette-disc').getAnimations().some(a=>a.playState==='running'&&a.currentTime>20)),'roulette rotates with Windows reduced motion enabled');
      assert.equal(await js(()=>document.querySelector('main:not([hidden]) .roulette-outcome').dataset.winnerIndex),'','result stays hidden during broadcast spin');
      await capture('presentation-roulette-system-reduced');
      await waitFor(()=>js(()=>document.querySelector('main:not([hidden]) .roulette-outcome').dataset.winnerIndex==='1'&&!document.querySelector('main:not([hidden]) .roulette-spin').disabled),'system reduced motion completes the same weighted spin',8000);
      await call('draw-animations-set',{enabled:false});
      await click('main:not([hidden]) .roulette-spin');
      await waitFor(
        () =>
          js(
            () =>
              document.querySelector("main:not([hidden]) .roulette-outcome").dataset
                .winnerIndex === "1" &&
              !document.querySelector("main:not([hidden]) .roulette-spin").disabled,
          ),
        "explicitly disabled draw animation shows the result immediately",
      );
      await call('draw-animations-set',{enabled:true});
      await window.webContents.debugger.sendCommand(
        "Emulation.setEmulatedMedia",
        {
          features: [
            { name: "prefers-reduced-motion", value: "no-preference" },
          ],
        },
      );
      await click("main:not([hidden]) .roulette-stage .roulette-stage-heading button");
      // Long editable lists scroll while the add action focuses each new row.
      for (let i = 4; i < 12; i++) {
        await click('[aria-label="룰렛 항목 추가"]');
        assert.equal(await js(() => document.activeElement.getAttribute("aria-label")), "룰렛 항목 " + (i + 1));
        await input('[aria-label="룰렛 항목 ' + (i + 1) + '"]', "추가 항목 " + (i + 1));
      }
      assert.equal(
        await js(
          () => document.querySelectorAll("main:not([hidden]) .roulette-item-list li").length,
        ),
        12,
      );
      assert.ok(
        await js(
          () =>
            document.querySelector("main:not([hidden]) .roulette-item-list").scrollHeight >
            document.querySelector("main:not([hidden]) .roulette-item-list").clientHeight,
        ),
      );
      await assertLayout(
        window,
        "twelve roulette items remain inside the editor",
      );
      await js(() => {
        const list = document.querySelector("main:not([hidden]) .roulette-item-list");
        list.scrollTop = list.scrollHeight;
      });
      assert.ok(
        await js(() => {
          const list = document
            .querySelector("main:not([hidden]) .roulette-item-list")
            .getBoundingClientRect();
          const last = document
            .querySelector('[aria-label="룰렛 항목 12"]')
            .getBoundingClientRect();
          return last.top >= list.top && last.bottom <= list.bottom + 1;
        }),
        "the last row is reachable inside the list",
      );
      await click("main:not([hidden]) .roulette-form-bottom .primary");
      await capture("presentation-twelve");
      assert.ok(await js(() => [...document.querySelectorAll("main:not([hidden]) .roulette-stage [data-segment] text")].every(text => {
        const index = Number(text.closest("[data-segment]").dataset.segment);
        const legend = document.querySelector('main:not([hidden]) .roulette-legend [data-item-index="' + index + '"]');
        return text.textContent === legend.querySelector("span").textContent ||
          (text.textContent === String(index + 1) && text.textContent === legend.querySelector(".legend-number").textContent);
      })), "each visible wedge identifies a complete name or matching legend number");
      await click("main:not([hidden]) .roulette-stage .roulette-stage-heading button");

      const reloadDone = new Promise((resolve) =>
        window.webContents.once("did-finish-load", resolve),
      );
      window.webContents.reload();
      await reloadDone;
      await delay(200);
      await tab("룰렛");
      assert.equal(
        await js(
          () => document.querySelectorAll("main:not([hidden]) .roulette-item-list li").length,
        ),
        12,
      );
      assert.equal(
        await js(
          () => document.querySelector('[aria-label="룰렛 가중치 1"]').value,
        ),
        "0",
      );
      await assertLayout(window, "saved roulette editor");
      // A hidden/tray window must still prepare the new poll's broadcast view.
      await tab("숫자 투표");
      window.webContents.setBackgroundThrottling(true);
      window.hide();
      await waitFor(
        () => js(() => document.visibilityState === "hidden"),
        "hidden window visibility",
      );
      const hiddenFixture = {
        ...ended,
        notice: "",
        poll: {
          ...ended.poll,
          id: "hidden-transition",
          active: true,
          openedAt: Date.now(),
          closedAt: undefined,
          question: "숨긴 상태의 투표",
        },
      };
      const stopHiddenFixture = renderFixture(window, () => hiddenFixture);
      try {
        await waitFor(
          () => js(() => !!document.querySelector(".broadcast-poll")),
          "hidden window prepares the broadcast view without waiting for a frame",
        );
        window.show();
        window.focus();
        await settleUI(window);
        assert.equal(
          await js(
            () => document.querySelector(".broadcast-title h2").innerText,
          ),
          "숨긴 상태의 투표",
        );
        await assertLayout(window, "broadcast view restored from tray");
      } finally {
        stopHiddenFixture();
      }
      window.webContents.debugger.detach();
      clearTimeout(deadline);
      console.log(
        "PASS: auto broadcast view, animated counts and bars, hidden results, frozen timer, full-size 2-4 choices, poll-to-roulette weights, zero-weight exclusion, matching pointer and result, spin across tabs, reduced motion, 12-item layout, saved roulette configuration",
      );
      app.quit();
    } catch (error) {
      clearTimeout(deadline);
      console.error("FAIL " + stage, error);
      console.error(
        await js(() => ({
          visibility: document.visibilityState,
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
          transitions: window.broadcastTransitions,
          content: document.querySelector("main").innerText.slice(0, 1200),
        })),
      );
      app.exit(1);
    }
  });
});
require("../electron/main.cjs");
