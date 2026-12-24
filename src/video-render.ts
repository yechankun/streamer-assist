// Loaded only when a draft is requested. No server, system codecs tool or real-time
// playback is involved. All timestamps refer to the original file, not the broadcast.
import {
  Input, CustomSource, MP4, QTFF, MATROSKA, WEBM, CanvasSink, AudioBufferSink,
  Output, StreamTarget, CanvasSource, AudioBufferSource, Mp4OutputFormat, WebMOutputFormat,
  canEncodeVideo, canEncodeAudio, type InputAudioTrack,
} from "mediabunny";
import { clamp } from "./video-frames";
import { sourceAudio } from "./video-audio";

import {schedule,type Shot,type Score} from "../electron/video-timing.mjs";
import {painter} from "./video-picture";
import {retime,soundtrack} from "./video-sound";

export type EditCut=Shot;
export type EditPlan={ideas?:{title:string;reason:string}[];title:string;ending:string;format:"source"|"vertical"|"square";
  story?:{heading:string;story:string}[];question?:string;restored?:boolean;
  cuts:EditCut[];musicReason?:string;score?:Score;accent?:string;matte?:number;vignette?:number;grain?:number};
export type DraftMedia = {extension:"mp4"|"webm";audio:boolean;stills:Blob[];fps:number;width:number;height:number};
type OutputSink = {
  begin:(extension:string,audio:boolean,fps:number)=>Promise<void>;
  write:(name:string,position:number,data:ArrayBuffer)=>Promise<void>;
};
const rate=48000;
const quality=(canvas:{width:number;height:number},fps:number)=>({
  bitrate:clamp(Math.round(canvas.width*canvas.height*fps*(fps>30?.19:.26)),4_000_000,95_000_000),
  latencyMode:"quality" as const,bitrateMode:"variable" as const,
});
const failure = (message:string):never=>{throw new RenderError(message);};
class RenderError extends Error {}

// The existing revocable, local-only protocol checks size and mtime for each range.
// Never materialize a whole broadcast as a Blob or read from an AI-supplied URL.
export function inputFor(url:string,signal:AbortSignal) {
  if (!/^streamer-video:\/\/clip\/[a-f0-9-]+$/.test(url)) failure("영상을 다시 연결해 주세요.");
  const unavailable = "원본 영상을 읽을 수 없습니다. 파일을 다시 연결해 주세요.";
  const source = new CustomSource({
    async getSize(){
      const response = await fetch(url,{method:"HEAD",signal});
      const size = Number(response.headers.get("Content-Length"));
      if(!response.ok || !Number.isSafeInteger(size) || size<=0) failure(unavailable);
      return size;
    },
    async read(start,end){
      const response = await fetch(url,{headers:{Range:"bytes="+start+"-"+(end-1)},signal});
      if(response.status!==206 || !response.body) return failure(unavailable);
      return response.body;
    },
    prefetchProfile:"fileSystem", maxCacheSize:8*1024*1024,
    handleUnhandledError:()=>{}, // cancellation may reject an unused prefetch
  });
  return new Input({source,formats:[MP4,QTFF,WEBM,MATROSKA]});
}

function writer(canvas:OffscreenCanvas,mp4:boolean,sound:boolean,sink:OutputSink,name:string,fps:number) {
  const target = new StreamTarget(new WritableStream({
    write:({position,data})=>sink.write(name,position,data.slice().buffer),
  }),{chunked:true,chunkSize:1024*1024});
  const output = new Output({target,format:mp4 ? new Mp4OutputFormat({fastStart:false}) : new WebMOutputFormat()});
  const video = new CanvasSource(canvas,{codec:mp4?"avc":"vp8",...quality(canvas,fps),keyFrameInterval:1});
  const audio = sound ? new AudioBufferSource({codec:mp4?"aac":"opus",bitrate:192000}) : undefined;
  output.addVideoTrack(video);
  if(audio) output.addAudioTrack(audio);
  return {
    start:()=>output.start(), video, audio,
    finish:()=>output.finalize(),
    async dispose(){
      if(output.state==="started" || output.state==="pending") await output.cancel().catch(()=>{});
    },
  };
}

