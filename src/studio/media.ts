import {VideoSampleSink,type Input,type InputAudioTrack,type InputVideoTrack,type VideoSample} from "mediabunny";
import {inputFor} from "../video-render";
import {sourceAudio} from "../video-audio";

export const RATE=48000;
type Reel={frames:AsyncGenerator<VideoSample,void,unknown>;now?:VideoSample;next?:VideoSample;at:number;used:number;moved:boolean;busy:Promise<unknown>};
type Drawable={draw(ctx:OffscreenCanvasRenderingContext2D,x:number,y:number,w:number,h:number):void};
type BackWindow={from:number;to:number;frames:{at:number;image:ImageBitmap}[]};
const MAX_AUDIO_CACHE_BYTES=64*1024*1024;
const MAX_BACK_BYTES=256*1024*1024;

const copy=(buffer:AudioBuffer)=>{
  const {numberOfChannels,length,sampleRate}=buffer,out=new AudioBuffer({numberOfChannels,length,sampleRate});
  for(let c=0;c<numberOfChannels;c++)out.copyToChannel(buffer.getChannelData(c),c);
  return out;
};

// A reel walks forward through one stretch of the file. Films cut, overlap and
// replay freely, so several reels stay open and the least recently used closes.
export class Media{
  private reels:Reel[]=[];
  private clock=0;
  private sink?:VideoSampleSink;
  private backWindow?:BackWindow;
  private backBusy:Promise<void>=Promise.resolve();
  private audioCache=new Map<string,{buffer:AudioBuffer;bytes:number}>();
  private audioBytes=0;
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
  private clearBack(){
    if(!this.backWindow)return;
    for(const row of this.backWindow.frames)row.image.close();
    this.backWindow=undefined;
  }
  // Reverse playback would otherwise seek from a keyframe on every single frame.
  // Decode the stretch ending at this moment once, in forward order, and serve the
  // frames before it from memory. They keep the source's size, so a larger picture
  // means a shorter stretch, not a softer one.
  private async fillBack(time:number){
    const {width,height,first}=this.info,most=Math.max(2,Math.floor(MAX_BACK_BYTES/(width*height*4)));
    this.clearBack();
    const scratch=new OffscreenCanvas(width,height),g=scratch.getContext("2d")!;
    const frames:BackWindow["frames"]=[];
    try{
      for await(const sample of this.sink!.samples(Math.max(first,time-Math.min(1.2,most/24)),time+1e-4)){
        try{
          if(frames.length>=most)frames.shift()!.image.close();
          g.clearRect(0,0,width,height);
          sample.draw(g,0,0,width,height);
          frames.push({at:sample.timestamp,image:await createImageBitmap(scratch)});
        }finally{sample.close();}
      }
    }catch(error){for(const row of frames)row.image.close();throw error;}
    if(frames.length)this.backWindow={from:frames[0].at,to:time,frames};
  }
  // Only moments the window really covers; anything else is decoded as usual.
  private cachedFrame(time:number){
    const win=this.backWindow;
    if(!win||time<win.from-1e-4||time>win.to+1e-4)return;
    let best:ImageBitmap|undefined;
    for(const row of win.frames)if(row.at<=time+1e-4)best=row.image;
    return best;
  }
  // Walking backwards leaves a trail: the window just before, or a reel opened a
  // moment later and never moved on. A second shot running slightly behind the
  // first moves its reels forward, so it is not mistaken for reverse playback.
  private reversing(time:number){
    const near=(at:number)=>at>time&&at-time<.5;
    return !!this.backWindow&&near(this.backWindow.from)||this.reels.some(r=>!r.moved&&near(r.at));
  }
  clamp(time:number){return Math.min(Math.max(this.info.first,time),Math.max(this.info.first,this.info.duration-.02));}
  async draw(time:number,paint:(sample:Drawable)=>void){
    if(!this.sink)throw Error("영상 트랙이 없습니다.");
    time=this.clamp(time);
    await this.backBusy;
    let image=this.cachedFrame(time);
    let reel=this.reels.filter(r=>r.at<=time+1e-4&&time-r.at<2.5).sort((a,b)=>b.at-a.at)[0];
    if(!image&&!reel&&this.reversing(time)){
      // A stretch that cannot be read ahead is still drawn one frame at a time.
      await (this.backBusy=this.backBusy.then(()=>this.fillBack(time)).catch(()=>{}));
      image=this.cachedFrame(time);
    }
    if(image){const ready=image;paint({draw:(g,x,y,w,h)=>g.drawImage(ready,x,y,w,h)});return;}
    if(!reel){
      while(this.reels.length>=6)this.drop(this.reels.reduce((a,b)=>a.used<b.used?a:b));
      reel={frames:this.sink.samples(time),at:time,used:0,moved:false,busy:Promise.resolve()};
      this.reels.push(reel);
    }
    reel.used=++this.clock;reel.moved||=time>reel.at;reel.at=time;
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
  // Films may rewrite the samples they receive, so what is kept is never handed out.
  async sound(from:number,to:number):Promise<AudioBuffer>{
    const key=from.toFixed(4)+":"+to.toFixed(4);
    const cached=this.audioCache.get(key);
    if(cached){
      this.audioCache.delete(key);this.audioCache.set(key,cached);
      return copy(cached.buffer);
    }
    const mixed=new OfflineAudioContext(2,Math.max(1,Math.round((to-from)*RATE)),RATE);
    const srcFrom=Math.max(0,from),srcTo=Math.min(this.info.duration,to),startAt=Math.max(0,-from);
    if(this.audio&&srcTo>srcFrom){
      // One long buffer: thousands of tiny ones would be slow and click at the joins.
      const early=Math.max(0,srcFrom-.1);
      let whole:AudioBuffer|undefined,end=0;
      for await(const {timestamp,buffer} of sourceAudio(this.audio,early,srcTo,new AbortController().signal)){
        const rate=buffer.sampleRate;
        whole??=new AudioBuffer({numberOfChannels:Math.min(2,buffer.numberOfChannels),sampleRate:rate,length:Math.ceil((srcTo-early)*rate)+1});
        let at=Math.round((timestamp-early)*rate);
        if(Math.abs(at-end)<=2)at=end;
        const skip=Math.max(0,-at),take=Math.min(buffer.length,whole.length-at);
        end=at+buffer.length;
        if(take<=skip||at>=whole.length)continue;
        for(let c=0;c<whole.numberOfChannels;c++)whole.copyToChannel(buffer.getChannelData(c).subarray(skip,take),c,at+skip);
      }
      if(whole){
        const node=mixed.createBufferSource();
        node.buffer=whole;node.connect(mixed.destination);
        node.start(startAt,srcFrom-early,srcTo-srcFrom);
      }
    }
    const rendered=await mixed.startRendering();
    const bytes=rendered.length*rendered.numberOfChannels*4;
    if(bytes<=MAX_AUDIO_CACHE_BYTES/2){
      while(this.audioBytes+bytes>MAX_AUDIO_CACHE_BYTES||this.audioCache.size>=24){
        const oldest=this.audioCache.keys().next().value;
        if(!oldest)break;
        this.audioBytes-=this.audioCache.get(oldest)!.bytes;
        this.audioCache.delete(oldest);
      }
      this.audioCache.set(key,{buffer:copy(rendered),bytes});
      this.audioBytes+=bytes;
    }
    return rendered;
  }
  close(){
    for(const reel of [...this.reels])this.drop(reel);
    this.clearBack();
    this.audioCache.clear();this.audioBytes=0;
    this.input.dispose();
  }
}
