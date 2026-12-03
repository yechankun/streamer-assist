// Real IPC, renderer, encrypted metadata and three Electron processes. The
// YouTube transport is a persisted local fixture; no external API is called.
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {waitFor}=require('./layout-check.cjs'),{RecordStore}=require('../electron/record-store.cjs');
const profile=process.env.STREAMER_ASSIST_TEST_PROFILE;assert.ok(profile);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRecord:false,trayEnabled:false}));process.env.STREAMER_ASSIST_SHORTCUT='CommandOrControl+Alt+Shift+F20';
const stage=process.env.STREAMER_ASSIST_WORKSPACE_RESTART||'0',serverFile=path.join(profile,'server-poll.json'),proofFile=path.join(profile,'poll-proof.json');
let engine,platforms,phase='startup',loseResponse=false,hideFinal=false,hold=null,entered,release,transitions=0;
const auth=require('../electron/oauth.cjs'),snapshot=auth.AuthManager.prototype.snapshot;
auth.AuthManager.prototype.monitoringChannels=()=>[];
auth.AuthManager.prototype.snapshot=function(){const value=snapshot.call(this);for(const platform of ['chzzk','youtube'])value.accounts[platform]={connected:true,configured:true,name:'fixture'};return value;};
auth.AuthManager.prototype.chatConfig=async()=>({youtube:true,liveChatId:'fixture-chat',chzzkChannelId:'a'.repeat(32)});
const resource=server=>({id:server.id,snippet:{
  liveChatId:'fixture-chat',type:'pollEvent',publishedAt:new Date().toISOString(),
  pollDetails:{metadata:{questionText:server.question,status:server.active?'active':'closed',options:server.options.map((optionText,i)=>({optionText,tally:String(server.counts[i])}))}}
}});
const platformModule=require('../electron/platforms.cjs');platformModule.Platforms=class extends platformModule.Platforms{
  constructor(...args){super(...args);platforms=this;engine=this.engine;}
  async ensureConnected(config){this.config=config;this.status.youtube='연결됨';this.status.chzzk='연결됨';this.live.youtube=true;this.live.chzzk=true;}
  pollConfiguration(targets,options){return super.pollConfiguration(targets,{...options,livePlatforms:{youtube:true,chzzk:true}});}
  async publishPoll(poll){this.publishing=poll;return super.publishPoll(poll);}
  async api(_platform,url,options={}){
    const uri=new URL(url);assert.equal(uri.hostname,'www.googleapis.com');
    if(options.method==='POST'&&!uri.pathname.endsWith('/transition')){
      const body=JSON.parse(options.body).snippet,server={id:'server-'+this.publishing.id,question:body.pollDetails.metadata.questionText,options:body.pollDetails.metadata.options.map(row=>row.optionText),active:true,counts:[4,1]};fs.writeFileSync(serverFile,JSON.stringify(server));
      if(hold==='start'){entered.resolve();await release.promise;}return resource(server);
    }
    const server=JSON.parse(fs.readFileSync(serverFile,'utf8'));
    if(uri.pathname.endsWith('/transition')){
      transitions++;assert.equal(uri.searchParams.get('id'),server.id);server.active=false;fs.writeFileSync(serverFile,JSON.stringify(server));
      if(hold==='stop'){entered.resolve();await release.promise;}
      if(loseResponse)throw Object.assign(Error('fixture lost response'),{status:503});return resource(server);
    }
    assert.equal(uri.searchParams.get('liveChatId'),'fixture-chat');return{items:hideFinal?[]:[resource(server)],...(server.active?{activePollItem:resource(server)}:{})};
  }
};
const timeout=setTimeout(()=>{console.error('Poll persistence timeout '+stage+': '+phase);app.exit(1);},45000);
app.once('browser-window-created',(_,win)=>{
  win.setOpacity(0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn+')(...'+JSON.stringify(args)+')');
    const raw=(a,p={})=>js((a,p)=>window.assist.call(a,p),a,p),call=async(a,p={})=>{const result=await raw(a,p);assert.ok(result.ok,result.error);return result.data;};
    const start=(question,mode='native')=>call('poll-start',{question,options:['A','B'],platforms:mode==='native'?['youtube']:['chzzk'],youtubeMethod:mode,chatPrefix:'!',timerSeconds:null});
    try{
      await waitFor(()=>js(()=>!!document.querySelector('[data-workspace-ready="true"]')),'workspace');
      if(stage==='0'){
        phase='lost transition response';await start('lost response');loseResponse=true;await call('poll-stop',{id:engine.poll.id});loseResponse=false;
        assert.equal(engine.poll.active,false);assert.deepEqual(engine.poll.youtubeCounts,[4,1]);assert.equal(engine.poll.youtubeTallyFinal,true);
        console.log('PASS: a lost real transition transport response is reconciled through the original chat and stores the final 4/1 tally.');
        phase='missing final tally';await start('bounded history');loseResponse=true;hideFinal=true;await call('poll-stop',{id:engine.poll.id});loseResponse=false;
        assert.equal(engine.poll.active,false);assert.equal(engine.poll.youtubeTallyFinal===true,false);await js(()=>window.assist.workspace('open',{id:'poll'}));
        await waitFor(()=>js(()=>!!document.querySelector('.broadcast-poll')||[...document.querySelectorAll('main:not([hidden]) button')].some(button=>button.textContent.includes('현황 보기'))),'poll view ready');
        if(!await js(()=>!!document.querySelector('.broadcast-poll')))await js(()=>[...document.querySelectorAll('main:not([hidden]) button')].find(button=>button.textContent.includes('현황 보기')).click());
        await waitFor(()=>js(()=>document.querySelector('.broadcast-poll')?.textContent.includes('최종 집계 확인 필요')),'explicit unavailable tally');assert.equal(await js(()=>document.querySelectorAll('.broadcast-poll .poll-rank').length),0);
        await js(()=>document.querySelector('[aria-label="숫자 투표 지난 결과"]').click());
        await waitFor(()=>js(()=>document.querySelector('.poll-result-detail')?.textContent.includes('최종 집계 확인 필요')),'archived unavailable tally');
        hideFinal=false;await js(()=>[...document.querySelectorAll('.poll-result-detail button')].find(button=>button.textContent==='다시 확인').click());
        await waitFor(()=>js(()=>document.querySelectorAll('.poll-result-track').length===2),'archived final tally refresh');await js(()=>document.querySelector('[aria-label="지난 투표 결과 닫기"]').click());
        await start('current retry');loseResponse=true;hideFinal=true;await call('poll-stop',{id:engine.poll.id});loseResponse=false;
        await waitFor(()=>js(()=>document.querySelector('.broadcast-poll')?.textContent.includes('최종 집계 확인 필요')),'current unavailable tally');
        hideFinal=false;await js(()=>[...document.querySelectorAll('.broadcast-poll button')].find(button=>button.textContent==='다시 확인').click());await waitFor(()=>engine.poll.youtubeTallyFinal===true,'final tally refresh');
        await waitFor(()=>js(()=>document.querySelectorAll('.broadcast-poll .poll-rank').length===2),'confirmed rankings');
        console.log('PASS: a missing final tally hides rankings, and the rendered retry button reveals them only after the final tally is confirmed.');
        for(const mode of ['chat','native']){
          phase=mode+' terminal checkpoint';await start(mode+' checkpoint',mode);const poll=engine.poll;if(mode==='chat')engine.ingest({platform:'chzzk',userId:'v',id:'one',text:'!1',timestamp:Date.now()},Date.now());
          const rename=fs.renameSync;fs.renameSync=(from,to)=>{if(to===path.join(profile,'records.enc')){const data=JSON.parse(safeStorage.decryptString(Buffer.from(fs.readFileSync(from,'utf8'),'base64')));if(data.poll?.active===false)throw Object.assign(Error('fixture final checkpoint locked'),{code:'EBUSY'});}return rename(from,to);};
          let result;const before=transitions;try{result=await raw('poll-stop',{id:poll.id});}finally{fs.renameSync=rename;}
          assert.equal(result.ok,false);assert.equal(engine.poll.active,true);assert.equal(new RecordStore(profile,safeStorage).load().poll.active,true);await call('poll-stop',{id:poll.id});
          assert.equal(engine.poll.active,false);assert.equal(transitions-before,mode==='native'?1:0);assert.equal(new RecordStore(profile,safeStorage).load().poll.active,false);
        }
        console.log('PASS: chat and native polls remain active when the final checkpoint fails; retry archives once and never repeats a confirmed YouTube transition.');
        phase='donation terminal checkpoint';await call('donation-start',{question:'donation checkpoint',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',timerSeconds:null,currency:'KRW',minimumMicros:1000000,plural:false});
        const donation=engine.audience.donationPoll,rename=fs.renameSync;let failedWrites=0;fs.renameSync=(from,to)=>{if(to===path.join(profile,'records.enc')){const data=JSON.parse(safeStorage.decryptString(Buffer.from(fs.readFileSync(from,'utf8'),'base64')));if(data.audience?.donationPoll?.active===false){failedWrites++;throw Error('fixture donation checkpoint locked');}}return rename(from,to);};
        let result;try{result=await raw('donation-stop');await new Promise(resolve=>setTimeout(resolve,30));}finally{fs.renameSync=rename;}assert.equal(result.ok,false);assert.equal(donation.active,true);assert.ok(failedWrites<=2,'failed donation writes need a retry delay, observed '+failedWrites);await call('donation-stop');assert.equal(donation.active,false);
        console.log('PASS: a donation poll also commits its final state before ending on screen.');
        phase='quit during publication';hold='start';entered=Promise.withResolvers();release=Promise.withResolvers();void start('publication at quit').catch(()=>{});await entered.promise;
        fs.writeFileSync(proofFile,JSON.stringify({id:platforms.publishing.id,serverId:'server-'+platforms.publishing.id}));setTimeout(()=>release.resolve(),200);clearTimeout(timeout);app.quit();
      }else{
        const expected=JSON.parse(fs.readFileSync(proofFile,'utf8'));assert.equal(engine.poll.id,expected.id);assert.equal(engine.poll.youtubeId,expected.serverId);
        if(stage==='1'){
          assert.equal(engine.poll.active,true);assert.equal(engine.poll.youtubeChatId,'fixture-chat');phase='quit during transition';hold='stop';entered=Promise.withResolvers();release=Promise.withResolvers();
          void call('poll-stop',{id:expected.id}).catch(()=>{});await entered.promise;setTimeout(()=>release.resolve(),200);clearTimeout(timeout);app.quit();
        }else{
          assert.equal(engine.poll.active,false);assert.equal(engine.poll.youtubeTallyFinal,true);assert.deepEqual(engine.poll.youtubeCounts,[4,1]);assert.equal(transitions,0);
          const result=await call('poll-results',{id:expected.id});assert.equal(result.total,1);assert.deepEqual(result.items[0].youtubeCounts,[4,1]);
          console.log('PASS: normal quits during publication and transition preserve the same server poll and final results through two actual Electron restarts.');clearTimeout(timeout);app.quit();
        }
      }
    }catch(error){console.error(phase+': '+error.stack);clearTimeout(timeout);app.exit(1);}
  });
});
require('../electron/main.cjs');
