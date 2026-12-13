const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  Preferences,
  normalizeShortcut,
} = require("../electron/preferences.cjs");

function fixture(t, overrides = {}) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "streamer-preferences-"),
  );
  t.after(() => {preferences.close();const resolved=fs.realpathSync(directory);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(resolved).startsWith('streamer-preferences-'));assert.equal(fs.lstatSync(directory).isSymbolicLink(),false);fs.rmSync(resolved,{recursive:true,force:true});});
  const registered = new Map();
  const blocked = new Set();
  const shortcuts = {
    isRegistered: (key) => registered.has(key),
    register: (key, callback) => {
      if (blocked.has(key)) return false;
      registered.set(key, callback);
      return true;
    },
    unregister: (key) => registered.delete(key),
  };
  let marks = 0;
  const config = {
    file: path.join(directory, "preferences.json"),
    defaultShortcut: "CommandOrControl+Shift+F8",
    shortcuts,
    onMark: () => marks++,
    ...overrides,
  };
  const preferences = new Preferences(config);
  preferences.register();
  return { preferences, config, registered, blocked, marks: () => marks };
}

test('independent capture patches preserve both fields in either order and after reload',t=>{
 const {preferences:p,config}=fixture(t);
 for(const order of ['mode','analysis']){
  p.setCaptureMode('live',false);
  if(order==='mode'){p.setCaptureMode('deferred');p.setCaptureMode(undefined,true);}
  else{p.setCaptureMode(undefined,true);p.setCaptureMode('deferred');}
  assert.equal(p.value.chatCaptureMode,'deferred');assert.equal(p.value.replayAutoAnalyze,true);
  const restored=new Preferences(config);assert.equal(restored.value.chatCaptureMode,'deferred');assert.equal(restored.value.replayAutoAnalyze,true);
 }
 p.setCaptureMode('replay',false);assert.equal(p.value.chatCaptureMode,'replay');assert.equal(p.value.replayAutoAnalyze,false);
});
test('invalid or failed capture patches do not change either saved or in-memory settings',t=>{
 const {preferences:p,config}=fixture(t);p.setCaptureMode('deferred',true);const before=fs.readFileSync(config.file,'utf8');
 for(const args of [[],[null],[42],['unknown'],[undefined,null],[undefined,'false']])assert.throws(()=>p.setCaptureMode(...args));
 const write=p.write;p.write=()=>{throw Error('fixture write failure');};assert.throws(()=>p.setCaptureMode('replay'));assert.throws(()=>p.setCaptureMode(undefined,false));p.write=write;
 assert.equal(p.value.chatCaptureMode,'deferred');assert.equal(p.value.replayAutoAnalyze,true);assert.equal(fs.readFileSync(config.file,'utf8'),before);
});
test("draw animations default on for legacy settings and persist independently across restart", t => {
  const f=fixture(t);
  assert.equal(f.preferences.snapshot().drawAnimationsEnabled,true);
  fs.writeFileSync(f.config.file,JSON.stringify({textScale:125}));
  assert.equal(new Preferences(f.config).snapshot().drawAnimationsEnabled,true);
  f.preferences.setDrawAnimations(false);
  assert.equal(new Preferences(f.config).snapshot().drawAnimationsEnabled,false);
  for(const bad of [undefined,null,0,"false",{}])assert.throws(()=>f.preferences.setDrawAnimations(bad),/연출 설정/);
  f.preferences.write=()=>{throw Error('disk full');};
  assert.throws(()=>f.preferences.setDrawAnimations(true),/disk full/);
  assert.equal(f.preferences.snapshot().drawAnimationsEnabled,false);
});
test("chat speech preference persists across restart, rejects invalid values, and commits only after a successful write", t => {
  const f = fixture(t);
  assert.equal(f.preferences.snapshot().chatSpeechEnabled, false);
  f.preferences.setChatSpeech(true);
  assert.equal(new Preferences(f.config).snapshot().chatSpeechEnabled, true);
  for (const bad of [undefined, null, 0, "true", {}]) assert.throws(() => f.preferences.setChatSpeech(bad), /채팅 음성/);
  f.preferences.write = () => { throw Error("disk full"); };
  assert.throws(() => f.preferences.setChatSpeech(false), /disk full/);
  assert.equal(f.preferences.snapshot().chatSpeechEnabled, true);
  fs.writeFileSync(f.config.file, JSON.stringify({ chatSpeechEnabled: "true" }));
  assert.equal(new Preferences(f.config).snapshot().chatSpeechEnabled, false);
});

