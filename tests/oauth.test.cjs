const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  AuthManager,
  CredentialVault,
  listenCallback,
  hash,
} = require("../electron/oauth.cjs");
function removeFixture(directory) {
  const resolved = path.resolve(directory);
  assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
  assert.match(path.basename(resolved), /^assist-(oauth|vault)-/);
  fs.rmSync(resolved, { recursive: true, force: true });
}
function storage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(`encrypted:${s}`),
    decryptString: (b) => b.toString().slice(10),
    getSelectedStorageBackend: () => "test",
  };
}
function fixture(
  config = {
    youtubeClientId: "fake",
    youtubeClientSecret: "fake-desktop-secret",
  },
  fetcher = fetch,
  openBrowser = async () => {},
) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "assist-oauth-"));
  const manager = new AuthManager({
    file: path.join(directory, "accounts.enc"),
    storage: storage(),
    openBrowser,
    notify: () => {},
    config,
    fetcher,
  });
  manager.saveAccount("youtubeConsent", require("../electron/youtube-consent.cjs").acceptance({ version: require("../electron/youtube-consent.cjs").version, terms: true, privacy: true, retention: true }));
  return { manager, cleanup: () => removeFixture(directory) };
}

for(const heldStage of ['token-fetch','token-json','profile-fetch','profile-json'])test('YouTube cancellation releases '+heldStage+' immediately and an old completion cannot clear the retry',async t=>{
  const held=Promise.withResolvers(),entered=Promise.withResolvers(),retryOpened=Promise.withResolvers();let tokenCount=0,heldSignal,secondAuthorization,first,retry;
  const callback=async authorization=>{const url=new URL(authorization.searchParams.get('redirect_uri'));url.searchParams.set('state',authorization.searchParams.get('state'));url.searchParams.set('code','fixture-code');const response=await fetch(url);assert.equal(response.status,200);};
  const {manager,cleanup}=fixture(undefined,async(url,options)=>{
    const endpoint=url.includes('/token')?'token':'profile',index=endpoint==='token'?++tokenCount:Number(options.headers.Authorization.endsWith('-1')?1:2);
    const data=endpoint==='token'?{access_token:'fixture-access-'+index,refresh_token:'fixture-refresh-'+index,expires_in:3600}:{items:[{id:'channel-'+index,snippet:{title:'Fixture channel '+index}}]};
    if(index===1&&heldStage===endpoint+'-fetch'){heldSignal=options.signal;entered.resolve();await held.promise;}
    return{ok:true,json:async()=>{if(index===1&&heldStage===endpoint+'-json'){heldSignal=options.signal;entered.resolve();await held.promise;}return data;}};
  },async url=>{const authorization=new URL(url);if(!secondAuthorization&&tokenCount===0)await callback(authorization);else{secondAuthorization=authorization;retryOpened.resolve();}});
  t.after(async()=>{manager.cancel();held.resolve();await Promise.allSettled([first,retry].filter(Boolean));cleanup();});
  first=manager.login('youtube');const cancelled=first.then(()=>null,error=>error);await entered.promise;manager.cancel();
  assert.equal(manager.snapshot().pending,null,'cancel must release the login slot before the service replies');assert.equal(heldSignal.aborted,true,'cancel must reach the outstanding HTTP request');
  retry=manager.login('youtube');const retryResult=retry.catch(error=>error);await retryOpened.promise;
  const cancelledError=await Promise.race([cancelled,new Promise(resolve=>setTimeout(()=>resolve(null),500))]);assert.match(cancelledError?.message||'',/취소/,'cancelled login must settle without waiting for the old service response');assert.equal(manager.snapshot().pending,'youtube','old finally must not clear the new login');
  held.resolve();await new Promise(setImmediate);assert.equal(manager.snapshot().pending,'youtube');assert.ok(!manager.vault.accounts.youtube,'late old response must not save an account');
  await callback(secondAuthorization);assert.equal(await retryResult,undefined);assert.equal(manager.snapshot().pending,null);assert.equal(manager.vault.accounts.youtube.channelId,'channel-2');assert.equal(manager.snapshot().accounts.youtube.name,'Fixture channel 2');
});

