const fs=require("node:fs"),path=require("node:path");
const {videoReference,twitchReplay,chzzkReplay,chzzkMessageIds,hiddenReplay,jsonArrayObjects,jsonObject}=require("./replay-parsers.cjs"),{run}=require("./replay-tools.cjs");
const {parseStartedAt}=require("./broadcast-monitor.cjs");
const {performance}=require('node:perf_hooks');
const TWITCH_SCAN_VERSION=2;
const {recordingSourceKey}=require('./replay-window.cjs');
const {retryAfterDelay}=require('./retry-after.cjs');
function discoverySources(session){return(session.sources||[]).filter(source=>source?.platform==='chzzk'&&/^[a-f0-9]{32}$/i.test(source.channelId||'')||source?.platform==='twitch'&&/^\d+$/.test(source.channelId||''));}
const wait=(ms,signal)=>new Promise((resolve,reject)=>{if(signal?.aborted){reject(Object.assign(Error("수집 중단"),{name:"AbortError"}));return;}const timer=setTimeout(done,ms);function done(){signal?.removeEventListener("abort",abort);resolve();}function abort(){clearTimeout(timer);reject(Object.assign(Error("수집 중단"),{name:"AbortError"}));}signal?.addEventListener("abort",abort,{once:true});});
class ReplayProviders {
  constructor({auth,tools,fetcher=fetch,requestsPerSecond=2,runner=run,onWait=()=>{}}={}){Object.assign(this,{auth,tools,fetcher,requestsPerSecond,runner,onWait});this.retryDeadlines=new Map();}
  retryRemaining(url){return Math.max(0,(this.retryDeadlines.get(new URL(url).origin)?.monotonic??-Infinity)-performance.now());}
  rememberRetry(url,delay){
    const origin=new URL(url).origin,remaining=Math.max(this.retryRemaining(url),delay);
    this.retryDeadlines.set(origin,{monotonic:performance.now()+remaining,until:Date.now()+remaining});
  }
  async admit(url,signal){
    for(;;){
      let remaining=this.retryRemaining(url);
      if(remaining>0)this.onWait({until:this.retryDeadlines.get(new URL(url).origin).until});
      while((remaining=this.retryRemaining(url))>0)await wait(Math.min(60000,remaining),signal);
      await this.pace(signal);
      // Another response can extend the server wait while this request queues.
      if(!this.retryRemaining(url))return;
    }
  }
  pace(signal){
    const turn=(this.requestTurn||Promise.resolve()).then(async()=>{
      if(signal?.aborted)throw Object.assign(Error('수집 중단'),{name:'AbortError'});
      let remaining;while((remaining=(this.lastRequestAt??-Infinity)+1000/this.requestsPerSecond-performance.now())>0)await wait(remaining,signal);
      if(signal?.aborted)throw Object.assign(Error('수집 중단'),{name:'AbortError'});
      this.lastRequestAt=performance.now();
    });
    this.requestTurn=turn.catch(()=>{});
    if(!signal)return turn;
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(Object.assign(Error('수집 중단'),{name:'AbortError'}));
      if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
      turn.then(value=>{signal.removeEventListener('abort',abort);resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(error);});
    });
  }
  async json(url,signal,headers={}){
    for(let attempt=0;;attempt++){
      let response;
      try{
        await this.admit(url,signal);
        response=await this.fetcher(url,{headers:{"User-Agent":"Mozilla/5.0 StreamerAssist/0.3.0",...headers},signal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(30000)])});
        // A successful header does not commit a page. Its complete JSON body
        // must be read within the same retry and cancellation boundary.
        if(response.ok)return await response.json();
      }catch(error){if(signal?.aborted||attempt>=4)throw error;await wait(1000*2**attempt,signal);continue;}
      const retryable=response.status===429||response.status>=500;
      if(retryable)this.rememberRetry(url,retryAfterDelay(response.headers)??1000*2**attempt);
      if(attempt>=4||!retryable)throw Object.assign(Error('다시보기 조회 HTTP '+response.status),{status:response.status});
    }
  }
  async videoJson(url,signal){
    try{return await this.json(url,signal);}
    catch(error){if(error.status===404)error.replayCode='not-ready';throw error;}
  }
  async discover(session,signal,onFailure=()=>{}){
    const result=[],seen=new Set(),sources=discoverySources(session),failures=[];let completed=0;
    const add=value=>{const key=value.platform+":"+value.videoId;if(!seen.has(key)){seen.add(key);result.push(value);}};
    for(const source of sources){
      if(signal?.aborted)throw Object.assign(Error('수집 중단'),{name:'AbortError'});
      if(source.platform==="youtube")continue;
      try{
      if(source.platform==="twitch"&&/^\d+$/.test(source.channelId||"")){
        const headers={Authorization:"Bearer "+await this.auth.getAccess("twitch"),"Client-Id":this.auth.config.twitchClientId};let cursor;
        const visited = new Set();
        do{const data=await this.json("https://api.twitch.tv/helix/videos?user_id="+source.channelId+"&type=archive&first=100"+(cursor?"&after="+encodeURIComponent(cursor):""),signal,headers);
          for(const video of data.data||[]){const at=Date.parse(video.created_at);if(video.stream_id===source.broadcastId&&/^\d+$/.test(video.id))add({...videoReference("https://www.twitch.tv/videos/"+video.id),startedAt:at,match:"stream-id",title:video.title,recordingKey:recordingSourceKey(source)});}
          const oldest=data.data?.at(-1);cursor=oldest&&Date.parse(oldest.created_at)>=session.startedAt-86400000?data.pagination?.cursor:null;
          if (cursor && visited.has(cursor)) throw Error("트위치 다시보기 목록 페이지가 반복됐습니다.");
          if(cursor){visited.add(cursor);await wait(1000/this.requestsPerSecond,signal);}
        }while(cursor);
      }else if(source.platform==="chzzk"&&/^[a-f0-9]{32}$/i.test(source.channelId||"")){
        let page=0;const visited=new Set();for(;;){
          const data=await this.json("https://api.chzzk.naver.com/service/v1/channels/"+source.channelId+"/videos?pagingType=PAGE&page="+page+"&size=50&sortType=LATEST&videoType=REPLAY",signal);
          const videos=data.content?.data||data.content?.videos;if(data.code!==200||!Array.isArray(videos))throw Error("치지직 다시보기 목록 형식을 확인할 수 없습니다.");if(!videos.length)break;
          const signature=videos.map(v=>v.videoNo).join(",");if(visited.has(signature))throw Error("치지직 다시보기 목록 페이지가 반복됐습니다.");visited.add(signature);let oldest=Infinity;
          for(const video of videos){const at=parseStartedAt(video.liveOpenDate||video.openDate,"chzzk",Date.now());if(at)oldest=Math.min(oldest,at);const exact=source.broadcastId!=null&&String(video.liveId||"")===String(source.broadcastId);
            const identified = source.broadcastId != null && video.liveId != null;
            if((exact||!identified&&at&&Math.abs(at-(source.startedAt||session.startedAt))<60000)&&video.videoNo)add({...videoReference("https://chzzk.naver.com/video/"+video.videoNo),startedAt:at||source.startedAt||session.startedAt,match:exact?"live-id":"start-time",title:video.videoTitle,recordingKey:recordingSourceKey(source)});
          }
          if(oldest<session.startedAt-86400000||Number.isFinite(data.content.totalPages)&&page+1>=data.content.totalPages)break;page++;await wait(1000/this.requestsPerSecond,signal);
        }
      }
      completed++;
      }catch(error){
        if(signal?.aborted||error.name==='AbortError')throw error;
        const label=source.platform==='twitch'?'트위치':source.platform==='chzzk'?'치지직':source.platform;
        const message=label+': '+String(error.message||'다시보기 목록을 조회하지 못했습니다.').slice(0,200);
        failures.push(message);onFailure(message);
      }
    }
    if(signal?.aborted)throw Object.assign(Error('수집 중단'),{name:'AbortError'});
    if(failures.length&&(!completed||!result.length))throw Error(failures.join(' '));
    return result.sort((a,b)=>a.startedAt-b.startedAt);
  }
  async *collect(source,{signal,work,onProgress=()=>{},cursor=0}={}){
    if(source.platform==="youtube")throw Error("YouTube 다시보기 채팅 수집은 지원하지 않습니다. 방송 중 실시간 저장을 이용하세요.");
    if(source.platform==="chzzk"){
      const detail=await this.videoJson("https://api.chzzk.naver.com/service/v3/videos/"+source.videoId,signal),video=detail.content;if(detail.code!==200||!video)throw Error("치지직 다시보기가 없거나 접근할 수 없습니다.");
      if(video.videoChatEnabled===false)throw Error("이 치지직 영상은 다시보기 채팅을 제공하지 않습니다.");
      if(!source.startTimeEdited)source.startedAt=parseStartedAt(video.liveOpenDate||video.openDate,"chzzk",Date.now())||source.startedAt;let position=Number(cursor)||0;
      for(;;){if(signal?.aborted)throw Object.assign(Error("수집 중단"),{name:"AbortError"});
        const data=await this.videoJson("https://api.chzzk.naver.com/service/v1/videos/"+source.videoId+"/chats?playerMessageTime="+position+"&previousVideoChatSize=50",signal);if(data.code!==200||!data.content)throw Error("치지직 다시보기 채팅이 제공되지 않습니다.");
        const lists=[data.content.previousVideoChats,data.content.videoChats];if(!lists.some(Array.isArray)||lists.some(value=>value!=null&&!Array.isArray(value)))throw Error("치지직 다시보기 채팅 응답 형식이 변경됐습니다. 수집기 업데이트가 필요합니다.");
        const rows=[...(data.content.previousVideoChats||[]),...(data.content.videoChats||[])],messages=[],removals=[],next=data.content.nextPlayerMessageTime;
        for(const row of rows){if(hiddenReplay(row)){const ids=chzzkMessageIds(row,source);removals.push(ids.id,...ids.legacyIds);}else messages.push(chzzkReplay(row,source));}
        if(next!=null&&(!Number.isFinite(next)||next<=position))throw Error("치지직 채팅 페이지가 전진하지 않습니다. 저장된 위치에서 재시도하세요.");
        yield{messages,removals,cursor:next??position,source,terminal:next==null,verification:"unofficial-pagination"};onProgress({cursor:position});
        if(next==null)return;position=next;await wait(1000/this.requestsPerSecond,signal);
      }
    }
    const binary=await this.tools.ensure(source.platform,signal);fs.mkdirSync(work,{recursive:true});
    {
      const file=path.join(work,"chat.json");await this.runner(binary,["chatdownload","--id",source.videoId,"-o",file,"--threads","1","--temp-path",work,"--collision","Overwrite","--banner=false"],{signal,onLine:line=>onProgress({message:line.slice(-200)})});
      if(!source.startTimeEdited){
        const metadata=await jsonObject(fs.createReadStream(file,{signal}),"video"),startedAt=Date.parse(metadata?.created_at);
        if(Number.isFinite(startedAt)&&startedAt>0)source.startedAt=startedAt;
      }
      // The helper downloads the whole file again. Remote moderation can remove
      // earlier rows, so a previous row count cannot identify the unread suffix.
      // Revisit all rows; the encrypted source-message index deduplicates them.
      let number=0,batch=[];for await(const row of jsonArrayObjects(fs.createReadStream(file))){if(signal?.aborted)throw Object.assign(Error("수집 중단"),{name:"AbortError"});number++;const message=twitchReplay(row,source);if(message)batch.push(message);if(batch.length>=200){yield{messages:batch,cursor:number,source,verification:"twitch-vod-internal"};batch=[];await wait(5,signal);}}
      if(batch.length)yield{messages:batch,cursor:number,source,verification:"twitch-vod-internal"};
    }
  }
}
module.exports={ReplayProviders,wait,TWITCH_SCAN_VERSION,discoverySources,retryAfterDelay};
