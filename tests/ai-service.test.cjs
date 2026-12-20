"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { CommonAiService } = require("../electron/ai-service.cjs");
const { LoginManager } = require("../electron/ai-login.cjs");
const { buildAiContext } = require("../electron/ai-context.cjs");
const { loadTestAdapters, fakeComponentManager } = require("./ai-test-adapters.cjs");

let providerAdapters;
test.before(async () => {
  const downloaded = await loadTestAdapters();
  const fixtures = {
    openai: { CODEX_HOME: ".", CODEX_SQLITE_HOME: "sqlite" },
    deepseek: { CODEX_HOME: ".", CODEX_SQLITE_HOME: "sqlite" },
    anthropic: { CLAUDE_CONFIG_DIR: ".", ANTHROPIC_CONFIG_DIR: "anthropic" },
    xai: { GROK_HOME: "." },
    moonshot: { KIMI_CODE_HOME: ".", KIMI_SHARE_DIR: "." },
  };
  providerAdapters = Object.fromEntries(Object.entries(downloaded).map(([id, adapter]) => [id, {
    ...adapter,
    cli: { ...adapter.cli, profile: adapter.cli.profile || (fixtures[id]
      ? { supported: true, env: fixtures[id], files: fixtures[id].CODEX_HOME ? [{ relativePath: "config.toml", contents: "cli_auth_credentials_store = \"file\"\n" }] : [], docs: "https://example.test/fixture-profile" }
      : { supported: false, reason: "이 테스트 모듈은 앱 전용 인증 경로를 제공하지 않습니다.", docs: "https://example.test/fixture-profile" }) },
  }]));
});

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "streamer-ai-service-")));
  t.after(() => { require('./timeline-resources.cjs').closeUnder(root); fs.rmSync(root, { recursive: true, force: true }); });
  return root;
}

function testStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString(value) { return Buffer.from(String(value).split("").reverse().join(""), "utf8"); },
    decryptString(value) { return Buffer.from(value).toString("utf8").split("").reverse().join(""); },
  };
}

test('Codex JSONL final answers survive split UTF-8 with both installed and current adapters', async t => {
  const child = new EventEmitter();
  const service = new CommonAiService(serviceOptions(fixture(t), { spawnImpl: () => child }));
  t.after(() => service.shutdown());
  const legacy = { provider:{cliId:"codex"}, cli:{parseEvent:({event}) =>
    event.type === "item.completed" && event.item?.type === "agentMessage" ? {text:event.item.text} : {}} };
  for (const adapter of [legacy,providerAdapters.openai,providerAdapters.deepseek]) {
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = {end(){}};
    const texts = [], answer = "질문 정리 ✅";
    const result = service.runCli({executable:"fixture",args:[],cwd:service.directory,env:{},adapter,
      onText:text => texts.push(text)});
    const lines = [
      {type:"thread.started"}, {type:"turn.started"},
      {type:"item.completed",item:{type:"reasoning",text:"not an answer"}},
      {type:"item.completed",item:{type:"agent_message",phase:"commentary",text:"progress"}},
      {type:"item.completed",item:{type:"agent_message",phase:"final_answer",text:answer}},
      {type:"turn.completed",usage:{input_tokens:4903,output_tokens:20}},
    ].map(row => JSON.stringify(row)).join("\r\n");
    const bytes = Buffer.from(lines), split = bytes.indexOf("질문")+1;
    child.stdout.emit("data",bytes.subarray(0,split));
    child.stdout.emit("data",bytes.subarray(split));
    child.emit("close",0);
    assert.equal(await result,answer);
    assert.deepEqual(texts,[answer]);
  }
});

test("CLI analysis passes the multiline broadcast prompt as one argument and keeps usage", async t => {
  const answer = "한글 답변 ✅";
  const prompt = {system:"방송을 읽어주세요.", user:'질문 "하나"\n질문 둘\r\n--example\n' + "내용 ".repeat(2500)};
  const expected = `## Instructions\n${prompt.system}\n\n${prompt.user}`;
  for (const id of ["anthropic", "google", "xai", "moonshot"]) {
    const original = providerAdapters[id];
    const adapter = {...original, cli:{...original.cli, quota:{driver:"unsupported"},
      parseEvent:()=>({done:true, text:answer, usage:{inputTokens:5012,outputTokens:20,totalTokens:5032}})}};
    const model = original.pricing[0].modelId;
    let captured = [];
    const service = new CommonAiService(serviceOptions(fixture(t), {
      components:fakeComponentManager({[id]:adapter}),
      contextBuilder:async()=>({prompt,preview:{bytes:Buffer.byteLength(expected),totalEvents:1,sampledEvents:1}}),
      spawnImpl(_exe, args) {
        captured = args;
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.stdin = {end(){child.stdout.emit("data",Buffer.from('{"type":"result"}')); child.emit("close",0);}};
        return child;
      },
    }));
    t.after(()=>service.shutdown());
    await service.componentsReady;
    service.settings.providers[id] = {added:true,enabled:true,mode:"cli",model,effort:"default"};
    service.settings.modelCache[id] = {cli:{componentVersion:"test-verified",models:[{id:model}]}};
    const job = service.startJob({providerId:id,mode:"cli",model,effort:"default",scope:{sessionId:"fixture-session"},text:""});
    await service.executeAnalysis(job,service.provider(id),service.settings.providers[id],"",lifecycleContext());
    assert.equal(job.status,"completed",id+" "+job.error);
    assert.deepEqual(captured.filter(arg=>arg.includes("\n")),[expected]);
    assert.equal(job.text,answer);
    assert.equal(job.usage?.totalTokens,5032);
  }
});

test("CLI analysis rejects extra multiline arguments, NULs, misplaced and repeated prompts before launch", async t => {
  const source = providerAdapters.anthropic;
  let plan, launches = 0;
  const adapter = { ...source, cli: { ...source.cli, quota: { driver: "unsupported" },
    analysisPlan: ({ prompt }) => ({ promptMode: "arg", files: [], ...plan(prompt) }) } };
  const service = new CommonAiService(serviceOptions(fixture(t), {
    components: fakeComponentManager({ anthropic: adapter }),
    contextBuilder: async () => lifecycleBuilt(),
    spawnImpl() { launches++; throw new Error("unexpected launch"); },
  }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  const config = { added: true, enabled: true, mode: "cli", model: "fixture-model", effort: "default" };
  service.settings.providers.anthropic = config;
  service.settings.modelCache.anthropic = { cli: { componentVersion: "test-verified", models: [{ id: config.model }] } };
  for (plan of [
    p => ({ args: ["--flag\nextra", p] }),
    p => ({ args: ["--flag\r", p] }),
    p => ({ args: ["nul\0", p] }),
    p => ({ args: ["--print=" + p] }),
    p => ({ args: [p, p] }),
    p => ({ args: [p], promptMode: "stdin" }),
    p => ({ args: ["x".repeat(25000), p] }),
  ]) {
    const job = service.startJob({ providerId: "anthropic", mode: "cli", model: config.model,
      effort: "default", scope: { sessionId: "fixture-session" }, text: "" });
    await service.executeAnalysis(job, service.provider("anthropic"), config, "", lifecycleContext());
    assert.equal(job.status, "failed");
    assert.match(job.error, /plan is invalid|입력이 너무 깁니다/);
  }
  assert.equal(launches, 0);
});

test('CLI output arriving after cancellation cannot change text, usage or quota',async t=>{
  const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin={end(){}};child.kill=()=>true;
  const service=new CommonAiService(serviceOptions(fixture(t),{platform:'linux',spawnImpl:()=>child}));t.after(()=>service.shutdown());
  const controller=new AbortController(),texts=[],usages=[],quotas=[];
  const result=service.runCli({executable:'fixture',args:[],cwd:service.directory,env:{},adapter:{cli:{parseEvent:({event})=>event}},signal:controller.signal,
    onText:value=>texts.push(value),onUsage:value=>usages.push(value),onQuota:value=>quotas.push(value)});
  child.stdout.emit('data',Buffer.from(JSON.stringify({text:'before'})+'\n'));
  controller.abort();await assert.rejects(result,/취소/);
  child.stdout.emit('data',Buffer.from(JSON.stringify({text:'after',usage:{totalTokens:99},quota:{available:true}})+'\n'));
  child.emit('close',0);assert.deepEqual(texts,['before']);assert.deepEqual(usages,[]);assert.deepEqual(quotas,[]);
});

async function lifecycleService(t,extra={}){
  const service=new CommonAiService(serviceOptions(fixture(t),extra));t.after(()=>service.shutdown());await service.componentsReady;
  await prepareAssignmentProvider(service);await service.save({providerId:'openai',enabled:true,mode:'api',model:'lifecycle-model',effort:'default'});return service;
}
const lifecycleContext=()=>({sessions:()=>[{id:'fixture-session'}]});
const lifecycleBuilt=()=>({prompt:{system:'fixture',user:'fixture'},preview:{bytes:40,totalEvents:1,sampledEvents:1,scope:{sessionIds:['fixture-session']}}});

test('a discovered CLI model can execute each saved advertised effort instead of being rejected by a static catalog', async t => {
  const service = await lifecycleService(t, { contextBuilder: async () => lifecycleBuilt(),
    api: { listModels: async () => [{ id: 'lifecycle-model' }] },
    cliModelReader: async () => ({ models: [{ id: 'new-live-cli', efforts: ['high', 'ultra'], effortsReported: true }] }) });
  await service.modelList({ providerId: 'openai', mode: 'cli' });
  service.readQuota = async () => null;
  let args;
  service.runCli = async options => { args = options.args; options.onText('CLI fixture result'); return 'CLI fixture result'; };
  for (const effort of ['high', 'ultra']) {
    await service.save({ providerId: 'openai', mode: 'cli', model: 'new-live-cli', effort, enabled: true });
    const job = service.startAnalysis({ providerId: 'openai', prompt: 'fixture', scope: {} }, lifecycleContext());
    await service.jobs.get(job.id).completion;
    assert.equal(service.getJob(job.id).status, 'completed');
    assert.ok(args.includes('model_reasoning_effort="'+effort+'"'));
  }
});

test('an unrelated unconfirmed deletion does not invalidate an already-authorized preparation or preview', async t => {
  let confirming = false;
  const service = await lifecycleService(t, { contextBuilder: async options => {
    confirming = true;
    try { options.onProgress?.({ scanned: 1 }); return lifecycleBuilt(); }
    finally { confirming = false; }
  }, api: { listModels: async () => [{ id: 'lifecycle-model' }], runApi: async () => ({ text: 'prepared result' }) } });
  const context = { ...lifecycleContext(), timelineStore: { contentRevision: 0 }, isHistoryBusy: () => confirming };
  const payload = { providerId: 'openai', prompt: 'fixture', scope: {} };
  const job = service.startAnalysis(payload, context); await service.jobs.get(job.id).completion;
  assert.equal(service.getJob(job.id).status, 'completed');
  assert.equal((await service.handle('ai-preview', payload, context)).totalEvents, 1);
});
test('empty source data is rejected while manual markers alone remain analyzable',async t=>{
  let marker=false,calls=0;
  const service=await lifecycleService(t,{contextBuilder:async()=>({...lifecycleBuilt(),preview:{...lifecycleBuilt().preview,totalEvents:0,sampledEvents:0},stats:{markers:marker?[{label:'manual highlight'}]:[]}}),api:{listModels:async()=>[{id:'lifecycle-model'}],runApi:async()=>{calls++;return{text:'marker summary'};}}});
  let id=service.startAnalysis({providerId:'openai',prompt:'fixture',scope:{}},lifecycleContext()).id;
  await service.jobs.get(id).completion;assert.equal(calls,0);assert.match(service.getJob(id).error,/분석할 기록/);
  marker=true;id=service.startAnalysis({providerId:'openai',prompt:'fixture',scope:{}},lifecycleContext()).id;
  await service.jobs.get(id).completion;assert.equal(calls,1);assert.equal(service.getJob(id).status,'completed');
});
test('destructive source changes during analysis preparation prevent sending a stale context',async t=>{
  const pending=Promise.withResolvers();let preparing=false,calls=0;
  const service=await lifecycleService(t,{contextBuilder:async()=>{preparing=true;return pending.promise;},api:{listModels:async()=>[{id:'lifecycle-model'}],runApi:async()=>{calls++;return{text:'stale'};}}});
  const store={contentRevision:0},context={...lifecycleContext(),timelineStore:store};
  const {id}=service.startAnalysis({providerId:'openai',prompt:'fixture',scope:{}},context),job=service.jobs.get(id);
  await waitUntil(()=>preparing);store.contentRevision++;pending.resolve(lifecycleBuilt());await job.completion;
  assert.equal(calls,0);assert.equal(job.status,'failed');assert.match(job.error,/기록.*변경/);
});
test('failed analyses remain within the in-memory job limit without losing the latest failure',async t=>{
  const service=await lifecycleService(t,{contextBuilder:async()=>lifecycleBuilt(),api:{listModels:async()=>[{id:'lifecycle-model'}],runApi:async({onText})=>{onText('partial result');throw Error('fixture failure');}}});
  for(let i=0;i<36;i++){const {id}=service.startAnalysis({providerId:'openai',prompt:'fixture',scope:{}},lifecycleContext());await service.jobs.get(id).completion;}
  assert.ok(service.jobs.size<=30,'terminal jobs must be trimmed after failures: '+service.jobs.size);
  assert.equal(service.getJob(service.latestJobId).status,'failed');assert.equal(service.results.length,0);
});
test('canceling preparation prevents a provider request even if the context builder finishes late',async t=>{
  const pending=Promise.withResolvers();let preparing=false,calls=0;
  const service=await lifecycleService(t,{contextBuilder:async()=>{preparing=true;return pending.promise;},api:{listModels:async()=>[{id:'lifecycle-model'}],runApi:async()=>{calls++;return{text:'late'};}}});
  const {id}=service.startAnalysis({providerId:'openai',prompt:'fixture',scope:{}},lifecycleContext()),job=service.jobs.get(id);
  await waitUntil(()=>preparing);service.cancel(id);pending.resolve(lifecycleBuilt());await job.completion;
  assert.equal(calls,0);assert.equal(job.status,'canceled');assert.equal(job.text,'');
});
test('late API callbacks and a final response cannot mutate a canceled job',async t=>{
  const pending=Promise.withResolvers();let send;
  const service=await lifecycleService(t,{contextBuilder:async()=>lifecycleBuilt(),api:{listModels:async()=>[{id:'lifecycle-model'}],runApi:async({onText})=>{send=onText;onText('before');return pending.promise;}}});
  const {id}=service.startAnalysis({providerId:'openai',prompt:'fixture',scope:{}},lifecycleContext()),job=service.jobs.get(id);
  await waitUntil(()=>send);service.cancel(id);send('after');pending.resolve({text:'replacement',usage:{totalTokens:99}});await job.completion;
  assert.equal(job.text,'before');assert.equal(job.usage,null);assert.equal(job.status,'canceled');
});

test('logging out of one authentication mode preserves the other mode and its models',async t=>{
  for(const mode of ['api','cli']){
    const service=new CommonAiService(serviceOptions(fixture(t),{api:{listModels:async()=>[{id:'independent-api'}]},cliModelReader:async()=>({models:[{id:'independent-cli',effortsReported:true,efforts:['default']} ]})}));t.after(()=>service.shutdown());await service.componentsReady;
    await prepareAssignmentProvider(service);await service.modelList({providerId:'openai',mode:'cli'});
    await service.save({providerId:'openai',enabled:true,mode,model:'independent-'+mode,effort:'default'});
    const before=service.config(service.provider('openai'));
    await service.completeSuccessfulLogout(service.provider('openai'),mode==='api'?'cli':'api');
    assert.deepEqual(service.config(service.provider('openai')),before);assert.equal(service.modelRows(service.provider('openai'),mode).length,1);
    assert.equal(service.modelRows(service.provider('openai'),mode==='api'?'cli':'api').length,0);
    const restored=new CommonAiService(serviceOptions(service.root,{components:service.components}));t.after(()=>restored.shutdown());
    assert.equal(restored.config(restored.provider('openai')).enabled,true);
  }
});

test('changing an API credential invalidates its cached models but preserves independent CLI discovery',async t=>{
  const service=new CommonAiService(serviceOptions(fixture(t),{api:{listModels:async()=>[{id:'old-api'}]},cliModelReader:async()=>({models:[{id:'independent-cli',effortsReported:true,efforts:['default']} ]})}));t.after(()=>service.shutdown());await service.componentsReady;
  await prepareAssignmentProvider(service);await service.modelList({providerId:'openai',mode:'cli'});
  await service.save({providerId:'openai',enabled:true,mode:'api',model:'old-api',effort:'default'});
  service.saveKey({providerId:'openai',key:'fixture-replacement-credential'});
  assert.deepEqual(service.modelRows(service.provider('openai'),'api'),[]);assert.equal(service.modelRows(service.provider('openai'),'cli').length,1);
  assert.equal(service.config(service.provider('openai')).enabled,false);
  await assert.rejects(()=>service.save({providerId:'openai',enabled:true,mode:'api',model:'old-api',effort:'default'}),/모델/);
});

test('late model discovery cannot repopulate caches after a credential change',async t=>{
  const pending=Promise.withResolvers();let started=false;
  const service=new CommonAiService(serviceOptions(fixture(t),{api:{listModels:async()=>{started=true;return pending.promise;}}}));t.after(()=>service.shutdown());await service.componentsReady;
  await service.handle('ai-provider-add',{providerId:'openai'});service.saveKey({providerId:'openai',key:'first-fixture-credential'});
  const query=service.modelList({providerId:'openai',mode:'api'});await waitUntil(()=>started);
  service.saveKey({providerId:'openai',key:'second-fixture-credential'});
  service.saveKey({providerId:'openai',key:'first-fixture-credential'});pending.resolve([{id:'first-account-model'}]);
  await assert.rejects(query,/변경|다시/);assert.deepEqual(service.modelRows(service.provider('openai'),'api'),[]);
});

test('a failed connection save rolls back memory and cannot contaminate a later partial edit',async t=>{
  const service=await lifecycleService(t,{api:{listModels:async()=>[{id:'lifecycle-model'},{id:'other-model'}]}}),before=service.config(service.provider('openai'));
  const rename=fs.renameSync;let locked=true;
  t.mock.method(fs,'renameSync',function(from,to){if(to===service.settingsFile&&locked)throw Object.assign(Error('settings locked'),{code:'EBUSY'});return rename.call(this,from,to);});
  await assert.rejects(()=>service.save({providerId:'openai',enabled:true,model:'other-model',mode:'api',effort:'default'}),/locked/);
  assert.deepEqual(service.config(service.provider('openai')),before);locked=false;
  await service.save({providerId:'openai',enabled:false});assert.equal(service.config(service.provider('openai')).model,before.model);
});

test('saving the same key preserves models while a key-backed CLI is invalidated on replacement',async t=>{
  for(const providerId of ['openai','deepseek']){
    const service=new CommonAiService(serviceOptions(fixture(t),{api:{listModels:async()=>[{id:'verified-api'}]},cliModelReader:async()=>({models:[{id:'verified-cli',efforts:['default'],effortsReported:true}]})}));t.after(()=>service.shutdown());await service.componentsReady;
    await prepareAssignmentProvider(service,providerId);await service.modelList({providerId,mode:'cli'});await service.save({providerId,mode:'cli',model:'verified-cli',effort:'default',enabled:true});
    const key=service.getCredentials()[providerId];service.saveKey({providerId,key});assert.equal(service.modelRows(service.provider(providerId),'cli').length,1);
    service.saveKey({providerId,key:'replacement-fixture-'+providerId});
    assert.equal(service.modelRows(service.provider(providerId),'api').length,0);
    assert.equal(service.modelRows(service.provider(providerId),'cli').length,providerId==='deepseek'?0:1);
    assert.equal(service.config(service.provider(providerId)).enabled,providerId!=='deepseek');
  }
});

test('reusing a removed compatible provider ID requires fresh discovery for the new endpoint',async t=>{
  const root=fixture(t),file=path.join(root,'custom.json');
  const service=new CommonAiService(serviceOptions(root,{api:{listModels:async()=>[{id:'old-endpoint-model'}]}}));t.after(()=>service.shutdown());await service.componentsReady;
  const definition={schemaVersion:1,id:'custom-reused',name:'Fixture',protocol:'responses',baseUrl:'https://one.example.test/v1',models:[]};
  fs.writeFileSync(file,JSON.stringify(definition));service.importDataFile(file);service.saveKey({providerId:definition.id,key:'fixture-custom-credential'});
  await service.modelList({providerId:definition.id,mode:'api'});await service.removeProvider(definition.id);
  fs.writeFileSync(file,JSON.stringify({...definition,baseUrl:'https://two.example.test/v1'}));service.importDataFile(file);service.saveKey({providerId:definition.id,key:'fixture-new-custom-credential'});
  service.api.listModels=async()=>{throw Error('new endpoint unavailable');};
  await assert.rejects(()=>service.modelList({providerId:definition.id,mode:'api'}),/unavailable/);
  assert.deepEqual(service.modelRows(service.provider(definition.id),'api'),[]);
  await assert.rejects(()=>service.save({providerId:definition.id,mode:'api',enabled:true,model:'old-endpoint-model',effort:'default'}),/모델/);
});

test("failed result saves never enter memory or a later successful result checkpoint", t => {
  const options = serviceOptions(fixture(t)), service = new CommonAiService(options);
  t.after(() => service.shutdown());
  const result = id => ({ id, providerId: "openai", mode: "api", model: "test", status: "completed", text: id });
  service.remember(result("first"));
  const before = fs.readFileSync(service.resultsFile);
  const rename = fs.renameSync;
  let locked = true;
  t.mock.method(fs, "renameSync", function (from, to) {
    if (to === service.resultsFile && locked) throw Object.assign(Error("result locked"), { code: "EBUSY" });
    return rename.call(this, from, to);
  });
  assert.throws(() => service.remember(result("failed")), /result locked/);
  assert.deepEqual(service.results.map(row => row.id), ["first"]);
  assert.deepEqual(fs.readFileSync(service.resultsFile), before);
  locked = false;
  service.remember(result("third"));
  const restored = new CommonAiService(options);
  t.after(() => restored.shutdown());
  assert.deepEqual(restored.results.map(row => row.id), ["first", "third"]);
});

test("failed result deletion keeps the same result available both before and after restart", t => {
  const options = serviceOptions(fixture(t)), service = new CommonAiService(options);
  t.after(() => service.shutdown());
  service.remember({ id: "keep", providerId: "openai", mode: "api", model: "test", status: "completed", text: "kept result" });
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", function (from, to) {
    if (to === service.resultsFile) throw Object.assign(Error("result locked"), { code: "EBUSY" });
    return rename.call(this, from, to);
  });
  assert.throws(() => service.deleteResult("keep"), /result locked/);
  assert.equal(service.getJob("keep").text, "kept result");
  const restored = new CommonAiService(options);
  t.after(() => restored.shutdown());
  assert.equal(restored.getJob("keep").text, "kept result");
});