// Match audio to the exact edit boundaries, including partial packets, gaps,
// audio that starts late, and a repeated or out-of-order source interval.
async function cutSound(track:InputAudioTrack, start:number, ms:number, channels:number, signal:AbortSignal) {
  const sampleRate=await track.getSampleRate(), numberOfChannels=await track.getNumberOfChannels();
  if(!numberOfChannels || numberOfChannels>8 || sampleRate<8000 || sampleRate>192000)
    return failure("지원하지 않는 오디오 구성입니다. 스테레오 영상으로 다시 시도해 주세요.");
  const audio = new AudioBuffer({sampleRate,numberOfChannels,length:Math.ceil(ms*sampleRate/1000)});
  for await(const packet of sourceAudio(track,start,start+ms/1000,signal)){
    signal.throwIfAborted();
    const at = Math.round((packet.timestamp-start)*sampleRate);
    const from = Math.max(0,-at), to = Math.min(packet.buffer.length,audio.length-at);
    if(to<=from) continue;
    for(let c=0;c<numberOfChannels;c++){
      audio.copyToChannel(packet.buffer.getChannelData(c).subarray(from,to),c,Math.max(0,at));
    }
  }
  if(sampleRate===rate && numberOfChannels===channels) return audio;
  const ctx=new OfflineAudioContext(channels,Math.max(1,Math.round(ms*48)),rate);
  const source=ctx.createBufferSource();
  source.buffer=audio;
  source.connect(ctx.destination);
  source.start();
  return ctx.startRendering();
}

// Audition only the selected side of a trim. Reuse the renderer's packet
// clipping so a syllable beyond the edit point cannot leak into the preview.
export async function edgeSound(url:string,start:number,end:number,side:"start"|"end",signal:AbortSignal){
  signal.throwIfAborted();
  const input=inputFor(url,signal);
  const abort=()=>input.dispose();
  signal.addEventListener("abort",abort,{once:true});
  try{
    const track=await input.getPrimaryAudioTrack();
    if(!track||!await track.canDecode())return;
    const ms=Math.min(2500,end-start);
    if(ms<=0)return;
    return await cutSound(track,(side==="start"?start:end-ms)/1000,ms,2,signal);
  }finally{
    signal.removeEventListener("abort",abort);
    input.dispose();
  }
}

function wavHeader(ms:number,channels:number){
  const buffer=new ArrayBuffer(44), bytes=ms*48*channels*2;
  const header=new DataView(buffer);
  const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)header.setUint8(at+i,s.charCodeAt(i));};
  tag(0,"RIFF"); header.setUint32(4,bytes+36,true); tag(8,"WAVEfmt ");
  header.setUint32(16,16,true); header.setUint16(20,1,true); header.setUint16(22,channels,true);
  header.setUint32(24,rate,true);header.setUint32(28,rate*channels*2,true);
  header.setUint16(32,channels*2,true);header.setUint16(34,16,true);
  tag(36,"data");header.setUint32(40,bytes,true);
  return buffer;
}

function pcm16(audio:AudioBuffer){
  const pcm=new Int16Array(audio.length*audio.numberOfChannels);
  for(let c=0;c<audio.numberOfChannels;c++){
    const data=audio.getChannelData(c);
    for(let i=0;i<data.length;i++)pcm[i*audio.numberOfChannels+c]=Math.round(clamp(data[i],-1,1)*32767);
  }
  return pcm.buffer;
}

function frameTimes(cut:EditCut,duration:number,first:number,fps:number,from=0,until=duration){
  // Sampling is derived from the source range rather than accumulating
  // float deltas. Repeated frames on slow motion never read past the out point.
  const scale=(cut.end-cut.start)/duration;
  return (function* (){
    for(let i=0;i<Math.ceil((until-from)*fps/1000);i++)
      yield Math.max(first,(cut.start+(from+i*1000/fps)*scale)/1000);
  })();
}

// Decode the outgoing handle a frame at a time. Holding an entire second
// of 4K video as uncompressed canvases could otherwise use gigabytes.
async function handle(input:Input,cut:EditCut,duration:number,tail:number,fps:number,width:number,height:number){
  const track=(await input.getPrimaryVideoTrack())!;
  const sink=new CanvasSink(track,{width,height,fit:"fill",poolSize:1});
  return sink.canvasesAtTimestamps(frameTimes(cut,duration,await track.getFirstTimestamp(),fps,duration-tail));
}