test('representative broadcast profile persists, falls back to automatic for legacy data, and rejects invalid writes atomically',t=>{
  const f=fixture(t);assert.equal(f.preferences.snapshot().broadcastProfile,null);
  f.preferences.setBroadcastProfile('youtube');assert.equal(new Preferences(f.config).snapshot().broadcastProfile,'youtube');
  for(const bad of ['demo','unknown',true,undefined,{}])assert.throws(()=>f.preferences.setBroadcastProfile(bad));
  assert.equal(f.preferences.snapshot().broadcastProfile,'youtube');
  f.preferences.write=()=>{throw Error('disk full');};assert.throws(()=>f.preferences.setBroadcastProfile('twitch'),/disk full/);
  assert.equal(f.preferences.snapshot().broadcastProfile,'youtube');
});

test("shortcut changes replace the handler and persist across restart", (t) => {
  const f = fixture(t);
  f.preferences.setShortcut("Alt+Ctrl+F7");
  assert.equal(f.preferences.value.shortcut, "CommandOrControl+Alt+F7");
  assert.equal(f.registered.has(f.config.defaultShortcut), false);
  f.registered.get("CommandOrControl+Alt+F7")();
  assert.equal(f.marks(), 1);
  const restored = new Preferences(f.config);
  assert.equal(restored.value.shortcut, "CommandOrControl+Alt+F7");
});

test("speech voice selection survives restart, validates values and leaves the prior choice on write failure", t => {
  const f = fixture(t), choice = { backend: "browser", voice: "Google 한국의", lang: "ko-KR", local: false };
  assert.equal(f.preferences.value.speechVoice, null);
  f.preferences.setSpeechVoice(choice);
  assert.deepEqual(new Preferences(f.config).value.speechVoice, choice);
  for (const bad of ["Yuna", {}, { ...choice, voice: "x\n" }, { ...choice, backend: "url" }, { ...choice, local: undefined }])
    assert.throws(() => f.preferences.setSpeechVoice(bad), /다시 선택/);
  f.preferences.write = () => { throw Error("disk full"); };
  assert.throws(() => f.preferences.setSpeechVoice(null), /disk full/);
  assert.deepEqual(f.preferences.value.speechVoice, choice);
  fs.writeFileSync(f.config.file, JSON.stringify({ speechVoice: { backend: "url", voice: "bad" } }));
  assert.equal(new Preferences(f.config).value.speechVoice, null);
});
test("capture temporarily releases the old key and cancellation restores it", (t) => {
  const f = fixture(t);
  f.preferences.beginCapture();
  assert.equal(f.registered.size, 0);
  assert.equal(f.preferences.snapshot().shortcutCapturing, true);
  f.preferences.cancelCapture();
  assert.equal(f.registered.size, 1);
  assert.equal(f.preferences.snapshot().shortcutCapturing, false);
});
test("conflicting shortcut restores the old binding after capture", (t) => {
  const f = fixture(t);
  f.blocked.add("CommandOrControl+Alt+F6");
  f.preferences.beginCapture();
  assert.throws(() => f.preferences.setShortcut("Ctrl+Alt+F6"), /사용 중/);
  assert.equal(f.preferences.value.shortcut, f.config.defaultShortcut);
  assert.equal(f.registered.has(f.config.defaultShortcut), true);
  assert.equal(f.preferences.capturing, false);
});