test('broadcast avatars refresh once, stay in memory and disappear on disconnect',async()=>{
  let channelCalls=0,imageCalls=0;
  const png=Buffer.from([137,80,78,71,13,10,26,10]);
  const {manager,cleanup}=fixture(undefined,async url=>{
    if(url.includes('/channels?')){channelCalls++;return {ok:true,json:async()=>({items:[{id:'my-channel',snippet:{title:'새 채널 이름',thumbnails:{default:{url:'https://yt3.ggpht.com/avatar'}}}}]})};}
    if(url.startsWith('https://yt3.ggpht.com/')){imageCalls++;return new Response(png,{headers:{'Content-Type':'image/png'}});}
    throw Error('Unexpected request');
  });
  try {
    manager.saveYoutube({channelId:'my-channel',name:'이전 이름',accessToken:'private-access',refreshToken:'private-refresh',expiresAt:Date.now()+3600000});
    await Promise.all([manager.refreshProfiles(),manager.refreshProfiles()]);await manager.refreshProfiles();
    assert.equal(channelCalls,1);assert.equal(imageCalls,1);
    assert.ok(manager.snapshot().accounts.youtube.avatar.startsWith('data:image/png;base64,'));
    assert.equal(manager.snapshot().accounts.youtube.name,'새 채널 이름');
    assert.equal(JSON.stringify(manager.snapshot()).includes('private-'),false);
    assert.equal(JSON.stringify(manager.vault.accounts).includes('data:image'),false);
    manager.beginYoutubeRemoval(true);assert.equal(manager.snapshot().accounts.youtube.avatar,'');
    await manager.refreshProfiles();assert.equal(channelCalls,1);
  } finally {cleanup();}
});

test('profile refresh never substitutes a different YouTube channel when the saved channel is missing',async()=>{
  let correct=false,imageCalls=0;
  const png=Buffer.from([137,80,78,71,13,10,26,10]);
  const {manager,cleanup}=fixture(undefined,async url=>{
    if(url.includes('/channels?'))return {ok:true,json:async()=>({items:[{id:correct?'my-channel':'another-channel',snippet:{title:correct?'自分のチャンネル':'Another channel',thumbnails:{default:{url:'https://yt3.ggpht.com/avatar'}}}}]})};
    if(url.startsWith('https://yt3.ggpht.com/')){imageCalls++;return new Response(png,{headers:{'Content-Type':'image/png'}});}
    throw Error('Unexpected profile request');
  });
  try{
    manager.saveYoutube({channelId:'my-channel',name:'Saved channel',accessToken:'fixture',expiresAt:Date.now()+3600000});
    await manager.refreshProfiles();
    assert.equal(manager.snapshot().accounts.youtube.name,'Saved channel');
    assert.equal(manager.snapshot().accounts.youtube.avatar,'');assert.equal(imageCalls,0);
    correct=true;await manager.refreshProfiles();
    assert.equal(manager.snapshot().accounts.youtube.name,'自分のチャンネル');assert.equal(imageCalls,1);
    assert.equal(manager.vault.accounts.youtube.channelId,'my-channel');
  }finally{cleanup();}
});

test('profile refresh persists a renamed CHZZK channel for a fresh AuthManager',async()=>{
  const id='e'.repeat(32);let name='Old name';
  const {manager,cleanup}=fixture(undefined,async()=>({ok:true,json:async()=>({code:200,content:{channelId:id,channelName:name}})}));
  try{
    await manager.selectChzzkChannel(id);name='New name';manager.profileImages.clear();await manager.refreshProfiles();
    assert.equal(manager.snapshot().accounts.chzzk.name,'New name');
    const restored=new AuthManager({file:manager.vault.file,storage:storage(),fetcher:async()=>{throw Error('A restart must use the stored profile');},openBrowser:async()=>{},notify:()=>{},config:manager.config});
    assert.equal(restored.snapshot().accounts.chzzk.name,'New name');
    assert.equal(restored.snapshot().accounts.chzzk.channelId,id);
  }finally{cleanup();}
});