test("YouTube cleanup preserves explicitly separate analyses from the same mixed broadcast", async t => {
  const options = serviceOptions(fixture(t)), service = new CommonAiService(options);
  t.after(() => service.shutdown());
  for (const [id, platform, includesYoutube] of [["chzzk", "chzzk", false], ["youtube", "youtube", true], ["other", "chzzk", undefined]]) {
    service.remember({ id, providerId: "openai", mode: "api", model: "test", status: "completed", text: id,
      scope: { sessionId: "mixed", platform }, preview: { scope: { sessionIds: ["mixed"], platform }, includesYoutube } });
  }
  await service.deleteResultsForPlatform("youtube", ["mixed"]);
  assert.deepEqual(service.results.map(row => row.id), ["chzzk"]);
  assert.equal(service.retentionMatches(service.results[0], Date.now(), ["mixed"]), false);
  const restored = new CommonAiService(options);
  t.after(() => restored.shutdown());
  assert.deepEqual(restored.results.map(row => row.id), ["chzzk"]);
});

test("date deletion removes results and jobs only for the broadcast and day that intersect", async t => {
  const options = serviceOptions(fixture(t)), service = new CommonAiService(options);
  const first = "2026-10-01", second = "2026-10-02";
  const result = (id, scope) => ({ id, mode: "api", status: "completed", text: id, preview: { scope } });
  service.results = [
    result("all-of-a", { sessionId: "a" }),
    result("second-of-a", { sessionIds: ["a"], dateFrom: second }),
    result("first-of-b", { sessionIds: ["b"], dateTo: first }),
    result("all-of-c", { sessionId: "c" }),
    result("combined", { sessionIds: ["a", "b"], dateTo: first }),
  ];
  const running = (id, session) => ({
    id, mode: "api", status: "preparing", controller: new AbortController(),
    scopeSessionIds: [session], scope: { dateFrom: second, dateTo: second },
  });
  const a = running("pending-a", "a"), b = running("pending-b", "b");
  service.jobs.set(a.id, a); service.jobs.set(b.id, b);
  await service.deleteResultsForDates([{ id: "a", dates: [first] }, { id: "b", dates: [second] }]);
  assert.deepEqual(new CommonAiService(options).results.map(row => row.id), ["second-of-a", "first-of-b", "all-of-c"]);
  assert.equal(a.controller.signal.aborted, false);
  assert.equal(b.controller.signal.aborted, true);
  assert.deepEqual([...service.jobs.keys()], [a.id]);
  await service.deleteResultsForDates([]);
  assert.equal(service.results.length, 3);
});

function fakeRuntime() {
  return {
    snapshot: () => ({ components: [], byId: {} }),
    detect: async id => ({ id, status: "available" }),
    resolve: async () => null,
    pin: async id => id === "codex" ? "C:\\tools\\codex.exe" : "C:\\tools\\fake.exe",
    release() {},
  };
}

test('date deletion keeps an analysis whose elapsed scope contains only the following day',async t=>{
  const root=fixture(t),options=serviceOptions(root),service=new CommonAiService(options);t.after(()=>service.shutdown());
  const {TimelineStore}=require('./timeline-resources.cjs'),store=new TimelineStore(path.join(root,'timeline-data'),options.storage);store.timeZone='UTC';
  const session={id:require('node:crypto').randomUUID(),startedAt:Date.parse('2026-10-01T00:00:00Z'),endedAt:Date.parse('2026-10-03T00:00:00Z'),markers:[]};
  for(const offset of [1000,86401000])store.append(session,{type:'chat',platform:'chzzk',key:'viewer',text:'original',timestamp:session.startedAt+offset});store.flush(session);
  const built=await buildAiContext({store,sessions:[session],scope:{sessionId:session.id,from:86400},mode:'api',request:'analyze following day'});
  service.remember({id:'following-day',mode:'api',status:'completed',text:'following day only',preview:built.preview});
  await service.deleteResultsForDates([{id:session.id,startedAt:session.startedAt,timeZone:'UTC',dates:['2026-10-01']}]);
  assert.equal(service.results[0]?.id,'following-day');
});

test('date deletion invalidates a quoted original after the calendar timezone changes',async t=>{
  const root=fixture(t),options=serviceOptions(root),service=new CommonAiService(options);t.after(()=>service.shutdown());
  const {TimelineStore}=require('./timeline-resources.cjs'),store=new TimelineStore(path.join(root,'timeline-data'),options.storage);store.timeZone='UTC';
  const session={id:require('node:crypto').randomUUID(),startedAt:Date.parse('2026-10-01T20:00:00Z'),endedAt:Date.parse('2026-10-03T00:00:00Z'),markers:[]};
  store.append(session,{type:'chat',platform:'chzzk',key:'viewer',text:'quoted original',timestamp:Date.parse('2026-10-01T22:00:00Z')});store.flush(session);
  const built=await buildAiContext({store,sessions:[session],scope:{sessionId:session.id,dateFrom:'2026-10-01',dateTo:'2026-10-01'},mode:'api',request:'analyze selected day'});
  service.remember({id:'quoted',mode:'api',status:'completed',text:'quoted original',preview:built.preview});
  await service.deleteResultsForDates([{id:session.id,startedAt:session.startedAt,timeZone:'Asia/Seoul',dates:['2026-10-02']}]);
  assert.equal(service.results.length,0);
});
test('date deletion of a separate Twitch broadcast keeps a Chzzk-only analysis of all broadcasts',async t=>{
  const root=fixture(t),options=serviceOptions(root),service=new CommonAiService(options);t.after(()=>service.shutdown());
  const {TimelineStore}=require('./timeline-resources.cjs'),store=new TimelineStore(path.join(root,'timeline-data'),options.storage);store.timeZone='UTC';
  const sessions=['chzzk','twitch'].map(platform=>({id:require('node:crypto').randomUUID(),startedAt:Date.parse('2026-10-01T00:00:00Z'),endedAt:Date.parse('2026-10-02T00:00:00Z'),markers:[],platform}));
  for(const session of sessions){store.append(session,{type:'chat',platform:session.platform,key:'viewer',text:'source '+session.platform,timestamp:session.startedAt+1000});store.flush(session);}
  const built=await buildAiContext({store,sessions,scope:{platform:'chzzk'},mode:'api',request:'analyze Chzzk'});
  service.remember({id:'chzzk-only',mode:'api',status:'completed',text:'Chzzk-only result',preview:built.preview});
  await service.deleteResultsForDates([{id:sessions[1].id,startedAt:sessions[1].startedAt,timeZone:'UTC',dates:['2026-10-01']}]);
  assert.equal(service.results[0]?.id,'chzzk-only');assert.deepEqual(built.preview.sourceRanges.map(row=>row.sessionId),[sessions[0].id]);
});
test('date cleanup waits for canceled jobs before filtering any late saved result',async t=>{
  const options=serviceOptions(fixture(t)),service=new CommonAiService(options);t.after(()=>service.shutdown());
  const gate=Promise.withResolvers(),id=require('node:crypto').randomUUID(),job={id,mode:'api',status:'running',scope:{sessionId:'recording'},controller:new AbortController(),text:'late quote'};
  job.completion=gate.promise.then(()=>service.remember(job));service.jobs.set(id,job);
  const removing=service.deleteResultsForDates([{id:'recording',dates:['2026-10-01']}]);assert.ok(job.controller.signal.aborted);let completed=false;removing.then(()=>{completed=true;});await new Promise(setImmediate);assert.equal(completed,false);
  gate.resolve();await removing;assert.equal(service.results.length,0);assert.equal(service.jobs.size,0);const restored=new CommonAiService(options);t.after(()=>restored.shutdown());assert.equal(restored.results.length,0);
});
test('date cleanup preserves result IDs for retry when an abandoned prompt directory is locked',async t=>{
  const options=serviceOptions(fixture(t)),service=new CommonAiService(options);t.after(()=>service.shutdown());
  const id=require('node:crypto').randomUUID(),directory=path.join(service.jobsDirectory,id);fs.mkdirSync(directory);fs.writeFileSync(path.join(directory,'prompt.txt'),'original quote');
  service.remember({id,mode:'api',status:'completed',scope:{sessionId:'recording'},text:'original quote'});
  const remove=service.removeJobDirectory.bind(service);let locked=true;service.removeJobDirectory=(...args)=>{if(locked)throw Error('prompt locked');return remove(...args);};
  await assert.rejects(service.deleteResultsForDates([{id:'recording',dates:['2026-10-01']}]),/prompt locked/);assert.equal(service.results[0].id,id);assert.ok(fs.existsSync(directory));
  locked=false;await service.deleteResultsForDates([{id:'recording',dates:['2026-10-01']}]);assert.equal(service.results.length,0);assert.equal(fs.existsSync(directory),false);
});