test('a canceled conflicting capture automatically recovers its exact saved key without rewriting preferences',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const states=[],f=fixture(t,{onShortcutState:state=>states.push(state)});f.preferences.setTray(true);const saved=fs.readFileSync(f.config.file);f.preferences.beginCapture();f.blocked.add(f.config.defaultShortcut);assert.throws(()=>f.preferences.cancelCapture(),/등록하지/);t.mock.timers.tick(2000);assert.equal(f.registered.size,0);f.blocked.clear();t.mock.timers.tick(1000);assert.equal(f.preferences.snapshot().shortcutRegistered,true);assert.equal(states.at(-1).shortcutRegistered,true);assert.equal(f.preferences.value.shortcut,f.config.defaultShortcut);assert.deepEqual(fs.readFileSync(f.config.file),saved);f.registered.get(f.config.defaultShortcut)();assert.equal(f.marks(),1);
});
test('retry registration pauses throughout another capture and resumes only after cancellation',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture(t);f.preferences.beginCapture();f.blocked.add(f.config.defaultShortcut);assert.throws(()=>f.preferences.cancelCapture());f.preferences.beginCapture();f.blocked.clear();t.mock.timers.tick(5000);assert.equal(f.registered.size,0);assert.equal(f.preferences.capturing,true);f.preferences.cancelCapture();assert.equal(f.registered.has(f.config.defaultShortcut),true);
});
test('accepting a different shortcut retires the previous keys retry and persists only the chosen key',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture(t);f.preferences.beginCapture();f.blocked.add(f.config.defaultShortcut);assert.throws(()=>f.preferences.cancelCapture());f.preferences.setShortcut('Ctrl+Alt+F9');f.blocked.clear();t.mock.timers.tick(5000);assert.deepEqual([...f.registered.keys()],['CommandOrControl+Alt+F9']);assert.equal(new Preferences(f.config).value.shortcut,'CommandOrControl+Alt+F9');
});
test('shutdown cancels a registration retry without acquiring a later released key',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture(t);f.preferences.beginCapture();f.blocked.add(f.config.defaultShortcut);assert.throws(()=>f.preferences.cancelCapture());f.preferences.close();f.blocked.clear();t.mock.timers.tick(5000);assert.equal(f.registered.size,0);assert.equal(f.preferences.register(),false);
});
test("failed disk save rolls back a newly registered shortcut", (t) => {
  const f = fixture(t, {
    write: () => {
      throw new Error("disk full");
    },
  });
  f.preferences.beginCapture();
  assert.throws(() => f.preferences.setShortcut("Ctrl+F7"), /저장하지/);
  assert.deepEqual([...f.registered.keys()], [f.config.defaultShortcut]);
  assert.equal(f.preferences.value.shortcut, f.config.defaultShortcut);
});
test("memory mode is read before ready and only persisted on successful writes", t => {
  const f = fixture(t);
  const startup = () => Preferences.lowMemoryAtStartup(f.config.file);
  assert.equal(startup(), false);
  f.preferences.setLowMemory(true);
  assert.equal(startup(), true);
  const restored = new Preferences(f.config);
  assert.equal(restored.snapshot().lowMemory, true);
  restored.setLowMemory(false);
  assert.equal(startup(), false);
  assert.throws(() => restored.setLowMemory("true"));
  restored.write = () => { throw Error("disk full"); };
  assert.throws(() => restored.setLowMemory(true), /disk full/);
  assert.equal(restored.value.lowMemory, false);
  fs.writeFileSync(f.config.file, '{"lowMemory":"true"}');
  assert.equal(startup(), false);
  fs.writeFileSync(f.config.file, "{");
  assert.equal(startup(), false);
});
test("tray preference persists and failed writes keep the prior behavior", (t) => {
  const f = fixture(t);
  f.preferences.setTray(false);
  assert.equal(new Preferences(f.config).value.trayEnabled, false);
  f.preferences.write = () => {
    throw new Error("disk full");
  };
  assert.throws(() => f.preferences.setTray(true), /disk full/);
  assert.equal(f.preferences.value.trayEnabled, false);
  assert.throws(() => f.preferences.setTray("false"), /올바른/);
});
test("invalid preferences restore defaults without accepting malformed shortcuts", (t) => {
  const f = fixture(t);
  fs.writeFileSync(
    f.config.file,
    JSON.stringify({ shortcut: "Process.exit()", trayEnabled: "false" }),
  );
  const restored = new Preferences(f.config);
  assert.equal(restored.value.shortcut, f.config.defaultShortcut);
  assert.equal(restored.value.trayEnabled, true);
  assert.equal(restored.value.textScale, 100);
});

test("legacy F11 marker shortcuts fall back to the default fullscreen-safe binding", t => {
  const f = fixture(t);
  fs.writeFileSync(f.config.file, JSON.stringify({ shortcut: "F11" }));
  const restored = new Preferences(f.config);
  assert.equal(restored.value.shortcut, f.config.defaultShortcut);
  assert.throws(() => restored.setShortcut("F11"), /전체화면/);
  assert.equal(normalizeShortcut("Shift+F11"), "Shift+F11");
});
test("text size choices persist across restart without changing other preferences", (t) => {
  const f = fixture(t);
  f.preferences.setTray(false);
  for (const scale of [95, 100, 105, 110, 115, 120, 125, 130, 135, 140, 145, 150]) {
    f.preferences.setTextScale(scale);
    const restored = new Preferences(f.config);
    assert.equal(restored.snapshot().textScale, scale);
    assert.equal(restored.value.trayEnabled, false);
    assert.equal(restored.value.shortcut, f.config.defaultShortcut);
  }
});

