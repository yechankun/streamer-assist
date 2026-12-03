const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Engine } = require("../electron/engine.cjs");
const { Platforms, pollAnnouncement } = require("../electron/platforms.cjs");

test('copied chat instructions use current admission platforms rather than retained historical data sources',()=>{
  const guide=pollAnnouncement({question:'Q',options:['A','B'],mode:'chat',platforms:['youtube'],dataPlatforms:['chzzk','youtube'],chatPrefix:'!',votePolicy:'first'});
  assert.match(guide,/YouTube 채팅에서/);assert.doesNotMatch(guide,/치지직/);assert.match(guide,/!1 \/ !2/);
});

test('mixed native instructions distinguish other chat platforms from the YouTube native poll',()=>{
  const guide=pollAnnouncement({question:'Q',options:['A','B'],mode:'native',platforms:['youtube','chzzk','twitch'],chatPrefix:'!'});
  assert.match(guide,/치지직·트위치 채팅에서/);assert.match(guide,/YouTube 실시간 투표에서 선택/);assert.doesNotMatch(guide,/YouTube 채팅/);
});

test('normal YouTube stream completion reports reconnecting until the next stream is ready',async t=>{
  t.mock.timers.enable({apis:['setTimeout','setInterval']});const streams=[];
  const p=new Platforms(new Engine(),()=>{},{getAccess:async()=> 'fixture'},{youtubeStreamFactory(options){const done=Promise.withResolvers(),stream={options,done,start(){if(!streams.length)options.onReady();streams.push(this);return done.promise;},disconnect(){done.resolve();}};return stream;}});
  t.after(()=>p.disconnect());await p.ensureConnected({youtube:true,liveChatId:'fixture-chat'});assert.equal(p.status.youtube,'연결됨');
  streams[0].done.resolve();await new Promise(resolve=>setImmediate(resolve));assert.notEqual(p.status.youtube,'연결됨');assert.equal(p.live.youtube,false);
  t.mock.timers.tick(1000);await new Promise(resolve=>setImmediate(resolve));assert.equal(streams.length,2);assert.notEqual(p.status.youtube,'연결됨');
  streams[1].options.onReady();assert.equal(p.status.youtube,'연결됨');assert.equal(p.live.youtube,true);
});

test('a lost YouTube transition response reconciles the same poll from its original chat',async()=>{
  const e=new Engine(),poll=e.createPoll('Q',['A','B'],'native',['youtube'],'!');poll.youtubeId='same-poll';poll.youtubeChatId='original-chat';
  const p=new Platforms(e,()=>{});p.config={youtube:true,liveChatId:'different-chat'};const calls=[];
  p.api=async(_platform,url)=>{calls.push(url);if(url.includes('/transition?'))throw Object.assign(Error('response lost'),{status:503});assert.equal(new URL(url).searchParams.get('liveChatId'),'original-chat');return{items:[{id:'same-poll',snippet:{pollDetails:{metadata:{status:'closed',options:[{tally:'4'},{tally:'1'}]}}}}]};};
  await p.closePoll(poll);assert.equal(poll.active,false);assert.equal(poll.youtubeTallyFinal,true);assert.deepEqual(poll.youtubeCounts,[4,1]);assert.equal(calls.length,2);
});

test('a server-confirmed inactive poll without a retained final tally never invents final votes',async()=>{
  const e=new Engine(),poll=e.createPoll('Q',['A','B'],'native',['youtube'],'!');poll.youtubeId='old-poll';poll.youtubeChatId='original-chat';
  const p=new Platforms(e,()=>{});p.config={youtube:true,liveChatId:'original-chat'};p.api=async(_platform,url)=>{if(url.includes('/transition?'))throw Object.assign(Error('already closed'),{status:403});return{items:[]};};
  await p.closePoll(poll);assert.equal(poll.active,false);assert.equal(poll.youtubeTallyFinal===true,false);assert.equal(poll.youtubeCounts,null);assert.equal(poll.youtubeTallyUnavailable,true);
});