async function inspect(input:Input){
  const track=await input.getPrimaryVideoTrack();
  if(!track || !await track.canDecode())return failure("영상을 읽을 수 없습니다. MP4(H.264) 또는 WebM 영상을 사용해 주세요.");
  const sound=await input.getPrimaryAudioTrack();
  if(sound && !await sound.canDecode())return failure("원본 오디오를 읽지 못했습니다. AAC 또는 Opus 오디오로 다시 시도해 주세요.");
  const width=await track.getDisplayWidth(),height=await track.getDisplayHeight();
  const ratio=Math.min(1,3840/Math.max(width,height),2160/Math.min(width,height));
  const {averagePacketRate}=await track.computePacketStats(90);
  const fps=averagePacketRate<22?30:[24,25,30,48,50,60].reduce((a,b)=>Math.abs(a-averagePacketRate)<Math.abs(b-averagePacketRate)?a:b);
  const even=(size:number)=>Math.max(2,Math.round(size*ratio/2)*2);
  return {fps,width:even(width),height:even(height),channels:sound?Math.min(2,await sound.getNumberOfChannels()):0};
}

export async function renderDraft(sources:{id:string;url:string}[],plan:EditPlan,signal:AbortSignal,
  progress:(percent:number)=>void,output:OutputSink):Promise<DraftMedia>{
  signal.throwIfAborted();
  const open=(id:string)=>inputFor(sources.find(s=>s.id===id)!.url,signal);
  let input:Input|undefined;
  let outgoing:Input|undefined;
  let replay:Input|undefined;
  const abort=()=>{input?.dispose();outgoing?.dispose();replay?.dispose();};
  signal.addEventListener("abort",abort,{once:true});
  let draft:ReturnType<typeof writer>|undefined;
  let stage="원본 영상을 읽지 못했습니다. 파일과 코덱을 확인해 주세요.";
  try {
    const specs=new Map<string,Awaited<ReturnType<typeof inspect>>>();
    for(const id of new Set(plan.cuts.map(c=>c.source))){
      signal.throwIfAborted();
      input=open(id);
      specs.set(id,await inspect(input));
      input.dispose();
    }
    const base=specs.get(plan.cuts[0].source)!;
    const fps=Math.max(...[...specs.values()].map(s=>s.fps));
    const largest=Math.max(...[...specs.values()].map(s=>Math.max(s.width,s.height)));
    const scale=Math.min(Math.max(largest,1920)/Math.max(base.width,base.height),Math.max(1080,...[...specs.values()].map(s=>Math.min(s.width,s.height)))/Math.min(base.width,base.height));
    const square=Math.min(2160,Math.max(1080,...[...specs.values()].map(s=>Math.min(s.width,s.height))));
    const screen=plan.format==="square"?new OffscreenCanvas(square,square):plan.format==="vertical"?(largest>=3840?new OffscreenCanvas(2160,3840):new OffscreenCanvas(1080,1920)):
      new OffscreenCanvas(Math.round(base.width*scale/2)*2,Math.round(base.height*scale/2)*2);
    const ctx=screen.getContext("2d",{alpha:false})!;
    const sounds=plan.cuts.some(c=>!!c.sounds?.length);
    const audioChannels=Math.max(plan.score||sounds?2:0,...[...specs.values()].map(s=>s.channels));
    const timing=schedule(plan.cuts),total=timing.at(-1)!.end;
    const mix=soundtrack(plan.cuts,timing,plan.score);
    const audioConfig={numberOfChannels:audioChannels,sampleRate:rate,bitrate:192000};
    const encodable=async(codec:"avc"|"vp8")=>{
      for(const canvas of [screen,...specs.values()]){
        if(!await canEncodeVideo(codec,{width:canvas.width,height:canvas.height,...quality(canvas,fps),frameRate:fps}))return false;
      }
      return true;
    };
    const mp4=(!audioChannels || await canEncodeAudio("aac",audioConfig)) && await encodable("avc");
    if(!mp4 && (!await encodable("vp8") || (audioChannels && !await canEncodeAudio("opus",audioConfig))))
      return failure("이 PC에서 시안 인코더를 사용할 수 없습니다.");
    const extension=mp4?"mp4":"webm";
    signal.throwIfAborted();
    await output.begin(extension,!!audioChannels,fps);
    stage="시안 인코더를 시작할 수 없습니다. 다른 영상 작업을 닫고 다시 시도해 주세요.";
    draft=writer(screen,mp4,!!audioChannels,output,"preview."+extension,fps);
    await draft.start();
    let percent=0;
    let previous:ReturnType<typeof painter>|undefined;
    const stills:Blob[]=[];
    if(audioChannels)await output.write("audio.wav",0,wavHeader(total,audioChannels));
    if(plan.score)await output.write("music.wav",0,wavHeader(total,2));
    if(sounds)await output.write("effects.wav",0,wavHeader(total,2));
    for (const [index,cut] of plan.cuts.entries()) {
      signal.throwIfAborted();
      const n=String(index+1).padStart(2,"0");
      const {width,height}=specs.get(cut.source)!;
      const clean=new OffscreenCanvas(width,height);
      const original=clean.getContext("2d",{alpha:false})!;
      input=open(cut.source);
      const track=(await input.getPrimaryVideoTrack())!;
      const sound=await input.getPrimaryAudioTrack();
      const sink=new CanvasSink(track,{width,height,fit:"fill",poolSize:2});
      const first=await track.getFirstTimestamp();
      const {start:position,span,duration,blend,tail}=timing[index];
      const paint=painter(plan,index,timing[index]);
      const back=blend?new OffscreenCanvas(screen.width,screen.height):undefined;
      const asset=writer(clean,mp4,!!sound,output,"clips/"+n+"."+extension,fps);
      let transition:Awaited<ReturnType<typeof handle>>|undefined;
      let recall:ReturnType<CanvasSink["canvasesAtTimestamps"]>|undefined;
      let fromFrame=0,toFrame=0;
      try {
        const r=cut.recall;
        // A user may have moved, trimmed or removed the original since
        // direction. Never fetch a dropped scene for an orphaned replay.
        if(r&&plan.cuts.some((p,j)=>j<index&&p.source===cut.source&&p.start<=r.start&&
            p.start+Math.floor((p.end-p.start)*timing[j].span/timing[j].duration)>=r.end)){
          fromFrame=Math.ceil(r.from*duration*fps/1000);
          toFrame=Math.ceil(Math.min(r.to*duration,span)*fps/1000);
          if(toFrame>fromFrame){
            replay=open(cut.source);
            const footage=(await replay.getPrimaryVideoTrack())!;
            const replaySink=new CanvasSink(footage,{width,height,fit:"fill",poolSize:1});
            const firstTime=await footage.getFirstTimestamp();
            const times=function*(){
              for(let f=fromFrame;f<toFrame;f++)
                yield Math.max(firstTime,(r.start+(r.end-r.start)*(f-fromFrame)/(toFrame-fromFrame))/1000);
            };
            recall=replaySink.canvasesAtTimestamps(times());
          }
        }
        if(blend){
          const last=plan.cuts[index-1],spec=specs.get(last.source)!;
          outgoing=open(last.source);
          transition=await handle(outgoing,last,timing[index-1].duration,blend,fps,spec.width,spec.height);
        }
        await asset.start();
        const count=Math.ceil(duration*fps/1000);
        let frame=0;
        for await(const picture of sink.canvasesAtTimestamps(frameTimes(cut,duration,first,fps))) {
          signal.throwIfAborted();
          const time=frame/fps, length=Math.min(1/fps,duration/1000-time);
          if(audioChannels && frame%(fps*4)===0){
            stage="오디오 구간을 읽을 수 없습니다. 원본 오디오 형식을 확인해 주세요.";
            const offset=Math.round(time*1000),ms=Math.min(4000,duration-offset),scale=(cut.end-cut.start)/duration;
            const audio=sound?retime(await cutSound(sound,(cut.start+offset*scale)/1000,ms*scale,audioChannels,signal),ms*48)
              :new AudioBuffer({sampleRate:rate,length:ms*48,numberOfChannels:audioChannels});
            await asset.audio?.add(audio);
            const block=mix(audio,index,offset);
            if(block){
              await output.write("audio.wav",44+block.at*audioChannels*2,pcm16(block.dry));
              if(block.music)await output.write("music.wav",44+block.at*4,pcm16(block.music));
              if(block.fx)await output.write("effects.wav",44+block.at*4,pcm16(block.fx));
              await draft.audio!.add(block.mix);
            }
          }
          stage="선택한 구간의 영상 프레임을 처리하지 못했습니다. 구간을 조정해 주세요.";
          if(!picture) return failure(stage);
          original.drawImage(picture.canvas,0,0);
          if(!frame){
            const image=await clean.convertToBlob({type:"image/jpeg",quality:.94});
            stills.push(image);
            await output.write("stills/"+n+".jpg",0,await image.arrayBuffer());
          }
          if(time<span/1000){
            const ms=time*1000;
            if(transition && ms<blend){
              const sample=(await transition.next()).value;
              if(!sample)return failure(stage);
              previous!.scene(back!.getContext("2d",{alpha:false})!,sample.canvas,timing[index-1].span+ms);
            }
            const overlay=recall&&frame>=fromFrame&&frame<toFrame;
            const sample=overlay?(await recall!.next()).value:undefined;
            if(overlay&&!sample)return failure(stage);
            paint.scene(ctx,clean,ms,sample?.canvas);
            paint.finish(ctx,ms,back);
            await draft.video.add(position/1000+time,Math.min(length,span/1000-time),{keyFrame:frame===0});
          }
          await asset.video.add(time,length);
          const next=Math.floor(99*(position+Math.min(span,(time+length)*1000))/total);
          if(next!==percent)progress(percent=next);
          frame++;
        }
        if(frame!==count)return failure(stage);
        await asset.finish();
        previous=tail?paint:undefined;
      }finally{
        await recall?.return().catch(()=>{});
        replay?.dispose();replay=undefined;
        await transition?.return().catch(()=>{});
        outgoing?.dispose();outgoing=undefined;
        if(back)back.width=1;
        await asset.dispose();
        input.dispose();
        clean.width=clean.height=1;
      }
    }
    signal.throwIfAborted();
    stage="시안 영상을 완성하지 못했습니다. 구간을 줄여 다시 시도해 주세요.";
    await draft.finish();
    return {extension,audio:!!audioChannels,stills,width:screen.width,height:screen.height,fps};
  }catch(error){
    signal.throwIfAborted();
    if(error instanceof RenderError || (error instanceof Error && /^시안 |^영상 작업/.test(error.message)))throw error;
    return failure(stage);
  }finally{
    signal.removeEventListener("abort",abort);
    input?.dispose();
    outgoing?.dispose();
    replay?.dispose();
    await draft?.dispose();
  }
}

