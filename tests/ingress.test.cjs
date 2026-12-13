const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const {IngressQueue}=require("../electron/ingress-queue.cjs");
const {Engine}=require("../electron/engine.cjs");
const {RoundClocks}=require('../electron/round-clocks.cjs');

for(const sessionState of ['active','ended','legacy-ended'])test('pre-deadline participation survives receipt recovery from an '+sessionState+' recording',async t=>{
 const {queue}=fixture(t);let wall=1000,mono=0;const clocks=new RoundClocks(null,{wall:()=>wall,mono:()=>mono}),original=new Engine({}, {roundClocks:clocks});
 original.start('queued round',0,1000);original.createPoll('Q',['A','B'],'chat',['chzzk'],'!투표',1,1000);original.audience.startRaffle({title:'R',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:1},1000);original.audience.startDonation({question:'D',options:['A','B'],platforms:['chzzk'],chatPrefix:'!투표',currency:'KRW',minimumMicros:1000000,plural:true,timerSeconds:1},1000);
 const sessionId=original.current.id,rows=[];for(let i=0;i<2;i++)for(const kind of ['chat','donation']){const now=1500+i*300;rows.push({sessionId,now,receiptSequence:rows.length+1,options:{roundTimes:original.roundStamp(now)},message:{platform:'chzzk',kind,userId:kind+i,id:kind+i,text:'!투표1',timestamp:now,...(kind==='donation'?{currency:'KRW',amountMicros:1000000}:{})}});}
 wall=1850;mono=850;if(sessionState!=='active')original.stop(1850);if(sessionState==='legacy-ended')rows.forEach(row=>delete row.options);const saved=original.checkpoint();wall=3000;mono=2000;const engine=queue.engine=new Engine(saved,{roundClocks:new RoundClocks(saved.roundClocks,{wall:()=>wall,mono:()=>mono})});
 const tools=engine.roundTools();for(const tool of tools){tool.closingAt=2000;tool.closingSequence=100;}
 const name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';await queue.rpc('write',name,rows);await queue.restore();await queue.drain();
 assert.deepEqual(engine.poll.counts,[2,0]);assert.equal(engine.audience.candidates.size,2);assert.deepEqual(engine.audience.donationPoll.counts,[2,0]);engine.endPoll(2000);engine.audience.expire();assert.ok(engine.roundTools().every(tool=>!tool.active));assert.equal(queue.pending,0);
});
test("a queued standalone vote cannot enter a recording started before dispatch", async t => {
  const { queue } = fixture(t);
  const engine = queue.engine = new Engine();
  engine.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1000);
  queue.push({ platform: "chzzk", userId: "v", text: "!투표2" }, 1100);
  engine.start("offset", 1, 1200);
  const captured = [];
  engine.capture = message => captured.push(message.text);
  await queue.drain();
  assert.deepEqual(engine.poll.counts, [0, 1]);
  assert.deepEqual(captured, []);
  assert.equal(engine.chatCount, 0);
});

test('a recording-excluded receipt cannot acquire archive ownership when the platform later returns',async t=>{
 const {queue}=fixture(t),engine=queue.engine=new Engine();engine.start('new automatic',0,1000,{automatic:true});engine.setRecordingExclusions(['chzzk']);engine.createPoll('Independent',['A','B'],'chat',['chzzk'],'!',null,1100);
 const resume=queue.pause(),captured=[];engine.capture=message=>captured.push(message.id);
 queue.push({platform:'chzzk',kind:'chat',id:'held-c',userId:'c',text:'!1'},1200);queue.flushSpill();
 engine.setRecordingExclusions([]);resume();await queue.drain();assert.deepEqual(captured,[]);assert.deepEqual(engine.poll.counts,[1,0]);assert.equal(engine.chatCount,0);
 queue.push({platform:'chzzk',kind:'chat',id:'new-c',userId:'new-c',text:'!2'},1300);await queue.drain();assert.deepEqual(captured,['new-c']);assert.deepEqual(engine.poll.counts,[1,1]);
});