async function updateFixture(t) {
  const root = fixture(t);
  const components = fakeComponentManager(providerAdapters, "1.0.0");
  const rows = { codex: { id: "codex", status: "installed", source: "managed", version: "1.0.0" } };
  const counts = { catalog: 0, cli: 0, install: 0 };
  const latest = { component: "1.0.0", cli: "1.0.0" };
  let currentTime = 1000;
  components.catalog = async () => {
    counts.catalog++;
    return { components: Object.keys(providerAdapters).map(id => ({ id, version: latest.component })) };
  };
  components.update = async id => { components.snapshot().byId[id].version = latest.component; };
  const runtime = {
    ...fakeRuntime(),
    snapshot: () => ({ components: Object.values(rows), byId: rows }),
    async info() { counts.cli++; return { latestVersion: latest.cli, installedVersion: rows.codex.version }; },
    async install() { counts.install++; rows.codex.version = latest.cli; },
    async remove() { rows.codex.version = null; rows.codex.status = "available"; },
    async rollback() { rows.codex.version = "1.0.0"; rows.codex.status = "installed"; },
  };
  const service = new CommonAiService(serviceOptions(root, { components, runtime, now: () => currentTime }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.handle("ai-provider-add", { providerId: "deepseek" });
  return { service, components, runtime, rows, counts, latest, advance(ms) { currentTime += ms; } };
}

function serviceOptions(root, extra = {}) {
  const components = Object.prototype.hasOwnProperty.call(extra, "components") ? extra.components : fakeComponentManager(providerAdapters);
  if (components && typeof components.update !== "function") components.update = async id => components.snapshot().byId?.[id] || null;
  return { root, storage: testStorage(), runtime: fakeRuntime(), ...extra, components };
}

test('bounded result clipping does not repeatedly measure every growing prefix',async t=>{
  const service=new CommonAiService(serviceOptions(fixture(t)));t.after(()=>service.shutdown());const limit=90*1024,job={};
  const measure=Buffer.byteLength;let measuredUnits=0;const started=performance.now();
  try{Buffer.byteLength=function(value,...args){if(typeof value==='string')measuredUnits+=value.length;return measure.call(this,value,...args);};for(let i=0;i<5;i++)service.setJobText(job,'x'.repeat(limit)+'extra');}
  finally{Buffer.byteLength=measure;}
  console.log('Result clipping baseline: '+JSON.stringify({elapsed:performance.now()-started,measuredUnits,stored:job.text.length}));assert.equal(job.text.length,limit);assert.equal(job.resultTruncated,true);assert.ok(measuredUnits<=limit*30,'bounded text should require linear work, not a prefix scan per character');
});

test('completed compatible API results keep the original provider name after same-ID replacement and restart',async t=>{
  const root=fixture(t),file=path.join(root,'history-provider.json'),options=serviceOptions(root,{contextBuilder:async()=>lifecycleBuilt(),api:{listModels:async()=>[{id:'history-model'}],runApi:async()=>({text:'original result'})}}),service=new CommonAiService(options);t.after(()=>service.shutdown());await service.componentsReady;
  const install=name=>{fs.writeFileSync(file,JSON.stringify({schemaVersion:1,type:'custom-provider',id:'custom-history',name,protocol:'chat',baseUrl:'http://127.0.0.1:40123/v1',models:[]}));service.importDataFile(file);};
  install('API A');await service.saveKey({providerId:'custom-history',key:'not-a-real-key'});await service.modelList({providerId:'custom-history',mode:'api'});await service.save({providerId:'custom-history',mode:'api',enabled:true,model:'history-model',effort:'default'});
  const {id}=service.startAnalysis({providerId:'custom-history',prompt:'summarize',scope:{}},lifecycleContext());await service.jobs.get(id).completion;assert.equal(service.getJob(id).status,'completed');
  const before=fs.readFileSync(service.resultsFile);await service.removeProvider('custom-history');install('API B');assert.deepEqual(fs.readFileSync(service.resultsFile),before);console.log('Provider history baseline: '+JSON.stringify({current:service.provider('custom-history').name,saved:service.getJob(id).providerName}));assert.equal(service.getJob(id).providerName,'API A');assert.equal(service.snapshot().results[0].providerName,'API A');
  const legacy={...service.results[0],id:'legacy-without-name'};delete legacy.providerName;service.saveResults([...service.results,legacy]);
  const restored=new CommonAiService(options);t.after(()=>restored.shutdown());assert.equal(restored.getJob(id).providerName,'API A');assert.equal(restored.getJob(legacy.id).providerName,'custom-history','unknown legacy names must not borrow the replacement name');
});

test("AI notifications skip snapshots without visible observers and coalesce when observed", async t => {
  let observed = false, builds = 0, notifications = 0;
  const service = new CommonAiService(serviceOptions(fixture(t), {
    isObserved: () => observed, notify: () => notifications++,
  }));
  t.after(() => service.shutdown());
  service.snapshot = () => { builds++; return {providers: []}; };
  for (let i = 0; i < 1000; i++) service.emit();
  assert.equal(service.notifyTimer, null);
  assert.equal(builds, 0); assert.equal(notifications, 0);
  observed = true;
  for (let i = 0; i < 1000; i++) service.emit();
  await new Promise(resolve => setTimeout(resolve, 140));
  assert.equal(builds, 1); assert.equal(notifications, 1);
});

function fakeLoginManager() {
  const states = new Map();
  const attempts = new Map();
  const calls = { start: 0, cancel: 0, confirmLogout: 0, openBrowser: 0, shutdown: 0 };
  return {
    calls,
    startOptions: null,
    openOptions: null,
    snapshot(providerId) { return states.get(providerId) || { supported: false, status: "idle", id: null, startedAt: null }; },
    async start(options) {
      calls.start++;
      this.startOptions = options;
      const state = { id: "test-login-id", startedAt: new Date().toISOString(), supported: true, kind: options.descriptor.kind, operation: options.operation || "login", status: "waiting", message: "인증을 기다리는 중입니다.", url: "https://auth.example.test/device", code: "ABCD-EFGH", method: "device", terminalClosed: false };
      states.set(options.providerId, state);
      attempts.set(options.providerId, options);
      return { id: "test-login-id", state };
    },
    async cancel(providerId) {
      calls.cancel++;
      const options = attempts.get(providerId);
      const state = { ...(states.get(providerId) || {}), supported: true, status: "canceled" };
      states.set(providerId, state);
      attempts.delete(providerId);
      await options?.onExit?.({ providerId, id: "test-login-id", status: "canceled" });
      return state;
    },
    async complete(providerId, patch) {
      const options = attempts.get(providerId);
      const state = { ...(states.get(providerId) || {}), ...patch };
      states.set(providerId, state);
      attempts.delete(providerId);
      await options?.onExit?.({ providerId, id: "test-login-id", status: state.status });
      return state;
    },
    async confirmLogout(providerId) {
      calls.confirmLogout++;
      const state = { ...(states.get(providerId) || {}), operation: "logout", status: "succeeded", terminalClosed: true, message: "수동 로그아웃을 확인했습니다." };
      states.set(providerId, state);
      return state;
    },
    async openBrowser(providerId, options) {
      calls.openBrowser++;
      this.openOptions = { providerId, ...options };
      return { opened: true };
    },
    async shutdown() {
      calls.shutdown++;
      for (const providerId of [...attempts.keys()]) await this.cancel(providerId);
    },
  };
}

async function waitUntil(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail("AI job did not finish in time");
}

function selectedBinding(providerId = "openai", mode = "api", model = "assignment-api-model", effort = "high") {
  return { providerId, mode, model, effort };
}

async function prepareAssignmentProvider(service, providerId = "openai") {
  await service.handle("ai-provider-add", { providerId });
  await service.saveKey({ providerId, key: `fixture-assignment-${providerId}-credential` });
  await service.modelList({ providerId, mode: "api" });
}

test("feature assignments require authenticated discovered models while leaving connection defaults unchanged", async t => {
  const root = fixture(t);
  const service = new CommonAiService(serviceOptions(root, {
    api: { async listModels() { return [{ id: "assignment-api-model", efforts: ["low", "high"], effortsReported: true }]; } },
    async cliModelReader() { return { models: [{ id: "assignment-cli-model", efforts: ["low", "high"], effortsReported: true }] }; },
  }));
  t.after(() => service.shutdown());
  await prepareAssignmentProvider(service);
  const beforeConfig = service.config(service.provider("openai"));
  assert.equal(beforeConfig.enabled, false);
  assert.equal(beforeConfig.model, "");
  assert.equal(service.snapshot().resolvedFunctions["chat.custom"].source, "none");
  const grouped = await service.handle("ai-assignment-save", { scope: "group", id: "chat", binding: selectedBinding() });
  assert.equal(grouped.resolvedFunctions["chat.custom"].source, "group");
  assert.equal(grouped.resolvedFunctions["chat.custom"].available, true);
  assert.deepEqual(service.config(service.provider("openai")), beforeConfig);
  await assert.rejects(service.handle("ai-assignment-save", { scope: "function", id: "chat.custom", binding: selectedBinding("openai", "cli", "assignment-cli-model", "low") }), /로그인/);
  await service.modelList({ providerId: "openai", mode: "cli" });
  const specific = await service.handle("ai-assignment-save", { scope: "function", id: "chat.custom", binding: selectedBinding("openai", "cli", "assignment-cli-model", "low") });
  assert.equal(specific.resolvedFunctions["chat.custom"].binding.mode, "cli");
  assert.equal(specific.resolvedFunctions["chat.custom"].binding.effort, "low");
  assert.equal(specific.resolvedFunctions["chat.questions"].binding.mode, "api");
  for (const binding of [selectedBinding("unknown"), selectedBinding("openai", "api", "manually-invented"), selectedBinding("openai", "api", "assignment-api-model", "ultra")])
    await assert.rejects(service.handle("ai-assignment-save", { scope: "default", binding }));
  const inherited = await service.handle("ai-assignment-clear", { scope: "function", id: "chat.custom" });
  assert.equal(inherited.resolvedFunctions["chat.custom"].source, "group");
  assert.equal(inherited.resolvedFunctions["chat.custom"].binding.effort, "high");
  assert.deepEqual(service.config(service.provider("openai")), beforeConfig);
});

test("group-follow toggles and AI off persist without calling a provider", async t => {
  const root = fixture(t);
  let calls = 0;
  const options = serviceOptions(root, { api: {
    async listModels() { return [{ id: "assignment-api-model", efforts: ["low", "high"], effortsReported: true }]; },
    async runApi() { calls++; throw new Error("Disabled functions must not reach API"); },
  } });
  const service = new CommonAiService(options);
  t.after(() => service.shutdown());
  await service.handle("ai-assignment-inherit", { functionId: "chat.custom", followGroup: false });
  await prepareAssignmentProvider(service);
  await service.handle("ai-assignment-save", { scope: "default", binding: selectedBinding() });
  let state = await service.handle("ai-assignment-save", { scope: "group", id: "chat", binding: selectedBinding() });
  assert.equal(state.resolvedFunctions["chat.custom"].binding, null);
  assert.equal(state.resolvedFunctions["chat.custom"].source, "function");
  state = await service.handle("ai-assignment-inherit", { functionId: "chat.custom", followGroup: true });
  assert.equal(state.resolvedFunctions["chat.custom"].binding.providerId, "openai");
  await service.handle("ai-assignment-inherit", { functionId: "chat.custom", followGroup: false });
  state = await service.handle("ai-assignment-save", { scope: "group", id: "chat", binding: null });
  assert.equal(state.resolvedFunctions["chat.custom"].available, true);
  assert.equal(state.resolvedFunctions["chat.questions"].available, false);
  assert.match(state.resolvedFunctions["chat.questions"].reason, /AI 사용 안 함/);
  state = await service.handle("ai-assignment-save", { scope: "function", id: "chat.custom", binding: null });
  assert.equal(state.resolvedFunctions["chat.custom"].binding, null);
  await assert.rejects(service.handle("ai-run", { functionId: "chat.custom", prompt: "Must not run" }), /AI 사용 안 함/);
  await assert.rejects(service.handle("ai-assignment-inherit", { functionId: "chat.custom", followGroup: "false" }), /적용 여부/);
  const loaded = new CommonAiService(options);
  t.after(() => loaded.shutdown());
  await loaded.componentsReady;
  assert.equal(loaded.snapshot().assignments.groups.chat, null);
  assert.equal(loaded.snapshot().assignments.functions["chat.custom"], null);
  assert.equal(loaded.snapshot().resolvedFunctions["chat.questions"].binding, null);
  const allOff = await loaded.handle("ai-assignment-save", { scope: "default", binding: null });
  assert.equal(allOff.assignments.defaultDisabled, true);
  assert.equal(allOff.resolvedFunctions["broadcast.summary"].source, "default");
  assert.match(allOff.resolvedFunctions["broadcast.summary"].reason, /AI 사용 안 함/);
  assert.equal(calls, 0);
});

test("function execution pins its assigned model, mode, effort, scope, and cost instead of client overrides", async t => {
  const root = fixture(t);
  const contexts = [];
  let actualCall;
  let completeApi;
  const response = new Promise(resolve => { completeApi = resolve; });
  const service = new CommonAiService(serviceOptions(root, {
    api: {
      async listModels() { return [{ id: "assignment-api-model", efforts: ["low", "high"], effortsReported: true }]; },
      async runApi(options) { actualCall = options; return response; },
    },
    async contextBuilder(options) {
      contexts.push({ mode: options.mode, scope: options.scope, request: options.request, sessionIds: options.sessions.map(row => row.id) });
      return { prompt: { system: "fixture", user: options.request }, preview: { bytes: 50, totalEvents: 3, sampledEvents: 3, estimatedTokens: 12, scope: { ...options.scope, sessionIds: options.sessions.map(row => row.id) } } };
    },
  }));
  t.after(() => service.shutdown());
  await prepareAssignmentProvider(service);
  await service.handle("ai-assignment-save", { scope: "group", id: "chat", binding: selectedBinding() });
  const context = { timelineStore: {}, sessions: id => [{ id: id || "default-session" }] };
  const maliciousOverrides = { functionId: "chat.questions", providerId: "unknown", mode: "cli", model: "client-supplied-model", effort: "ultra", prompt: "Summarize questions", scope: { sessionId: "selected-session", platform: "youtube", dateFrom: "2026-10-06", dateTo: "2026-10-06" } };
  const preview = await service.handle("ai-preview", maliciousOverrides, context);
  assert.equal(preview.scope.platform, "youtube");
  assert.equal(contexts[0].mode, "api");
  const started = await service.handle("ai-run", maliciousOverrides, context);
  await waitUntil(() => !!actualCall);
  assert.equal(actualCall.provider.id, "openai");
  assert.equal(actualCall.model, "assignment-api-model");
  assert.equal(actualCall.effort, "high");
  assert.equal(actualCall.key, "fixture-assignment-openai-credential");
  assert.deepEqual(contexts[1].sessionIds, ["selected-session"]);
  assert.deepEqual(contexts[1].scope, contexts[0].scope);
  await service.handle("ai-assignment-save", { scope: "function", id: "chat.questions", binding: selectedBinding("openai", "api", "assignment-api-model", "low") });
  completeApi({ text: "Grouped questions", usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18 }, cost: { amount: 0.002, currency: "USD", estimated: true, source: "fixture-price" } });
  await waitUntil(() => service.jobs.get(started.id)?.status === "completed");
  const result = service.getJob(started.id);
  assert.equal(result.functionId, "chat.questions");
  assert.equal(result.assignmentSource, "group");
  assert.equal(result.mode, "api");
  assert.equal(result.effort, "high", "changing settings during an analysis cannot change its historical selection");
  assert.equal(result.cost.amount, 0.002);
  assert.equal(result.usage.totalTokens, 18);
  assert.equal(service.snapshot().resolvedFunctions["chat.questions"].binding.effort, "low");
  await service.shutdown();
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  const persisted = restarted.getJob(started.id);
  assert.equal(persisted.functionId, "chat.questions");
  assert.equal(persisted.assignmentSource, "group");
  assert.equal(persisted.effort, "high");
  assert.equal(persisted.cost.amount, 0.002);
  assert.equal(persisted.preview.scope.sessionId, "selected-session");
  assert.equal(restarted.snapshot().results[0].functionId, "chat.questions");
});

test("saved assignments survive restarts and corrupt rows do not erase valid connection settings", async t => {
  const root = fixture(t);
  const service = new CommonAiService(serviceOptions(root, { api: { async listModels() { return [{ id: "assignment-api-model", efforts: ["low", "high"], effortsReported: true }]; } } }));
  t.after(() => service.shutdown());
  await prepareAssignmentProvider(service);
  await service.handle("ai-assignment-save", { scope: "default", binding: selectedBinding() });
  await service.handle("ai-assignment-save", { scope: "function", id: "broadcast.summary", binding: selectedBinding("openai", "api", "assignment-api-model", "low") });
  const stored = JSON.parse(fs.readFileSync(service.settingsFile, "utf8"));
  stored.assignments.groups = { chat: selectedBinding(), broadcast: { ...selectedBinding(), effort: "invalid" } };
  stored.assignments.functions["chat.custom"] = { ...selectedBinding(), model: "bad\nmodel" };
  stored.assignments.functions.unknown = selectedBinding();
  fs.writeFileSync(service.settingsFile, JSON.stringify(stored));
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  const state = restarted.snapshot();
  assert.equal(state.providers.find(row => row.id === "openai").added, true);
  assert.equal(state.providers.find(row => row.id === "openai").hasKey, true);
  assert.deepEqual(Object.keys(state.assignments.groups), ["chat"]);
  assert.deepEqual(Object.keys(state.assignments.functions), ["broadcast.summary"]);
  assert.equal(state.resolvedFunctions["chat.custom"].source, "group");
  assert.equal(state.resolvedFunctions["broadcast.summary"].source, "function");
  assert.equal(state.resolvedFunctions["broadcast.summary"].binding.effort, "low");
  assert.equal(state.resolvedFunctions["broadcast.summary"].available, true);
});

test("assignment invalidation retains the explicit choice and never falls back to another configured AI", async t => {
  const root = fixture(t);
  const service = new CommonAiService(serviceOptions(root, { api: { async listModels() { return [{ id: "assignment-api-model", efforts: ["low", "high"], effortsReported: true }]; } } }));
  t.after(() => service.shutdown());
  await prepareAssignmentProvider(service);
  await prepareAssignmentProvider(service, "xai");
  await service.handle("ai-assignment-save", { scope: "default", binding: selectedBinding() });
  await service.handle("ai-assignment-save", { scope: "function", id: "chat.custom", binding: selectedBinding("xai") });
  await service.removeKey("xai");
  let resolved = service.snapshot().resolvedFunctions["chat.custom"];
  assert.equal(resolved.binding.providerId, "xai");
  assert.equal(resolved.source, "function");
  assert.equal(resolved.available, false);
  assert.match(resolved.reason, /API 키/);
  await assert.rejects(service.handle("ai-run", { functionId: "chat.custom", prompt: "Do not silently change providers" }, { sessions: () => [{ id: "s1" }] }), /API 키/);
  await service.saveKey({ providerId: "xai", key: "new-fixture-key" });
  await service.modelList({providerId:"xai",mode:"api"});
  await service.modelList({providerId:"xai",mode:"api"});
  const cache = service.settings.modelCache.xai.api;
  cache.componentVersion = "outdated-component";
  assert.equal(service.snapshot().resolvedFunctions["chat.custom"].available, false);
  cache.componentVersion = "test-verified";
  cache.source = "cli";
  assert.equal(service.snapshot().resolvedFunctions["chat.custom"].available, false);
  cache.source = "api";
  await service.removeProvider("xai");
  resolved = service.snapshot().resolvedFunctions["chat.custom"];
  assert.equal(resolved.binding.providerId, "xai");
  assert.equal(resolved.available, false);
  assert.equal(service.snapshot().resolvedFunctions["chat.questions"].available, true);
  const customFile = path.join(root, "assignment-custom.json");
  fs.writeFileSync(customFile, JSON.stringify({ schemaVersion: 1, id: "custom-assignment", name: "Fixture API", protocol: "responses", baseUrl: "https://example.test/v1", models: [] }));
  service.importProviderFile(customFile);
  await service.saveKey({ providerId: "custom-assignment", key: "fixture-custom-key" });
  await service.modelList({ providerId: "custom-assignment", mode: "api" });
  await service.handle("ai-assignment-save", { scope: "function", id: "chat.questions", binding: selectedBinding("custom-assignment") });
  await service.removeProvider("custom-assignment");
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().resolvedFunctions["chat.custom"].source, "function");
  assert.equal(restarted.snapshot().resolvedFunctions["chat.custom"].available, false);
  assert.equal(restarted.snapshot().resolvedFunctions["chat.questions"].binding.providerId, "custom-assignment");
  assert.equal(restarted.snapshot().resolvedFunctions["chat.questions"].available, false, "removed custom connections cannot silently inherit the default on restart");
  assert.match(restarted.snapshot().resolvedFunctions["chat.questions"].reason, /제거/);
  await assert.rejects(restarted.handle("ai-preview", { functionId: "chat.custom", prompt: "invalid provider" }), /추가/);
});

