import { sourceAudio } from "./video-audio";
import { aiCall } from "./ai-common";
import { inputFor } from "./video-render";

export type Line=[number,number,string,number?];
type Range={source:string;start:number;end:number};
type Status=(label:string,percent:number)=>void;
const chunkMs=120000;

// Keep source PTS even when a track starts late, contains gaps or starts
// before the selected range. Only a bounded mono PCM window crosses IPC.
export class SpeechSession{
  private readonly id=crypto.randomUUID();
  private state:"new"|"ready"|"skip"="new";
  constructor(private sessionId:string,private signal:AbortSignal,private status:Status){
    signal.addEventListener("abort",this.close,{once:true});
  }
  close=()=>{
    this.signal.removeEventListener("abort",this.close);
    void aiCall("video-speech-close",{sessionId:this.sessionId,id:this.id}).catch(()=>{});
  };
  track({source,start,end}:Range){
    const lines:Line[]=[];
    let base=start;
    const samples=new Int16Array(chunkMs*16);
    const flush=async(last=false)=>{
      const {sessionId,id,signal,status}=this;
      signal.throwIfAborted();
      let size=Math.min(chunkMs,end-base);
      if(!last){
        // Place the next block boundary in the quietest recent 200 ms.
        let best=Infinity;
        for(let ms=chunkMs-200;ms>=chunkMs-15000;ms-=100){
          let level=0;
          for(let n=(ms-100)*16;n<(ms+100)*16;n+=8)level+=Math.abs(samples[n]);
          if(level<best){best=level;size=ms;}
          if(best===0)break;
        }
      }
      if(size>0 && this.state!=="skip" && samples.subarray(0,size*16).some(s=>Math.abs(s)>32)){
        const percent=Math.floor((base-start)*100/(end-start));
        if(this.state==="new"){
          status("음성 인식 준비 중",percent);
          const answer=await aiCall<"ready"|"skip"|"cancel">("video-speech-open",{sessionId,id});
          signal.throwIfAborted();
          if(answer==="cancel")throw new DOMException("대사 인식을 취소했습니다.","AbortError");
          this.state=answer;
        }
        if(this.state==="ready"){
          status("방송 대사 받아쓰는 중",percent);
          const result=await aiCall<Line[]>("video-speech-read",{id,sessionId,clipId:source,start:base,pcm:samples.buffer.slice(0,size*32)});
          signal.throwIfAborted();
          lines.push(...result);
          status("방송 대사 받아쓰는 중",Math.floor((base+size-start)*100/(end-start)));
        }
      }
      base+=size;
      if(!last)samples.copyWithin(0,size*16).fill(0,samples.length-size*16);
    };
    return {
      feed:async(timestamp:number,buffer:AudioBuffer)=>{
        if(this.state==="skip")return;
        const left=buffer.getChannelData(0),right=buffer.numberOfChannels>1?buffer.getChannelData(1):left;
        const step=buffer.sampleRate/16000;
        const first=timestamp*16000;
        const stop=Math.min(end*16,Math.round(first+left.length/step));
        for(let t=Math.max(base*16,Math.round(first));t<stop;t++){
          if(t>=(base+chunkMs)*16)await flush();
          const lo=Math.max(0,Math.floor((t-first)*step)),hi=Math.min(left.length,Math.max(lo+1,Math.floor((t+1-first)*step)));
          let sum=0;
          for(let j=lo;j<hi;j++)sum+=left[j]+right[j];
          samples[t-base*16]=Math.max(-32768,Math.min(32767,Math.round(sum*16384/(hi-lo))));
        }
      },
      finish:async()=>{
        if(this.state!=="skip")await flush(true);
        // Even an all-noise range may have opened a speaker worker. End
        // its scope before the next file in a multi-source edit.
        if(this.state==="ready"){
          const {sessionId,id,signal,status}=this;
          if(lines.length)status("화자 구분 중",100);
          const ids=await aiCall<[number,number][]>("video-speech-speakers",{sessionId,id,clipId:source});
          signal.throwIfAborted();
          const voices=new Map(ids);
          for(const row of lines){
            const voice=voices.get(row[0]);
            if(voice)row[3]=voice;
          }
        }
        return this.state==="skip"?undefined:lines;
      }
    };
  }
}

export async function listen(sessionId:string,range:Range & {url:string},signal:AbortSignal,status:Status){
  const input=inputFor(range.url,signal);
  const speech=new SpeechSession(sessionId,signal,status);
  const dispose=()=>input.dispose();
  signal.addEventListener("abort",dispose,{once:true});
  try{
    const audio=await input.getPrimaryAudioTrack();
    if(!audio)return;
    if(!await audio.canDecode())throw Error("이 영상의 음성을 읽을 수 없습니다.");
    const track=speech.track(range);
    for await(const {timestamp,buffer} of sourceAudio(audio,range.start/1000,range.end/1000,signal)){
      signal.throwIfAborted();
      await track.feed(timestamp,buffer);
    }
    return await track.finish();
  }finally{
    signal.removeEventListener("abort",dispose);
    speech.close();
    dispose();
  }
}