test("receipt order distinguishes queued votes from post-close input with an identical wall clock", async t => {
  const { queue } = fixture(t, { limit: 512 });
  const engine = queue.engine = new Engine();
  engine.start("receipt order", 0, 1000);
  engine.createPoll("Q", ["A", "B"], "chat", ["chzzk"], "!투표", null, 1000);
  engine.audience.startRaffle({ title: "R", entryMode: "any", keyword: "", platforms: ["chzzk"], subscribersOnly: false, excludeWinners: true, timerSeconds: null }, 1000);
  engine.audience.startDonation({ question: "D", options: ["A", "B"], platforms: ["chzzk"], chatPrefix: "!투표", currency: "KRW", minimumMicros: 1000000, plural: true }, 1000);
  queue.processing = true;
  for (let index = 0; index < 1001; index++) queue.push({ platform: "chzzk", userId: "viewer-" + index, id: "chat-" + index, text: "!투표1" }, 1100);
  for (let index = 0; index < 5; index++) queue.push({ platform: "chzzk", kind: "donation", userId: "donor-" + index, id: "paid-" + index, text: "!투표1", currency: "KRW", amountMicros: 1000000 }, 1100);
  for (const tool of [engine.poll, engine.audience.raffle, engine.audience.donationPoll]) {
    tool.closingAt = 1100;
    tool.closingSequence = queue.receiptClock;
  }
  queue.push({ platform: "chzzk", userId: "late", id: "late", text: "!투표2" }, 1100);
  queue.push({ platform: "chzzk", kind: "donation", userId: "late-donor", id: "late-paid", text: "!투표2", currency: "KRW", amountMicros: 1000000 }, 1100);
  queue.processing = false;
  await queue.drain();
  assert.deepEqual(engine.poll.counts, [1001, 0]);
  assert.equal(engine.audience.candidates.size, 1001);
  assert.deepEqual(engine.audience.donationPoll.counts, [5, 0]);
});
function fixture(t,{mode="live",limit=8192}={}){const root=fs.mkdtempSync(path.join(os.tmpdir(),"ingress-test-")),messages=[];const engine={current:{id:crypto.randomUUID(),chatCaptureMode:mode},ingest:(m,now)=>messages.push({id:m.id,now}),captureRetries:new Map(),retryCapture(){}};const store={directory:root,key:crypto.randomBytes(32),pendingBytes:0,maxPendingBytes:1024*1024,flush:async()=>true};const queue=new IngressQueue({engine,store,maxMemoryBytes:limit});t.after(async()=>{await queue.close();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+"ingress-test-"));fs.rmSync(resolved,{recursive:true,force:true});});return{root,engine,store,queue,messages};}

for(const recording of [true,false])test('small participation input waits for a durable receipt '+(recording?'with':'without')+' recording',async t=>{
 const {queue}=fixture(t),e=queue.engine=new Engine();if(recording)e.start('optional archive',0,1000);
 e.createPoll('Small input',['A','B'],'chat',['chzzk'],'!',null,1100);
 const rpc=queue.rpc.bind(queue),gate=Promise.withResolvers(),entered=Promise.withResolvers();
 queue.rpc=async(action,...args)=>{if(action==='write'){entered.resolve();await gate.promise;}return rpc(action,...args);};
 let checkpoint=null;queue.commit=()=>{checkpoint=structuredClone(e.checkpoint());};
 queue.push({platform:'chzzk',userId:'v',id:'one',text:'!2'},1200);queue.flushSpill();
 try{await entered.promise;await new Promise(setImmediate);assert.deepEqual(e.poll.counts,[0,0]);assert.equal(queue.pending,1);}
 finally{gate.resolve();}
 await queue.drain();assert.deepEqual(e.poll.counts,[0,1]);assert.deepEqual(checkpoint.poll.counts,[0,1]);assert.deepEqual(await queue.rpc('list'),[]);
});