test("raffle name size persists independently, rejects invalid choices and rolls back failed saves", t => {
  const f = fixture(t);
  assert.equal(f.preferences.value.raffleNameSize, 28);
  f.preferences.setTextScale(125);
  for (const size of [18, 28, 30, 48]) {
    f.preferences.setRaffleNameSize(size);
    const restored = new Preferences(f.config);
    assert.equal(restored.snapshot().raffleNameSize, size);
    assert.equal(restored.value.textScale, 125);
  }
  for (const size of [0, 17, 19, 49, 100, "28", null, NaN, Infinity])
    assert.throws(() => f.preferences.setRaffleNameSize(size), /이름 크기/);
  f.preferences.write = () => { throw Error("disk full"); };
  assert.throws(() => f.preferences.setRaffleNameSize(28), /disk full/);
  assert.equal(f.preferences.value.raffleNameSize, 48);
  fs.writeFileSync(f.config.file, JSON.stringify({ raffleNameSize: "48" }));
  assert.equal(new Preferences(f.config).value.raffleNameSize, 28);
});
test("relative roster sizing uses the latest saved value, clamps bounds and preserves failed writes",t=>{
  const f=fixture(t);f.preferences.adjustRaffleNameSize(2);f.preferences.adjustRaffleNameSize(2);assert.equal(f.preferences.value.raffleNameSize,32);assert.equal(new Preferences(f.config).value.raffleNameSize,32);
  for(const delta of [0,1,4,-4,"2",null,NaN,Infinity])assert.throws(()=>f.preferences.adjustRaffleNameSize(delta),/이름 크기/);
  f.preferences.setRaffleNameSize(48);f.preferences.adjustRaffleNameSize(2);assert.equal(f.preferences.value.raffleNameSize,48);f.preferences.setRaffleNameSize(18);f.preferences.adjustRaffleNameSize(-2);assert.equal(f.preferences.value.raffleNameSize,18);
  const write=f.preferences.write;f.preferences.write=()=>{throw Error('fixture write failure');};assert.throws(()=>f.preferences.adjustRaffleNameSize(2),/fixture/);assert.equal(f.preferences.value.raffleNameSize,18);f.preferences.write=write;f.preferences.adjustRaffleNameSize(2);assert.equal(new Preferences(f.config).value.raffleNameSize,20);
});
test("optional winner character survives restart and a failed save preserves its prior state", t => {
  const f = fixture(t);
  assert.equal(f.preferences.value.raffleCharacterEnabled, false);
  f.preferences.setRaffleCharacter(true);
  assert.equal(new Preferences(f.config).snapshot().raffleCharacterEnabled, true);
  f.preferences.setRaffleCharacter(false);
  assert.equal(new Preferences(f.config).snapshot().raffleCharacterEnabled, false);
  for (const value of [1, "true", null, undefined, {}]) assert.throws(() => f.preferences.setRaffleCharacter(value), /캐릭터/);
  f.preferences.write = () => { throw Error("disk full"); };
  assert.throws(() => f.preferences.setRaffleCharacter(true), /disk full/);
  assert.equal(f.preferences.value.raffleCharacterEnabled, false);
  fs.writeFileSync(f.config.file, JSON.stringify({ raffleCharacterEnabled: "true" }));
  assert.equal(new Preferences(f.config).snapshot().raffleCharacterEnabled, false);
});

test("invalid text sizes and failed writes preserve the current size", (t) => {
  const f = fixture(t);
  f.preferences.setTextScale(130);
  for (const value of [0, 90, 94, 149, 151, 500, "150", null, NaN, Infinity]) assert.throws(() => f.preferences.setTextScale(value), /글자 크기/);
  assert.equal(f.preferences.value.textScale, 130);
  f.preferences.write = () => { throw Error("disk full"); };
  assert.throws(() => f.preferences.setTextScale(150), /disk full/);
  assert.equal(f.preferences.value.textScale, 130);
  fs.writeFileSync(f.config.file, JSON.stringify({ textScale: -1 }));
  assert.equal(new Preferences(f.config).value.textScale, 100);
});
test("shortcut validation accepts function keys and common physical keys", () => {
  for (const key of [
    "F2",
    "F24",
    "Ctrl+Space",
    "Ctrl+Alt+K",
    "Shift+num2",
    "Ctrl+Plus",
    "Ctrl+/",
    "Alt+-",
  ])
    assert.ok(normalizeShortcut(key));
  for (const key of [
    "A",
    "Enter",
    "Alt+F4",
    "Ctrl+Alt+Delete",
    "Win+L",
    "Ctrl+Ctrl+F8",
    "F25",
    "",
    null,
  ])
    assert.throws(() => normalizeShortcut(key));
});