test('an incomplete reconciliation response cannot be mistaken for proof that a poll is inactive',async()=>{
  const e=new Engine(),poll=e.createPoll('Q',['A','B'],'native',['youtube'],'!');poll.youtubeId='poll';poll.youtubeChatId='chat';
  const p=new Platforms(e,()=>{});p.config={youtube:true,liveChatId:'chat'};p.api=async(_platform,url)=>{if(url.includes('/transition?'))throw Error('response lost');return{};};
  await assert.rejects(p.closePoll(poll),/response lost/);assert.equal(poll.active,true);assert.equal(poll.youtubeTallyFinal===true,false);
});

test('bare-number voting instructions require the entire message to be a number',()=>{
  const e=new Engine();const poll=e.createPoll('Q',['A','B'],'chat',['chzzk'],'');
  const guide=pollAnnouncement(poll);assert.match(guide,/번호만/);assert.doesNotMatch(guide,/메시지 앞/);
  e.ingest({platform:'chzzk',userId:'viewer',text:'1 응원합니다'});assert.deepEqual(poll.counts,[0,0]);
  e.ingest({platform:'chzzk',userId:'viewer',text:'1'});assert.deepEqual(poll.counts,[1,0]);
});

test("a YouTube final tally waits for chat votes already admitted by another platform", async t => {
  const engine = new Engine();
  engine.createPoll("Q", ["A", "B"], "native", ["chzzk", "youtube"], "!투표", null, Date.now() - 1000);
  engine.poll.youtubeId = "native-poll";
  let stream;
  const messages = [];
  const ingress = {
    push(message, now, options) { messages.push({ message, now, options }); },
    async drain() { for (const row of messages.splice(0)) engine.ingest(row.message, row.now, row.options); },
  };
  const platforms = new Platforms(engine, () => {}, { getAccess: async () => "fixture" }, {
    ingress,
    youtubeStreamFactory(options) {
      const lifetime = Promise.withResolvers();
      stream = { options, start() { options.onReady(); return lifetime.promise; }, disconnect() { lifetime.resolve(); } };
      return stream;
    },
  });
  t.after(() => platforms.disconnect());
  await platforms.ensureConnected({ youtube: true, liveChatId: "fixture" });
  for (let index = 0; index < 3; index++) platforms.receive({ platform: "chzzk", userId: "v" + index, id: "m" + index, text: "!투표2" });
  await stream.options.onPage({ items: [{ id: "native-poll", snippet: { pollDetails: { status: "closed", metadata: { options: [{ tally: "1" }, { tally: "0" }] } } } }] });
  assert.equal(engine.poll.active, false);
  assert.deepEqual(engine.poll.counts, [0, 3]);
  assert.deepEqual(engine.poll.youtubeCounts, [1, 0]);
  assert.equal(messages.length, 0);
});
test("shared collectors reuse connected transports and join pending connection setup", async () => {
  const p = new Platforms(new Engine(), () => {}), config = { youtube: true, liveChatId: "shared" };
  let opened = 0, release;
  p.youtubeLoop = async () => { opened++; await new Promise(resolve => { release = resolve; }); p.status.youtube = "연결됨"; };
  const first = p.ensureConnected(config), second = p.ensureConnected({ ...config }), third = p.connect({ ...config });
  assert.equal(opened, 1); release(); await Promise.all([first, second, third]);
  const generation = p.generation;
  await p.ensureConnected({ ...config, youtubeStatus: "different label" });
  assert.equal(opened, 1); assert.equal(p.generation, generation);
  p.youtubeLoop = async () => { opened++; p.status.youtube = "연결됨"; };
  await p.ensureConnected({ youtube: true, liveChatId: "other" }); assert.equal(opened, 2);
  await p.connect({ youtube: true, liveChatId: "other" }); assert.equal(opened, 3, "explicit reconnect remains available");
  p.disconnect();
});