export async function checkFilm(url:string,media:DraftMedia,plan:EditPlan,signal:AbortSignal){
  const input=inputFor(url,signal);
  try {
    const video=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();
    const timing=schedule(plan.cuts),duration=timing.at(-1)!.end/1000;
    if(!video || await video.getDisplayWidth()!==media.width || await video.getDisplayHeight()!==media.height ||
        Math.abs(await video.computeDuration()-duration)>.08 || !!audio!==media.audio ||
        (audio && Math.abs(await audio.computeDuration()-duration)>.12))throw Error();
    const frames=new CanvasSink(video,{width:80,height:45,fit:"contain",poolSize:1});
    const times=new Set<number>([0,Math.max(0,duration-.12)]);
    for(const c of timing)times.add((c.start+Math.min(120,c.span/2))/1000);
    for await(const sample of frames.canvasesAtTimestamps([...times].sort((a,b)=>a-b))){
      signal.throwIfAborted();
      if(!sample)throw Error();
    }
    if(audio && !await new AudioBufferSink(audio).getBuffer(duration/2))throw Error();
  }catch{
    signal.throwIfAborted();
    throw Error("출력 영상의 재생 또는 음성 길이 검사를 통과하지 못했습니다. 원본 구간을 확인해 주세요.");
  }finally{input.dispose();}
}