test("legacy migration selects the first usable saved model once and respects an explicitly cleared default", async t => {
  const root = fixture(t);
  const service = new CommonAiService(serviceOptions(root, { api: { async listModels() { return [{ id: "assignment-api-model", efforts: ["low", "high"], effortsReported: true }]; } } }));
  t.after(() => service.shutdown());
  for (const providerId of ["openai", "xai"]) {
    await prepareAssignmentProvider(service, providerId);
    await service.save({ providerId, mode: "api", model: "assignment-api-model", effort: "high", enabled: true });
  }
  const legacy = JSON.parse(fs.readFileSync(service.settingsFile, "utf8"));
  delete legacy.assignments;
  legacy.providers.openai.model = "no-longer-available";
  fs.writeFileSync(service.settingsFile, JSON.stringify(legacy));
  const migrated = new CommonAiService(serviceOptions(root));
  t.after(() => migrated.shutdown());
  assert.equal(migrated.snapshot().assignments.default.providerId, "xai");
  assert.equal(migrated.snapshot().resolvedFunctions["chat.custom"].source, "default");
  await migrated.handle("ai-assignment-clear", { scope: "default" });
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().assignments.default, null);
  await assert.rejects(restarted.handle("ai-run", { functionId: "chat.custom", prompt: "requires explicit selection" }), /지정/);
});

test("legacy assignment migration waits for the installed component version to be detected", async t => {
  const root = fixture(t);
  const initial = new CommonAiService(serviceOptions(root, { api: { async listModels() { return [{ id: "assignment-api-model", efforts: ["high"], effortsReported: true }]; } } }));
  t.after(() => initial.shutdown());
  await prepareAssignmentProvider(initial);
  await initial.save({ providerId: "openai", mode: "api", model: "assignment-api-model", effort: "high", enabled: true });
  const legacy = JSON.parse(fs.readFileSync(initial.settingsFile, "utf8"));
  delete legacy.assignments;
  fs.writeFileSync(initial.settingsFile, JSON.stringify(legacy));
  const components = fakeComponentManager(providerAdapters);
  const installedRows = components.snapshot();
  const detected = new Set();
  components.snapshot = () => ({ byId: Object.fromEntries(Object.entries(installedRows.byId).map(([id, row]) => [id, detected.has(id) ? row : { id, status: "not-detected" }])), components: [] });
  components.detect = async id => { detected.add(id); return installedRows.byId[id]; };
  const migrated = new CommonAiService(serviceOptions(root, { components }));
  t.after(() => migrated.shutdown());
  await migrated.componentsReady;
  assert.equal(migrated.snapshot().assignments.default.providerId, "openai");
  assert.equal(migrated.snapshot().resolvedFunctions["chat.custom"].available, true);
  assert.equal(JSON.parse(fs.readFileSync(migrated.settingsFile, "utf8")).assignments.default.providerId, "openai");
});

test("API key stays encrypted and is redacted from saved settings, IPC, and persisted result text", async t => {
  const root = fixture(t);
  const storage = testStorage();
  const secret = "super-secret-ai-key-123";
  let runConfig;
  const service = new CommonAiService({
    ...serviceOptions(root, { storage }),
    contextBuilder: async ({ request }) => ({
      prompt: { system: "system", user: request },
      preview: { totalEvents: 1, sampledEvents: 1, bytes: 40, estimatedTokens: 11, truncated: false, scope: { sessionId: null, sessionIds: ["s1"], dateFrom: null, dateTo: null } },
    }),
    api: {
      async listModels() { return [{ id: "verified-from-api", efforts: ["low", "high"] }]; },
      async runApi({ key, model, effort, onText }) {
        assert.equal(key, secret);
        runConfig = { model, effort };
        onText("The key is ");
        onText(secret);
        return {
          text: `The key is ${secret}`,
          usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
          cost: { amount: 0.0001, currency: "USD", estimated: true, source: `https://example.com/${secret}` },
        };
      },
    },
  });

  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.saveKey({ providerId: "openai", key: secret });
  const queried = await service.modelList({ providerId: "openai", mode: "api" });
  assert.deepEqual(queried.models.map(row => row.id), ["verified-from-api"]);
  await service.save({ providerId: "openai", enabled: true, mode: "api", model: "verified-from-api", effort: "default" });
  const settingsText = fs.readFileSync(path.join(root, "ai", "settings.json"), "utf8");
  assert.equal(settingsText.includes(secret), false);
  assert.equal(fs.readFileSync(path.join(root, "ai", "credentials.enc"), "utf8").includes(secret), false);
  assert.equal(JSON.stringify(service.snapshot()).includes(secret), false);

  const { id } = await service.handle("ai-run", {
    providerId: "openai", mode: "cli", model: "unverified-override", effort: "high",
    prompt: `Analyze this key: ${secret}`, scope: {},
  }, { sessions: () => [{ id: "s1" }], timelineStore: {} });
  await waitUntil(() => !["preparing", "running"].includes(service.jobs.get(id)?.status));
  const job = service.getJob(id);
  assert.equal(job.status, "completed");
  assert.deepEqual(runConfig, { model: "verified-from-api", effort: "default" });
  assert.equal(job.text.includes(secret), false);
  assert.equal(job.cost.source.includes(secret), false);
  assert.equal(JSON.stringify(service.snapshot()).includes(secret), false);
  const persisted = storage.decryptString(fs.readFileSync(path.join(root, "ai", "results.enc")));
  assert.equal(persisted.includes(secret), false, persisted);
  service.shutdown();
});

test("CLI environment separates cached sign-in from DeepSeek's explicit API key", t => {
  const root = fixture(t);
  const service = new CommonAiService(serviceOptions(root));
  const envKeys = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY"];
  const old = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  t.after(() => { for (const key of envKeys) old[key] === undefined ? delete process.env[key] : process.env[key] = old[key]; });
  process.env.OPENAI_API_KEY = "inherited-openai-secret";
  process.env.ANTHROPIC_API_KEY = "inherited-claude-secret";
  assert.equal(service.envFor({ id: "openai" }, "saved-openai-key").OPENAI_API_KEY, undefined);
  assert.equal(service.envFor({ id: "openai" }, "saved-openai-key").ANTHROPIC_API_KEY, undefined);
  assert.equal(service.envFor({ id: "openai" }, "saved-openai-key").CODEX_HOME, path.join(root, "ai", "profiles", "openai"));
  assert.equal(service.envFor({ id: "deepseek" }, "saved-deepseek-key").CODEX_HOME, path.join(root, "ai", "profiles", "deepseek"));
  assert.equal(service.envFor({ id: "deepseek" }, "saved-deepseek-key").DEEPSEEK_API_KEY, "saved-deepseek-key");

  const jobDir = path.join(root, "job");
  fs.mkdirSync(jobDir);
  const openaiPlan = providerAdapters.openai.cli.analysisPlan({ model: "gpt-6-luna", effort: "high", prompt: "prompt", jobDirectory: jobDir, verifiedModels: [] });
  assert.equal(openaiPlan.promptMode, "stdin");
  assert.equal(openaiPlan.args.join(" ").includes("saved-openai-key"), false);
  const deepseekPlan = providerAdapters.deepseek.cli.analysisPlan({ model: "deepseek-v4-pro", effort: "high", prompt: "prompt", jobDirectory: jobDir, verifiedModels: [{ id: "deepseek-v4-pro", efforts: ["low", "high", "max"] }] });
  assert.ok(deepseekPlan.args.length > 0);
  assert.equal(deepseekPlan.args.join(" ").includes("saved-deepseek-key"), false);
  service.shutdown();
});

test("CLI model choices come from the pinned executable and DeepSeek CLI effort options are verified", async t => {
  const root = fixture(t);
  const secret = "deepseek-model-query-secret";
  const service = new CommonAiService({
    ...serviceOptions(root),
    runtime: { ...fakeRuntime(), async pin() { return "C:\\tools\\codex.exe"; }, release() {} },
    api: { async listModels() { return [{ id: "deepseek-flash" }, { id: "deepseek-v4-pro" }, { id: "deepseek-future-model" }]; } },
    async cliModelReader(options) {
      assert.equal(options.cliId, "codex");
      assert.equal(options.providerId, "deepseek");
      assert.equal(options.env.CODEX_HOME, path.join(root, "ai", "profiles", "deepseek"));
      assert.equal(options.env.DEEPSEEK_API_KEY, secret);
      assert.equal(options.configArgs.join(" ").includes(secret), false);
      assert.ok(options.configArgs.some(value => value.includes("model_catalog_json=")));
      const document = JSON.parse(fs.readFileSync(path.join(options.cwd, "deepseek-models.json"), "utf8"));
      assert.deepEqual(document.models.map(row => row.slug), ["deepseek-flash", "deepseek-v4-pro", "deepseek-future-model"]);
      assert.deepEqual(document.models.map(row => row.supported_reasoning_levels.map(effort => effort.effort)), [["low", "high", "max"], ["low", "high", "max"], []]);
      return { models: [{ id: "deepseek-flash", efforts: ["low", "high", "max"], effortsReported: true }], currentModelId: "deepseek-flash" };
    },
  });
  t.after(() => service.shutdown());
  await service.handle("ai-provider-add", { providerId: "deepseek" });
  await service.saveKey({ providerId: "deepseek", key: secret });
  const result = await service.modelList({ providerId: "deepseek", mode: "cli" });
  assert.equal(result.source, "cli");
  assert.equal(service.snapshot().providers.find(row => row.id === "deepseek").hasCliSession, true);
  assert.deepEqual(result.models.map(row => row.id), ["deepseek-flash"]);
  assert.deepEqual(result.models[0].efforts, ["default", "low", "high", "max"]);
  assert.throws(() => service.modelOptions({ providerId: "deepseek", mode: "cli", model: "manually-entered" }), /조회하세요/);
  await service.save({ providerId: "deepseek", mode: "cli", model: "deepseek-flash", effort: "high", enabled: true });
  assert.equal(service.snapshot().providers.find(row => row.id === "deepseek").models[0].id, "deepseek-flash");
});