test('recovering CHZZK does not replace healthy Twitch chat',async t=>{
  const p=new Platforms(new Engine(),()=>{}),config={chzzkChannelId:'channel-a',twitch:true,twitchUserId:'123'};
  const transports=[];let twitchStarts=0;
  p.chzzkConnect=async()=>{p.chat={closed:false,disconnect(){this.closed=true;}};p.status.chzzk='연결됨';};
  p.twitchConnect=async()=>{twitchStarts++;const chat={closed:false,disconnect(){this.closed=true;}};transports.push(chat);p.twitchChat=chat;p.status.twitch='연결됨';};
  t.after(()=>p.disconnect());
  await p.ensureConnected(config);const original=p.twitchChat;
  p.chat.closed=true;p.status.chzzk='연결 종료';
  await p.ensureConnected(config);
  assert.equal(twitchStarts,1);assert.equal(p.twitchChat,original);assert.equal(original.closed,false);
  await p.ensureConnected({...config,chzzkChannelId:'channel-b'});
  assert.equal(twitchStarts,1);assert.equal(p.twitchChat,original);
  await p.connect({...config,chzzkChannelId:'channel-b'});
  assert.equal(twitchStarts,2,'an explicit reconnect still replaces requested transports');
});

test('a CHZZK-only recovery preserves the YouTube stream, cursor and subsequent pages',async t=>{
  const streams=[];
  const engine=new Engine();engine.createPoll('Q',['A','B'],'chat',['youtube'],'!',null,Date.now()-10000);
  const p=new Platforms(engine,()=>{},{getAccess:async()=>'fixture'}, {youtubeStreamFactory:options=>{
    let close;const lifetime=new Promise(resolve=>{close=resolve;});
    const stream={options,closed:false,start(){options.onReady();return lifetime;},disconnect(){this.closed=true;close();}};
    streams.push(stream);return stream;
  }});
  p.chzzkConnect=async()=>{p.chat={closed:false,disconnect(){this.closed=true;}};p.status.chzzk='연결됨';};
  t.after(()=>p.disconnect());
  const config={chzzkChannelId:'channel',youtube:true,liveChatId:'yt'};
  await p.ensureConnected(config);p.youtubePageToken='resume-cursor';
  p.chat.closed=true;p.status.chzzk='연결 종료';await p.ensureConnected(config);
  assert.equal(streams.length,1);assert.equal(streams[0].closed,false);assert.equal(p.youtubePageToken,'resume-cursor');
  await streams[0].options.onPage({items:[{id:'after-recovery',snippet:{type:'textMessageEvent',publishedAt:new Date().toISOString(),textMessageDetails:{messageText:'!2'}},authorDetails:{channelId:'viewer'}}],nextPageToken:'next'});
  assert.deepEqual(engine.poll.counts,[0,1]);assert.equal(p.youtubePageToken,'next');
});

