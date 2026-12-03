const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { LocalSpeech } = require("../electron/local-speech.cjs");
function fixture(t) {
  const writes = [], notices = [], children = [];
  const speech = new LocalSpeech({ platform: "win32", notify: (owner, state) => notices.push({ owner, state }), spawnProcess: (file, args, options) => {
    assert.equal(options.windowsHide, true); assert.equal(options.shell, undefined);
    assert.ok(args.includes("-EncodedCommand"));
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new EventEmitter();
    child.stdin.writable = true; child.stdin.write = line => { writes.push(JSON.parse(line)); return true; }; child.stdin.end = () => {};
    child.kill = () => { child.stdin.writable = false; queueMicrotask(() => child.emit("exit", 0)); };
    children.push(child); queueMicrotask(() => child.stdout.write(JSON.stringify({ event: "ready", voice: "Windows test voice", voices: [{ name: "Windows test voice", lang: "ko-KR" }, { name: "Other voice", lang: "en-US" }] }) + "\n")); return child;
  } });
  t.after(() => speech.close());
  return { speech, writes, notices, children };
}

test('native word progress keeps a long utterance alive past five minutes and preserves its queued follower',async t=>{
  const {speech,writes,children}=fixture(t),owner={windowId:1,channel:'viewer:long',session:'current'};await speech.start(owner);t.mock.timers.enable({apis:['setTimeout']});
  speech.speak(owner,'긴 문장 '.repeat(90));const id=speech.active.id;speech.speak(owner,'다음 채팅');
  for(let step=1;step<=7;step++){t.mock.timers.tick(45000);children[0].stdout.write(JSON.stringify({event:'progress',id,position:45000*step,character:step*30})+'\n');assert.equal(speech.active?.id,id,'valid speaking activity must survive the previous timeout');}
  assert.equal(speech.queue.length,1);children[0].stdout.write(JSON.stringify({event:'done',id})+'\n');assert.equal(writes.at(-1).text,'다음 채팅');assert.notEqual(speech.active.id,id);assert.equal(speech.owner,owner);
});

test('a browser engine without boundary events can finish a long chat beyond sixty seconds',async t=>{
  const {speech,notices}=fixture(t),owner={windowId:1,channel:'viewer:boundaryless'},choice={backend:'browser',voice:'local',lang:'ko-KR',local:true};await speech.start(owner,choice);t.mock.timers.enable({apis:['setTimeout']});
  speech.speak(owner,'나'.repeat(500));const id=speech.active.id;speech.speak(owner,'다음');t.mock.timers.tick(65000);assert.equal(speech.active?.id,id);speech.complete(owner,id);assert.equal(speech.active.text,'다음');assert.equal(notices.at(-1).state.utterance.text,'다음');
});

test('a first-word boundary does not shorten the allowance for an unbroken long word',async t=>{
  const {speech}=fixture(t),owner={windowId:1,channel:'viewer:first-word'},choice={backend:'browser',voice:'local',lang:'ko-KR',local:true};await speech.start(owner,choice);t.mock.timers.enable({apis:['setTimeout']});speech.speak(owner,'나'.repeat(500));const id=speech.active.id;
  t.mock.timers.tick(200);speech.progress(owner,id,{position:200,character:0});t.mock.timers.tick(65000);assert.equal(speech.active?.id,id);speech.complete(owner,id);assert.equal(speech.active,null);assert.equal(speech.owner,owner);
});

test('short silent engines and long boundaryless engines still have bounded failure detection',async t=>{
  const {speech}=fixture(t),owner={windowId:1,channel:'viewer:stalled'},choice={backend:'browser',voice:'local',lang:'ko-KR',local:true};await speech.start(owner,choice);t.mock.timers.enable({apis:['setTimeout']});speech.speak(owner,'짧은 채팅');t.mock.timers.tick(60000);assert.equal(speech.owner,null);
  await speech.start(owner,choice);speech.speak(owner,'나'.repeat(500));t.mock.timers.tick(300000);assert.equal(speech.owner,null);
});

test('stale owners and utterance IDs cannot extend a current playback deadline',async t=>{
  const {speech}=fixture(t),owner={windowId:1,channel:'viewer:deadline',session:'new'},choice={backend:'browser',voice:'local',lang:'ko-KR',local:true};await speech.start(owner,choice);t.mock.timers.enable({apis:['setTimeout']});speech.speak(owner,'짧은 채팅');const id=speech.active.id;t.mock.timers.tick(45000);
  assert.equal(speech.progress?.({...owner,windowId:2},id,{position:1000,character:1}),false);assert.equal(speech.progress?.({...owner,session:'old'},id,{position:1000,character:1}),false);assert.equal(speech.progress?.(owner,id+1,{position:1000,character:1}),false);t.mock.timers.tick(15000);assert.equal(speech.owner,null);
});