test("CLI session evidence comes from a successful live CLI query and stays separate from API keys", async t => {
  const root = fixture(t);
  let failQuery = true;
  const service = new CommonAiService(serviceOptions(root, {
    async cliModelReader() {
      if (failQuery) throw new Error("fixture login required");
      return { models: [{ id: "gpt-6-luna", efforts: ["high"], effortsReported: true }] };
    },
  }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.saveKey({ providerId: "openai", key: "unrelated-api-key" });
  await service.save({ providerId: "openai", mode: "api", model: "", enabled: false });
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, false);
  await assert.rejects(() => service.modelList({ providerId: "openai", mode: "cli" }), /login required/);
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, false);

  failQuery = false;
  await service.modelList({ providerId: "openai", mode: "cli" });
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, true);
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().providers.find(row => row.id === "openai").hasCliSession, true, "CLI evidence survives while the API tab remains selected");
});

test("imported compatible API reuses its protocol module for live model listing and saves the selected model", async t => {
  const root = fixture(t);
  const importFile = path.join(root, "local-api.json");
  fs.writeFileSync(importFile, JSON.stringify({
    schemaVersion: 1, type: "custom-provider", id: "custom-local", name: "Local API",
    protocol: "chat", baseUrl: "http://127.0.0.1:40123/v1", models: [],
  }));
  const calls = [];
  const service = new CommonAiService({
    ...serviceOptions(root),
    api: {
      async listModels({ provider, adapter, key }) {
        calls.push({ provider, adapterId: adapter.provider.id, key });
        return [{ id: "live-local-model" }];
      },
    },
  });
  t.after(() => service.shutdown());

  service.importDataFile(importFile);
  await service.saveKey({ providerId: "custom-local", key: "local-api-secret" });
  const listed = await service.modelList({ providerId: "custom-local", mode: "api" });
  assert.deepEqual(listed.models.map(row => row.id), ["live-local-model"]);
  assert.equal(calls[0].provider.custom, true);
  assert.equal(calls[0].provider.protocol, "chat");
  assert.equal(calls[0].adapterId, "deepseek");
  assert.equal(calls[0].key, "local-api-secret");
  const state = service.snapshot().providers.find(row => row.id === "custom-local");
  assert.equal(state.name, "Local API");
  assert.equal(state.added, true);
  assert.equal(state.models[0].id, "live-local-model");
  assert.equal(state.component.version, "test-verified");

  await service.save({ providerId: "custom-local", enabled: true, mode: "api", model: "live-local-model", effort: "default" });
  assert.equal(service.snapshot().providers.find(row => row.id === "custom-local").enabled, true);
  assert.equal(JSON.stringify(service.snapshot()).includes("local-api-secret"), false);
});

test("built-ins start unadded, and add/remove preserves saved credentials without invoking CLI or module operations", async t => {
  const root = fixture(t);
  let runtimeOperations = 0;
  const runtime = {
    ...fakeRuntime(),
    async detect() { runtimeOperations++; return { status: "available" }; },
    async pin() { runtimeOperations++; return "C:\\tools\\codex.exe"; },
    async install() { runtimeOperations++; },
    async remove() { runtimeOperations++; },
  };
  const service = new CommonAiService(serviceOptions(root, { runtime, components: null }));
  t.after(() => service.shutdown());
  assert.equal(service.snapshot().providers.filter(row => row.added).length, 0);

  const warmRoot = fixture(t);
  const warmCache = new CommonAiService(serviceOptions(warmRoot));
  t.after(() => warmCache.shutdown());
  await warmCache.componentsReady;
  assert.equal(warmCache.snapshot().providers.filter(row => row.added).length, 0, "a fresh profile stays empty even if adapter files are cached");

  await service.handle("ai-provider-add", { providerId: "openai" });
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").added, true);
  assert.equal(runtimeOperations, 0, "adding a connection must not inspect or launch its native CLI");
  await service.saveKey({ providerId: "openai", key: "retained-provider-key" });

  const componentOperations = { detect: 0, pin: 0, install: 0, remove: 0 };
  const componentRow = { id: "openai", status: "ready", version: "test-verified", source: "test-fixture", progress: 1 };
  const components = {
    snapshot: () => ({ components: [componentRow], byId: { openai: componentRow } }),
    load: id => id === "openai" ? providerAdapters.openai : null,
    async detect(id) { componentOperations.detect++; return id === "openai" ? componentRow : { id, status: "not-installed" }; },
    async pin(id) { componentOperations.pin++; return { version: "test-verified", adapter: providerAdapters[id] }; },
    async install() { componentOperations.install++; },
    async remove() { componentOperations.remove++; },
    release() {},
  };
  service.components = components;
  service.adapterCache.set("openai", providerAdapters.openai);
  service.settings.modelCache.openai = {
    api: {
      models: [{ id: "gpt-6-luna", efforts: ["default", "low"], effortsReported: true }],
      source: "api", queriedAt: new Date().toISOString(), componentVersion: "test-verified",
    },
  };
  await service.save({ providerId: "openai", enabled: true, mode: "api", model: "gpt-6-luna", effort: "default" });
  componentOperations.detect = componentOperations.pin = componentOperations.install = componentOperations.remove = 0;
  runtimeOperations = 0;

  const removed = await service.handle("ai-provider-remove", { providerId: "openai" });
  const row = removed.providers.find(provider => provider.id === "openai");
  assert.equal(row.added, false);
  assert.equal(row.enabled, false);
  assert.equal(row.model, "gpt-6-luna");
  assert.equal(row.hasKey, true);
  assert.deepEqual(componentOperations, { detect: 0, pin: 0, install: 0, remove: 0 });
  assert.equal(runtimeOperations, 0);

  const restarted = new CommonAiService(serviceOptions(root, { runtime, components }));
  t.after(() => restarted.shutdown());
  await restarted.componentsReady;
  let persisted = restarted.snapshot().providers.find(provider => provider.id === "openai");
  assert.equal(persisted.added, false, "explicit removal stays removed even when credentials and adapter remain installed");
  assert.equal(persisted.enabled, false);
  assert.equal(persisted.hasKey, true);

  componentOperations.detect = componentOperations.pin = componentOperations.install = componentOperations.remove = 0;
  runtimeOperations = 0;
  await restarted.handle("ai-provider-add", { providerId: "openai" });
  persisted = restarted.snapshot().providers.find(provider => provider.id === "openai");
  assert.equal(persisted.added, true);
  assert.equal(persisted.hasKey, true);
  assert.deepEqual(componentOperations, { detect: 0, pin: 0, install: 0, remove: 0 });
  assert.equal(runtimeOperations, 0);
});

test("legacy settings infer added state from configured connections and installed provider modules", async t => {
  const root = fixture(t);
  const initial = new CommonAiService(serviceOptions(root, { components: null }));
  await initial.handle("ai-provider-add", { providerId: "openai" });
  await initial.saveKey({ providerId: "openai", key: "legacy-openai-key" });
  initial.settings.providers.openai = { ...initial.config(initial.provider("openai")), enabled: true, model: "old-selected-model" };
  initial.saveSettings();
  initial.shutdown();

  const settingsFile = path.join(root, "ai", "settings.json");
  const legacy = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  delete legacy.providers.openai.added;
  delete legacy.cliProfileSchemaVersion;
  fs.writeFileSync(settingsFile, JSON.stringify(legacy));
  const migrated = new CommonAiService(serviceOptions(root, { components: null }));
  t.after(() => migrated.shutdown());
  const restored = migrated.snapshot().providers.find(provider => provider.id === "openai");
  assert.equal(restored.added, true);
  assert.equal(restored.enabled, false);
  assert.equal(restored.model, "");
  assert.equal(restored.hasKey, true);
  assert.equal(restored.hasCliSession, false, "shared PC authentication is not imported into the app-owned profile");

  const moduleRoot = fixture(t);
  const moduleAi = path.join(moduleRoot, "ai");
  fs.mkdirSync(moduleAi, { recursive: true });
  fs.writeFileSync(path.join(moduleAi, "settings.json"), JSON.stringify({
    schemaVersion: 1,
    providers: { openai: { enabled: false, mode: "api", model: "", effort: "default" } },
  }));
  const installedRow = { id: "openai", status: "ready", version: "test-verified" };
  const components = {
    snapshot: () => ({ components: [installedRow], byId: { openai: installedRow } }),
    load: id => id === "openai" ? providerAdapters.openai : null,
    async detect(id) { return id === "openai" ? installedRow : { id, status: "not-installed" }; },
    async pin(id) { return { version: "test-verified", adapter: providerAdapters[id] }; },
    release() {},
  };
  const fromModule = new CommonAiService(serviceOptions(moduleRoot, { components }));
  t.after(() => fromModule.shutdown());
  assert.equal(fromModule.snapshot().providers.find(provider => provider.id === "openai").added, true);
  assert.equal(fromModule.snapshot().providers.find(provider => provider.id === "openai").hasCliSession, false, "cached modules and an API tab are not CLI authentication");
  assert.equal(fromModule.snapshot().providers.find(provider => provider.id === "deepseek").added, false);
});

test("app-profile migration clears shared CLI evidence once while preserving API configuration and cache", async t => {
  const root = fixture(t);
  const initial = new CommonAiService(serviceOptions(root));
  t.after(() => initial.shutdown());
  await initial.componentsReady;
  await initial.handle("ai-provider-add", { providerId: "openai" });
  await initial.saveKey({ providerId: "openai", key: "fixture-api-key-must-remain" });
  initial.settings.providers.openai = { added: true, enabled: true, mode: "api", model: "api-model", effort: "default" };
  initial.settings.cliSessions.openai = true;
  initial.settings.modelCache.openai = {
    api: { source: "api", queriedAt: new Date().toISOString(), componentVersion: "test-verified", models: [{ id: "api-model", efforts: [] }] },
    cli: { source: "cli", queriedAt: new Date().toISOString(), componentVersion: "test-verified", models: [{ id: "old-cli-model", efforts: [], effortsReported: true }] },
  };
  initial.saveSettings();
  const stored = JSON.parse(fs.readFileSync(initial.settingsFile, "utf8"));
  delete stored.cliProfileSchemaVersion;
  fs.writeFileSync(initial.settingsFile, JSON.stringify(stored));

  const migrated = new CommonAiService(serviceOptions(root));
  t.after(() => migrated.shutdown());
  assert.equal(migrated.config(migrated.provider("openai")).enabled, true);
  assert.equal(migrated.config(migrated.provider("openai")).model, "api-model");
  assert.equal(migrated.getCredentials().openai, "fixture-api-key-must-remain");
  assert.equal(migrated.settings.modelCache.openai.api.models[0].id, "api-model");
  assert.equal(migrated.settings.modelCache.openai.cli, undefined);
  assert.equal(migrated.snapshot().providers.find(row => row.id === "openai").hasCliSession, false);
  migrated.settings.cliSessions.openai = true;
  migrated.saveSettings();
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().providers.find(row => row.id === "openai").hasCliSession, true, "new isolated authentication is not reset on later restarts");
});

test("missing or unsupported CLI profile metadata blocks model discovery and all authentication child processes", async t => {
  for (const profile of [undefined, { supported: false, reason: "fixture isolation unavailable", docs: "https://example.test/profile-limits" }]) {
    const root = fixture(t);
    const adapter = { ...providerAdapters.openai, cli: { ...providerAdapters.openai.cli, profile } };
    const components = fakeComponentManager(providerAdapters);
    components.load = id => id === "openai" ? adapter : providerAdapters[id];
    components.pin = async () => ({ adapter, version: "test-verified" });
    const loginManager = fakeLoginManager();
    let modelQueries = 0;
    const service = new CommonAiService(serviceOptions(root, {
      components, loginManager,
      async cliModelReader() { modelQueries++; return { models: [{ id: "fixture-model", efforts: [] }] }; },
    }));
    t.after(() => service.shutdown());
    await service.componentsReady;
    await service.handle("ai-provider-add", { providerId: "openai" });
    assert.equal(service.snapshot().providers.find(row => row.id === "openai").cliProfile.supported, false);
    await assert.rejects(() => service.modelList({ providerId: "openai", mode: "cli" }), profile ? /isolation unavailable/ : /모듈을 업데이트/);
    assert.equal(modelQueries, 0);
    await service.handle("ai-login", { providerId: "openai", mode: "cli" });
    await waitUntil(() => service.loginState(service.provider("openai")).status === "failed");
    assert.equal(loginManager.calls.start, 0);
    await service.handle("ai-logout", { providerId: "openai", mode: "cli" });
    await waitUntil(() => service.loginState(service.provider("openai")).status === "failed");
    assert.equal(loginManager.calls.start, 0);
  }
});