test('adding a YouTube broadcast preserves CHZZK votes, donations and raffle entries during setup',async t=>{
  let releaseToken;const token=new Promise(resolve=>{releaseToken=resolve;});
  const e=new Engine();e.createPoll('Q',['A','B'],'chat',['chzzk'],'!',null,Date.now()-1000);
  e.audience.startRaffle({title:'R',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:true,timerSeconds:null});
  e.audience.startDonation({question:'D',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1e6,plural:true,timerSeconds:null});
  const p=new Platforms(e,()=>{},{getAccess:async()=>token},{youtubeStreamFactory:options=>{
    let end;return {start(){options.onReady();return new Promise(resolve=>{end=resolve;});},disconnect(){end?.();}};
  }});
  let starts=0;
  p.chzzkConnect=async generation=>{starts++;p.chat={closed:false,disconnect(){this.closed=true;},send(row){if(!this.closed&&generation===p.workers.chzzk.chatGeneration)p.receive(row);}};p.status.chzzk='연결됨';};
  t.after(()=>p.disconnect());
  await p.ensureConnected({chzzkChannelId:'channel'});const chat=p.chat;
  const send=(id,choice)=>{chat.send({platform:'chzzk',id,userId:id,text:'!'+choice});chat.send({platform:'chzzk',id:id+'-paid',userId:id,text:'!'+choice,kind:'donation',currency:'KRW',amountMicros:1e6});};
  send('before',1);const adding=p.ensureConnected({chzzkChannelId:'channel',youtube:true,liveChatId:'new-live'});
  send('during',2);assert.equal(chat.closed,false);releaseToken('fixture');await adding;send('after',2);
  assert.equal(starts,1);assert.deepEqual(e.poll.counts,[1,2]);assert.deepEqual(e.audience.donationPoll.counts,[1,2]);assert.equal(e.audience.candidates.size,3);
});
test('isolating YouTube preserves the CHZZK collector and rejects late YouTube pages', async t => {
  const streams = [], engine = new Engine();
  engine.createPoll('Q', ['A','B'], 'chat', ['chzzk'], '!', null, Date.now()-1000);
  const p = new Platforms(engine, () => {}, { getAccess: async () => 'fixture' }, { youtubeStreamFactory(options) {
    const done = Promise.withResolvers(), stream = { options, closed: false, start() { options.onReady(); return done.promise; }, disconnect() { this.closed=true; done.resolve(); } };
    streams.push(stream); return stream;
  } });
  let starts=0;
  p.chzzkConnect=async generation=>{starts++;p.chat={closed:false,disconnect(){this.closed=true;},send(row){if(!this.closed&&generation===p.workers.chzzk.chatGeneration)p.receive(row);}};p.status.chzzk='연결됨';};
  t.after(()=>p.disconnect());
  await p.ensureConnected({chzzkChannelId:'channel',youtube:true,liveChatId:'fixture-chat'});
  const chat=p.chat, generation=p.workers.chzzk.chatGeneration;
  p.disconnectPlatform('youtube');
  assert.equal(chat.closed,false);assert.equal(p.chat,chat);assert.equal(p.workers.chzzk.chatGeneration,generation);
  assert.equal(streams[0].closed,true);assert.equal(p.config.youtube,false);assert.equal(p.status.youtube,'미연결');
  await streams[0].options.onPage({nextPageToken:'stale',items:[]});
  assert.equal(p.youtubePageToken,null);
  chat.send({platform:'chzzk',id:'after',userId:'after',text:'!2'});
  assert.deepEqual(engine.poll.counts,[0,1]);
  await p.ensureConnected({chzzkChannelId:'channel'});assert.equal(starts,1);
});
test("failed shared connection can be retried without retaining a pending worker", async () => {
  const p = new Platforms(new Engine(), () => {}); let calls = 0;
  p.chzzkConnect = async () => { calls++; if (calls === 1) throw new Error("temporary failure"); p.status.chzzk = "연결됨"; };
  await p.ensureConnected({ chzzkChannelId: "channel" });
  assert.equal(p.status.chzzk, "temporary failure");
  await p.ensureConnected({ chzzkChannelId: "channel" }); assert.equal(calls, 2);
  assert.equal(p.connectionTask, null); p.disconnect();
});
test("stream readiness releases connection setup and stale page commits cannot change a new broadcast", async t => {
  const streams = [];
  const commit = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const platforms = new Platforms(new Engine(), () => {}, { getAccess: async () => "fixture" }, {
    youtubeStreamFactory(options) {
      const lifetime = Promise.withResolvers();
      const stream = { options, start() { options.onReady(); return lifetime.promise; }, disconnect() { lifetime.resolve(); } };
      streams.push(stream);
      return stream;
    },
    commitPage() { entered.resolve(); return commit.promise; },
  });
  t.after(() => { commit.resolve(); platforms.disconnect(); });
  const connect = id => platforms.ensureConnected({ youtube: true, liveChatId: id });
  const { BroadcastMonitor } = require("../electron/broadcast-monitor.cjs");
  let nextCheck;
  const monitor = new BroadcastMonitor({
    reader: { read: async channel => ({ ...channel, live: true, liveChatId: "first" }) },
    onUpdate: ([broadcast]) => connect(broadcast.liveChatId),
    schedule: callback => { nextCheck = callback; }, cancel: () => {},
  });
  monitor.configure([{ platform: "youtube", channelId: "fixture" }]);
  t.after(() => monitor.stop());
  await new Promise(setImmediate);
  assert.equal(typeof nextCheck, "function", "the monitor schedules its next poll while the stream remains open");
  await connect("first");
  assert.equal(streams.length, 1);
  const oldPage = streams[0].options.onPage({ nextPageToken: "first-position", offlineAt: "end" });
  await entered.promise;
  await connect("second");
  commit.resolve();
  await oldPage;
  assert.equal(platforms.status.youtube, "연결됨");
  assert.equal(platforms.live.youtube, true);
  assert.equal(platforms.youtubePageToken, null);
  await streams[1].options.onPage({ nextPageToken: "second-position" });
  assert.equal(platforms.youtubePageToken, "second-position");
});
test("native poll publishes documented payload and reads final tally on close", async () => {
  const original = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: "native",
        snippet: {
          pollDetails: {
            metadata: {
              status: requests.length === 1 ? "active" : "closed",
              options: [{ tally: "2" }, { tally: "5" }],
            },
          },
        },
      }),
    };
  };
  try {
    const e = new Engine();
    e.start("test");
    const poll = e.createPoll("Question", ["A", "B"], "native");
    const p = new Platforms(e, () => {}, { getAccess: async () => "fake" });
    p.config = { youtube: true, liveChatId: "chat" };
    p.status.youtube = "연결됨";
    await p.publishPoll(poll);
    const body = JSON.parse(requests[0].options.body);
    assert.equal(body.snippet.type, "pollEvent");
    assert.equal(body.snippet.liveChatId, "chat");
    assert.deepEqual(body.snippet.pollDetails.metadata.options, [
      { optionText: "A" },
      { optionText: "B" },
    ]);
    assert.equal(poll.youtubeId, "native");
    await p.closePoll(poll);
    assert.equal(new URL(requests[1].url).searchParams.get("status"), "closed");
    assert.equal(requests[1].options.body, undefined);
    assert.deepEqual(poll.youtubeCounts, [2, 5]);
    assert.equal(poll.active, false);
  } finally {
    global.fetch = original;
  }
});
test("API failure does not claim native poll publication succeeded", async () => {
  const original = global.fetch;
  global.fetch = async () => ({ ok: false, status: 403 });
  try {
    const e = new Engine();
    e.start("test");
    const poll = e.createPoll("Question", ["A", "B"], "native");
    const p = new Platforms(e, () => {}, { getAccess: async () => "fake" });
    p.config = { youtube: true, liveChatId: "chat" };
    p.status.youtube = "연결됨";
    await assert.rejects(() => p.publishPoll(poll), /403/);
    assert.equal(poll.youtubeId, undefined);
  } finally {
    global.fetch = original;
  }
});

