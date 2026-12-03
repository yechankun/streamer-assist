// Real app cleanup and IPC with isolated credentials and local-only collectors.
const {app,safeStorage,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,selected=process.env.STREAMER_ASSIST_YOUTUBE_DERIVED_CASE||process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['156','355'].includes(selected));
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:selected==='156',trayEnabled:false}));
fs.writeFileSync(path.join(profile,'channels.json'),JSON.stringify({chzzk:{channelId:'a'.repeat(32),name:'Fixture CHZZK'}}));
dialog.showMessageBox=async()=>({response:1});require('node:crypto').randomInt=()=>0;
let platforms,monitor,title='YouTube original private title',phase='startup';
const oauth=require('../electron/oauth.cjs');
oauth.AuthManager=class extends oauth.AuthManager{constructor(options){super({...options,fetcher:async url=>{
  assert.equal(url,'https://oauth2.googleapis.com/revoke');return{ok:true,status:200};
}});}};
const readers=require('../electron/broadcast-monitor.cjs');
readers.BroadcastReaders=class extends readers.BroadcastReaders{async read(channel,now){return{...channel,live:channel.platform==='youtube'||selected==='355',
  title:channel.platform==='youtube'?title:'CHZZK retained title',broadcastId:'fixture-'+channel.platform,liveChatId:channel.platform==='youtube'?'fixture-live-chat':undefined,
  chatChannelId:'fixture-chat',startedAt:now-60000,viewers:3};}};
readers.BroadcastMonitor=class extends readers.BroadcastMonitor{constructor(...args){super(...args);monitor=this;}};
require('../electron/chzzk.cjs').PublicChat=class{constructor(options){this.options=options;this.closed=false;}async connect(){this.options.onStatus('연결됨');}disconnect(){this.closed=true;}};
require('../electron/youtube-stream.cjs').YouTubeStream=class{constructor(options){this.options=options;this.done=Promise.withResolvers();}start(){this.options.onReady();return this.done.promise;}disconnect(){this.done.resolve();}};
const platformModule=require('../electron/platforms.cjs');
platformModule.Platforms=class extends platformModule.Platforms{constructor(...args){super(...args);platforms=this;}};
app.whenReady().then(()=>{
  const consent=require('../electron/youtube-consent.cjs'),vault=new oauth.CredentialVault(path.join(profile,'accounts.enc'),safeStorage);
  vault.accounts={youtube:{channelId:'fixture-youtube',name:'Fixture',accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:Date.now()+3600000,authorizationCheckedAt:Date.now(),profileCheckedAt:Date.now()},
    youtubeConsent:consent.acceptance({version:consent.version,terms:true,privacy:true,retention:true})};vault.save();
});
const timeout=setTimeout(()=>{console.error('YouTube derived cleanup timeout: '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_event,win)=>win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
  const call=async(action,payload={})=>{const reply=await js((a,p)=>window.assist.call(a,p),action,payload);assert.ok(reply.ok,reply.error);return reply.data;};
  try{
    await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'renderer');
    const engine=platforms.engine;
    if(selected==='156'){
      phase='renamed automatic YouTube title';await waitFor(()=>engine.current?.title==='YouTube original private title','automatic YouTube recording');
      const id=engine.current.id;title='YouTube replacement private title';await monitor.poll();
      await waitFor(()=>engine.current.sources.some(source=>source.title===title),'updated broadcast source title');
      await call('auth-youtube-revoke');
      const session=[engine.current,...engine.sessions].find(session=>session?.id===id);
      console.log('Automatic title after cleanup: '+JSON.stringify({title:session?.title,sources:session?.sources?.map(source=>source.platform)}));
      assert.equal(session?.title,'방송 기록');
      const saved=JSON.stringify(engine.persisted());assert.ok(!saved.includes('YouTube original private title'));assert.ok(!saved.includes('YouTube replacement private title'));
      const disk=JSON.stringify(new(require('../electron/record-store.cjs').RecordStore)(profile,safeStorage).load());
      assert.ok(!disk.includes('YouTube original private title'));assert.ok(!disk.includes('YouTube replacement private title'));
      console.log('PASS #156: renaming does not hide the source of an automatic YouTube title from cleanup.');
    }else{
      phase='remaining-platform exclusion after mixed history removal';
      await waitFor(()=>platforms.status.chzzk==='연결됨'&&platforms.status.youtube==='연결됨','mixed platform collectors');
      await call('draw-animations-set',{enabled:false});
      const raffle=await call('raffle-start',{title:'R',platforms:['chzzk','youtube'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:true,timerSeconds:null});
      assert.equal(engine.current,null);
      for(const [platform,userId]of [['chzzk','a'],['chzzk','b'],['youtube','y']])platforms.receive({platform,userId,name:userId,id:userId,text:'unrecorded '+platform+':'+userId,timestamp:Date.now()});
      await platforms.drain();const first=await call('raffle-draw');assert.equal(first.winner.key,'chzzk:a');
      const read=()=>new(require('../electron/record-store.cjs').RecordStore)(profile,safeStorage).load();assert.ok(JSON.stringify(read().liveChatOpenings).includes('unrecorded youtube:y'));
      await call('auth-youtube-revoke');await settleUI(win);
      const openings=read().liveChatOpenings;assert.ok(!JSON.stringify(openings).includes('unrecorded youtube:y'));assert.deepEqual(openings.rows.map(row=>row.key),['chzzk:a','chzzk:b']);assert.equal(new(require('../electron/engine.cjs').Engine)(read()).audience.lastChats.get('chzzk:b').text,'unrecorded chzzk:b');
      const roster=await call('raffle-participants',{id:engine.audience.raffle.id});
      const a=roster.participants.find(person=>person.key==='chzzk:a');
      console.log('Exclusion after cleanup: '+JSON.stringify({draws:engine.audience.raffle.draws.length,excluded:a?.eligible===false,eligible:engine.audience.eligible().map(person=>person.key)}));
      assert.equal(engine.audience.raffle.draws.length,0);assert.equal(a.eligible,false);
      assert.ok(!roster.participants.some(person=>person.platform==='youtube'));
      const next=await call('raffle-draw');assert.equal(next.winner.key,'chzzk:b');
      await call('raffle-winner-close',{id:next.id});
      const opened=await js(()=>window.assist.workspace('open',{id:'raffle'}));assert.ok(opened.ok,opened.error);await settleUI(win);
      await waitFor(()=>js(()=>document.querySelector('[aria-label="치지직 · a 채팅 열기"]')?.classList.contains('ineligible')),'actual rendered excluded participant');
      assert.equal(await js(()=>!!document.querySelector('[aria-label="YouTube · y 채팅 열기"]')),false);
      console.log('PASS #355: roster exclusion agrees with the real next draw after mixed history removal.');
    }
    clearTimeout(timeout);console.log('PASS: derived YouTube title/exclusion cleanup.');app.quit();
  }catch(error){clearTimeout(timeout);console.error('FAIL '+phase+': '+error.stack);app.exit(1);}
}));
require('../electron/main.cjs');