test("external CLI authentication, model discovery, quota and analysis all receive the same app-owned profile", async t => {
  const root = fixture(t);
  const executable = path.join(root, "external-cli.exe");
  fs.writeFileSync(executable, "synthetic external executable; never launched");
  const captured = [];
  const loginManager = fakeLoginManager();
  const start = loginManager.start.bind(loginManager);
  loginManager.start = async options => { captured.push({ kind: options.operation, env: options.env }); return start(options); };
  const runtime = { ...fakeRuntime(), async pin() { return executable; } };
  const service = new CommonAiService(serviceOptions(root, {
    runtime, loginManager,
    async cliModelReader(options) {
      captured.push({ kind: "model", env: options.env });
      return { models: [{ id: "fixture-model", efforts: [], effortsReported: true }] };
    },
    async contextBuilder() { return { preview: { bytes: 8 }, prompt: { system: "fixture", user: "fixture" } }; },
    spawnImpl(file, args, options) {
      assert.equal(file, executable);
      const quota = args[0] === "app-server";
      captured.push({ kind: quota ? "quota" : "analysis", env: options.env });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => true;
      child.stdin = {
        on() { return this; },
        write(line) {
          const request = JSON.parse(line);
          if (request.id) {
            const result = request.id === 1 ? {} : { rateLimits: { primary: { usedPercent: 7, windowDurationMins: 300 } } };
            setImmediate(() => child.stdout.emit("data", Buffer.from(`${JSON.stringify({ id: request.id, result })}\n`)));
          }
          return true;
        },
        end() {
          if (!quota) setImmediate(() => {
            child.stdout.emit("data", Buffer.from(`${JSON.stringify({ type: "item.completed", item: { type: "agentMessage", text: "fixture response" } })}\n`));
            child.emit("close", 0);
          });
        },
      };
      return child;
    },
  }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.handle("ai-login", { providerId: "openai", mode: "cli" });
  await waitUntil(() => loginManager.calls.start === 1);
  await loginManager.complete("openai", { status: "succeeded" });
  await service.modelList({ providerId: "openai", mode: "cli" });
  await service.save({ providerId: "openai", mode: "cli", enabled: true, model: "fixture-model", effort: "default" });
  const analysis = service.startAnalysis({ providerId: "openai", prompt: "fixture request", scope: {} }, { sessions: () => [{ id: "fixture-session" }] });
  await waitUntil(() => ["completed", "failed"].includes(service.getJob(analysis.id).status));
  assert.equal(service.getJob(analysis.id).status, "completed", service.getJob(analysis.id).error);
  await service.handle("ai-logout", { providerId: "openai", mode: "cli" });
  await waitUntil(() => loginManager.calls.start === 2);
  await loginManager.complete("openai", { status: "succeeded" });
  assert.deepEqual(new Set(captured.map(row => row.kind)), new Set(["login", "model", "quota", "analysis", "logout"]));
  for (const row of captured) assert.equal(row.env.CODEX_HOME, path.join(root, "ai", "profiles", "openai"), row.kind);
  assert.equal(fs.existsSync(executable), true, "an externally installed binary is not modified by profile isolation");
});

test("Google PC login sharing is opt-in, preserves API configuration and clears CLI state when disabled", async t => {
  const root = fixture(t);
  const executable = path.join(root, "fixture-google.exe");
  fs.writeFileSync(executable, "synthetic CLI; never launched");
  const google = {
    ...providerAdapters.google,
    provider: { ...providerAdapters.google.provider, cliApiKeyEnv: "GOOGLE_API_KEY" },
    cli: {
      ...providerAdapters.google.cli,
      profile: { supported: false, reason: "fixture Google uses the PC credential store", docs: "https://example.test/google-shared-profile" },
      analysisPlan: () => ({ args: ["fixture-analysis"], promptMode: "stdin", files: [] }),
      parseEvent: ({ event }) => ({ text: event.text }),
    },
  };
  const components = fakeComponentManager(providerAdapters);
  components.load = id => id === "google" ? google : providerAdapters[id];
  components.pin = async id => ({ adapter: id === "google" ? google : providerAdapters[id], version: "test-verified" });
  const loginManager = fakeLoginManager();
  const envKey = "GOOGLE_API_KEY";
  const originalKey = process.env[envKey];
  process.env[envKey] = "fixture-inherited-google-key";
  t.after(() => { originalKey === undefined ? delete process.env[envKey] : process.env[envKey] = originalKey; });
  let modelQueries = 0, analysisCalls = 0;
  const service = new CommonAiService(serviceOptions(root, {
    components, loginManager,
    runtime: { ...fakeRuntime(), async pin() { return executable; } },
    async cliModelReader({ env }) {
      modelQueries++;
      assert.equal(env.USERPROFILE, process.env.USERPROFILE);
      assert.equal(env.GOOGLE_API_KEY, undefined);
      assert.equal(env.GEMINI_API_KEY, undefined);
      assert.equal(env.CODEX_HOME, undefined);
      return { models: [{ id: "fixture-google-model", efforts: [], effortsReported: true }] };
    },
    async contextBuilder() { return { preview: { bytes: 8 }, prompt: { system: "fixture", user: "fixture" } }; },
    spawnImpl(file, args, { env }) {
      assert.equal(file, executable);
      assert.equal(env.USERPROFILE, process.env.USERPROFILE);
      assert.equal(env.GOOGLE_API_KEY, undefined);
      analysisCalls++;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => true;
      child.stdin = { end() { setImmediate(() => { child.stdout.emit("data", Buffer.from('{"text":"fixture analysis"}\n')); child.emit("close", 0); }); } };
      return child;
    },
  }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "google" });
  await service.saveKey({ providerId: "google", key: "fixture-api-key-to-keep" });
  service.settings.providers.google = { added: true, enabled: true, mode: "api", model: "fixture-api-model", effort: "default", shareCliLogin: false };
  const cachedApi = { source: "api", queriedAt: new Date().toISOString(), componentVersion: "test-verified", models: [{ id: "fixture-api-model", efforts: [] }] };
  service.settings.modelCache.google = { api: cachedApi };
  service.saveSettings();

  assert.equal(service.snapshot().providers.find(row => row.id === "google").shareCliLogin, false);
  await assert.rejects(() => service.modelList({ providerId: "google", mode: "cli" }), /PC credential store/);
  await service.handle("ai-login", { providerId: "google", mode: "cli" });
  await waitUntil(() => service.loginState(service.provider("google")).status === "failed");
  assert.equal(modelQueries, 0);
  assert.equal(loginManager.calls.start, 0);
  await service.handle("ai-provider-add", { providerId: "openai" });
  await assert.rejects(() => service.handle("ai-cli-sharing", { providerId: "openai", enabled: true }), /Google CLI/);
  await assert.rejects(() => service.handle("ai-cli-sharing", { providerId: "google", enabled: "true" }), /Google CLI/);
  const sharedState = await service.handle("ai-cli-sharing", { providerId: "google", enabled: true });
  const sharedRow = sharedState.providers.find(row => row.id === "google");
  assert.equal(sharedRow.shareCliLogin, true);
  assert.equal(sharedRow.cliProfile.supported, false);
  assert.equal(sharedRow.cliProfile.shared, true);
  assert.equal(sharedRow.hasCliSession, false);
  assert.equal(sharedRow.enabled, true, "the API connection stays enabled");
  assert.equal(sharedRow.model, "fixture-api-model");
  assert.deepEqual(service.settings.modelCache.google.api, cachedApi);
  const sharedRestart = new CommonAiService(serviceOptions(root, { components }));
  t.after(() => sharedRestart.shutdown());
  const savedShared = sharedRestart.snapshot().providers.find(row => row.id === "google");
  assert.equal(savedShared.shareCliLogin, true);
  assert.equal(savedShared.cliProfile.shared, true);
  assert.equal(savedShared.cliProfile.supported, false);

  await service.handle("ai-login", { providerId: "google", mode: "cli" });
  await waitUntil(() => loginManager.calls.start === 1);
  assert.equal(loginManager.startOptions.env.USERPROFILE, process.env.USERPROFILE);
  assert.equal(loginManager.startOptions.env.GOOGLE_API_KEY, undefined);
  await assert.rejects(() => service.handle("ai-cli-sharing", { providerId: "google", enabled: false }), /로그인 또는 로그아웃/);
  await loginManager.complete("google", { status: "succeeded" });
  await service.modelList({ providerId: "google", mode: "cli" });
  await service.save({ providerId: "google", enabled: true, mode: "cli", model: "fixture-google-model", effort: "default" });
  const analysis = service.startAnalysis({ providerId: "google", prompt: "fixture request", scope: {} }, { sessions: () => [{ id: "fixture-session" }] });
  await waitUntil(() => ["completed", "failed"].includes(service.getJob(analysis.id).status));
  assert.equal(service.getJob(analysis.id).status, "completed", service.getJob(analysis.id).error);
  assert.equal(analysisCalls, 1);
  assert.equal(service.snapshot().providers.find(row => row.id === "google").hasCliSession, true);
  await service.handle("ai-logout", { providerId: "google", mode: "cli" });
  await waitUntil(() => loginManager.calls.start === 2);
  assert.equal(loginManager.startOptions.operation, "logout");
  assert.equal(loginManager.startOptions.env.USERPROFILE, process.env.USERPROFILE);
  await service.cancelLogin("google");

  const disabled = await service.handle("ai-cli-sharing", { providerId: "google", enabled: false });
  const disabledRow = disabled.providers.find(row => row.id === "google");
  assert.equal(disabledRow.hasCliSession, false);
  assert.equal(disabledRow.cliProfile.shared, false);
  assert.equal(disabledRow.enabled, false);
  assert.equal(disabledRow.model, "");
  assert.equal(service.settings.modelCache.google.cli, undefined);
  assert.deepEqual(service.settings.modelCache.google.api, cachedApi);
  assert.equal(service.getCredentials().google, "fixture-api-key-to-keep");
  await assert.rejects(() => service.modelList({ providerId: "google", mode: "cli" }), /PC credential store/);
  assert.equal(modelQueries, 1);
});

test("job cleanup only removes canonical UUID directories under the AI jobs root", t => {
  const root = fixture(t);
  const service = new CommonAiService(serviceOptions(root));
  t.after(() => service.shutdown());
  const outside = path.join(root, "keep.txt");
  fs.writeFileSync(outside, "keep");
  const id = "4c0b00e5-1dd6-4f37-8611-961919f81ae3";
  assert.equal(service.removeJobDirectory(outside, id), false);
  assert.equal(fs.readFileSync(outside, "utf8"), "keep");

  const stale = path.join(service.jobsDirectory, id);
  fs.mkdirSync(stale);
  fs.writeFileSync(path.join(stale, "plaintext.tmp"), "stale");
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.readFileSync(outside, "utf8"), "keep");

  const linkedId = "4c0b00e5-1dd6-4f37-8611-961919f81ae4";
  const linked = path.join(restarted.jobsDirectory, linkedId);
  try {
    fs.symlinkSync(root, linked, "junction");
    assert.equal(restarted.removeJobDirectory(linked, linkedId), false);
    assert.equal(fs.readFileSync(outside, "utf8"), "keep");
    assert.equal(fs.existsSync(linked), true);
  } catch (error) {
    if (!new Set(["EPERM", "EACCES", "ENOTSUP"]).has(error?.code)) throw error;
  }
});

test("data-only capability and pricing imports survive restart and affect model options", async t => {
  const root = fixture(t);
  const capabilityFile = path.join(root, "capabilities.json");
  fs.writeFileSync(capabilityFile, JSON.stringify({ schemaVersion: 1, type: "model-capabilities", providerId: "openai", models: [{ id: "gpt-6-luna", efforts: ["low", "medium", "high", "max"] }] }));
  const pricingFile = path.join(root, "pricing.json");
  fs.writeFileSync(pricingFile, JSON.stringify({ schemaVersion: 1, type: "model-pricing", providerId: "openai", modelId: "gpt-6-luna", currency: "USD", inputPerMillion: 1, outputPerMillion: 2, source: "https://example.com/pricing", checkedAt: "2026-10-06" }));
  const service = new CommonAiService(serviceOptions(root));
  await service.handle("ai-provider-add", { providerId: "openai" });
  service.settings.modelCache.openai = { api: { models: [{ id: "gpt-6-luna", efforts: ["low", "medium", "high", "max"], effortsReported: true }], source: "api", queriedAt: new Date().toISOString(), componentVersion: "test-verified" } };
  service.importDataFile(capabilityFile);
  service.importDataFile(pricingFile);
  assert.deepEqual(service.modelOptions({ providerId: "openai", mode: "api", model: "gpt-6-luna" }).efforts, ["default", "low", "medium", "high", "max"]);
  assert.equal(service.modelRows(service.provider("openai"), "api").find(row => row.id === "gpt-6-luna").pricing.inputPerMillion, 1);
  const restarted = new CommonAiService(serviceOptions(root));
  assert.ok(restarted.modelOptions({ providerId: "openai", mode: "api", model: "gpt-6-luna" }).efforts.includes("max"));
  assert.equal(restarted.pricingFor("openai", "gpt-6-luna").outputPerMillion, 2);
  service.shutdown();
  restarted.shutdown();
});

test("context includes bounded whole-scope analysis with HMAC identities and filtered viewer sources", async () => {
  const startedAt = Date.parse("2026-10-06T00:00:00Z");
  const session = {
    id: "session-1", startedAt,
    markers: [{ at: 10_000, timecode: "00:00:10", kind: "surge", label: "message spike", evidence: { messages: 12, unique: 4, samples: ["lively chat"] } }],
  };
  const events = [
    { type: "participant", key: "hmac-speaker-key", platform: "chzzk", platformUserId: "raw-user-id", displayName: "Real Name", subscriber: true, roles: ["member"], badges: ["gold"], timestamp: startedAt + 1000 },
    { type: "chat", seq: 2, platform: "chzzk", participantKey: "hmac-speaker-key", displayName: "Real Name", text: "질문이 있어요", timestamp: startedAt + 2000 },
    { type: "donation", seq: 3, platform: "youtube", participantKey: "hmac-speaker-key", amountMicros: 12500000, currency: "KRW", text: "응원합니다", timestamp: startedAt + 3000 },
    { type: "viewers", seq: 4, timestamp: startedAt + 4000, sources: [{ platform: "chzzk", count: 45, available: true, live: true }, { platform: "youtube", count: 12, available: true, live: true }] },
  ];
  const store = {
    dayOf: () => "2026-10-06",
    async *events() { yield* events; },
  };
  const result = await buildAiContext({ store, sessions: [session], scope: {}, request: "Summarize topics", mode: "api" });
  const data = JSON.parse(result.prompt.user.split("## Selected timeline data\n")[1]);
  const chat = data.sampledEvents.find(row => row.type === "chat");
  const donation = data.sampledEvents.find(row => row.type === "donation");
  const viewers = data.sampledEvents.find(row => row.type === "viewers");
  assert.equal(chat.participantKey, "hmac-speaker-key");
  assert.equal(chat.speaker, "시청자_hmac-spe");
  assert.deepEqual(chat.badges, ["gold"]);
  assert.deepEqual(chat.roles, ["member"]);
  assert.equal(chat.subscriber, true);
  assert.equal("platformUserId" in chat, false);
  assert.equal(donation.amountMicros, 12500000);
  assert.equal(viewers.sources.length, 2);
  assert.equal(result.preview.totalEvents, 3);
  assert.ok(result.stats.minuteCounts.length > 0);
  assert.ok(result.prompt.user.includes("message spike"));
});

test("provider CLI event hooks normalize text, usage, and failure without exposing raw fields", () => {
  const claudeText = providerAdapters.anthropic.cli.parseEvent({ event: { type: "content_block_delta", delta: { type: "text_delta", text: "answer" } } });
  assert.equal(claudeText.text, "answer");
  assert.equal(claudeText.appendText, true);
  const claudeUsage = providerAdapters.anthropic.cli.parseEvent({ event: { type: "result", usage: { input_tokens: 5, output_tokens: 7 }, is_error: false } });
  assert.equal(claudeUsage.done, true);
  assert.deepEqual(claudeUsage.usage, { inputTokens: 5, uncachedInputTokens: 5, outputTokens: 7, totalTokens: 12 });
  const googleText = providerAdapters.google.cli.parseEvent({ event: { type: "agent_response", text: "partial" } });
  assert.equal(googleText.text, "partial");
  const denied = providerAdapters.google.cli.parseEvent({ event: { type: "ERROR", text: "must not be returned" } });
  assert.equal(denied.error, "cli_provider_error");
  assert.equal(denied.text, undefined);
});

test("CLI login is manager-owned, host-filtered, pinned until cancellation, and blocks runtime mutation", async t => {
  const root = fixture(t);
  const secret = "never-pass-this-service-key-to-cli-login";
  const auth = {
    kind: "device", loginArgs: ["auth", "login"], statusArgs: ["auth", "status"], requiresTty: false,
    authHosts: ["auth.example.test"], instructions: "브라우저에서 로그인하세요.",
    keyUrl: "https://platform.openai.test/api-keys",
    parseProgress: () => null, parseStatus: () => null,
  };
  const adapters = {
    ...providerAdapters,
    openai: { ...providerAdapters.openai, cli: { ...providerAdapters.openai.cli, auth } },
  };
  const components = fakeComponentManager(adapters);
  let componentReleases = 0;
  const originalRelease = components.release.bind(components);
  components.release = (...args) => { componentReleases++; return originalRelease(...args); };
  const baseRuntime = fakeRuntime();
  let runtimePins = 0, runtimeReleases = 0, processSpawns = 0;
  const runtime = {
    ...baseRuntime,
    async pin(id) { runtimePins++; return baseRuntime.pin(id); },
    release() { runtimeReleases++; },
  };
  const loginManager = fakeLoginManager();
  const service = new CommonAiService({
    ...serviceOptions(root, { components, runtime, loginManager, spawnImpl() { processSpawns++; throw new Error("service must not spawn a login shell"); } }),
  });
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.saveKey({ providerId: "openai", key: secret });
  service.settings.providers.openai = { ...service.config(service.provider("openai")), mode: "api" };
  service.saveSettings();
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").login.status, "idle");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").login.supported, true);

  const preparing = await service.handle("ai-login", { providerId: "openai", mode: "cli" });
  assert.equal(preparing.status, "starting");
  await waitUntil(() => loginManager.calls.start === 1);
  const started = service.loginState(service.provider("openai"));
  assert.equal(started.supported, true);
  assert.equal(started.kind, "device");
  assert.equal(started.status, "waiting");
  assert.equal(started.code, "ABCD-EFGH");
  assert.equal(started.url, "https://auth.example.test/device");
  assert.equal(started.keyUrl, "https://platform.openai.test/api-keys");
  assert.equal(loginManager.calls.start, 1);
  assert.equal(loginManager.startOptions.force, true);
  assert.equal(loginManager.startOptions.executable, "C:\\tools\\codex.exe");
  assert.equal(loginManager.startOptions.descriptor, auth);
  assert.equal(loginManager.startOptions.env.OPENAI_API_KEY, undefined);
  assert.equal(loginManager.startOptions.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(loginManager.startOptions.env.CODEX_HOME, path.join(root, "ai", "profiles", "openai"));
  assert.equal(path.dirname(loginManager.startOptions.cwd), service.jobsDirectory);
  assert.equal(processSpawns, 0);
  assert.equal(runtimePins, 1);
  assert.equal(JSON.stringify(service.snapshot()).includes(secret), false);

  const polled = await service.handle("ai-login-status", { providerId: "openai" });
  assert.equal(polled.status, "waiting");
  assert.equal(polled.url, "https://auth.example.test/device");
  assert.deepEqual(await service.handle("ai-login-open-browser", { providerId: "openai", mode: "cli" }), { opened: true });
  assert.equal(loginManager.openOptions.providerId, "openai");
  assert.equal(loginManager.openOptions.mode, "cli");
  assert.equal(loginManager.openOptions.descriptor, auth);

  await assert.rejects(() => service.handle("ai-update", { providerId: "openai" }), /로그인이 끝난 뒤 CLI 런타임/);
  await assert.rejects(() => service.handle("ai-adapter-update", { providerId: "openai" }), /로그인이 끝난 뒤 연결 모듈/);
  assert.equal(processSpawns, 0);
  assert.equal(runtimePins, 1);
  assert.equal(runtimeReleases, 0);
  assert.equal(componentReleases, 0);

  const removed = await service.handle("ai-provider-remove", { providerId: "openai" });
  assert.equal(removed.providers.find(row => row.id === "openai").added, false);
  assert.equal(loginManager.calls.cancel, 1);
  assert.equal(runtimeReleases, 1);
  assert.equal(componentReleases, 1);
  assert.equal(loginManager.snapshot("openai").status, "canceled");
});