test('profile refresh retries a CHZZK rename after an atomic storage failure',async()=>{
  const id='e'.repeat(32);let name='Old name';const rename=fs.renameSync;
  const {manager,cleanup}=fixture(undefined,async()=>({ok:true,json:async()=>({code:200,content:{channelId:id,channelName:name}})}));
  try{
    await manager.selectChzzkChannel(id);name='New name';manager.profileImages.clear();
    fs.renameSync=(from,to)=>{if(to===manager.channelFile)throw Object.assign(Error('fixture storage unavailable'),{code:'EACCES'});return rename(from,to);};
    await manager.refreshProfiles();assert.equal(manager.snapshot().accounts.chzzk.name,'Old name');
    assert.equal(JSON.parse(fs.readFileSync(manager.channelFile,'utf8')).chzzk.name,'Old name');assert.equal(manager.profileImages.has('chzzk'),false);
    fs.renameSync=rename;await manager.refreshProfiles();assert.equal(manager.snapshot().accounts.chzzk.name,'New name');
    assert.equal(JSON.parse(fs.readFileSync(manager.channelFile,'utf8')).chzzk.name,'New name');
  }finally{fs.renameSync=rename;cleanup();}
});

test('profile refresh loads a newly connected Twitch picture while a CHZZK request is still pending',async()=>{
  const held=Promise.withResolvers(),entered=Promise.withResolvers(),visible=Promise.withResolvers();
  const png=Buffer.from([137,80,78,71,13,10,26,10]);let reads=0,timer,first,second;
  const {manager,cleanup}=fixture({twitchClientId:'fixture-client'},async url=>{
    if(url.startsWith('https://api.chzzk.naver.com/')){entered.resolve();await held.promise;return {ok:true,json:async()=>({code:200,content:{channelId:'f'.repeat(32),channelName:'CHZZK'}})};}
    if(url==='https://api.twitch.tv/helix/users'){reads++;return {ok:true,json:async()=>({data:[{id:'fixture-user',display_name:'New Twitch',profile_image_url:'https://static-cdn.jtvnw.net/avatar.png'}]})};}
    if(url==='https://static-cdn.jtvnw.net/avatar.png')return new Response(png,{headers:{'Content-Type':'image/png'}});
    throw Error('Unexpected profile request');
  });
  try{
    manager.chzzk={channelId:'f'.repeat(32),name:'CHZZK'};
    first=manager.refreshProfiles();await entered.promise;
    const account={userId:'fixture-user',name:'Twitch',clientId:'fixture-client',accessToken:'fixture',expiresAt:Date.now()+3600000};
    manager.saveAccount('twitch',account);manager.twitchValidation={account,at:Date.now()};
    manager.notify=()=>{if(manager.snapshot().accounts.twitch.avatar)visible.resolve();};
    second=manager.refreshProfiles();
    await Promise.race([visible.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('new Twitch profile was blocked by the in-flight CHZZK refresh')),1200);})]);
    assert.equal(reads,1);assert.equal(manager.snapshot().accounts.twitch.name,'New Twitch');
    assert.ok(manager.snapshot().accounts.twitch.avatar.startsWith('data:image/png;base64,'));
  }finally{clearTimeout(timer);held.resolve();await Promise.allSettled([first,second]);cleanup();}
});

test('a delayed CHZZK selection cannot replace a newer selection or undo logout',async()=>{
  const a='a'.repeat(32),b='b'.repeat(32);
  for(const logout of [false,true]){
    let release,started;
    const waiting=new Promise(resolve=>{started=resolve;});
    const {manager,cleanup}=fixture(undefined,async url=>{
      const id=new URL(url).pathname.split('/').at(-1);
      if(id===a){started();await new Promise(resolve=>{release=resolve;});}
      return {ok:true,json:async()=>({code:200,content:{channelId:id,channelName:id}})};
    });
    try{
      await manager.selectChzzkChannel(b);
      const earlier=manager.selectChzzkChannel(a);await waiting;
      if(logout)await manager.logout('chzzk');else await manager.selectChzzkChannel(b);
      release();await earlier;
      assert.equal(manager.chzzk?.channelId||'',logout?'':b);
      const disk=JSON.parse(fs.readFileSync(manager.channelFile,'utf8'));
      assert.equal(disk.chzzk?.channelId||'',logout?'':b);
      assert.equal((await manager.chatConfig()).chzzkChannelId,logout?'':b);
    }finally{cleanup();}
  }
});