test('duplicate or backward boundary events do not keep a stuck browser voice alive',async t=>{
  const {speech}=fixture(t),owner={windowId:1,channel:'viewer:duplicates'},choice={backend:'browser',voice:'local',lang:'ko-KR',local:true};await speech.start(owner,choice);t.mock.timers.enable({apis:['setTimeout']});speech.speak(owner,'경계를 확인하는 채팅');const id=speech.active.id;t.mock.timers.tick(30000);assert.equal(speech.progress?.(owner,id,{position:1000,character:2}),true);t.mock.timers.tick(45000);
  assert.equal(speech.progress(owner,id,{position:1000,character:2}),false);assert.equal(speech.progress(owner,id,{position:500,character:1}),false);assert.equal(speech.progress(owner,id,{position:Infinity,character:Infinity}),false);t.mock.timers.tick(14999);assert.equal(speech.active.id,id);t.mock.timers.tick(1);assert.equal(speech.owner,null);
});
test('failed browser playback makes only failed or discarded queued openings retryable, never a deliberate mute or completed read',async t=>{
  const {speech,notices}=fixture(t),owner={windowId:1,channel:'viewer:retry'},choice={backend:'browser',voice:'test',lang:'ko-KR',local:true},failed=[];
  await speech.start(owner,choice);speech.speak(owner,'completed opening',{onError:()=>failed.push('completed')});speech.complete(owner,speech.active.id);
  speech.speak(owner,'failed opening',{onError:()=>failed.push('active')});speech.speak(owner,'queued opening',{onError:()=>failed.push('queued')});const stale=speech.active.id;
  speech.complete(owner,stale,true);assert.deepEqual(failed,['active','queued']);assert.equal(speech.owner,null);
  await speech.start(owner,choice);speech.speak(owner,'muted opening',{onError:()=>failed.push('muted')});speech.complete(owner,stale,true);speech.stop(owner);
  assert.deepEqual(failed,['active','queued']);assert.ok(!JSON.stringify(notices).includes('onError'));
});

test('native worker failure preserves retry intent for the active opening without treating deletion cancellation as playback failure',async t=>{
  const {speech,children}=fixture(t),owner={windowId:1,channel:'viewer:native-retry'},failed=[];
  await speech.start(owner);speech.speak(owner,'deleted opening',{source:{deleted:true},onError:()=>failed.push('deleted')});
  speech.speak(owner,'native opening',{onError:()=>failed.push('active')});children[0].emit('error',Error('simulated playback failure'));
  assert.deepEqual(failed,['active']);assert.equal(speech.owner,null);
});

test('native worker exit restores unfinished audio and pending messages on retry without duplicating the opening token',async t=>{
  const {speech,children,writes}=fixture(t),owner={windowId:1,channel:'viewer:worker-retry',session:'old'};
  await speech.start(owner);speech.speak(owner,'opening',{token:'opening'});const stale=speech.active.id;speech.speak(owner,'pending one',{token:'one'});speech.speak(owner,'pending two',{token:'two'});children[0].emit('exit',1);
  const retry={...owner,session:'retry'};await speech.start(retry);assert.equal(speech.active.text,'opening');assert.equal(speech.queue.length,2);
  children[0].stdout.write(JSON.stringify({event:'done',id:stale})+'\n');assert.equal(speech.active.text,'opening','a late completion from the exited worker must not finish the retried opening');assert.equal(speech.queue.length,2);
  speech.speak(retry,'opening',{token:'opening'});assert.equal(speech.queue.length,2);speech.complete(retry,speech.active.id);speech.complete(retry,speech.active.id);speech.complete(retry,speech.active.id);
  speech.speak(retry,'opening',{token:'opening'});assert.equal(speech.active,null);assert.deepEqual(writes.filter(row=>row.action==='speak').map(row=>row.text),['opening','opening','pending one','pending two']);assert.ok(!JSON.stringify(writes).includes('token'));
});