test("API-key login metadata opens only the signed HTTPS console and never starts a CLI", async t => {
  const root = fixture(t);
  const auth = {
    kind: "api-key", loginArgs: [], requiresTty: false,
    authHosts: ["login.deepseek.example"], instructions: "공식 콘솔에서 API 키를 만드세요.",
    keyUrl: "https://platform.deepseek.example/api_keys",
  };
  const adapters = {
    ...providerAdapters,
    deepseek: { ...providerAdapters.deepseek, cli: { ...providerAdapters.deepseek.cli, auth } },
  };
  const components = fakeComponentManager(adapters);
  const loginManager = fakeLoginManager();
  const runtime = fakeRuntime();
  let runtimePins = 0;
  runtime.pin = async () => { runtimePins++; return "C:\\tools\\codex.exe"; };
  const service = new CommonAiService(serviceOptions(root, { components, runtime, loginManager }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  service.settings.providers.deepseek = { ...service.config(service.provider("deepseek")), added: true, mode: "api" };
  service.saveSettings();

  const state = service.snapshot().providers.find(row => row.id === "deepseek").login;
  assert.equal(state.supported, true);
  assert.equal(state.kind, "api-key");
  assert.equal(state.keyUrl, "https://platform.deepseek.example/api_keys");
  assert.equal((await service.handle("ai-login", { providerId: "deepseek" })).kind, "api-key");
  assert.equal(loginManager.calls.start, 0);
  assert.equal(runtimePins, 0);
  assert.deepEqual(await service.handle("ai-login-open-browser", { providerId: "deepseek", mode: "api" }), { opened: true });
  assert.equal(loginManager.openOptions.mode, "api");
  assert.equal(loginManager.openOptions.descriptor, auth);
  assert.equal(loginManager.calls.start, 0);
  assert.equal(runtimePins, 0);
});

test("API logout removes the encrypted key and saved connection without touching a CLI", async t => {
  const root = fixture(t);
  const loginManager = fakeLoginManager();
  const service = new CommonAiService(serviceOptions(root, { loginManager }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.saveKey({ providerId: "openai", key: "api-key-to-remove" });
  service.settings.providers.openai = { added: true, enabled: true, mode: "api", model: "gpt-6-luna", effort: "high" };
  service.settings.modelCache.openai = { api: { models: [{ id: "gpt-6-luna", efforts: ["high"] }], source: "api", queriedAt: new Date().toISOString(), componentVersion: "test-verified" } };
  service.settings.cliSessions.openai = true;
  service.quotas.set("openai", { available: true, windows: [{ name: "주간", usedPercent: 25 }] });
  service.saveSettings();

  const result = await service.handle("ai-logout", { providerId: "openai", mode: "api" });
  assert.equal(result.status, "succeeded");
  assert.equal(service.getCredentials().openai, undefined);
  assert.equal(loginManager.calls.start, 0);
  assert.deepEqual(service.config(service.provider("openai")), { added: true, enabled: false, mode: "api", model: "", effort: "default" });
  assert.equal(service.settings.modelCache.openai, undefined);
  assert.equal(service.quotas.has("openai"), true,"API logout keeps the independent CLI quota");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, true, "API logout keeps the separate CLI account signed in");
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().providers.find(row => row.id === "openai").hasCliSession, true);
  assert.equal(restarted.snapshot().providers.find(row => row.id === "openai").hasKey, false);
});

test("explicit CLI logout overrides the saved API tab and retains its API key", async t => {
  const root = fixture(t);
  const loginManager = fakeLoginManager();
  const service = new CommonAiService(serviceOptions(root, { loginManager }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.saveKey({ providerId: "openai", key: "api-key-that-must-remain" });
  service.settings.providers.openai = { added: true, enabled: true, mode: "api", model: "gpt-6-luna", effort: "high" };
  service.settings.modelCache.openai = { api: { models: [{ id: "gpt-6-luna", efforts: ["high"] }], source: "api", queriedAt: new Date().toISOString(), componentVersion: "test-verified" } };
  service.quotas.set("openai", { available: true, windows: [{ name: "주간", usedPercent: 25 }] });
  service.saveSettings();

  const started = await service.handle("ai-logout", { providerId: "openai", mode: "cli" });
  assert.equal(started.status, "starting");
  await waitUntil(() => loginManager.calls.start === 1);
  assert.equal(loginManager.startOptions.operation, "logout");
  assert.equal(loginManager.startOptions.descriptor.logoutKind, "command");
  assert.equal(service.getCredentials().openai, "api-key-that-must-remain");
  assert.equal(service.config(service.provider("openai")).enabled, true);

  await loginManager.complete("openai", { status: "succeeded", url: null, code: null });
  assert.equal(service.getCredentials().openai, "api-key-that-must-remain");
  assert.deepEqual(service.config(service.provider("openai")), { added: true, enabled: true, mode: "api", model: "gpt-6-luna", effort: "high" });
  assert.equal(service.modelRows(service.provider("openai"),"api")[0].id,"gpt-6-luna");
  assert.equal(service.quotas.has("openai"), false,"CLI logout clears its own quota");
  assert.equal(service.loginState(service.provider("openai")).status, "succeeded");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, false);
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().providers.find(row => row.id === "openai").hasCliSession, false, "completed CLI logout survives an app restart");
  assert.equal(restarted.snapshot().providers.find(row => row.id === "openai").hasKey, true, "the API key survives CLI logout and restart");
});

test("terminal logout waits for closed-window confirmation before clearing account state", async t => {
  const root = fixture(t);
  const loginManager = fakeLoginManager();
  // Exercise the generic terminal flow with an explicitly isolated fake terminal.
  const terminalAdapter = { ...providerAdapters.google, cli: { ...providerAdapters.google.cli, profile: { supported: true, env: { GROK_HOME: "." }, files: [], docs: "https://example.test/fake-terminal-profile" } } };
  const service = new CommonAiService(serviceOptions(root, { loginManager, components: fakeComponentManager({ ...providerAdapters, google: terminalAdapter }) }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "google" });
  service.settings.providers.google = { added: true, enabled: true, mode: "cli", model: "gemini-test-model", effort: "high" };
  service.settings.cliSessions.google = true;
  service.settings.modelCache.google = { cli: { models: [{ id: "gemini-test-model", efforts: ["high"], effortsReported: true }], source: "cli", queriedAt: new Date().toISOString(), componentVersion: "test-verified" } };
  service.saveSettings();

  const starting = await service.handle("ai-logout", { providerId: "google", mode: "cli" });
  assert.equal(starting.status, "starting");
  await waitUntil(() => loginManager.calls.start === 1);
  assert.equal(loginManager.startOptions.descriptor.logoutKind, "terminal");
  assert.equal(service.config(service.provider("google")).enabled, true);
  assert.equal(service.snapshot().providers.find(row => row.id === "google").hasCliSession, true);
  await assert.rejects(() => service.handle("ai-logout-confirm", { providerId: "google" }), /닫힌 뒤/);

  await loginManager.complete("google", { status: "waiting", terminalClosed: true, url: null, code: null });
  const waiting = await service.handle("ai-login-status", { providerId: "google" });
  assert.equal(waiting.status, "waiting");
  assert.equal(waiting.terminalClosed, true);
  assert.equal(service.config(service.provider("google")).enabled, true);
  const complete = await service.handle("ai-logout-confirm", { providerId: "google" });
  assert.equal(complete.status, "succeeded");
  assert.equal(loginManager.calls.confirmLogout, 1);
  assert.equal(service.config(service.provider("google")).enabled, false);
  assert.equal(service.config(service.provider("google")).model, "");
  assert.equal(service.settings.modelCache.google, undefined);
  assert.equal(service.snapshot().providers.find(row => row.id === "google").hasCliSession, false);
});

test("Google read-only authentication confirmation ends login waiting, releases pins, and persists its CLI session", async t => {
  const root = fixture(t);
  const children = [], spawns = [];
  const spawnImpl = (executable, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = { destroy() {} };
    child.kill = () => { child.killed = true; setImmediate(() => child.emit("close", 1, "SIGTERM")); };
    children.push(child); spawns.push({ executable, args, options });
    return child;
  };
  const statusArgs = ["-p", "/usage", "--output-format", "json", "--print-timeout", "10s"];
  const terminalAdapter = { ...providerAdapters.google, cli: { ...providerAdapters.google.cli,
    auth: { ...providerAdapters.google.cli.auth, statusArgs, parseStatus({ stdout, exitCode }) {
      return exitCode === 0 && JSON.parse(stdout).accountVerified === true ? { authenticated: true, method: "account" } : null;
    } },
    profile: { supported: true, env: { GROK_HOME: "." }, files: [], docs: "https://example.test/fake-terminal-profile" },
  } };
  const components = fakeComponentManager({ ...providerAdapters, google: terminalAdapter });
  let componentReleases = 0, runtimeReleases = 0, modelQueries = 0;
  components.release = () => { componentReleases++; };
  const runtime = { ...fakeRuntime(), release() { runtimeReleases++; } };
  const loginManager = new LoginManager({ spawnImpl, platform: "win32", cancelGraceMs: 100 });
  const service = new CommonAiService(serviceOptions(root, { components, runtime, loginManager, cliModelReader: async () => {
    modelQueries++; return { models: [{ id: "verified-google-model", efforts: [] }] };
  } }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "google" });
  await service.saveKey({ providerId: "google", key: "fixture-separate-api-key" });
  await service.handle("ai-login", { providerId: "google", mode: "cli" });
  await waitUntil(() => service.loginAttempts.get("google")?.managerStarted);
  const directory = loginManager.attempts.get("google").cwd;
  assert.equal(service.snapshot().providers.find(row => row.id === "google").hasCliSession, false);
  await assert.rejects(() => service.modelList({ providerId: "google", mode: "cli" }), /로그인 또는 로그아웃/);
  const checking = service.handle("ai-login-status", { providerId: "google" });
  const duplicate = service.handle("ai-login-status", { providerId: "google" });
  assert.equal(spawns.length, 2);
  assert.deepEqual(spawns[1].args, statusArgs);
  assert.equal(spawns[1].options.windowsHide, true);
  assert.equal(runtimeReleases, 0);
  assert.equal(componentReleases, 0);
  children[1].stdout.emit("data", Buffer.from('{"accountVerified":true}'));
  children[1].emit("close", 0);
  for (const state of await Promise.all([checking, duplicate])) {
    assert.equal(state.operation, "login");
    assert.equal(state.status, "succeeded");
  }
  assert.equal(children[0].killed, true);
  assert.equal(service.loginAttempts.size, 0);
  assert.equal(runtimeReleases, 1);
  assert.equal(componentReleases, 1);
  assert.equal(fs.existsSync(directory), false);
  assert.equal(modelQueries, 0, "a local model catalog was never used as authentication evidence");
  assert.equal(service.snapshot().providers.find(row => row.id === "google").hasCliSession, true);
  assert.equal(service.getCredentials().google, "fixture-separate-api-key");
  const restarted = new CommonAiService(serviceOptions(root, { components }));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().providers.find(row => row.id === "google").hasCliSession, true);
  const models = await service.modelList({ providerId: "google", mode: "cli" });
  assert.equal(models.models[0].id, "verified-google-model");
  assert.equal(modelQueries, 1);
  assert.equal((await service.handle("ai-login-status", { providerId: "google" })).status, "succeeded");
});

test("fresh CLI login waits for a verified sign-out before clearing model/account state", async t => {
  const root = fixture(t);
  const loginManager = fakeLoginManager();
  const service = new CommonAiService(serviceOptions(root, { loginManager }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  await service.saveKey({ providerId: "openai", key: "keep-key-for-api-mode" });
  service.settings.providers.openai = { added: true, enabled: true, mode: "cli", model: "gpt-6-luna", effort: "high" };
  service.settings.cliSessions.openai = true;
  service.settings.modelCache.openai = { cli: { models: [{ id: "gpt-6-luna", efforts: ["high"], effortsReported: true }], source: "cli", queriedAt: new Date().toISOString(), componentVersion: "test-verified" } };
  service.saveSettings();

  const starting = await service.handle("ai-login", { providerId: "openai", mode: "cli" });
  assert.equal(starting.status, "starting");
  await waitUntil(() => loginManager.calls.start === 1);
  assert.equal(loginManager.startOptions.operation, "login");
  assert.equal(loginManager.startOptions.descriptor.logoutBeforeLogin, true);
  assert.equal(service.config(service.provider("openai")).enabled, true);
  assert.equal(service.config(service.provider("openai")).model, "gpt-6-luna");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, true);

  await loginManager.startOptions.onPhase({ phase: "signed-out" });
  assert.equal(service.config(service.provider("openai")).enabled, false);
  assert.equal(service.config(service.provider("openai")).model, "");
  assert.equal(service.settings.modelCache.openai, undefined);
  assert.equal(service.getCredentials().openai, "keep-key-for-api-mode");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, false, "verified pre-login sign-out hides logout while new authorization waits");
  await loginManager.complete("openai", { status: "failed", error: "fixture authorization failed", url: null, code: null });
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, false, "failed fresh authorization does not restore the previous CLI account");
  const signedOutRestart = new CommonAiService(serviceOptions(root));
  t.after(() => signedOutRestart.shutdown());
  assert.equal(signedOutRestart.snapshot().providers.find(row => row.id === "openai").hasCliSession, false);

  await service.handle("ai-login", { providerId: "openai", mode: "cli" });
  await waitUntil(() => loginManager.calls.start === 2);
  await loginManager.complete("openai", { status: "succeeded", url: null, code: null });
  assert.equal(service.loginState(service.provider("openai")).status, "succeeded");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").hasCliSession, true);
  const restarted = new CommonAiService(serviceOptions(root));
  t.after(() => restarted.shutdown());
  assert.equal(restarted.snapshot().providers.find(row => row.id === "openai").hasCliSession, true, "successful CLI authorization survives restart before model selection");
});

