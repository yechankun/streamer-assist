import {VideoSampleSink,type Input,type InputAudioTrack,type InputVideoTrack,type VideoSample} from "mediabunny";
import {inputFor} from "../video-render";
import {sourceAudio} from "../video-audio";

export const RATE=48000;
type Reel={frames:AsyncGenerator<VideoSample,void,unknown>;now?:VideoSample;next?:VideoSample;at:number;used:number;busy:Promise<unknown>};

// A reel walks forward through one stretch of the file. Films cut, overlap and
// replay freely, so several reels stay open and the least recently used closes.
export class Media{
  private reels:Reel[]=[];
  private clock=0;
  private sink?:VideoSampleSink;
  private constructor(readonly input:Input,readonly video:InputVideoTrack|null,readonly audio:InputAudioTrack|null,
    readonly info:{duration:number;width:number;height:number;first:number;sound:boolean}){
    if(video)this.sink=new VideoSampleSink(video);
  }
  static async open(url:string){
    const input=inputFor(url,new AbortController().signal);
    const video=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();
    if(video&&!await video.canDecode())throw Error("이 영상의 코덱을 읽을 수 없습니다.");
    const sound=!!audio&&await audio.canDecode();
    return new Media(input,video,sound?audio:null,{
      duration:await input.computeDuration(),sound,
      width:video?await video.getDisplayWidth():0,height:video?await video.getDisplayHeight():0,
      first:video?await video.getFirstTimestamp():0,
    });
  }
  private async advance(reel:Reel,time:number){
    for(;;){
      if(!reel.next){
        const step=await reel.frames.next();
        if(step.done)return;
        reel.next=step.value;
      }
      if(reel.now&&reel.next.timestamp>time+1e-4)return;
      reel.now?.close();
      reel.now=reel.next;reel.next=undefined;
    }
  }
  private drop(reel:Reel){
    this.reels=this.reels.filter(r=>r!==reel);
    void reel.busy.catch(()=>{}).then(()=>{
      reel.now?.close();reel.next?.close();
      return reel.frames.return();
    }).catch(()=>{});
  }
  clamp(time:number){return Math.min(Math.max(this.info.first,time),this.info.duration-.02);}
  async draw(time:number,paint:(sample:VideoSample)=>void){
    if(!this.sink)throw Error("영상 트랙이 없습니다.");
    time=this.clamp(time);
    let reel=this.reels.filter(r=>r.at<=time+1e-4&&time-r.at<2.5).sort((a,b)=>b.at-a.at)[0];
    if(!reel){
      while(this.reels.length>=6)this.drop(this.reels.reduce((a,b)=>a.used<b.used?a:b));
      reel={frames:this.sink.samples(time),at:time,used:0,busy:Promise.resolve()};
      this.reels.push(reel);
    }
    reel.used=++this.clock;reel.at=time;
    const mine=reel,work=mine.busy.catch(()=>{}).then(async()=>{
      await this.advance(mine,time);
      if(!mine.now)throw Error(time.toFixed(2)+"초의 화면을 읽을 수 없습니다.");
      paint(mine.now);
    });
    mine.busy=work;
    return work;
  }
  // Sparse stills for contact sheets, decoded in one ordered pass.
  async* stills(times:number[]){
    if(!this.sink)throw Error("영상 트랙이 없습니다.");
    const clamped=times.map(t=>this.clamp(t));
    let i=0;
    for await(const sample of this.sink.samplesAtTimestamps(clamped)){
      try{yield {at:times[i++],sample};}finally{sample?.close();}
    }
  }
  frames(from:number,to:number){
    if(!this.sink)throw Error("영상 트랙이 없습니다.");
    return this.sink.samples(from,to);
  }
  async sound(from:number,to:number):Promise<AudioBuffer>{
    const mixed=new OfflineAudioContext(2,Math.max(1,Math.round((to-from)*RATE)),RATE);
    if(this.audio){
      // One long buffer: thousands of tiny ones would be slow and click at the joins.
      const early=Math.max(0,from-.1);
      let whole:AudioBuffer|undefined,end=0;
      for await(const {timestamp,buffer} of sourceAudio(this.audio,early,to,new AbortController().signal)){
        const rate=buffer.sampleRate;
        whole??=new AudioBuffer({numberOfChannels:Math.min(2,buffer.numberOfChannels),sampleRate:rate,length:Math.ceil((to-early)*rate)+1});
        let at=Math.round((timestamp-early)*rate);
        if(Math.abs(at-end)<=2)at=end;
        const skip=Math.max(0,-at);
        end=at+buffer.length;
        if(skip>=buffer.length||at>=whole.length)continue;
        for(let c=0;c<whole.numberOfChannels;c++)whole.copyToChannel(buffer.getChannelData(c).subarray(skip),c,at+skip);
      }
      if(whole){
        const node=mixed.createBufferSource();
        node.buffer=whole;node.connect(mixed.destination);
        node.start(0,from-early);
      }
    }
    return mixed.startRendering();
  }
  close(){for(const reel of [...this.reels])this.drop(reel);this.input.dispose();}
}