test('deleted sources and explicit mute or room closure remove native failure recovery bodies before a later retry',async t=>{
  const {speech,children}=fixture(t),owner={windowId:1,channel:'viewer:deleted-retry'},removed={deleted:false};
  await speech.start(owner);speech.speak(owner,'removed opening',{source:removed,token:'removed'});speech.speak(owner,'retained pending',{token:'retained'});children.at(-1).emit('exit',1);
  removed.deleted=true;speech.pruneDeleted();await speech.start(owner);assert.equal(speech.active.text,'retained pending');assert.equal(speech.queue.length,0);
  children.at(-1).emit('exit',1);assert.equal(speech.failed.size,1);speech.stopChats();await speech.start(owner);assert.equal(speech.active,null);assert.equal(speech.failed.size,0);
  speech.speak(owner,'closed room body');children.at(-1).emit('exit',1);speech.stopWindow(owner.windowId);await speech.start(owner);assert.equal(speech.active,null);assert.equal(speech.failed.size,0);
});

test('deleting native chat sources cancels only removed audio and keeps the next retained message and owner',async t=>{
  const {speech,writes}=fixture(t),owner={windowId:1,channel:'viewer:deletion'},source={deleted:false};
  await speech.start(owner);speech.speak(owner,'removed active',{source});const previous=speech.active.id;
  speech.speak(owner,'removed queued',{source});speech.speak(owner,'retained live');
  source.deleted=true;speech.pruneDeleted();
  assert.equal(speech.owner,owner);assert.equal(speech.active.text,'retained live');assert.equal(speech.queue.length,0);
  assert.deepEqual(writes.slice(-2).map(row=>row.action),['cancel','speak']);assert.equal(writes.at(-1).text,'retained live');assert.equal(writes.at(-1).source,undefined);
  speech.complete(owner,previous,true);assert.equal(speech.active.text,'retained live');
  assert.equal(speech.speak(owner,'late removed request',{source}),true);assert.equal(speech.queue.length,0);
});
test('browser cancellation removes deleted audio without muting or exposing provenance to the renderer',async t=>{
  const {speech,notices}=fixture(t),owner={windowId:1,channel:'winner:deletion'},source={deleted:false,recordingId:'private-recording'};
  await speech.start(owner,{backend:'browser',voice:'fixture',local:true,lang:'ko-KR'});speech.speak(owner,'removed browser',{source});const previous=speech.active.id;speech.speak(owner,'retained browser');
  source.deleted=true;speech.pruneDeleted();assert.equal(speech.owner,owner);assert.equal(speech.active.text,'retained browser');
  assert.equal(notices.filter(row=>row.state.cancelUtterance===previous).length,1);assert.equal(notices.at(-1).state.utterance.text,'retained browser');
  assert.ok(!JSON.stringify(notices).includes('private-recording'));speech.complete(owner,previous,true);assert.equal(speech.active.text,'retained browser');
});
test("local TTS reads plain text with a bounded fresh queue; mute cancels immediately and late completions cannot restart it", async t => {
  const { speech, writes, children } = fixture(t), owner = { windowId: 1, channel: "winner:a" };
  await speech.start(owner);
  assert.equal(speech.speak(owner, "\u0000\n"), true);
  assert.equal(speech.active, null); assert.equal(speech.queue.length, 0);
  for (let index = 0; index < 12; index++) speech.speak(owner, "<speak>채팅 " + index + "</speak>");
  assert.equal(speech.queue.length, 5); assert.equal(writes.filter(row => row.action === "speak").length, 1);
  const first = speech.active.id;
  children[0].stdout.write(JSON.stringify({ event: "done", id: first }) + "\n");
  assert.equal(writes.at(-1).text, "<speak>채팅 7</speak>");
  const active = speech.active.id; speech.stop(owner);
  assert.equal(writes.at(-1).action, "cancel"); assert.equal(speech.queue.length, 0);
  children[0].stdout.write(JSON.stringify({ event: "done", id: active }) + "\n");
  assert.equal(writes.at(-1).action, "cancel"); assert.equal(speech.speak(owner, "muted"), false);
});
test("TTS ownership stays with one dialog/window; previous owners cannot speak or stop the current reader", async t => {
  const { speech, notices, writes } = fixture(t);
  const first = { windowId: 1, channel: "viewer:a" }, second = { windowId: 2, channel: "winner:b" };
  await speech.start(first); await speech.start(second);
  assert.equal(notices[0].owner, first); assert.equal(notices[0].state.active, false);
  assert.equal(speech.speak(first, "wrong account"), false);
  speech.speak(second, "x".repeat(1000)); assert.equal(writes.at(-1).text.length, 500);
  speech.speak(second, "x".repeat(499) + "😀");
  assert.equal(speech.queue.at(-1).text, "x".repeat(499) + "😀", "500 displayed characters preserve the entire emoji");
  speech.stop(first); assert.equal(speech.owner, second);
  speech.stopWindow(2); assert.equal(speech.owner, null);
});
test("worker failures report only a fixed message, never chat text, commands or raw diagnostics", async t => {
  const { speech, children, notices } = fixture(t), owner = { windowId: 1, channel: "viewer:a" };
  await speech.start(owner); children[0].stderr.write("PRIVATE RAW SOURCE AND CHAT");
  children[0].emit("error", Error("PRIVATE ERROR"));
  assert.equal(speech.owner, null); assert.equal(speech.ready, null);
  assert.equal(JSON.stringify(notices).includes("PRIVATE"), false);
  assert.match(notices.at(-1).state.error, /Windows/);
});