test("Kimi ACP logout metadata is routed through LoginManager and clears state only on success", async t => {
  const root = fixture(t);
  const loginManager = fakeLoginManager();
  const service = new CommonAiService(serviceOptions(root, { loginManager }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "moonshot" });
  service.settings.providers.moonshot = { added: true, enabled: true, mode: "cli", model: "kimi-code/kimi-for-coding", effort: "high" };
  service.saveSettings();

  const started = await service.handle("ai-logout", { providerId: "moonshot", mode: "cli" });
  assert.equal(started.status, "starting");
  await waitUntil(() => loginManager.calls.start === 1);
  assert.equal(loginManager.startOptions.descriptor.logoutKind, "acp");
  assert.deepEqual(loginManager.startOptions.descriptor.logoutArgs, ["acp"]);
  await loginManager.complete("moonshot", { status: "succeeded", url: null, code: null });
  assert.equal(service.config(service.provider("moonshot")).enabled, false);
  assert.equal(service.config(service.provider("moonshot")).model, "");
  assert.equal(service.loginState(service.provider("moonshot")).status, "succeeded");
});

test("provider removal cancels and awaits a coalesced adapter install before allowing reinstall", async t => {
  const root = fixture(t);
  const components = fakeComponentManager(providerAdapters);
  let installCalls = 0;
  let wasCanceled = false;
  components.install = async (_id, { signal }) => new Promise((resolve, reject) => {
    installCalls++;
    signal.addEventListener("abort", () => { wasCanceled = true; reject(new Error("test install canceled")); }, { once: true });
  });
  const service = new CommonAiService(serviceOptions(root, { components }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });

  const first = await service.handle("ai-adapter-install", { providerId: "openai" });
  const duplicate = await service.handle("ai-adapter-install", { providerId: "openai" });
  assert.equal(duplicate.id, first.id);
  await waitUntil(() => installCalls === 1);
  await assert.rejects(() => service.handle("ai-adapter-remove", { providerId: "openai" }), /다른 작업이 진행 중/);

  const removed = await service.handle("ai-provider-remove", { providerId: "openai" });
  assert.equal(wasCanceled, true);
  assert.equal(removed.providers.find(row => row.id === "openai").added, false);
  assert.equal(service.getJob(first.id).status, "canceled");

  await service.handle("ai-provider-add", { providerId: "openai" });
  components.install = async () => {};
  const reinstall = await service.handle("ai-adapter-install", { providerId: "openai" });
  await waitUntil(() => service.getJob(reinstall.id).status === "completed");
  assert.equal(service.getJob(reinstall.id).status, "completed");
});

for (const [action, providerId] of [["ai-install", "xai"], ["ai-update", "google"]]) {
  test(`${action} refreshes and pins the current ${providerId} recipe before native installation`, async t => {
    const root = fixture(t);
    const recipe = { recipe: "current", ...(providerId === "xai" ? { executableCompression: "brotli" } : {}) };
    const stale = { ...providerAdapters[providerId], runtime: { ...providerAdapters[providerId].runtime, resolveRelease: async () => ({ recipe: "stale" }) } };
    const current = { ...providerAdapters[providerId], runtime: { ...providerAdapters[providerId].runtime, resolveRelease: async () => recipe } };
    const descriptors = { ...providerAdapters, [providerId]: stale };
    const components = fakeComponentManager(descriptors, "old-recipe");
    let finishRefresh;
    const refreshed = new Promise(resolve => { finishRefresh = resolve; });
    const events = [];
    components.update = async (id, { refresh, signal }) => {
      assert.equal(id, providerId);
      assert.equal(refresh, true);
      assert.equal(signal.aborted, false);
      events.push("refresh");
      await refreshed;
      descriptors[providerId] = current;
    };
    components.pin = async id => {
      assert.equal(id, providerId);
      events.push("pin");
      return { version: "new-recipe", adapter: descriptors[id] };
    };
    components.release = (id, version) => {
      assert.equal(id, providerId);
      assert.equal(version, "new-recipe");
      events.push("release");
    };
    const runtime = {
      ...fakeRuntime(),
      async install(id, options) {
        events.push("install");
        assert.equal(id, current.provider.cliId);
        assert.equal(options.runtime, current.runtime);
        assert.equal(options.signal.aborted, false);
        assert.deepEqual(await options.runtime.resolveRelease(), recipe);
      },
    };
    const service = new CommonAiService(serviceOptions(root, { components, runtime }));
    t.after(() => service.shutdown());
    await service.componentsReady;
    await service.handle("ai-provider-add", { providerId });
    assert.equal(service.adapterFor(providerId).runtime, stale.runtime);

    const first = await service.handle(action, { providerId });
    assert.equal(service.getJob(first.id).status, "running");
    const duplicate = await service.handle(action, { providerId });
    assert.equal(duplicate.id, first.id);
    assert.deepEqual(events, ["refresh"], "native installation waits for the recipe refresh");
    await assert.rejects(() => service.handle("ai-adapter-remove", { providerId }), /다른 작업이 진행 중/);
    finishRefresh();
    await waitUntil(() => service.getJob(first.id).status === "completed");
    assert.deepEqual(events, ["refresh", "pin", "install", "release"]);
    assert.equal(service.adapterFor(providerId).runtime, current.runtime);
    assert.equal(service.componentOperations.size, 0);
  });
}

test("failed or canceled recipe refresh never starts native installation", async t => {
  for (const cancel of [false, true]) {
    const root = fixture(t);
    const components = fakeComponentManager(providerAdapters);
    let refreshStarted = false, installed = 0, pinned = 0;
    components.update = async (_id, { signal }) => {
      refreshStarted = true;
      if (!cancel) throw new Error("fixture update failed");
      await new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("fixture update canceled")), { once: true }));
    };
    components.pin = async () => { pinned++; throw new Error("unexpected pin"); };
    const runtime = { ...fakeRuntime(), async install() { installed++; } };
    const service = new CommonAiService(serviceOptions(root, { components, runtime }));
    t.after(() => service.shutdown());
    await service.componentsReady;
    await service.handle("ai-provider-add", { providerId: "xai" });
    const job = await service.handle("ai-install", { providerId: "xai" });
    await waitUntil(() => refreshStarted);
    if (cancel) await service.handle("ai-provider-remove", { providerId: "xai" });
    await waitUntil(() => service.getJob(job.id).status === (cancel ? "canceled" : "failed"));
    assert.equal(installed, 0);
    assert.equal(pinned, 0);
    assert.equal(service.componentOperations.size, 0);
  }
});

test("native removal and rollback stay local and never refresh provider modules", async t => {
  const root = fixture(t);
  const components = fakeComponentManager(providerAdapters);
  components.update = async () => { throw new Error("unexpected network refresh"); };
  const actions = [];
  const runtime = {
    ...fakeRuntime(),
    async remove(id, { runtime }) { actions.push("remove"); assert.equal(runtime, providerAdapters.xai.runtime); },
    async rollback(id, { runtime }) { actions.push("rollback"); assert.equal(runtime, providerAdapters.xai.runtime); },
  };
  const service = new CommonAiService(serviceOptions(root, { components, runtime }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "xai" });
  for (const action of ["ai-component-remove", "ai-rollback"]) {
    const job = await service.handle(action, { providerId: "xai" });
    await waitUntil(() => service.getJob(job.id).status === "completed");
  }
  assert.deepEqual(actions, ["remove", "rollback"]);
});

test("legacy adapters without auth metadata report an update path and never run old loginArgs", async t => {
  const root = fixture(t);
  const legacy = { ...providerAdapters, openai: { ...providerAdapters.openai, cli: { ...providerAdapters.openai.cli, auth: undefined, loginArgs: ["login"] } } };
  const components = fakeComponentManager(legacy);
  const loginManager = fakeLoginManager();
  const runtime = fakeRuntime();
  let runtimePins = 0;
  runtime.pin = async () => { runtimePins++; return "C:\\tools\\codex.exe"; };
  const service = new CommonAiService(serviceOptions(root, { components, runtime, loginManager }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  const state = service.snapshot().providers.find(row => row.id === "openai").login;
  assert.equal(state.supported, false);
  assert.match(state.instructions, /연결 모듈을 업데이트/);
  assert.equal((await service.handle("ai-login", { providerId: "openai" })).supported, false);
  assert.equal(loginManager.calls.start, 0);
  assert.equal(runtimePins, 0);
});

test("default LoginManager opens only the packaged API console through the injected shell", async t => {
  const root = fixture(t);
  const auth = {
    kind: "api-key", loginArgs: [], requiresTty: false, authHosts: [],
    instructions: "공식 콘솔에서 API 키를 발급하세요.",
    keyUrl: "https://platform.openai.com/api-keys",
  };
  const adapters = {
    ...providerAdapters,
    openai: { ...providerAdapters.openai, cli: { ...providerAdapters.openai.cli, auth } },
  };
  const components = fakeComponentManager(adapters);
  const opened = [];
  const service = new CommonAiService(serviceOptions(root, {
    components, shellOpenExternal: async url => { opened.push(url); },
  }));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });

  await service.handle("ai-login-open-browser", { providerId: "openai", mode: "api", url: "https://attacker.example/" });
  assert.deepEqual(opened, [auth.keyUrl]);
});

test("update checks share metadata requests, cache for five minutes, and refresh on demand", async t => {
  const { service, components, runtime, counts, latest, advance } = await updateFixture(t);
  let finishCatalog, finishCli;
  const catalogGate = new Promise(resolve => { finishCatalog = resolve; });
  const cliGate = new Promise(resolve => { finishCli = resolve; });
  const catalog = components.catalog;
  const info = runtime.info;
  components.catalog = async () => { await catalogGate; return catalog(); };
  runtime.info = async () => { await cliGate; return info(); };
  const checks = ["openai", "deepseek", "openai"].map(providerId => service.handle("ai-update-check", { providerId }));
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").component.updateCheckStatus, "checking");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").cli.updateCheckStatus, "checking");
  finishCatalog(); finishCli();
  await Promise.all(checks);
  assert.deepEqual(counts, { catalog: 1, cli: 1, install: 0 }, "OpenAI and DeepSeek use the same Codex metadata request");
  for (const providerId of ["openai", "deepseek"]) {
    const provider = service.snapshot().providers.find(row => row.id === providerId);
    assert.equal(provider.component.updateCheckStatus, "checked");
    assert.equal(provider.component.updateAvailable, false);
    assert.equal(provider.cli.updateCheckStatus, "checked");
    assert.equal(provider.cli.updateAvailable, false);
  }
  latest.component = "1.1.0"; latest.cli = "1.2.0";
  advance(5 * 60 * 1000 - 1);
  await service.handle("ai-update-check", { providerId: "openai" });
  assert.equal(counts.catalog, 1); assert.equal(counts.cli, 1);
  advance(1);
  await service.handle("ai-update-check", { providerId: "openai" });
  assert.equal(counts.catalog, 2); assert.equal(counts.cli, 2);
  let provider = service.snapshot().providers.find(row => row.id === "openai");
  assert.equal(provider.component.latestVersion, "1.1.0");
  assert.equal(provider.component.updateAvailable, true);
  assert.equal(provider.cli.latestVersion, "1.2.0");
  assert.equal(provider.cli.updateAvailable, true);
  await service.handle("ai-update-check", { providerId: "openai", force: true });
  assert.equal(counts.catalog, 3); assert.equal(counts.cli, 3);
  assert.equal(counts.install, 0);
});

test("update availability follows current installed versions after update, rollback, and removal", async t => {
  const { service, latest, counts } = await updateFixture(t);
  latest.component = "2.0.0"; latest.cli = "2.0.0";
  await service.handle("ai-update-check", { providerId: "openai" });
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").cli.updateAvailable, true);
  const updated = await service.handle("ai-update", { providerId: "openai" });
  await waitUntil(() => service.getJob(updated.id).status === "completed");
  let provider = service.snapshot().providers.find(row => row.id === "openai");
  assert.equal(provider.component.updateAvailable, false);
  assert.equal(provider.cli.updateAvailable, false);
  assert.equal(provider.cli.latestVersion, "2.0.0");
  const rollback = await service.handle("ai-rollback", { providerId: "openai" });
  await waitUntil(() => service.getJob(rollback.id).status === "completed");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").cli.updateAvailable, true);
  const removed = await service.handle("ai-component-remove", { providerId: "openai" });
  await waitUntil(() => service.getJob(removed.id).status === "completed");
  assert.equal(service.snapshot().providers.find(row => row.id === "openai").cli.updateAvailable, false);
  assert.deepEqual(counts, { catalog: 1, cli: 1, install: 1 }, "local state changes do not repeat version fetches");
});

test("older release metadata and unknown external CLI versions never offer an update", async t => {
  const { service, latest, rows, counts } = await updateFixture(t);
  latest.component = "0.9.0"; latest.cli = "0.9.0";
  await service.handle("ai-update-check", { providerId: "openai" });
  let provider = service.snapshot().providers.find(row => row.id === "openai");
  assert.equal(provider.component.updateAvailable, false);
  assert.equal(provider.cli.updateAvailable, false);
  rows.codex.version = null; rows.codex.source = "external";
  await service.handle("ai-update-check", { providerId: "openai", force: true });
  provider = service.snapshot().providers.find(row => row.id === "openai");
  assert.equal(provider.cli.updateAvailable, false);
  assert.equal(counts.cli, 1, "cannot compare an external CLI without a known installed version");
});

test("failed and stale version checks stay bounded, do not offer updates, and allow explicit retry", async t => {
  const { service, components, runtime, counts, latest } = await updateFixture(t);
  latest.component = "2.0.0"; latest.cli = "2.0.0";
  await service.handle("ai-update-check", { providerId: "openai" });
  const secret = "fixture-update-check-private-credential";
  await service.saveKey({ providerId: "openai", key: secret });
  components.catalog = async () => { counts.catalog++; return { stale: true, components: [{ id: "openai", version: "2.1.0" }] }; };
  runtime.info = async () => { counts.cli++; throw new Error(`offline ${secret}\n${"x".repeat(1000)}`); };
  const result = await service.handle("ai-update-check", { providerId: "openai", force: true });
  const provider = result.state.providers.find(row => row.id === "openai");
  for (const check of [provider.component, provider.cli]) {
    assert.equal(check.updateCheckStatus, "failed");
    assert.equal(check.updateAvailable, false);
    assert.ok(check.updateCheckError.length <= 300);
    assert.ok(!check.updateCheckError.includes(secret));
    assert.ok(!check.updateCheckError.includes("\n"));
  }
  await service.handle("ai-update-check", { providerId: "openai" });
  assert.equal(counts.catalog, 2); assert.equal(counts.cli, 2);
  components.catalog = async () => ({ components: [{ id: "openai", version: "2.0.0" }] });
  runtime.info = async () => ({ latestVersion: "2.0.0" });
  const retried = await service.handle("ai-update-check", { providerId: "openai", force: true });
  assert.equal(retried.state.providers.find(row => row.id === "openai").cli.updateCheckStatus, "checked");
  assert.equal(retried.state.providers.find(row => row.id === "openai").hasKey, true);
});

test("legacy managers without update metadata keep an unchecked state without failing settings", async t => {
  const root = fixture(t);
  const service = new CommonAiService(serviceOptions(root));
  t.after(() => service.shutdown());
  await service.componentsReady;
  await service.handle("ai-provider-add", { providerId: "openai" });
  const result = await service.handle("ai-update-check", { providerId: "openai" });
  const provider = result.state.providers.find(row => row.id === "openai");
  assert.equal(provider.component.updateCheckStatus, "unchecked");
  assert.equal(provider.component.updateAvailable, false);
  assert.equal(provider.cli.updateCheckStatus, "unchecked");
  assert.equal(provider.cli.updateAvailable, false);
});

test("adapter version checks publish the same checked update state used by settings", async t => {
  const { service, latest, counts } = await updateFixture(t);
  latest.component = "1.3.0";
  const checked = await service.handle("ai-adapter-check", { providerId: "openai" });
  assert.equal(checked.results[0].latest.version, "1.3.0");
  assert.equal(checked.results[0].updateAvailable, true);
  const provider = checked.state.providers.find(row => row.id === "openai");
  assert.equal(provider.component.updateCheckStatus, "checked");
  assert.equal(provider.component.updateAvailable, true);
  assert.deepEqual(counts, { catalog: 1, cli: 0, install: 0 });
});
