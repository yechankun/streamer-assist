const markerShortcuts = require('./shortcut-registration.cjs')();
// Runs the actual Electron app with an isolated profile; never uses real credentials.
const {
  app,
  BrowserWindow,
  globalShortcut,
  safeStorage,
  clipboard,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { assertLayout, waitFor, renderFixture, settleUI } = require("./layout-check.cjs");
require("./demo-clock.cjs").installDemoClock();
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE || path.join(__dirname, "../release/smoke-profile-" + Date.now());
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
// Keep local checks independent of a running installed/development app.
process.env.STREAMER_ASSIST_SHORTCUT = "CommandOrControl+Alt+Shift+F9";
const timeout = setTimeout(() => {
  console.error("Desktop smoke timed out");
  app.exit(1);
}, 25000);
app.on("browser-window-created", (_event, window) => {
  window.webContents.setBackgroundThrottling(false);
  const execute = window.webContents.executeJavaScript.bind(window.webContents);
  window.webContents.executeJavaScript = async (source, ...args) => {
    try { return await execute(source, ...args); }
    catch (error) { throw new Error(error.message + "\nDesktop test script: " + String(source).slice(0, 700)); }
  };
  window.webContents.on("console-message", event => { if (event.level >= 2) console.error("Desktop renderer:", event.message); });
  window.webContents.once("did-finish-load", async () => {
    try {
      await waitFor(() => window.webContents.executeJavaScript("[...document.querySelectorAll('nav button')].some(button => button.textContent.includes('방송 타임라인'))"), "initial navigation rendered");
      const result = await window.webContents.executeJavaScript(`(async () => {
        let resolveInitial;
        const initialState = new Promise(resolve => { resolveInitial = resolve; });
        const states = []; const off = window.assist.subscribe(s => { states.push(s); resolveInitial(s); });
        const call = async (action, payload) => { const r = await window.assist.call(action, payload); if (!r.ok) throw new Error(r.error); };
        await call('state');
        await initialState;
        [...document.querySelectorAll('nav button')].find(b => b.textContent.includes('방송 타임라인')).click();
        if (states.at(-1).current) await call('stop');
        await call('start', { title: '테스트 방송 · 하이라이트 기록', offset: 125 });
        await call('mark', { label: '첫 번째 멋진 순간' });
        await call('demo');
        await call('poll-start', { question: '다음 게임은?', options: ['마인크래프트', '리그 오브 레전드'], platforms: ['demo'] });
        const deadline=Date.now()+3000;
        while (!states.at(-1)?.poll?.counts.some(n=>n>0) && Date.now()<deadline)
          await new Promise(resolve=>setTimeout(resolve,10));
        await call('state');
        const state = states.at(-1);
        off(); return { markers: state.current.markers, poll: state.poll, count: state.chatCount, text: document.body.innerText };
      })()`);
      assert.equal(result.markers.length, 2);
      assert.equal(result.markers[0].timecode, "00:02:05");
      assert.equal(result.markers[1].kind, "auto");
      assert.equal(result.poll.active, true);
      assert.ok(result.poll.counts.reduce((a, b) => a + b, 0) > 0);
      await waitFor(
        () =>
          window.webContents.executeJavaScript(
            "document.body.innerText.includes('첫 번째 멋진 순간')",
          ),
        "manual marker rendered after the IPC snapshot",
      );
      await assertLayout(window, "timeline at default size");
      assert.ok(
        window.getBounds().height - window.getContentBounds().height < 24,
        "native title bar must be removed",
      );
      const { CredentialVault } = require("../electron/oauth.cjs");
      const vaultFile = path.join(profile, "test-credentials.enc");
      const vault = new CredentialVault(vaultFile, safeStorage);
      vault.accounts = {
        test: { accessToken: "smoke-secret", refreshToken: "smoke-refresh" },
      };
      vault.save();
      assert.ok(!fs.readFileSync(vaultFile, "utf8").includes("smoke-secret"));
      const restored = new CredentialVault(vaultFile, safeStorage);
      restored.load();
      assert.equal(restored.accounts.test.accessToken, "smoke-secret");
      fs.unlinkSync(vaultFile);
      const previousClipboard = clipboard.readText();
      try {
        await window.webContents.executeJavaScript(
          "window.assist.call('poll-copy')",
        );
        assert.ok(clipboard.readText().includes("[투표] 다음 게임은?"));
        assert.ok(clipboard.readText().includes("!투표1: 마인크래프트"));
        const copyNotice = await window.webContents.executeJavaScript("new Promise(resolve => { const off = window.assist.subscribe(state => { off(); resolve(state.notice); }); void window.assist.call('state'); })");
        assert.ok(copyNotice.includes("투표 안내를 복사했습니다"), "read-only state queries preserve the operation notice");
      } finally {
        clipboard.writeText(previousClipboard);
      }
      await window.webContents.executeJavaScript(
        "[...document.querySelectorAll('nav button')].find(b => b.textContent.includes('설정')).click()",
      );
      await waitFor(
        () => window.webContents.executeJavaScript(
          "!!document.querySelector('[aria-controls=\"settings-platforms\"]')",
        ),
        "platform settings tab rendered after navigation",
      );
      await window.webContents.executeJavaScript(
        "document.querySelector('[aria-controls=\"settings-platforms\"]').click()",
      );
      await waitFor(
        () => window.webContents.executeJavaScript(
          "!!document.querySelector('#settings-platforms')",
        ),
        "platform connection panel rendered",
      );
      await settleUI(window);
      const js = (fn, ...args) =>
        window.webContents.executeJavaScript(
          "(" +
            fn.toString() +
            ")(" +
            args.map((value) => JSON.stringify(value)).join(",") +
            ")",
        );
      assert.equal(await js(() => document.querySelectorAll('input[type=password]').length), 0);
      for (const [name, action] of [["치지직", "치지직 연결"], ["YouTube", "YouTube 로그인"]]) {
        await js(name => [...document.querySelectorAll(".platform-overview button")].find(button => button.querySelector("strong").textContent === name).click(), name);
        await waitFor(() => js(action => [...document.querySelectorAll("#settings-platforms .account-card button")]
          .some(button => button.getClientRects().length && button.textContent.trim() === action), action), name + " connection action visible");
      }
      assert.ok(
        markerShortcuts.isRegistered(process.env.STREAMER_ASSIST_SHORTCUT),
      );
      await assertLayout(window, "settings at default size");
      window.setSize(900, 650);
      await new Promise((resolve) => setTimeout(resolve, 120));
      await assertLayout(window, "settings at minimum size");
      await window.webContents.executeJavaScript(
        "[...document.querySelectorAll('nav button')].find(button => button.textContent.includes('숫자 투표')).click()",
      );
      await waitFor(() => window.webContents.executeJavaScript("!!document.querySelector('.broadcast-toolbar button')"), "broadcast poll controls rendered");
      await assertLayout(window, "broadcast poll at minimum size");
      await window.webContents.executeJavaScript("window.assist.call('poll-stop')");
      await waitFor(() => window.webContents.executeJavaScript("document.querySelector('.broadcast-poll[data-ended=true] .stage-status')?.textContent.includes('최종 결과')"), "ended poll before opening preparation");
      await window.webContents.executeJavaScript(
        "[...document.querySelectorAll('.broadcast-poll button')].find(button => button.textContent.trim() === '새 투표').click()",
      );
      await waitFor(() => window.webContents.executeJavaScript("document.querySelectorAll('.poll-editor .option-row input').length === 2"), "new poll preparation rendered", 12000);
      const setInput = async (selector, value) => {
        await js(
          (selector, value) => {
            const input = document.querySelector(selector);
            Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value",
            ).set.call(input, value);
            input.dispatchEvent(new Event("input", { bubbles: true }));
          },
          selector,
          value,
        );
        await new Promise((resolve) => setTimeout(resolve, 50));
      };
      const optionValues = () => js(() => [...document.querySelectorAll('.option-row input')].map(input => input.value));
      const focusedLabel = () => js(() => document.activeElement?.getAttribute('aria-label'));
      assert.deepEqual(await optionValues(), ["", ""], "the two required choices are available immediately");
      assert.equal(await js(() => document.querySelector('[aria-label="투표 질문"]').value), "");
      await setInput('[aria-label="선택지 1"]', "마인크래프트");
      await js(() => document.querySelector('[aria-label="선택지 1"]').focus());
      const optionEnter = (isComposing) => js((isComposing) => {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true }));
      }, isComposing);
      await optionEnter(true);
      assert.equal(await focusedLabel(), "선택지 1", "IME confirmation keeps focus in the current choice");
      await optionEnter(false);
      assert.equal(await focusedLabel(), "선택지 2");
      await setInput('[aria-label="선택지 2"]', "리그 오브 레전드");
      for (const [label, value] of [["선택지 3", "세 번째 게임"], ["선택지 4", "네 번째 게임"]]) {
        await js(() => document.querySelector('.poll-add-option').click());
        await waitFor(async () => await focusedLabel() === label, `focus added ${label}`);
        await setInput(`[aria-label="${label}"]`, value);
      }
      assert.equal(await js(() => document.querySelector('.poll-add-option').disabled), true);
      await assertLayout(window, "four editable poll options at minimum size");
      await js(() => document.querySelector('[aria-label="선택지 3 삭제"]').click());
      await waitFor(async () => await focusedLabel() === "선택지 3", "focus the next choice after deletion");
      assert.deepEqual(await optionValues(), ["마인크래프트", "리그 오브 레전드", "네 번째 게임"]);
      const stoppedBeforeEditing = await window.webContents.executeJavaScript(
        "window.assist.call('poll-stop')",
      );
      assert.equal(stoppedBeforeEditing.ok, true, stoppedBeforeEditing.error || "poll stop failed");
      await new Promise((resolve) => setTimeout(resolve, 70));
      await js(() => {
        document.querySelector(".poll-help").open = true;
      });
      assert.equal(
        await js(
          () => document.querySelector('[aria-label="채팅 투표 접두어"]').value,
        ),
        "!투표",
      );
      await setInput('[aria-label="투표 질문"]', "선택 방식 확인");
      await setInput('[aria-label="선택지 3"]', "마인크래프트");
      assert.match(await js(() => document.querySelector('.poll-start-note p').textContent), /선택지 이름이 겹칩니다/);
      await setInput('[aria-label="선택지 3"]', "네 번째 게임");
      await setInput('[aria-label="채팅 투표 접두어"]', " wrong");
      assert.equal(
        await js(
          () => document.querySelector(".poll-editor > .primary").disabled,
        ),
        true,
      );
      await setInput('[aria-label="채팅 투표 접두어"]', "#.");
      await assertLayout(window, "expanded poll settings at minimum size");
      await js(() => {
        document.querySelector(".poll-help").open = false;
        document.querySelector(".poll-editor > .primary").click();
      });
      await waitFor(
        () => js(() => !!document.querySelector(".broadcast-poll")),
        "start via actual UI with custom command",
      );
      const customPoll = await js(async () => {
        let state;
        const off = window.assist.subscribe((value) => (state = value));
        await window.assist.call("state");
        off();
        return state.poll;
      });
      assert.equal(customPoll.chatPrefix, "#.");
      assert.equal(customPoll.votePolicy, "latest");
      await js(() =>
        document.querySelector(".broadcast-toolbar button").click(),
      );
      await waitFor(() => js(() => !!document.querySelector(".live-options-dialog[open]")), "live poll settings retain the presentation");
      assert.equal(
        await js(
          () =>
            document.querySelector('[aria-label="진행 중 투표 접두어"]').disabled,
        ),
        false,
      );
      assert.equal(
        await js(
          () => document.querySelector('[aria-label="진행 중 투표 접두어"]').value,
        ),
        "#.",
      );
      await js(() => {
        document.querySelector('[aria-label="실시간 설정 닫기"]').click();
      });
      await window.webContents.executeJavaScript(
        "[...document.querySelectorAll('nav button')].find(button => button.textContent.includes('설정')).click()",
      );
      await new Promise((resolve) => setTimeout(resolve, 80));
      await assertLayout(window, "general settings at minimum size");
      window.show();
      window.focus();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await window.webContents.executeJavaScript(
        "document.querySelector('[aria-label=\"기록 단축키 변경\"]').click()",
      );
      await waitFor(
        () =>
          !markerShortcuts.isRegistered(process.env.STREAMER_ASSIST_SHORTCUT),
        "old shortcut released for capture",
      );
      await waitFor(
        () =>
          window.webContents.executeJavaScript(
            "document.querySelector('.shortcut-recorder').getAttribute('aria-pressed') === 'true'",
          ),
        "capture UI ready",
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      await window.webContents.executeJavaScript(
        "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))",
      );
      await waitFor(
        () => markerShortcuts.isRegistered(process.env.STREAMER_ASSIST_SHORTCUT),
        "Escape restores shortcut",
      );
      await window.webContents.executeJavaScript(
        "document.querySelector('[aria-label=\"기록 단축키 변경\"]').click()",
      );
      await new Promise((resolve) => setTimeout(resolve, 80));
      await window.webContents.executeJavaScript(
        "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F11', code: 'F11', ctrlKey: true, altKey: true, shiftKey: true, bubbles: true }))",
      );
      const changedShortcut = "CommandOrControl+Alt+Shift+F11";
      await waitFor(
        () => markerShortcuts.isRegistered(changedShortcut),
        "pressed keys register new global shortcut",
      );
      assert.equal(
        markerShortcuts.isRegistered(process.env.STREAMER_ASSIST_SHORTCUT),
        false,
      );
      assert.equal(
        JSON.parse(
          fs.readFileSync(path.join(profile, "preferences.json"), "utf8"),
        ).shortcut,
        changedShortcut,
      );
      await window.webContents.executeJavaScript(
        "document.querySelector('.shortcut-recorder').click()",
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      await window.webContents.executeJavaScript(
        "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', code: 'KeyK', ctrlKey: true, altKey: true, shiftKey: true, isComposing: true, bubbles: true }))",
      );
      await waitFor(
        () => markerShortcuts.isRegistered("CommandOrControl+Alt+Shift+K"),
        "physical letter key recognized with Korean IME",
      );
      await window.webContents.executeJavaScript(
        "window.assist.call('shortcut-set', { shortcut: 'CommandOrControl+Alt+Shift+F11' })",
      );
      // A binding owned by another feature must not replace the user's saved key.
      const conflictShortcut = "CommandOrControl+Alt+Shift+F12";
      assert.ok(globalShortcut.register(conflictShortcut, () => {}));
      const conflictResult = await window.webContents.executeJavaScript(
        "window.assist.call('shortcut-set', { shortcut: 'CommandOrControl+Alt+Shift+F12' })",
      );
      assert.equal(conflictResult.ok, false);
      assert.ok(markerShortcuts.isRegistered(changedShortcut));
      globalShortcut.unregister(conflictShortcut);
      const invalidResult = await window.webContents.executeJavaScript(
        "window.assist.call('shortcut-set', { shortcut: 'A' })",
      );
      assert.equal(invalidResult.ok, false);
      assert.ok(markerShortcuts.isRegistered(changedShortcut));
      await window.webContents.executeJavaScript(
        "window.assist.call('shortcut-set', { shortcut: " +
          JSON.stringify(process.env.STREAMER_ASSIST_SHORTCUT) +
          " })",
      );
      const memoryToggle = `document.querySelector('[aria-label="메모리 절약 모드"]')`;
      const acceleration = app.isHardwareAccelerationEnabled();
      for (const enabled of [true, false]) {
        await window.webContents.executeJavaScript(memoryToggle + ".click()");
        await waitFor(() => window.webContents.executeJavaScript(
          memoryToggle + ".getAttribute('aria-checked') === '" + enabled + "'"),
          "memory preference updated");
        assert.equal(JSON.parse(fs.readFileSync(path.join(profile, "preferences.json"), "utf8")).lowMemory, enabled);
        assert.equal(app.isHardwareAccelerationEnabled(), acceleration);
      }
      await window.webContents.executeJavaScript(
        "document.querySelector('[aria-label=\"시스템 트레이 사용\"]').click()",
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(
        JSON.parse(
          fs.readFileSync(path.join(profile, "preferences.json"), "utf8"),
        ).trayEnabled,
        false,
      );
      assert.equal(
        await window.webContents.executeJavaScript(
          "document.querySelector('[aria-label=\"시스템 트레이 사용\"]').getAttribute('aria-checked')",
        ),
        "false",
      );
      assert.equal(
        await window.webContents.executeJavaScript(
          "document.querySelector('[aria-label=\"창 닫기\"]').title",
        ),
        "창 닫기 · 다른 창이 없으면 앱 종료",
      );
      await window.webContents.executeJavaScript(
        "document.querySelector('[aria-label=\"시스템 트레이 사용\"]').click()",
      );
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.equal(
        JSON.parse(
          fs.readFileSync(path.join(profile, "preferences.json"), "utf8"),
        ).trayEnabled,
        true,
      );
      // End the generated poll before editable fixtures: a periodic real state
      // update must not briefly lock the fixture's form as an active poll.
      await window.webContents.executeJavaScript(
        "window.assist.call('poll-stop')",
      );
      // Stress renderer fixtures without opening browsers or changing real credentials.
      const actualState = await window.webContents.executeJavaScript(
        "(async () => { let value; const off = window.assist.subscribe(state => value = state); await window.assist.call('state'); off(); return value; })()",
      );
      await window.webContents.executeJavaScript(
        "[...document.querySelectorAll('nav button')].find(button => button.textContent.includes('숫자 투표')).click()",
      );
      const fixtureState = {
        ...actualState,
        demo: false,
        poll: null,
        notice: "",
        connections: { chzzk: "연결됨", youtube: "연결됨" },
        livePlatforms: { chzzk: false, youtube: false, twitch: false },
        auth: {
          ...actualState.auth,
          accounts: {
            chzzk: { configured: true, connected: false, name: "" },
            youtube: { configured: true, connected: false, name: "" },
          },
        },
      };
      const stopFixture = renderFixture(window, () => fixtureState);
      const toggleStates = () =>
        window.webContents.executeJavaScript(
          "(" +
            (() =>
              [...document.querySelectorAll(".poll-platform-toggle")].map(
                (button) => ({
                  platform: button.dataset.platform,
                  enabled: button.getAttribute("aria-pressed"),
                }),
              )).toString() +
            ")()",
        );
      const clickPlatform = (platform) =>
        window.webContents.executeJavaScript(
          "(" +
            ((platform) =>
              document
                .querySelector('[data-platform="' + platform + '"]')
                .click()).toString() +
            ")(" +
            JSON.stringify(platform) +
            ")",
        );
      try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(await toggleStates(), []);
        await assertLayout(window, "poll with no linked platforms");
        assert.match(await js(() => document.querySelector('.poll-settings-summary').textContent), /플랫폼 연결 필요/);
        await js(() => { document.querySelector('.poll-help').open = true; });
        assert.ok(
          await window.webContents.executeJavaScript(
            "!!document.querySelector('.poll-connect-guide')",
          ),
        );
        await window.webContents.executeJavaScript(
          "document.querySelector('.poll-connect-guide button').click()",
        );
        await new Promise((resolve) => setTimeout(resolve, 80));
        assert.ok(
          await window.webContents.executeJavaScript(
            "!!document.querySelector('#settings-platforms')",
          ),
        );
        await window.webContents.executeJavaScript(
          "[...document.querySelectorAll('nav button')].find(button => button.textContent.includes('숫자 투표')).click()",
        );
        await js(() => { document.querySelector('.poll-help').open = true; });
        fixtureState.auth.accounts.chzzk.connected = true;
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(await js(()=>document.querySelector('[data-platform="chzzk"]').disabled),true,"linked offline platform is unavailable");
        await clickPlatform("chzzk");assert.deepEqual(await toggleStates(),[{platform:"chzzk",enabled:"false"}],"offline click cannot select the platform");
        fixtureState.livePlatforms.chzzk = true;
        await waitFor(()=>js(()=>!document.querySelector('[data-platform="chzzk"]').disabled),"broadcast enables participation chip");
        assert.deepEqual(await toggleStates(), [
          { platform: "chzzk", enabled: "true" },
        ]);
        await clickPlatform("chzzk");
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.deepEqual(await toggleStates(), [
          { platform: "chzzk", enabled: "false" },
        ]);
        await assertLayout(window, "poll with one platform turned off");
        await clickPlatform("chzzk");
        fixtureState.auth.accounts.youtube.connected = true;
        fixtureState.livePlatforms.youtube = true;
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(await toggleStates(), [
          { platform: "chzzk", enabled: "true" },
          { platform: "youtube", enabled: "true" },
        ]);
        // Platform chips keep the same content-sized geometry in every tool.
        fixtureState.auth.accounts.twitch = { configured: true, connected: true, name: "Fixture Twitch" };
        fixtureState.connections.twitch = "연결됨";
        fixtureState.livePlatforms.twitch = true;
        await waitFor(() => js(() => document.querySelectorAll(".poll-platform-toggle").length === 3), "three platform chips");
        const originalSize = window.getSize();
        const chipSizes = (selector) => js((selector) =>
          [...document.querySelectorAll(selector)].map(button => {
            const rect = button.getBoundingClientRect();
            return { platform: ["chzzk", "youtube", "twitch"].find(name => button.classList.contains(name)), width: rect.width, height: rect.height };
          }), selector);
        for (const size of [[900, 650], [1240, 850]]) {
          window.setSize(...size);
          await settleUI(window);
          await assertLayout(window, "three compact number-vote chips " + size.join("x"));
          const numberChips = await chipSizes(".poll-platform-toggle");
          assert.ok(numberChips.every(chip => chip.width > 0 && chip.width < 150), "visible chips fit their contents");
          if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS === "1")
            fs.writeFileSync(path.join(__dirname, "../release/poll-platform-chips-" + size.join("x") + ".png"), (await window.webContents.capturePage()).toPNG());
          for (const [tabName, selector] of [["시청자 추첨", ".raffle-page .audience-platform"], ["도네 투표", ".donation-page .audience-platform"]]) {
            await js(name => [...document.querySelectorAll("nav button")].find(button => button.textContent.includes(name)).click(), tabName);
            await js(selector => { document.querySelector(selector).closest("details").open = true; }, selector);
            await settleUI(window);
            await assertLayout(window, tabName + " compact chips " + size.join("x"));
            for (const other of await chipSizes(selector)) {
              const number = numberChips.find(chip => chip.platform === other.platform);
              assert.ok(Math.abs(number.width - other.width) <= 1 && Math.abs(number.height - other.height) <= 1, "platform chip dimensions match across tabs: " + other.platform);
            }
            fixtureState.livePlatforms.youtube=false;
            await waitFor(()=>js(selector=>document.querySelector(selector+'.youtube')?.disabled,selector),tabName+" offline target disabled");
            assert.equal(await js(selector=>document.querySelector(selector+'.youtube').getAttribute('aria-pressed'),selector),"false");
            fixtureState.livePlatforms.youtube=true;
            await waitFor(()=>js(selector=>!document.querySelector(selector+'.youtube')?.disabled,selector),tabName+" live target enabled");
          }
          await js(() => [...document.querySelectorAll("nav button")].find(button => button.textContent.includes("숫자 투표")).click());
          await settleUI(window);
        }
        window.setSize(...originalSize);
        fixtureState.auth.accounts.twitch.connected = false;
        await waitFor(() => js(() => document.querySelectorAll(".poll-platform-toggle").length === 2), "original two-platform fixture restored");
        await js(() => {
          document.querySelector(".poll-help").open = true;
        });
        assert.equal(
          await js(() =>
            document
              .querySelector('[aria-label="YouTube 참여 방식"] button')
              .getAttribute("aria-pressed"),
          ),
          "true",
        );
        await js(() =>
          document
            .querySelector('[aria-label="채팅 입력 형식"] button:last-child')
            .click(),
        );
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.equal(
          await js(
            () =>
              document.querySelector('[aria-label="채팅 투표 접두어"]').value,
          ),
          "",
        );
        await js(() =>
          document
            .querySelector('[aria-label="채팅 입력 형식"] button:nth-child(2)')
            .click(),
        );
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.equal(
          await js(
            () =>
              document.querySelector('[aria-label="채팅 투표 접두어"]').value,
          ),
          "!",
        );
        await js(() =>
          document
            .querySelector('[aria-label="채팅 입력 형식"] button:first-child')
            .click(),
        );
        await js(() =>
          document
            .querySelector('[aria-label="YouTube 참여 방식"] button:last-child')
            .click(),
        );
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.equal(
          await js(() => localStorage.getItem("streamer-assist-vote-prefix")),
          "!투표",
        );
        assert.equal(
          await js(() =>
            localStorage.getItem("streamer-assist-youtube-poll-method"),
          ),
          "native",
        );
        await setInput(
          '[aria-label="채팅 투표 접두어"]',
          "!아주긴투표명령어예시",
        );
        await assertLayout(
          window,
          "vote format popup with both platforms and long prefix",
        );
        await js(() =>
          document
            .querySelector('[aria-label="채팅 입력 형식"] button:first-child')
            .click(),
        );
        await js(() =>
          document
            .querySelector(
              '[aria-label="YouTube 참여 방식"] button:first-child',
            )
            .click(),
        );
        await js(() => {
          document.querySelector(".poll-help").open = false;
        });
        await clickPlatform("youtube");
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.deepEqual(await toggleStates(), [
          { platform: "chzzk", enabled: "true" },
          { platform: "youtube", enabled: "false" },
        ]);
        await assertLayout(window, "poll with both platforms and one disabled");
        fixtureState.auth.accounts.chzzk.connected = false;
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(await toggleStates(), [
          { platform: "youtube", enabled: "false" },
        ]);
        await clickPlatform("youtube");
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.deepEqual(await toggleStates(), [
          { platform: "youtube", enabled: "true" },
        ]);
        fixtureState.poll = {
          ...actualState.poll,
          active: true,
          mode: "native",
          platforms: ["youtube"],
          options: ["첫 번째 선택", "두 번째 선택"],
          counts: [0, 0],
          youtubeCounts: [3, 4],
        };
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(
          await window.webContents.executeJavaScript(
            "document.querySelector('.stage-sources').innerText.trim()",
          ),
          "YouTube 기본 투표",
        );
        assert.ok(
          !(await window.webContents.executeJavaScript(
            "document.querySelector('.broadcast-poll').innerText.includes('치지직')",
          )),
        );
        await assertLayout(window, "YouTube-only result at minimum size");
        await js(() => {
          document.querySelector('.broadcast-toolbar button').click();
        });
        await waitFor(()=>js(()=>!!document.querySelector('.live-options-dialog[open]')),'native live settings');
        assert.equal(await js(()=>document.querySelector('[aria-label="진행 중 제목"]').disabled),true);
        assert.equal(await js(()=>document.querySelector('[aria-label="진행 중 선택지 1"]').disabled),true);
        assert.equal(await js(()=>document.querySelector('.live-options-dialog .audience-platform.youtube').disabled),true);
        await assertLayout(window, "active native vote settings");
        await js(() => {
          document.querySelector('[aria-label="실시간 설정 닫기"]').click();
        });
      } finally {
        stopFixture();
        await window.webContents.executeJavaScript(
          "window.assist.call('state')",
        );
      }
      const stressState = {
        ...actualState,
        demo: false,
        connections: { chzzk: "연결됨", youtube: "연결됨" },
        notice: "레이아웃 검증용 긴 안내 ".repeat(40),
        current: {
          ...actualState.current,
          title: "아주 긴 방송 제목 ".repeat(12),
        },
        auth: {
          pending: "youtube",
          accounts: {
            chzzk: {
              configured: true,
              connected: true,
              name: "긴 치지직 채널 이름 ".repeat(10),
            },
            youtube: {
              configured: true,
              connected: true,
              name: "긴 YouTube 계정 이름 ".repeat(10),
            },
          },
        },
        poll: {
          ...actualState.poll,
          options: [
            "첫 번째 선택",
            "두 번째 선택",
            "세 번째 선택",
            "네 번째 선택",
          ],
          counts: [3, 4, 2, 1],
          youtubeCounts: [5, 3, 6, 4],
          mode: "native",
          platforms: ["chzzk", "youtube"],
        },
      };
      const stopStressFixture = renderFixture(window, () => stressState);
      try {
        for (const tab of ["숫자 투표", "설정", "방송 타임라인"]) {
          await window.webContents.executeJavaScript(
            "[...document.querySelectorAll('nav button')].find(button => button.textContent.includes(" +
              JSON.stringify(tab) +
              ")).click()",
          );
          await new Promise((resolve) => setTimeout(resolve, 80));
          await assertLayout(
            window,
            tab + " with long notice and pending login",
          );
          if (tab === "설정") {
            await window.webContents.executeJavaScript(
              "document.querySelectorAll('.settings-tabs button')[1].click()",
            );
            await new Promise((resolve) => setTimeout(resolve, 80));
            await assertLayout(
              window,
              "platform settings with long notice and pending login",
            );
          }
        }
      } finally {
        stopStressFixture();
        await window.webContents.executeJavaScript(
          "window.assist.call('state')",
        );
      }
      const reloadDone = new Promise((resolve) =>
        window.webContents.once("did-finish-load", resolve),
      );
      window.webContents.reload();
      await reloadDone;
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.equal(
        await js(() => localStorage.getItem("streamer-assist-vote-prefix")),
        "!투표",
      );
      assert.equal(
        await js(() =>
          localStorage.getItem("streamer-assist-youtube-poll-method"),
        ),
        "chat",
      );
      await window.webContents.executeJavaScript(
        "[...document.querySelectorAll('nav button')].find(button => button.textContent.includes('방송 타임라인')).click()",
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
      await window.webContents.executeJavaScript(
        "(async () => { for (let i = 0; i < 20; i++) await window.assist.call('mark', { label: '긴 기록 ' + i + ' · ' + '방송에서 기억할 순간 '.repeat(10) }); })()",
      );
      await assertLayout(window, "timeline with long list at minimum size");
      assert.ok(
        await window.webContents.executeJavaScript(
          "document.querySelector('.telemetry-marker-area').scrollHeight <= document.querySelector('.telemetry-marker-area').clientHeight + 1",
        ),
        "long marker lists must fit through pagination without scrolling",
      );
      await window.webContents.executeJavaScript(
        "document.querySelectorAll('.window-controls button')[1].click()",
      );
      await waitFor(() => window.isMaximized(), "custom maximize button");
      await new Promise((resolve) => setTimeout(resolve, 120));
      await assertLayout(window, "maximized timeline");
      assert.equal(
        await window.webContents.executeJavaScript(
          "document.querySelectorAll('.window-controls button')[1].getAttribute('aria-label')",
        ),
        "창 크기 복원",
      );
      await window.webContents.executeJavaScript(
        "document.querySelectorAll('.window-controls button')[1].click()",
      );
      await waitFor(() => !window.isMaximized(), "custom restore button");
      await window.webContents.executeJavaScript(
        "document.querySelectorAll('.window-controls button')[0].click()",
      );
      await waitFor(() => window.isMinimized(), "custom minimize button");
      window.restore();
      window.show();
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (process.argv.includes("--screenshot") || process.env.STREAMER_ASSIST_TEST_SCREENSHOTS === "1") {
        window.show();
        window.focus();
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (process.env.STREAMER_ASSIST_TEST_SCREENSHOTS !== "0") fs.writeFileSync(
          path.join(__dirname, "../release/smoke.png"),
          (await window.webContents.capturePage()).toPNG(),
        );
      }
      await window.webContents.executeJavaScript(
        `(async () => { await window.assist.call('poll-stop'); await window.assist.call('demo'); await window.assist.call('stop'); })()`,
      );
      await window.webContents.executeJavaScript(
        "document.querySelectorAll('.window-controls button')[2].click()",
      );
      await waitFor(() => !window.isVisible(), "custom close hides to tray");
      assert.equal(window.isDestroyed(), false);
      assert.equal(window.isVisible(), false);
      assert.equal(BrowserWindow.getAllWindows().length, 1);
      clearTimeout(timeout);
      console.log(
        "PASS: actual React UI, preload IPC, offset marker, automatic highlight, demo votes, editable option list, connected platform toggles, selected-only results, configurable commands and YouTube methods, live vote settings, key capture, saved settings, global shortcut, frameless window controls, no page overflow, tray close, local persistence",
      );
      app.quit();
    } catch (error) {
      clearTimeout(timeout);
      console.error(error);
      try {
        console.error('Desktop view diagnostics:', await window.webContents.executeJavaScript("JSON.stringify({instances:[...document.querySelectorAll('[data-workspace-instance]')].map(node=>({id:node.dataset.workspaceInstance,hidden:node.hidden,options:node.querySelectorAll('.option-row input').length})),presentations:[...document.querySelectorAll('.broadcast-poll')].map(node=>({owner:node.closest('[data-workspace-instance]')?.dataset.workspaceInstance,visible:node.getClientRects().length>0}))})"));
        console.error("Desktop failure state:", await window.webContents.executeJavaScript("JSON.stringify({ startDisabled: document.querySelector('.poll-editor > .primary')?.disabled, prefix: document.querySelector('[aria-label=\"채팅 투표 접두어\"]')?.value, platforms: [...document.querySelectorAll('.poll-platform-toggle')].map(button => ({text:button.textContent, selected:button.getAttribute('aria-pressed')})), notice: document.querySelector('.notice')?.textContent })"));
        fs.writeFileSync(path.join(__dirname, "../release/desktop-failure.png"), (await window.webContents.capturePage()).toPNG());
      } catch {}
      app.exit(1);
    }
  });
});
require("../electron/main.cjs");