test("native voice inventory validates explicit selection and preview stops after completion", async t => {
  const { speech, writes, children } = fixture(t), owner = { windowId: 1, channel: "viewer:a:preview" };
  const inventory = await speech.worker(); assert.equal(inventory.voices.length, 2);
  await assert.rejects(speech.start(owner, { backend: "native", voice: "missing" }), /다시 선택/);
  await speech.start(owner, { backend: "native", voice: "Other voice" }, true);
  speech.speak(owner, "Preview only"); const id = speech.active.id;
  assert.equal(writes.at(-1).voice, "Other voice");
  children[0].stdout.write(JSON.stringify({ event: "done", id }) + "\n");
  assert.equal(speech.owner, null); assert.equal(speech.active, null);
});

test("Web Speech shares the bounded queue and ownership; stale sessions and completions cannot stop a newer reader", async t => {
  const { speech, notices, children } = fixture(t), choice = { backend: "browser", voice: "Yuna", lang: "ko-KR", local: true };
  const first = { windowId: 1, channel: "viewer:a", session: "one" }, second = { ...first, session: "two" };
  await speech.start(first, choice);
  assert.equal(children.length, 0, "browser playback does not start PowerShell");
  speech.speak(first, "one"); const staleId = speech.active.id;
  speech.speak(first, "two"); assert.equal(speech.queue.length, 1);
  assert.equal(notices.at(-1).state.utterance.text, "one");
  speech.complete(first, staleId); assert.equal(notices.at(-1).state.utterance.text, "two");
  await speech.start(second, choice, true); speech.speak(second, "preview"); const id = speech.active.id;
  speech.stop(first); speech.complete(first, staleId); assert.equal(speech.owner, second);
  assert.equal(speech.speak(first, "old"), false);
  speech.complete(second, id); assert.equal(speech.owner, null);
});

async function resumed(speech,owner){for(let i=0;i<100;i++){if(speech.owner===owner&&speech.currentRequest?.ready)return;await new Promise(resolve=>setTimeout(resolve,5));}assert.equal(speech.owner,owner,'the previous reader resumes');}

test('closing a later chat resumes the earlier reader without replaying interrupted text',async t=>{
  const {speech,writes,notices}=fixture(t),first={windowId:1,channel:'viewer:a',session:'a'},second={windowId:2,channel:'viewer:b',session:'b'};
  await speech.start(first);speech.speak(first,'interrupted');
  await speech.start(second);speech.speak(second,'second chat');speech.stop(second);
  await resumed(speech,first);
  assert.equal(speech.active,null);assert.equal(speech.queue.length,0);
  assert.equal(speech.speak(first,'new first chat'),true);
  assert.deepEqual(writes.filter(row=>row.action==='speak').map(row=>row.text),['interrupted','second chat','new first chat']);
  assert.ok(notices.some(row=>row.owner===first&&row.state.resumed&&row.state.active));
});

test('closing a pending second chat restores the first and its late start cannot take ownership back',async t=>{
  const {speech}=fixture(t),first={windowId:1,channel:'viewer:a',session:'a'},second={windowId:2,channel:'viewer:b',session:'b'};
  await speech.start(first);
  const starting=speech.start(second,null,false,50);speech.stop(second);
  await resumed(speech,first);assert.equal((await starting).active,false);
  assert.equal(speech.owner,first);assert.equal(speech.speak(first,'still here'),true);
});

test('suspended rooms that close or become invalid cannot resume when the later reader ends',async t=>{
  const {speech}=fixture(t),first={windowId:1,channel:'viewer:a'},second={windowId:2,channel:'viewer:b'};
  await speech.start(first);await speech.start(second);speech.stopWindow(1);speech.stop(second);
  assert.equal(speech.owner,null);
  await speech.start(first);await speech.start(second);speech.canResume=owner=>owner!==first;speech.stop(second);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(speech.owner,null);
});