test("unauthorized YouTube request refreshes once without exposing the error body", async () => {
  const original = global.fetch;
  const refreshed = [];
  let count = 0;
  global.fetch = async () =>
    ++count === 1
      ? { ok: false, status: 401 }
      : { ok: true, status: 200, json: async () => ({ id: "success" }) };
  try {
    const p = new Platforms(new Engine(), () => {}, {
      getAccess: async (_platform, force) => {
        refreshed.push(!!force);
        return "fake";
      },
    });
    assert.deepEqual(
      await p.api("youtube", "https://www.googleapis.com/example"),
      { id: "success" },
    );
    assert.deepEqual(refreshed, [false, true]);
  } finally {
    global.fetch = original;
  }
});

test("poll selection requires only the selected accounts and live chats", () => {
  const p = new Platforms(new Engine(), () => {});
  p.live.chzzk = true;
  p.config = { chzzkChannelId: "channel" };
  p.status.chzzk = "연결됨";
  const accounts = {
    chzzk: { connected: true },
    youtube: { connected: false },
  };
  assert.deepEqual(p.pollConfiguration(["chzzk"], { accounts }), {
    mode: "chat",
    platforms: ["chzzk"],
  });
  assert.throws(
    () => p.pollConfiguration(["youtube"], { accounts }),
    /YouTube 계정/,
  );
  accounts.youtube.connected = true;
  p.config.youtube = true;
  p.config.liveChatId = "live";
  assert.throws(
    () => p.pollConfiguration(["chzzk", "youtube"], { accounts }),
    /YouTube 방송/,
  );
  p.status.youtube = "연결됨";
  p.status.chzzk = "방송 대기";
  p.live.youtube = true;
  assert.deepEqual(p.pollConfiguration(["youtube"], { accounts }), {
    mode: "chat",
    platforms: ["youtube"],
  });
  assert.throws(
    () => p.pollConfiguration(["chzzk", "youtube"], { accounts }),
    /치지직 방송/,
  );
  p.status.chzzk = "연결됨";
  assert.deepEqual(p.pollConfiguration(["youtube", "chzzk"], { accounts }), {
    mode: "chat",
    platforms: ["chzzk", "youtube"],
  });
});
test("connected chat cannot start participation when the broadcast is offline or unknown", () => {
  const p = new Platforms(new Engine(), () => {});
  p.config = { youtube: true, liveChatId: "cached-chat" };
  p.status.youtube = "연결됨";
  const accounts = { youtube: { connected: true } };
  for (const live of [false, undefined, null]) assert.throws(() => p.pollConfiguration(["youtube"], { accounts, livePlatforms: { youtube: live } }), /방송이 켜져/);
  p.live.youtube = true;
  assert.throws(() => p.pollConfiguration(["youtube"], { accounts, livePlatforms: { youtube: false }, youtubeMethod: "native" }), /방송이 켜져/);
  assert.equal(p.pollConfiguration(["youtube"], { accounts, livePlatforms: { youtube: true } }).mode, "chat");
});
test("missing, invalid, and mixed test/live targets are rejected before publication", () => {
  const p = new Platforms(new Engine(), () => {});
  for (const selection of [
    undefined,
    [],
    null,
    ["other"],
    ["youtube", "youtube"],
    ["demo"],
  ])
    assert.throws(() => p.pollConfiguration(selection), /플랫폼/);
  assert.deepEqual(p.pollConfiguration(["demo"], { demo: true }), {
    mode: "demo",
    platforms: ["demo"],
  });
  for (const selection of [["youtube"], ["demo", "chzzk"], []])
    assert.throws(
      () => p.pollConfiguration(selection, { demo: true }),
      /테스트/,
    );
});
test("CHZZK-only polls never call the YouTube API", async () => {
  const e = new Engine();
  e.start("CHZZK");
  const poll = e.createPoll("Q", ["A", "B"], "chat", ["chzzk"]);
  const p = new Platforms(e, () => {}, {
    getAccess: async () => {
      throw new Error("must not call YouTube");
    },
  });
  p.config = { youtube: true, liveChatId: "live", chzzkChannelId: "channel" };
  p.status = { youtube: "연결됨", chzzk: "연결됨" };
  await p.publishPoll(poll);
  await p.closePoll(poll);
  assert.equal(poll.youtubeId, undefined);
});

