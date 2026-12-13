// Actual tabs/windows, React input, IPC, encrypted rounds and process restart.
// Platform configuration/YouTube publishing are local fixtures; no network/audio.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor,settleUI,assertLayout}=require('./layout-check.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE,mode=process.env.STREAMER_ASSIST_WORKSPACE_RESTART;
assert.ok(profile);assert.ok(['246','247','388','529-0','529-1','532','427-donation','427-raffle'].includes(mode));
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
if(mode!=='529-1')fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false,chatSpeechEnabled:false}));
process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
global.fetch=async()=>{throw Error('External HTTP disabled in poll draft fixture');};
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels=()=>[];
let engine,controller,main,phase='startup',published=0;const snapshots=new Map();
const wm=require('../electron/workspace-windows.cjs');wm.WorkspaceWindows=class extends wm.WorkspaceWindows{constructor(...args){super(...args);controller=this;}};
const pm=require('../electron/platforms.cjs');pm.Platforms=class extends pm.Platforms{
 constructor(...args){super(...args);engine=this.engine;this.status.chzzk='연결됨';}
 pollConfiguration(targets,{youtubeMethod}){assert.ok(targets.length&&targets.every(id=>['chzzk','youtube'].includes(id)));return{mode:targets.includes('youtube')&&youtubeMethod==='native'?'native':'chat',platforms:targets};}
 async publishPoll(poll){published++;return{id:'fixture-poll',question:poll.question,options:poll.options,active:true,counts:[0,0]};}
 async refreshPoll(){}
 async endPoll(){return{active:false,counts:[0,0]};}
};
const js=async(win,fn,...args)=>{const reply=await win.webContents.executeJavaScript('(async()=>{try{return{ok:true,value:await ('+fn+')(...'+JSON.stringify(args)+')};}catch(error){return{ok:false,error:error.stack};}})()');assert.ok(reply.ok,reply.error);return reply.value;};
const call=async(win,a,p={})=>{const r=await js(win,(a,p)=>window.assist.call(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
const workspace=async(win,a,p={})=>{const r=await js(win,(a,p)=>window.assist.workspace(a,p),a,p);assert.ok(r.ok,r.error);return r.data;};
const active='main:not([hidden]) ';
const open=async(win,id)=>{const opened=await workspace(win,'open',{id});await waitFor(()=>js(win,id=>!!document.querySelector('[data-workspace-instance="'+id+'"]:not([hidden])'),opened.id),'open '+opened.id);await settleUI(win);return opened.id;};
const click=async(win,s)=>{await js(win,s=>{const el=document.querySelector(s);if(!el||el.disabled)throw Error('Missing or disabled '+s);el.click();},s);await settleUI(win);};
const textClick=async(win,text)=>{await js(win,text=>{const el=[...document.querySelectorAll('main:not([hidden]) button')].find(el=>el.textContent.trim()===text);if(!el||el.disabled)throw Error('Missing or disabled '+text);el.click();},text);await settleUI(win);};
const input=async(win,label,value)=>{await js(win,(label,value)=>{const el=document.querySelector('main:not([hidden]) [aria-label="'+label+'"]')||document.querySelector('.live-options-dialog [aria-label="'+label+'"]');if(!el)throw Error('Missing input '+label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));},label,value);await settleUI(win);};
const checkbox=async(win,label,enabled)=>{await js(win,(label,enabled)=>{const box=[...document.querySelectorAll('main:not([hidden]) label')].find(el=>el.textContent.trim().startsWith(label))?.querySelector('input[type="checkbox"]');if(!box)throw Error('Missing checkbox '+label);if(box.checked!==enabled)box.click();},label,enabled);await settleUI(win);};
const toolSettings=async win=>{await js(win,()=>document.querySelectorAll('main:not([hidden]) details.tool-settings').forEach(el=>{el.open=true;}));await settleUI(win);};
const ownDraft=(id,scope)=>Object.fromEntries(Object.entries(controller.draft(id)).filter(([key])=>(scope==='raffle'?['title','entryMode','keyword','subscribersOnly','excludeWinners','platforms','timerEnabled','seconds']:['question','options','prefix','currency','price','plural','startHidden','timerEnabled','timerMinutes','timerSeconds','platforms']).some(field=>key===scope+'.'+field)));
const details=async win=>{await js(win,()=>{const el=document.querySelector('main:not([hidden]) details.poll-help');if(el)el.open=true;});await settleUI(win);};
const defaults=win=>js(win,()=>({prefix:localStorage.getItem('streamer-assist-vote-prefix'),method:localStorage.getItem('streamer-assist-youtube-poll-method')}));
const fields=(win,id)=>{const d=controller.draft(id);return{startHidden:d['page.pollStartHidden'],question:d['page.question'],options:d['page.options']?.map(row=>row.text),prefix:d['page.chatPrefix'],enabled:d['page.pollTimerEnabled'],minutes:d['page.pollMinutes'],seconds:d['page.pollSeconds']};};
const prepare=async(win,prefix='!다음')=>{await open(win,'poll');await input(win,'투표 질문','다음 방송 선곡');await input(win,'선택지 1','발라드');await input(win,'선택지 2','록');await details(win);await input(win,'채팅 투표 접두어',prefix);};
const fresh=async win=>{const result=await workspace(win,'new-tab',{kind:'poll'});await open(win,result.id);await details(win);return result.id;};
const child=async win=>{const before=new Set(BrowserWindow.getAllWindows());await workspace(win,'new-window',{id:'timeline'});await waitFor(()=>BrowserWindow.getAllWindows().some(row=>!before.has(row)),'second window');const other=BrowserWindow.getAllWindows().find(row=>!before.has(row));await waitFor(()=>js(other,()=>!!document.querySelector('[data-workspace-ready="true"]')),'second ready');other.showInactive();return other;};
const startUI=async win=>{await textClick(win,'투표 시작');await waitFor(()=>engine.poll?.active,'UI started poll');};
async function verifyHiddenResult(win) {
  await waitFor(()=>js(win,()=>!!document.querySelector('main:not([hidden]) .broadcast-poll.results-hidden')),'hidden from start');
  const status=await js(win,()=>{
    const panel=document.querySelector('main:not([hidden]) .broadcast-poll');
    return {
      total:panel.querySelector('.broadcast-stats strong').textContent,
      exposed:panel.querySelectorAll('[role="meter"],.poll-rank,.broadcast-tally b').length,
      widths:[...panel.querySelectorAll('.broadcast-fill')].map(fill=>fill.style.width)
    };
  });
  assert.equal(status.total,'비공개');assert.equal(status.exposed,0);
  assert.ok(status.widths.every(width=>width==='0%'));
}
async function verifyNextRaffle(win) {
  phase='prepare, cancel and explicitly replace the previous roster';
  await input(win,'추첨 제목','기존 탭 초안');
  const saved=ownDraft('raffle','raffle'),tools=engine.audience;
  const current=tools.startRaffle({title:'원래 제목',entryMode:'keyword',keyword:'!선물',platforms:['chzzk'],subscribersOnly:true,excludeWinners:false,timerSeconds:90});
  tools.ingest({platform:'chzzk',name:'샘플',userId:'sample',id:'sample-message',subscriber:true,text:'!선물'});
  const draw=tools.drawRaffle(true);tools.closeWinnerChat(draw.id);
  tools.configureRaffle({id:current.id,changes:{title:'수정한 제목',keyword:'!새선물'}});
  await call(win,'state');
  await waitFor(()=>js(win,()=>!!document.querySelector('main:not([hidden]) .raffle-reset')),'completed shared raffle');
  await textClick(win,'다음 모집 준비');await toolSettings(win);
  const form=await js(win,()=>{
    const root=document.querySelector('main:not([hidden]) .raffle-page');
    return {
      title:root.querySelector('[aria-label="추첨 제목"]').value,
      keyword:root.querySelector('[aria-label="추첨 참여 키워드"]').value,
      filters:[...root.querySelectorAll('.raffle-filters input')].map(box=>box.checked),
      seconds:root.querySelector('[aria-label="자동 종료 시간"]').value,
      warning:root.querySelector('.audience-form-bottom').textContent
    };
  });
  assert.equal(form.title,'수정한 제목');assert.equal(form.keyword,'!새선물');
  assert.deepEqual(form.filters,[true,false]);assert.equal(form.seconds,'90');
  assert.match(form.warning,/이전 명단과 당첨 기록/);
  await input(win,'추첨 제목','취소할 변경');await textClick(win,'취소하고 이전 모집으로');
  assert.equal(tools.raffle.id,current.id);assert.equal(tools.raffle.title,'수정한 제목');
  assert.equal(tools.candidates.size,1);assert.equal(tools.raffle.latestDraw.id,draw.id);
  assert.deepEqual(ownDraft('raffle','raffle'),saved);
  await textClick(win,'다음 모집 준비');await input(win,'추첨 제목','새 회차');
  await textClick(win,'새 모집 시작');
  await waitFor(()=>tools.raffle?.active && tools.raffle.id!==current.id,'fresh roster with edited title');
  assert.equal(tools.raffle.title,'새 회차');assert.deepEqual(tools.raffle.config,{...current.config,keyword:'!새선물'});
  assert.equal(tools.raffle.endsAt-tools.raffle.openedAt,90000);
  assert.equal(tools.candidates.size,0);assert.equal(tools.raffle.draws.length,0);
  assert.deepEqual(ownDraft('raffle','raffle'),saved);
  await call(win,'raffle-stop',{id:tools.raffle.id});
}
const vote=(prefix)=>{engine.ingest({platform:'chzzk',id:'vote-'+Date.now(),userId:'fixture-voter',name:'Fixture voter',text:prefix+'2',timestamp:Date.now()});};
const timer=setTimeout(()=>{console.error('Poll drafts timeout '+mode+': '+phase);app.exit(1);},50000);
app.on('browser-window-created',(_,win)=>{
 win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
 const web=win.webContents,send=web.send.bind(web);web.send=(channel,...args)=>{
  if(channel==='assist:workspace-state')snapshots.set(win,args[0]);
  if(channel==='assist:state'){const state=args[0];args[0]={...state,auth:{...state.auth,accounts:Object.fromEntries(['chzzk','youtube'].map(id=>[id,{configured:true,connected:true,name:'Fixture '+id}]))},connections:{chzzk:'연결됨',youtube:'연결됨',twitch:'미연결'},livePlatforms:{chzzk:true,youtube:true,twitch:false}};}
  return send(channel,...args);
 };
 if(main)return;main=win;web.once('did-finish-load',async()=>{
  try{
   await waitFor(()=>js(win,()=>!!document.querySelector('[data-workspace-ready="true"]')),'main ready');win.showInactive();
   if(mode==='427-donation'){
    phase='pending donation draft versus another window';await open(win,'donation');await toolSettings(win);await input(win,'도네 투표 질문','다음 방송 선곡');await input(win,'도네 선택지 1','발라드');await input(win,'도네 선택지 2','록');await input(win,'도네 투표 접두어','!선곡');await input(win,'도네 투표 금액','7000');await checkbox(win,'자동 종료 타이머',true);await input(win,'자동 종료 분','0');await input(win,'자동 종료 초','35');await checkbox(win,'처음부터 결과 가리기',true);const before=ownDraft('donation','donation');await open(win,'home');const other=await child(win);await open(other,'donation');await toolSettings(other);await input(other,'도네 투표 질문','오늘 방송 게임');await input(other,'도네 선택지 1','사과');await input(other,'도네 선택지 2','배');await input(other,'도네 투표 접두어','!골라');await input(other,'도네 투표 금액','2000');await textClick(other,'금액 배수');await checkbox(other,'자동 종료 타이머',true);await input(other,'자동 종료 분','2');await input(other,'자동 종료 초','0');await textClick(other,'도네 투표 시작');await waitFor(()=>engine.audience.donationPoll?.active,'other donation started');await call(win,'state');await settleUI(win);const after=ownDraft('donation','donation');console.log('Donation draft after another start: '+JSON.stringify({before,after}));assert.deepEqual(after,before);
    await new Promise(r=>setTimeout(r,10));engine.ingest({platform:'chzzk',id:'old-donation',userId:'donor-old',name:'Old donor',kind:'donation',currency:'KRW',amountMicros:4e9,text:'!골라2',timestamp:Date.now()});assert.deepEqual(engine.audience.donationPoll.counts,[0,2]);const old=engine.audience.donationPoll;await call(other,'donation-update',{id:old.id,revision:old.settingsRevision||0,question:old.question,options:old.options,optionIndices:[0,1],platforms:old.platforms,chatPrefix:'!현재',currency:'KRW',minimumMicros:2e9,plural:true});await call(win,'state');await settleUI(win);assert.deepEqual(ownDraft('donation','donation'),before,'live edits must preserve the next donation draft');await call(other,'donation-stop',{id:old.id});await call(win,'state');await open(win,'donation');await textClick(win,'투표 설정');assert.equal(await js(win,()=>document.querySelector('main:not([hidden]) [aria-label="도네 투표 질문"]').value),'다음 방송 선곡');await textClick(win,'도네 투표 시작');await waitFor(()=>engine.audience.donationPoll?.id!==old.id,'next donation started');const next=engine.audience.donationPoll;assert.equal(next.question,'다음 방송 선곡');assert.deepEqual(next.options,['발라드','록']);assert.deepEqual(next.donation,{currency:'KRW',minimumMicros:7e9,plural:false});assert.equal(next.chatPrefix,'!선곡');assert.equal(next.endsAt-next.openedAt,35000);await new Promise(r=>setTimeout(r,10));engine.ingest({platform:'chzzk',id:'next-donation',userId:'donor-next',name:'Next donor',kind:'donation',currency:'KRW',amountMicros:7e9,text:'!선곡1',timestamp:Date.now()});assert.deepEqual(next.counts,[1,0]);
    assert.equal(next.resultsHidden,true);
    await call(win,'donation-stop',{id:next.id});await verifyHiddenResult(win);
    await textClick(win,'새 투표');assert.equal(await js(win,()=>document.querySelector('main:not([hidden]) [aria-label="도네 투표 질문"]').value),'');
   }else if(mode==='427-raffle'){
    phase='pending raffle draft versus start and reset in another window';await open(win,'raffle');await toolSettings(win);await input(win,'추첨 제목','다음 방송 경품');await textClick(win,'참여 키워드');await input(win,'추첨 참여 키워드','!경품');await checkbox(win,'구독자·멤버십만 참여',true);await checkbox(win,'자동 종료 타이머',true);await input(win,'자동 종료 시간','45');const before=ownDraft('raffle','raffle');await open(win,'home');const other=await child(win);await open(other,'raffle');await toolSettings(other);await input(other,'추첨 제목','오늘 방송 선물');await textClick(other,'참여 키워드');await input(other,'추첨 참여 키워드','!선물');await checkbox(other,'자동 종료 타이머',true);await input(other,'자동 종료 시간','120');await textClick(other,'참여자 모집 시작');await waitFor(()=>engine.audience.raffle?.active,'other raffle started');await call(win,'state');await settleUI(win);const after=ownDraft('raffle','raffle');console.log('Raffle draft after another start: '+JSON.stringify({before,after}));assert.deepEqual(after,before);
    await new Promise(r=>setTimeout(r,10));engine.ingest({platform:'chzzk',id:'old-entry',userId:'old-person',name:'Old person',subscriber:false,text:'!선물',timestamp:Date.now()});assert.equal(engine.audience.getRaffleParticipants({id:engine.audience.raffle.id}).participants.length,1);await call(other,'raffle-configure',{id:engine.audience.raffle.id,changes:{keyword:'!현재'}});await call(win,'state');await settleUI(win);assert.deepEqual(ownDraft('raffle','raffle'),before,'live changes must preserve the next raffle draft');await call(other,'raffle-stop',{id:engine.audience.raffle.id});await textClick(other,'추첨 초기화');await waitFor(()=>!engine.audience.raffle,'other reset');await call(win,'state');await settleUI(win);assert.deepEqual(ownDraft('raffle','raffle'),before,'reset elsewhere must preserve the pending draft');assert.equal(await js(other,()=>document.querySelector('main:not([hidden]) [aria-label="추첨 제목"]').value),'','explicit reset clears its own form');await open(win,'raffle');await textClick(win,'참여자 모집 시작');await waitFor(()=>engine.audience.raffle?.active,'next raffle started');const next=engine.audience.raffle;assert.equal(next.title,'다음 방송 경품');assert.equal(next.config.keyword,'!경품');assert.equal(next.config.subscribersOnly,true);assert.equal(next.endsAt-next.openedAt,45000);await new Promise(r=>setTimeout(r,10));for(const subscriber of [false,true])engine.ingest({platform:'chzzk',id:'next-'+subscriber,userId:'person-'+subscriber,name:'Person '+subscriber,subscriber,text:'!경품',timestamp:Date.now()});assert.equal(engine.audience.getRaffleParticipants({id:next.id}).participants.length,1);assert.equal(engine.audience.getRaffleParticipants({id:next.id}).participants[0].subscriber,true);await call(win,'raffle-stop',{id:next.id});await textClick(win,'추첨 초기화');assert.equal(await js(win,()=>document.querySelector('main:not([hidden]) [aria-label="추첨 제목"]').value),'');
    await verifyNextRaffle(win);
   }else if(mode==='246'){
    phase='clone old prefix without changing shared defaults';await prepare(win,'!이전');const other=await child(win);await prepare(other,'!최신');await fresh(other);assert.equal((await defaults(win)).prefix,'!최신');
    await workspace(win,'new-tab',{id:'poll'});await settleUI(win);const actual=await defaults(win);console.log('Defaults after cloning old tab: '+JSON.stringify(actual));assert.equal(actual.prefix,'!최신');
    await fresh(other);assert.equal(await js(other,()=>document.querySelector('main:not([hidden]) [aria-label="채팅 투표 접두어"]').value),'!최신');await input(other,'투표 질문','Fresh default');await input(other,'선택지 1','A');await input(other,'선택지 2','B');await startUI(other);await new Promise(r=>setTimeout(r,10));vote('!최신');assert.deepEqual(engine.poll.counts,[0,1]);
   }else if(mode==='247'||mode==='388'){
    phase='hidden next-round draft while another window starts/edits';await prepare(win);await click(win,active+'.poll-timer-settings input[type="checkbox"]');await input(win,'자동 종료 분','0');await input(win,'자동 종료 초','3');await checkbox(win,'처음부터 결과 가리기',true);const before=fields(win,'poll');await open(win,'settings');const other=await child(win);
    engine.createPoll('오늘 방송 게임',['사과','배'],'chat',['chzzk'],'!투표',300);await call(other,'state');await call(win,'state');await open(other,'poll');
    if(mode==='388'){await click(other,active+'.broadcast-toolbar button');await waitFor(()=>js(other,()=>!!document.querySelector('.live-options-dialog[open]')),'live options');await input(other,'진행 중 투표 접두어','!골라');await click(other,'.live-options-dialog button[type="submit"]');await waitFor(()=>engine.poll.chatPrefix==='!골라','edited running round');assert.equal(engine.poll.settingsRevision,1);await call(win,'state');}
    await settleUI(win);const after=fields(win,'poll');console.log('Hidden draft '+mode+': '+JSON.stringify({before,after}));assert.deepEqual(after,before);
    await call(other,'poll-stop',{id:engine.poll.id});await call(win,'state');await open(win,'poll');await textClick(win,'투표 설정');await details(win);assert.equal(await js(win,()=>document.querySelector('main:not([hidden]) [aria-label="투표 질문"]').value),before.question);
    await startUI(win);const duration=(engine.poll.endsAt-engine.poll.openedAt)/1000;assert.equal(duration,3);assert.equal(engine.poll.question,before.question);assert.deepEqual(engine.poll.options,before.options);assert.equal(engine.poll.chatPrefix,before.prefix);console.log('Actual next poll: '+JSON.stringify({duration,question:engine.poll.question,prefix:engine.poll.chatPrefix}));
    assert.equal(engine.poll.resultsHidden,true);await verifyHiddenResult(win);
   }else if(mode==='529-0'){
    phase='save older edited round beside newer defaults';await prepare(win,'!지난');engine.createPoll('지난 질문',['사과','배'],'chat',['chzzk'],'!처음',null);await call(win,'state');await call(win,'poll-update',{id:engine.poll.id,revision:0,question:engine.poll.question,options:engine.poll.options,optionIndices:[0,1],platforms:['chzzk'],chatPrefix:'!지난'});assert.equal(engine.poll.settingsRevision,1);await call(win,'poll-stop',{id:engine.poll.id});await open(win,'home');
    const other=await child(win);await prepare(other,'!다음');await open(other,'home');assert.equal((await defaults(win)).prefix,'!다음');console.log('Saved defaults before actual restart: '+JSON.stringify(await defaults(win)));
   }else if(mode==='529-1'){
    phase='restored old tabs must not write shared defaults';await call(win,'state');await settleUI(win);assert.equal(engine.poll.settingsRevision,1);assert.equal(engine.poll.chatPrefix,'!지난');const actual=await defaults(win);console.log('Restored defaults: '+JSON.stringify(actual));assert.equal(actual.prefix,'!다음');await fresh(win);await input(win,'투표 질문','새 방송');await input(win,'선택지 1','A');await input(win,'선택지 2','B');await startUI(win);await new Promise(r=>setTimeout(r,10));vote('!다음');assert.deepEqual(engine.poll.counts,[0,1]);
   }else{
    phase='independent shared defaults in stale windows';const other=await child(win);await prepare(win,'!투표');await prepare(other,'!투표');
    await textClick(other,'기본 투표');await input(win,'채팅 투표 접두어','!다음');const first=await defaults(win);console.log('Method first: '+JSON.stringify(first));assert.deepEqual(first,{prefix:'!다음',method:'native'});
    // Remount both drafts with chat/old prefix, then reverse the edit order.
    await textClick(win,'채팅 명령');await input(other,'채팅 투표 접두어','!반대');await textClick(win,'기본 투표');const second=await defaults(win);console.log('Prefix first: '+JSON.stringify(second));assert.deepEqual(second,{prefix:'!반대',method:'native'});
    await input(other,'채팅 투표 접두어',' bad');assert.deepEqual(await defaults(other),second,'an invalid draft prefix must not replace the last valid shared default');
    const id=await fresh(other);assert.equal(controller.draft(id)['page.chatPrefix'],'!반대');assert.equal(controller.draft(id)['page.youtubeMethod'],'native');await input(other,'투표 질문','새 기본 설정');await input(other,'선택지 1','A');await input(other,'선택지 2','B');await startUI(other);assert.equal(published,1);assert.equal(engine.poll.mode,'native');assert.equal(engine.poll.chatPrefix,'!반대');await new Promise(r=>setTimeout(r,10));vote('!반대');assert.deepEqual(engine.poll.counts,[0,1]);
   }
   if(mode!=='529-0'){win.setContentSize(900,650);await call(win,'text-scale-set',{scale:150});await settleUI(win);await assertLayout(win,'poll drafts '+mode);}
   fs.writeFileSync(path.join(__dirname,'../release/bug-fix-poll-drafts-'+mode+'.png'),(await web.capturePage()).toPNG());console.log('PASS #'+mode+': next-round draft and explicit shared defaults stay independent.');clearTimeout(timer);app.quit();
  }catch(error){fs.writeFileSync(path.join(__dirname,'../release/bug-fix-poll-drafts-'+mode+'-failure.png'),(await web.capturePage()).toPNG());console.error('FAIL #'+mode+' '+phase+': '+error.stack);clearTimeout(timer);app.exit(1);}
 });
});require('../electron/main.cjs');