test('failed receipt writes hold ordinary input and later batches until ordered recovery succeeds',async t=>{
 const {queue,messages,engine}=fixture(t);engine.roundTools=()=>[{active:true,id:'round',openedAt:1000}];
 engine.poll={active:true,id:'round',openedAt:1000};
 const rpc=queue.rpc.bind(queue);let fail=true;
 queue.rpc=(action,...args)=>action==='write'&&fail?(fail=false,Promise.reject(Error('receipt write locked'))):rpc(action,...args);
 queue.push({id:'first',text:'keep first'},1100);queue.flushSpill();
 const until=Date.now()+3000;while(!queue.error&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(queue.error,'receipt write locked');queue.push({id:'second',text:'keep second'},1200);queue.flushSpill();
 while(queue.pendingSpills&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(messages.length,0);assert.equal(queue.pending,2);assert.equal(queue.failedSpills.size,1);
 queue.retrySpills();queue.retrySpills();assert.equal(queue.pendingSpills,1,'an in-flight retry cannot be written twice');await queue.drain();assert.deepEqual(messages.map(row=>row.id),['first','second']);assert.equal(queue.pending,0);assert.equal(queue.failedSpills.size,0);assert.equal(queue.error,'');
});

test('recovered receipts are acknowledged only after their applied state is checkpointed',async t=>{
 const {queue,engine,messages}=fixture(t);let checkpoint=null,atDelete=null;queue.commit=owner=>{assert.equal(owner,engine);checkpoint=messages.map(row=>row.id);};const rpc=queue.rpc.bind(queue);queue.rpc=(action,...args)=>{if(action==='remove-many')atDelete=checkpoint;return rpc(action,...args);};
 const name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';await queue.rpc('write',name,[{sessionId:engine.current.id,now:1000,message:{id:'durable-vote',text:'vote'}}]);await queue.restore();await queue.drain();assert.deepEqual(atDelete,['durable-vote']);
});
test("bursts update immediately, stay recoverable and checkpoint together before drain resolves", async t => {
  const { queue, root, store } = fixture(t);
  const engine = queue.engine = new Engine();
  engine.createPoll("함께 할 게임", ["A", "B"], "chat", ["chzzk"], "!", null, 1000);
  const saved = structuredClone(engine.checkpoint());
  const commits = [];
  queue.commit = owner => commits.push([...owner.poll.counts]);
  // Hold the interval open even on slow CI. drain must not wait for it.
  queue.nextCheckpointAt = performance.now() + 60000;
  for (let i = 1; i <= 3; i++) {
    queue.push({ platform: "chzzk", userId: "v" + i, id: "id" + i, text: "!1" }, 1000 + i);
    queue.flushSpill();
    const until = performance.now() + 3000;
    while (queue.appliedCount < i && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(engine.poll.counts[0], i);
    assert.equal(queue.pending, 0, "already tallied rows aren't reported as waiting input");
    assert.equal(queue.diskBatches.length, i);
    assert.deepEqual(commits, []);
  }
  const names = await queue.rpc("list");
  assert.equal(names.length, 3);
  // Reopen a copy of the pre-checkpoint data as after an unexpected exit.
  const recovery = fixture(t);
  recovery.store.key = store.key;
  recovery.queue.engine = new Engine(saved);
  fs.mkdirSync(recovery.queue.spoolDirectory, { recursive: true });
  for (const name of names)
    fs.copyFileSync(path.join(root, "receipts", name), path.join(recovery.queue.spoolDirectory, name));
  await recovery.queue.restore();
  await recovery.queue.drain();
  assert.deepEqual(recovery.queue.engine.poll.counts, [3, 0]);
  await queue.drain();
  assert.deepEqual(commits, [[3, 0]]);
  assert.deepEqual(await queue.rpc("list"), []);
  assert.equal(queue.checkpointTimer, null);
});

test("a full group checkpoints without a timer and a failed removal never replays its first row", async t => {
  const { queue, engine, messages } = fixture(t);
  engine.poll = { active: true, id: "round", openedAt: 1000 };
  const released = queue.pause();
  const rpc = queue.rpc.bind(queue), commits = [];
  queue.nextCheckpointAt = performance.now() + 60000;
  queue.commit = () => commits.push(messages.length);
  let interrupt = true;
  queue.rpc = async (action, names, ...args) => {
    if (action === "remove-many" && interrupt) {
      interrupt = false;
      await rpc("remove", names[0]);
      throw Error("partial cleanup");
    }
    return rpc(action, names, ...args);
  };
  try {
    for (let i = 0; i < 23; i++) {
      queue.push({ id: "row-" + i, text: "vote" }, 1100 + i);
      queue.flushSpill();
    }
    const until = performance.now() + 3000;
    while (queue.pendingSpills && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(queue.diskBatches.length, 23);
  } finally { released(); }
  const until = performance.now() + 3000;
  while (!queue.error && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(queue.error, "partial cleanup");
  assert.deepEqual(commits, [20]);
  assert.equal(queue.pending, 3);
  assert.equal(queue.diskBatches.length, 23);
  assert.equal((await rpc("list")).length, 22);
  await queue.drain();
  assert.deepEqual(commits, [20, 20, 23]);
  assert.deepEqual(messages.map(m => m.id), Array.from({ length: 23 }, (_, i) => "row-" + i));
  assert.deepEqual(await rpc("list"), []);
});

test("a quiet queue checkpoints its final group even without another input or drain", async t => {
  const { queue, engine, messages } = fixture(t);
  engine.poll = { active: true, id: "round", openedAt: 1000 };
  let saves = 0;
  queue.commit = () => saves++;
  queue.nextCheckpointAt = performance.now() + 250;
  queue.push({ id: "last", text: "one" }, 1100);
  const until = performance.now() + 4000;
  while ((!saves || queue.diskBatches.length) && performance.now() < until)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(saves, 1);
  assert.equal(messages.length, 1);
  assert.equal(queue.checkpointTimer, null);
  assert.deepEqual(await queue.rpc("list"), []);
});

test('a failed state checkpoint retains receipts and retries acknowledgement without applying twice',async t=>{
 const {queue,engine,messages}=fixture(t);let locked=true,attempts=0;queue.commit=()=>{attempts++;if(locked)throw Error('checkpoint locked');};
 const name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';await queue.rpc('write',name,[{sessionId:engine.current.id,now:1000,message:{id:'retry-vote',text:'vote'}}]);await queue.restore();
 try{const deadline=Date.now()+2000;while(!queue.error&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));assert.equal(queue.error,'checkpoint locked');assert.equal(messages.length,1);assert.deepEqual(await queue.rpc('list'),[name]);assert.ok(queue.diskBatches.length>0);}
 finally{locked=false;queue.schedule();await queue.drain();}
 assert.ok(attempts>=2);assert.equal(messages.length,1);assert.deepEqual(await queue.rpc('list'),[]);assert.equal(queue.error,'');
});
test('receipt recovery never applies an older recording to replacement or completed rounds',async t=>{
 const {queue}=fixture(t),e=queue.engine=new Engine();e.start('old recording',0,1000);const old=e.current.id;e.stop(2000);e.createPoll('replacement',['A','B'],'chat',['chzzk'],'!투표',null,3000);e.audience.startRaffle({title:'replacement',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},3000);e.audience.startDonation({question:'replacement',options:['A','B'],platforms:['chzzk'],chatPrefix:'!투표',currency:'KRW',minimumMicros:1000000,plural:true},3000);
 const raws=[];e.capture=message=>raws.push(message.id);const rows=[];for(const options of [undefined,{roundTimes:{'retired-round':3500}}])for(const kind of ['chat','donation'])rows.push({sessionId:old,now:options?3500:1500,options,message:{platform:'chzzk',kind,userId:'old',id:String(rows.length),text:'!투표1',...(kind==='donation'?{currency:'KRW',amountMicros:1000000}:{})}});
 const name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';await queue.rpc('write',name,rows);await queue.restore();await queue.drain();assert.equal(raws.length,4);assert.deepEqual(e.poll.counts,[0,0]);assert.equal(e.audience.candidates.size,0);assert.deepEqual(e.audience.donationPoll.counts,[0,0]);
 e.endPoll(4000);e.audience.stopRaffle(4000);e.audience.stopDonation(4000);rows.forEach(row=>{row.now=3500;row.options={roundTimes:Object.fromEntries(e.roundTools().map(tool=>[tool.id,3500]))};});await queue.rpc('write',name,rows);await queue.restore();await queue.drain();assert.ok(e.roundTools().every(tool=>!tool.active));assert.deepEqual(e.poll.counts,[0,0]);assert.equal(e.audience.candidates.size,0);
});
test("fair ingress and encrypted spill preserve every message's FIFO order and actual receive time",async t=>{
  const {root,queue,messages}=fixture(t);for(let i=0;i<6000;i++)queue.push({id:"m"+i,text:"PRIVATE_MESSAGE_"+i},1000+i);await queue.drain();
  assert.deepEqual(messages.map(m=>m.id),Array.from({length:6000},(_,i)=>"m"+i));assert.equal(messages.at(-1).now,6999);assert.equal(queue.pending,0);assert.equal(queue.diskBatches.length,0);assert.equal(fs.readdirSync(path.join(root,"receipts")).filter(n=>n.endsWith(".enc")).length,0);
});
test('archive rewrite holds keep admitting and spooling messages without dispatching until released', async t=>{
  const {queue,messages}=fixture(t,{limit:512}), resume=queue.pause(), second=queue.pause();
  try {
  for(let index=0;index<2500;index++)queue.push({id:'held-'+index,text:'queued while archive rewrites'},1000+index);
  let drained=false;const done=queue.drain().then(()=>{drained=true;});
  await new Promise(setImmediate);assert.equal(messages.length,0);assert.equal(queue.pending,2500);assert.equal(drained,false);
  resume();resume();await new Promise(setImmediate);assert.equal(messages.length,0);assert.equal(drained,false);
  second();await done;
  assert.deepEqual(messages.map(row=>row.id),Array.from({length:2500},(_,index)=>'held-'+index));assert.equal(messages.at(-1).now,3499);assert.equal(queue.pending,0);
  } finally {resume();second();}
});
test("replay live-features mode never writes a raw receipt journal",async t=>{
  const {root,queue,messages}=fixture(t,{mode:"replay",limit:1024});for(let i=0;i<3000;i++)queue.push({id:"m"+i,text:"no disk"},i);await queue.drain();assert.equal(messages.length,3000);assert.equal(fs.existsSync(path.join(root,"receipts")),false);
});
test("YouTube official live originals spill durably in replay mode without spooling other platforms",async t=>{
  const {root,queue,messages,store}=fixture(t,{mode:"replay",limit:1024});store.pendingBytes=store.maxPendingBytes;
  for(let i=0;i<100;i++)queue.push({platform:"youtube",id:"yt"+i,text:"official raw"},i);
  for(let i=0;i<100;i++)queue.push({platform:"chzzk",id:"cz"+i,text:"live only"},i);
  queue.flushSpill();
  const deadline=Date.now()+3000;while(queue.pendingSpills&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(queue.pendingSpills,0);assert.ok(queue.diskBatches.length);
  const rows=await queue.rpc("read-many",queue.diskBatches);assert.ok(rows.length>0);assert.ok(rows.every(row=>row.message.platform==="youtube"));
  assert.equal(messages.length,0);store.pendingBytes=0;await queue.drain();
  assert.equal(messages.length,200);assert.equal(new Set(messages.map(message=>message.id)).size,200);
  assert.equal(fs.readdirSync(path.join(root,"receipts")).filter(name=>name.endsWith(".enc")).length,0);
});
test("storage pressure stops dispatch and resumes without dropping accepted input",async t=>{
  const {queue,store,messages}=fixture(t);store.pendingBytes=store.maxPendingBytes;for(let i=0;i<100;i++)queue.push({id:"m"+i,text:"keep"},i);await new Promise(resolve=>setTimeout(resolve,30));assert.equal(messages.length,0);store.pendingBytes=0;await queue.drain();assert.equal(messages.length,100);
});
test("encrypted receipts from an ended session recover without an active broadcast",async t=>{
  const {engine,store,queue,messages}=fixture(t);const session=engine.current;
  engine.sessions=[session];engine.current=null;engine.capture=(message,now)=>{assert.equal(engine.current,session);messages.push({id:message.id,now});};
  const flushed=[];store.flush=async value=>{assert.equal(value,session);flushed.push(value.id);return true;};
  const name=String(Date.now()*1000).padStart(16,"0")+"-"+crypto.randomUUID()+".enc";
  await queue.rpc("write",name,[{sessionId:session.id,message:{id:"recover",text:"preserve"},now:123}]);
  await queue.restore();await queue.drain();assert.deepEqual(messages,[{id:"recover",now:123}]);assert.ok(flushed.length>=2);assert.equal(engine.current,null);assert.equal(queue.diskBatches.length,0);
});

test("receipt cleanup can retry a batch after an earlier file was already removed", async t => {
  const { queue } = fixture(t);
  const names = Array.from({ length: 2 }, (_, index) => String(Date.now() * 1000 + index).padStart(16, "0") + "-" + crypto.randomUUID() + ".enc");
  for (const name of names) await queue.rpc("write", name, [{ message: { text: "durable" } }]);
  await queue.rpc("remove", names[0]);
  await queue.rpc("remove-many", names);
  await queue.rpc("remove-many", names);
  assert.deepEqual(await queue.rpc("list"), []);
});

test('a missing broadcast in a receipt batch cannot block other recordings and its encrypted rows remain recoverable', async t => {
  const {root,engine,store,queue,messages}=fixture(t),missing=crypto.randomUUID();
  const name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';
  const rows=[{sessionId:missing,now:1000,message:{id:'unmatched',platform:'chzzk',text:'PRIVATE_UNMATCHED'}},{sessionId:engine.current.id,now:1001,message:{id:'valid',text:'normal'}}];
  await queue.rpc('write',name,rows);await queue.restore();
  let finished=false;const draining=queue.drain().then(()=>{finished=true;});
  await Promise.race([draining,new Promise(resolve=>setTimeout(resolve,200))]);
  if(!finished){await queue.rpc('write',name,[rows[1]]);await queue.restore();await draining;}
  assert.equal(finished,true);
  assert.deepEqual(messages.map(row=>row.id),['valid']);
  const file=path.join(root,'receipts','unmatched',name);
  assert.equal(fs.existsSync(file),true,'unknown rows are preserved separately from the active queue');
  const raw=fs.readFileSync(file);assert.equal(raw.includes(Buffer.from('PRIVATE_UNMATCHED')),false);
  assert.deepEqual(require('../electron/capture-codec.cjs').decode(raw,store.key),[rows[0]]);
  engine.sessions=[{id:missing,chatCaptureMode:'live'}];engine.capture=message=>messages.push({id:message.id});
  await queue.restore();await queue.drain();
  assert.deepEqual(messages.map(row=>row.id),['valid','unmatched']);
  assert.equal(fs.readdirSync(path.join(root,'receipts','unmatched')).length,0);
  queue.push({id:'new',text:'new'},2000);await queue.drain();assert.equal(messages.at(-1).id,'new');
});

test('full record deletion erases interrupted receipt writes in both active and unmatched folders',async t=>{
  const {root,queue}=fixture(t),name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';
  const rows=[{sessionId:'missing',now:1000,message:{id:'private',platform:'chzzk',text:'private interrupted receipt'}}];
  await queue.rpc('write',name,rows);await queue.rpc('quarantine',name,rows);
  const folders=[path.join(root,'receipts'),path.join(root,'receipts','unmatched')];
  for(const folder of folders)fs.copyFileSync(path.join(folder,name),path.join(folder,name+'.tmp'));
  fs.writeFileSync(path.join(folders[0],'unrelated.txt'),'keep');
  await (queue.clearReceipts?.()||queue.clearUnmatched());
  assert.deepEqual(fs.readdirSync(folders[0]).sort(),['unmatched','unrelated.txt']);assert.deepEqual(fs.readdirSync(folders[1]),[]);
});

test('unmatched recovery copies are idempotent, honor YouTube retention and revocation, and can be erased with all records', async t => {
  const {root,queue}=fixture(t),name=String(Date.now()*1000).padStart(16,'0')+'-'+crypto.randomUUID()+'.enc';
  const rows=[['old','youtube',500],['fresh','youtube',1500],['other','chzzk',500]].map(([id,platform,now])=>({sessionId:'missing',message:{id,platform,text:'PRIVATE_RECOVERY_'+id},now}));
  await queue.rpc('quarantine',name,rows);await queue.rpc('quarantine',name,rows);
  const file=path.join(root,'receipts','unmatched',name),read=()=>require('../electron/capture-codec.cjs').decode(fs.readFileSync(file),queue.store.key);
  assert.equal(read().length,3);assert.ok(!fs.readFileSync(file).includes(Buffer.from('PRIVATE_RECOVERY')));
  await queue.removeUnmatchedPlatform('youtube',1000);assert.deepEqual(read().map(row=>row.message.id),['other','fresh']);
  await queue.removeUnmatchedPlatform('youtube');assert.deepEqual(read().map(row=>row.message.id),['other']);
  await queue.clearUnmatched();assert.equal(fs.readdirSync(path.dirname(file)).length,0);
  assert.equal(queue.unmatched,0);
});