test('failed CHZZK avatar downloads retry on the next profile refresh',async()=>{
  const id='c'.repeat(32),png=Buffer.from([137,80,78,71,13,10,26,10]);
  let available=false,images=0;
  const {manager,cleanup}=fixture(undefined,async url=>{
    if(url.startsWith('https://api.chzzk.naver.com/'))return {ok:true,json:async()=>({code:200,content:{channelId:id,channelName:'테스트',channelImageUrl:'https://nng-phinf.pstatic.net/avatar'}})};
    images++;return available?new Response(png,{headers:{'Content-Type':'image/png'}}):new Response('',{status:503});
  });
  try{
    await manager.selectChzzkChannel(id);await manager.profileImages.get('chzzk').loading;
    assert.equal(images,2);assert.equal(manager.snapshot().accounts.chzzk.avatar,'');
    available=true;await manager.refreshProfiles();
    assert.equal(images,3);assert.ok(manager.snapshot().accounts.chzzk.avatar.startsWith('data:image/png;'));
  }finally{cleanup();}
});

test('a failed CHZZK logout or credential save preserves the selected profile image',async()=>{
  const id='d'.repeat(32),{manager,cleanup}=fixture(undefined,async()=>({ok:true,json:async()=>({code:200,content:{channelId:id,channelName:'채널'}})}));
  try{
    await manager.selectChzzkChannel(id);
    const avatar='data:image/png;base64,fixture';manager.profileImages.set('chzzk',{identity:id,at:Date.now(),avatar});
    fs.mkdirSync(manager.channelFile+'.tmp');
    await assert.rejects(manager.logout('chzzk'));
    assert.equal(manager.snapshot().accounts.chzzk.avatar,avatar);
    assert.equal(manager.snapshot().accounts.chzzk.channelId,id);
    const previous=manager.vault.save;manager.profileImages.set('twitch',{identity:'123',at:Date.now(),avatar});
    manager.vault.accounts.twitch={userId:'123',name:'트위치'};
    manager.vault.save=()=>{throw Error('test save failure');};
    assert.throws(()=>manager.saveAccount('twitch',null));manager.vault.save=previous;
    assert.equal(manager.profileImages.get('twitch').avatar,avatar);
  }finally{cleanup();}
});
test('a profile fetch completing after revocation cannot restore the avatar or account',async()=>{
  let release,started;
  const ready=new Promise(resolve=>{started=resolve;});
  const {manager,cleanup}=fixture(undefined,async()=>{
    started();await new Promise(resolve=>{release=resolve;});
    return {ok:true,json:async()=>({items:[{id:'my-channel',snippet:{title:'late',thumbnails:{}}}]})};
  });
  try {
    manager.saveYoutube({channelId:'my-channel',name:'채널',accessToken:'access',expiresAt:Date.now()+3600000});
    const pending=manager.refreshProfiles();await ready;manager.beginYoutubeRemoval(true);release();await pending;
    assert.equal(manager.snapshot().accounts.youtube.connected,false);assert.equal(manager.snapshot().accounts.youtube.avatar,'');
  } finally {cleanup();}
});
test("loopback callback rejects wrong state and only accepts one valid code", async () => {
  const callback = await listenCallback({ state: "unguessable" });
  try {
    assert.equal(
      (await fetch(`${callback.redirectUri}?code=wrong&state=bad`)).status,
      400,
    );
    assert.equal(
      (await fetch(`${callback.redirectUri}?code=valid&state=unguessable`))
        .status,
      200,
    );
    assert.equal(await callback.completed, "valid");
  } finally {
    callback.cancel();
  }
});
test("loopback cancellation and timeout release their listeners", async () => {
  const callback = await listenCallback({ state: "cancel" });
  callback.cancel();
  await assert.rejects(callback.completed, /취소/);
  const timeout = await listenCallback({ state: "timeout", timeout: 20 });
  await assert.rejects(timeout.completed, /시간/);
});
test("YouTube login uses browser PKCE, saves account and discovers live chat automatically", async () => {
  let authorization, tokenBody;
  const fakeFetch = async (url, options) => {
    if (url.includes("/token")) {
      tokenBody = new URLSearchParams(options.body);
      return {
        ok: true,
        json: async () => ({
          access_token: "secret-access",
          refresh_token: "secret-refresh",
          expires_in: 3600,
        }),
      };
    }
    if (url.includes("/channels"))
      return {
        ok: true,
        json: async () => ({
          items: [{ id: "channel", snippet: { title: "My stream" } }],
        }),
      };
    return {
      ok: true,
      json: async () => ({
        items: [{ snippet: { liveChatId: "automatic-chat" } }],
      }),
    };
  };
  const { manager, cleanup } = fixture(undefined, fakeFetch, async (url) => {
    authorization = new URL(url);
    const query = authorization.searchParams;
    const callback = new URL(query.get("redirect_uri"));
    callback.searchParams.set("state", query.get("state"));
    callback.searchParams.set("code", "fake-code");
    await fetch(callback);
  });
  try {
    await manager.login("youtube");
    assert.equal(authorization.origin, "https://accounts.google.com");
    assert.equal(
      authorization.searchParams.get("code_challenge_method"),
      "S256",
    );
    assert.equal(
      authorization.searchParams.get("code_challenge"),
      hash(tokenBody.get("code_verifier")),
    );
    assert.equal(tokenBody.get("client_secret"), "fake-desktop-secret");
    assert.equal(authorization.searchParams.has("client_secret"), false);
    assert.ok(
      !JSON.stringify(manager.snapshot()).includes("fake-desktop-secret"),
    );
    assert.ok(
      !JSON.stringify(manager.vault.accounts).includes("fake-desktop-secret"),
    );
    assert.equal(manager.snapshot().accounts.youtube.name, "My stream");
    assert.ok(!JSON.stringify(manager.snapshot()).includes("secret-access"));
    assert.equal((await manager.chatConfig()).liveChatId, "automatic-chat");
  } finally {
    cleanup();
  }
});
test("YouTube refresh is shared by concurrent requests", async () => {
  let count = 0;
  const { manager, cleanup } = fixture(undefined, async (_url, options) => {
    count++;
    assert.equal(
      new URLSearchParams(options.body).get("refresh_token"),
      "refresh-old",
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    return {
      ok: true,
      json: async () => ({
        access_token: "access-new",
        refresh_token: "refresh-new",
        expires_in: 86400,
      }),
    };
  });
  try {
    manager.vault.accounts.youtube = {
      name: "CHZZK",
      accessToken: "expired",
      refreshToken: "refresh-old",
      expiresAt: 0,
    };
    assert.deepEqual(
      await Promise.all([
        manager.getAccess("youtube"),
        manager.getAccess("youtube"),
      ]),
      ["access-new", "access-new"],
    );
    assert.equal(count, 1);
    assert.equal(manager.vault.accounts.youtube.refreshToken, "refresh-new");
  } finally {
    cleanup();
  }
});
test("invalid refresh grants clear the account instead of retrying indefinitely", async () => {
  const { manager, cleanup } = fixture(undefined, async () => ({
    ok: false,
    status: 400,
    json: async () => ({ error: "invalid_grant" }),
  }));
  try {
    manager.vault.accounts.youtube = {
      accessToken: "old",
      refreshToken: "expired",
      expiresAt: 0,
    };
    await assert.rejects(() => manager.getAccess("youtube"), /다시 연결/);
    assert.equal(manager.snapshot().accounts.youtube.connected, false);
  } finally {
    cleanup();
  }
});
test("missing app credentials do not open a misleading login page", async () => {
  let opened = false;
  const { manager, cleanup } = fixture(
    { youtubeClientId: "" },
    fetch,
    async () => {
      opened = true;
    },
  );
  try {
    await assert.rejects(() => manager.login("youtube"), /개발자 등록/);
    assert.equal(opened, false);
  } finally {
    cleanup();
  }
});
test("vault never falls back to plaintext storage", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "assist-vault-"));
  const file = path.join(directory, "auth");
  try {
    const vault = new CredentialVault(file, {
      isEncryptionAvailable: () => false,
    });
    vault.accounts = { secret: "token" };
    assert.throws(() => vault.save(), /보안 저장소/);
    assert.equal(fs.existsSync(file), false);
  } finally {
    removeFixture(directory);
  }
});