test("vote instructions match the selected participation method and command", () => {
  const base = {
    question: "Q",
    options: ["A", "B"],
    mode: "native",
    chatPrefix: "!투표",
    votePolicy: "latest",
  };
  const native = pollAnnouncement({ ...base, platforms: ["youtube"] });
  assert.match(native, /실시간 투표에서 선택/);
  assert.doesNotMatch(native, /!투표/);
  const combined = pollAnnouncement({
    ...base,
    platforms: ["chzzk", "youtube"],
  });
  assert.match(combined, /!투표1: A/);
  assert.match(combined, /다시 입력하면 선택 변경/);
  assert.match(combined, /YouTube 실시간 투표에서 선택/);
  const chat = pollAnnouncement({
    ...base,
    mode: "chat",
    chatPrefix: "#",
    platforms: ["youtube"],
  });
  assert.match(chat, /#1: A/);
  assert.doesNotMatch(chat, /실시간 투표에서 선택/);
});

test("YouTube chat voting skips publication while native mode remains selectable", async () => {
  const e = new Engine();
  e.start("chat");
  const p = new Platforms(e, () => {}, {
    getAccess: async () => {
      throw new Error("chat must not publish");
    },
  });
  p.config = { youtube: true, liveChatId: "live" };
  p.status.youtube = "연결됨";
  const accounts = { youtube: { connected: true } };
  p.live.youtube = true;
  assert.equal(p.pollConfiguration(["youtube"], { accounts }).mode, "chat");
  assert.equal(
    p.pollConfiguration(["youtube"], { accounts, youtubeMethod: "native" })
      .mode,
    "native",
  );
  assert.throws(
    () =>
      p.pollConfiguration(["youtube"], { accounts, youtubeMethod: "other" }),
    /투표 방식/,
  );
  const poll = e.createPoll("Q", ["A", "B"], "chat", ["youtube"]);
  await p.publishPoll(poll);
  e.ingest({ platform: "youtube", userId: "one", text: "!투표2" });
  assert.deepEqual(poll.counts, [0, 1]);
  assert.equal(poll.youtubeId, undefined);
});

test("YouTube live paging routes fresh text and Super Chats independently and excludes the initial history page", async () => {
  const original = global.fetch;
  const e = new Engine();
  e.audience.startRaffle({
    title: "",
    platforms: ["youtube"],
    entryMode: "any",
    keyword: "!참여",
    subscribersOnly: false,
    excludeWinners: true,
    timerSeconds: null,
  });
  e.audience.startDonation({
    question: "Q",
    options: ["A", "B"],
    platforms: ["youtube"],
    chatPrefix: "!투표",
    currency: "USD",
    minimumMicros: 1e6,
    plural: true,
    timerSeconds: null,
  });
  const authorDetails = {
    channelId: "u",
    displayName: "Viewer",
    isChatSponsor: true,
  };
  const publishedAt = new Date(Date.now()-1000).toISOString();
  const items = [
    {
      id: "text",
      authorDetails,
      snippet: {
        type: "textMessageEvent",
        publishedAt,
        textMessageDetails: { messageText: "hello" },
      },
    },
    {
      id: "paid",
      authorDetails,
      snippet: {
        type: "superChatEvent",
        publishedAt,
        superChatDetails: {
          amountMicros: "2990000",
          currency: "USD",
          userComment: "!투표2",
        },
      },
    },
  ];
  const p = new Platforms(e, () => {}, { getAccess: async () => "fake" });
  p.config = { youtube: true, liveChatId: "test" };
  global.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () => ({
      items: new URL(url).searchParams.has("pageToken") ? [...items,...items.map(item=>({...item,id:"fresh-"+item.id,snippet:{...item.snippet,publishedAt:new Date().toISOString()}}))] : items,
      nextPageToken: "next",
      pollingIntervalMillis: 10000,
      offlineAt: new URL(url).searchParams.has("pageToken")
        ? publishedAt
        : undefined,
    }),
  });
  try {
    await p.youtubeLoop(0);
    assert.equal(e.audience.snapshot().raffle.candidateCount, 0);
    assert.deepEqual(e.audience.donationPoll.counts, [0, 0]);
    await p.youtubeLoop(0, "next");
    assert.equal(e.audience.snapshot().raffle.candidateCount, 1);
    assert.equal(e.audience.snapshot().raffle.candidates[0].subscriber, true);
    assert.deepEqual(e.audience.donationPoll.counts, [0, 2]);
    assert.equal(
      e.chatCount,
      0,
      "standalone tools do not start a timeline implicitly",
    );
  } finally {
    p.disconnect();
    global.fetch = original;
  }
});