test('preview completion restores its earlier chat, but a global mute discards all suspended readers',async t=>{
  const {speech}=fixture(t),first={windowId:1,channel:'viewer:a'},preview={windowId:2,channel:'voice:preview'};
  await speech.start(first);await speech.start(preview,null,true);speech.speak(preview,'preview');
  speech.complete(preview,speech.active.id);await resumed(speech,first);
  await speech.start(preview,null,true);speech.stopChats();speech.speak(preview,'preview remains available');
  speech.complete(preview,speech.active.id);assert.equal(speech.owner,null);assert.equal(speech.suspended.length,0);
});

test('a failed Windows preview restores a suspended browser reader without restarting the failed worker',async t=>{
  const {speech,children}=fixture(t),first={windowId:1,channel:'viewer:a'},preview={windowId:2,channel:'voice:preview'};
  const choice={backend:'browser',voice:'Yuna',lang:'ko-KR',local:true};
  await speech.start(first,choice);await speech.start(preview,null,true);children[0].emit('error',Error('fixture native failure'));
  await resumed(speech,first);assert.equal(children.length,1);assert.equal(speech.choice,choice);
  assert.equal(speech.speak(first,'browser still works'),true);
});

test('an automatic shared winner preserves current audio and queue, then hands off when the original view leaves',async t=>{
  const {speech,notices}=fixture(t),first={windowId:1,channel:'winner:shared',session:'first'},second={windowId:2,channel:'winner:shared',session:'second'};
  await speech.start(first);speech.speak(first,'winner opening');const id=speech.active.id;speech.speak(first,'live reaction');
  assert.equal((await speech.start(second,null,false,0,true)).active,false);assert.equal(speech.owner,first);assert.equal(speech.active.id,id);assert.equal(speech.queue.length,1);
  speech.complete(first,id);assert.equal(speech.active.text,'live reaction');speech.complete(first,speech.active.id);speech.stopWindow(1);await resumed(speech,second);
  assert.ok(notices.some(row=>row.owner===second&&row.state.resumed&&row.state.shared));assert.equal(speech.speak(second,'future reaction'),true);
  await speech.start(first,null,false,0,false);assert.equal(speech.owner,first,'an explicit user request may transfer a shared winner');
});

test('automatic chat activation waits for a preview without cancelling audio and a closed waiting room never resumes',async t=>{
  const {speech}=fixture(t),preview={windowId:1,channel:'voice:preview'},waiting={windowId:2,channel:'viewer:waiting'},closed={windowId:3,channel:'viewer:closed'};
  await speech.start(preview,null,true);speech.speak(preview,'preview sample');const id=speech.active.id;
  await speech.start(waiting,null,false,0,true);await speech.start(closed,null,false,0,true);speech.stopWindow(3);
  assert.equal(speech.owner,preview);assert.equal(speech.active.id,id);speech.complete(preview,id);await resumed(speech,waiting);assert.equal(speech.suspended.length,0);
  speech.speak(waiting,'waiting room live');assert.equal(speech.active.text,'waiting room live');
});

test('a chat below 500 displayed characters retains emoji sequences and the closing sentence', async t => {
  const { speech, writes } = fixture(t), owner = { windowId: 1, channel: 'viewer:unicode' };
  await speech.start(owner);
  const text = '👩🏽‍💻'.repeat(90) + ' 끝 문장입니다';
  speech.speak(owner, text);
  assert.equal(writes.at(-1).text, text);
  speech.complete(owner, speech.active.id);
  const family = '👨‍👩‍👧‍👦';
  speech.speak(owner, family.repeat(510));
  assert.equal(writes.at(-1).text, family.repeat(500));
});

test('a failed Windows inventory request does not stop an active browser chat', async t => {
  const { speech, children } = fixture(t), owner = { windowId: 1, channel: 'viewer:browser' };
  await speech.start(owner, { backend: 'browser', voice: 'local', lang: 'ko-KR', local: true });
  speech.speak(owner, '현재 브라우저 채팅'); const id = speech.active.id;
  const inventory = speech.worker(); children[0].emit('error', Error('fixture inventory failure'));
  await assert.rejects(inventory, /Windows/);
  assert.equal(speech.owner, owner); assert.equal(speech.active.id, id);
  speech.complete(owner, id); assert.equal(speech.speak(owner, '다음 채팅'), true);
});