test("public CHZZK selection works without encryption or developer credentials and restores", async () => {
  const id = "a".repeat(32);
  const { manager, cleanup } = fixture(
    { youtubeClientId: "" },
    async (url, options) => {
      assert.ok(url.endsWith("/" + id));
      assert.equal(options.headers.Cookie, undefined);
      assert.equal(options.headers.Authorization, undefined);
      return {
        ok: true,
        json: async () => ({
          code: 200,
          content: { channelId: id, channelName: "Public channel" },
        }),
      };
    },
  );
  try {
    manager.vault.storage = { isEncryptionAvailable: () => false };
    await manager.selectChzzkChannel("https://chzzk.naver.com/live/" + id);
    assert.equal(manager.snapshot().accounts.chzzk.name, "Public channel");
    const saved = JSON.parse(fs.readFileSync(manager.channelFile, "utf8"));
    assert.deepEqual(saved, {
      chzzk: { channelId: id, name: "Public channel" },
    });
    const restored = new AuthManager({
      file: manager.vault.file,
      storage: storage(),
      openBrowser: async () => {},
      notify: () => {},
      config: { youtubeClientId: "" },
    });
    assert.equal((await restored.chatConfig()).chzzkChannelId, id);
    await restored.logout("chzzk");
    assert.equal(restored.snapshot().accounts.chzzk.connected, false);
  } finally {
    cleanup();
  }
});
test("CHZZK reselection loads the selected picture and ignores an earlier channel's late response", async () => {
  const first = "a".repeat(32), second = "b".repeat(32);
  const reads = [];
  const png = Buffer.from([137,80,78,71,13,10,26,10]);
  let releaseFirst;
  const {manager,cleanup} = fixture(undefined, async url => {
    if (url.startsWith("https://api.chzzk.naver.com/")) {
      const id = url.split("/").at(-1);
      return {ok:true, json:async () => ({code:200, content:{channelId:id, channelName:id, channelImageUrl:"https://nng-phinf.pstatic.net/" + id}})};
    }
    const image = new URL(url);
    assert.equal(image.searchParams.get("type"), "f120_120");
    reads.push(image.pathname.slice(1));
    if (image.pathname === "/" + first) await new Promise(resolve => {releaseFirst = resolve;});
    return new Response(Buffer.concat([png,Buffer.from(image.pathname)]), {headers:{"Content-Type":"image/png"}});
  });
  try {
    await manager.selectChzzkChannel(first);
    const slow = manager.refreshProfiles();
    await manager.selectChzzkChannel(second);
    releaseFirst();
    await slow;
    await manager.refreshProfiles();
    const avatar = manager.snapshot().accounts.chzzk.avatar;
    assert.equal(avatar, "data:image/png;base64," + Buffer.concat([png, Buffer.from("/" + second)]).toString("base64"));
    await manager.selectChzzkChannel(second);
    assert.equal(manager.snapshot().accounts.chzzk.avatar, avatar);
    await manager.refreshProfiles();
    assert.deepEqual(reads, [first, second, second]);
  } finally { cleanup(); }
});

test("YouTube API failure does not prevent public CHZZK collection", async () => {
  const { manager, cleanup } = fixture(undefined, async () => ({
    ok: false,
    status: 403,
    json: async () => ({ error: "forbidden" }),
  }));
  try {
    manager.chzzk = { channelId: "b".repeat(32), name: "Public" };
    manager.vault.accounts.youtube = {
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: Date.now() + 3600000,
    };
    const config = await manager.chatConfig();
    assert.equal(config.chzzkChannelId, "b".repeat(32));
    assert.equal(config.youtube, false);
    assert.match(config.youtubeStatus, /403/);
  } finally {
    cleanup();
  }
});
test("revocation intent during token refresh cannot resurrect a disconnected account", async () => {
  let resolve;
  const { manager, cleanup } = fixture(
    undefined,
    async () =>
      new Promise((yes) => {
        resolve = yes;
      }),
  );
  try {
    manager.vault.accounts.youtube = {
      accessToken: "old",
      refreshToken: "refresh",
      expiresAt: 0,
    };
    const pending = manager.getAccess("youtube");
    manager.beginYoutubeRemoval();
    resolve({
      ok: true,
      json: async () => ({ access_token: "new", expires_in: 3600 }),
    });
    await assert.rejects(pending, /변경/);
    assert.equal(manager.snapshot().accounts.youtube.connected, false);
  } finally {
    cleanup();
  }
});
test("storage failure restores the previous in-memory account", () => {
  const { manager, cleanup } = fixture();
  try {
    const old = { accessToken: "old" };
    manager.vault.accounts.youtube = old;
    manager.vault.storage = { isEncryptionAvailable: () => false };
    assert.throws(
      () => manager.saveYoutube({ accessToken: "new" }),
      /보안 저장소/,
    );
    assert.equal(manager.vault.accounts.youtube, old);
  } finally {
    cleanup();
  }
});

test("missing Desktop client secret prevents opening an incomplete login", async () => {
  let opened = false;
  const { manager, cleanup } = fixture(
    { youtubeClientId: "fake" },
    fetch,
    async () => {
      opened = true;
    },
  );
  try {
    assert.equal(manager.snapshot().accounts.youtube.configured, false);
    await assert.rejects(() => manager.login("youtube"), /Client Secret/);
    assert.equal(opened, false);
  } finally {
    cleanup();
  }
});
test("developer local settings update without restarting or exposing the secret", async () => {
  const { manager, cleanup } = fixture();
  const file = path.join(path.dirname(manager.vault.file), ".env.local");
  manager.devConfigFile = file;
  fs.writeFileSync(
    file,
    "STREAMER_ASSIST_GOOGLE_CLIENT_ID=local-id\nSTREAMER_ASSIST_GOOGLE_CLIENT_SECRET=\n",
  );
  try {
    assert.equal(manager.snapshot().accounts.youtube.configured, false);
    fs.writeFileSync(
      file,
      "STREAMER_ASSIST_GOOGLE_CLIENT_ID=local-id\nSTREAMER_ASSIST_GOOGLE_CLIENT_SECRET=private-test-value\n",
    );
    const snapshot = manager.snapshot();
    assert.equal(snapshot.accounts.youtube.configured, true);
    assert.ok(!JSON.stringify(snapshot).includes("private-test-value"));
    let body;
    manager.fetcher = async (_url, options) => {
      body = new URLSearchParams(options.body);
      return {
        ok: true,
        json: async () => ({ access_token: "fake", refresh_token: "fake" }),
      };
    };
    await manager.googleToken("refresh_token", {
      refresh_token: "fake-refresh",
    });
    assert.equal(body.get("client_id"), "local-id");
    assert.equal(body.get("client_secret"), "private-test-value");
    fs.writeFileSync(
      file,
      "STREAMER_ASSIST_GOOGLE_CLIENT_ID=local-id\nSTREAMER_ASSIST_GOOGLE_CLIENT_SECRET=\n",
    );
    assert.equal(manager.snapshot().accounts.youtube.configured, false);
  } finally {
    cleanup();
  }
});

test("release OAuth config enables Desktop login without exposing the app client secret in account state", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "assist-oauth-"));
  try {
    const configFile = path.join(directory, "oauth-client.json");
    fs.writeFileSync(
      configFile,
      JSON.stringify({
        youtubeClientId: "release.apps.googleusercontent.com",
        youtubeClientSecret: "fake-release-client-secret",
      }),
    );
    const manager = new AuthManager({
      file: path.join(directory, "accounts.enc"),
      storage: storage(),
      openBrowser: () => {},
      notify: () => {},
      releaseConfigFile: configFile,
    });
    assert.equal(manager.snapshot().accounts.youtube.configured, true);
    assert.ok(
      !JSON.stringify(manager.snapshot()).includes(
        "fake-release-client-secret",
      ),
    );
  } finally {
    removeFixture(directory);
  }
});
