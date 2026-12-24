import {AudioBufferSource,EncodedAudioPacketSource,EncodedPacketSink,EncodedVideoPacketSource,Mp4OutputFormat,Output,StreamTarget,VideoSample,VideoSampleSource} from "mediabunny";
import {Projector,type Material} from "./film";
import {RATE,type Media} from "./media";
import {PngMovie} from "./mov";
import {wav} from "./stems";
import type {SoundFont} from "./instruments";
import * as ink from "./ink";
import * as stems from "./stems";

// Takes a finished film apart for someone who wants to go on editing it: the
// picture without lettering, every caption on a transparent background, the
// kinds of sound, and the stretches of the recording that were used.
export type Save=(name:string)=>(position:number,data:ArrayBuffer)=>Promise<void>;
type Bank={font?:Promise<SoundFont>};
type Cue={name:string;from:number;to:number;texts:string[];best:[number,number];settled:number;movie:PngMovie;work:Promise<void>};

const block=16;
// How much of each pixel is lettering is the difference between white and black
// letters. Where that is not enough to turn the bare picture into the finished
// one, the least cover that does is used, so putting the two together is exact.
const lift=`uniform sampler2D own,bare,white,black;
void main(){
  vec3 o=texture(own,uv).rgb,b=texture(bare,uv).rgb,d=clamp(texture(white,uv).rgb-texture(black,uv).rgb,0.,1.);
  vec3 gap=sign(o-b)*max(abs(o-b)-2./255.,0.),up=gap/max(1.-b,vec3(1e-3)),down=-gap/max(b,vec3(1e-3));
  float a=clamp(max((d.r+d.g+d.b)/3.,max(max(max(up.r,down.r),max(up.g,down.g)),max(up.b,down.b))),0.,1.);
  if(a<1.5/255.)a=0.;
  color=vec4(clamp(o-(1.-a)*b,0.,a),a);
}`;
const survey=`uniform sampler2D now,last;
void main(){
  ivec2 limit=textureSize(now,0),from=ivec2(gl_FragCoord.xy)*${block};
  float cover=0.,change=0.;
  for(int y=0;y<${block};y++)for(int x=0;x<${block};x++){
    ivec2 at=from+ivec2(x,y);
    if(at.x>=limit.x||at.y>=limit.y)continue;
    vec4 n=texelFetch(now,at,0),d=abs(n-texelFetch(last,at,0));
    cover=max(cover,n.a);change=max(change,max(max(d.r,d.g),max(d.b,d.a)));
  }
  color=vec4(cover,change,0.,1.);
}`;
const letters=(texts:string[])=>texts.reduce((n,t)=>n+t.length,0);
const same=(a:string[],b:string[])=>a.length===b.length&&a.every((t,i)=>t===b[i]);
// Counting numbers, letters appearing one by one and lines added in quick
// succession are one caption; other words begin the next.
function goesOn(now:string[],next:string[],seconds:number){
  const plain=(texts:string[])=>texts.map(t=>t.replace(/\d+/g,"0"));
  const a=plain(now),b=plain(next),within=(x:string[],y:string[])=>x.every(t=>y.some(u=>u.startsWith(t)));
  // A frame whose letters cannot be told, as in a flash or a fade, belongs to its neighbours.
  return !now.length||!next.length||same(a,b)||seconds<.1||within(a,b)&&(seconds<1.2||letters(b)-letters(a)<=2)||within(b,a)&&letters(a)-letters(b)<=2;
}

export async function split(code:string,media:Media,material:Material,bank:Bank,save:Save,progress:(value:number)=>void){
  ink.watch();stems.watch();ink.forget();
  const films=new Map<ink.Ink,Projector>();
  const film=async(kind:ink.Ink)=>{
    ink.use(kind);
    let ready=films.get(kind);
    if(!ready)films.set(kind,ready=await Projector.load(code,media,material,bank));
    return ready;
  };
  try{
    const own=await film("own"),{width,height,fps,duration}=own.film,total=Math.max(1,Math.round(duration*fps));
    const matte=own.kit.shader(lift),check=own.kit.shader(survey);
    const last=new OffscreenCanvas(width,height),kept=last.getContext("2d")!;
    const small=new OffscreenCanvas(Math.ceil(width/block),Math.ceil(height/block)),read=small.getContext("2d",{willReadFrequently:true})!;
    // The finished picture, the one without lettering, and the lettering alone.
    const layers=async(at:number)=>{
      const full=await (await film("own")).draw(at),found=ink.on(full);
      const times=[...found?.times||[]],words=[...found?.words||[]];
      if(!ink.count())return {times,texts:[],bare:full,cover:undefined};
      const bare=await (await film("none")).draw(at);
      const white=words.length?await (await film("white")).draw(at):bare,black=words.length?await (await film("black")).draw(at):bare;
      ink.use("own");
      return {times,texts:ink.read(words),bare,cover:matte({own:full,bare,white,black},{},{width,height})};
    };
    const look=(cover:OffscreenCanvas)=>{
      read.clearRect(0,0,small.width,small.height);
      read.drawImage(check({now:cover,last},{},{width:small.width,height:small.height}),0,0);
      const {data}=read.getImageData(0,0,small.width,small.height);
      let most=0,change=0;
      for(let i=0;i<data.length;i+=4){most=Math.max(most,data[i]);change=Math.max(change,data[i+1]);}
      return {visible:most>5,changed:change>0};
    };
    const shots:number[][]=[],cues:Cue[]=[];
    let cue:Cue|undefined,png:Promise<Uint8Array>|undefined;
    const close=()=>{
      if(cue)cue.work=cue.work.then(cue.movie.done.bind(cue.movie));
      cue=undefined;
    };
    const frame=async(i:number,at:number)=>{
      ink.next();
      const {times,texts,bare,cover}=await layers(at),seen=cover&&look(cover);
      shots.push(times);
      if(!cover||!seen?.visible){close();return bare;}
      if(cue&&!goesOn(cue.texts,texts,(i-cue.settled)/fps))close();
      if(seen.changed||!png){
        png=cover.convertToBlob({type:"image/png"}).then(async blob=>new Uint8Array(await blob.arrayBuffer()));
        kept.clearRect(0,0,width,height);kept.drawImage(cover,0,0);
      }
      if(!cue){
        const name="text-"+(cues.length+1);
        cues.push(cue={name,from:i,to:i,texts,best:[i,i],settled:i,movie:new PngMovie(save(name+".mov"),{width,height,fps}),work:Promise.resolve()});
      }
      if(texts.length&&!same(cue.texts,texts)){
        cue.settled=i;
        if(letters(texts)>=letters(cue.texts)){cue.texts=texts;cue.best=[i,i];}
      }else if(cue.best[1]===i-1)cue.best[1]=i;
      cue.to=i+1;
      const mine=cue,picture=png;
      mine.work=mine.work.then(async()=>mine.movie.add(await picture));
      // A few pictures may be packed while the next is drawn, not a whole film of them.
      if(i%4===0)await mine.work;
      return bare;
    };
    const lettered=/fillText|strokeText/.test(code);
    if(lettered)await own.render(save("clean.mp4"),value=>progress(value*.96),frame);
    else for(let i=0;i<total;i++){await frame(i,i/fps);if(i%15===0)progress(i/total*.96);}
    close();
    for(const row of cues){
      await row.work;
      ink.next();
      const {cover}=await layers((row.best[0]+row.best[1])/2/fps);
      await save(row.name+".png")(0,await (await cover!.convertToBlob({type:"image/png"})).arrayBuffer());
    }
    ink.use("own");
    const {heard,parts}=await own.stems();
    for(const {kind,buffer} of parts)await wav(buffer,save("sound-"+kind+".wav"));
    if(own.film.sound)await wav(await own.sound(),save("sound-all.wav"));
    progress(1);
    return {width,height,fps,duration:total/fps,lettered,shots,heard,sounds:parts.map(p=>p.kind),
      cues:cues.map(({name,from,to,texts})=>({name,from,to,texts}))};
  }finally{
    ink.use("own");
    for(const row of films.values())row.close();
    ink.forget();
  }
}

// A stretch of the recording as it was recorded: packets are copied, not encoded
// again, so it begins at the key frame before the wanted moment.
export async function cut(media:Media,from:number,to:number,write:(position:number,data:ArrayBuffer)=>Promise<void>){
  const {video,audio,info}=media;
  const output=new Output({target:new StreamTarget(new WritableStream({write:({position,data})=>write(position,data.slice().buffer)}),{chunked:true,chunkSize:2**21}),
    format:new Mp4OutputFormat({fastStart:false})});
  const codec=await video?.getCodec(),config=await video?.getDecoderConfig(),pumps:(()=>Promise<void>)[]=[];
  const sink=video&&new EncodedPacketSink(video),key=sink&&(await sink.getKeyPacket(from,{verifyKeyPackets:true})??await sink.getFirstKeyPacket());
  const copied=!video||(codec==="avc"||codec==="hevc")&&!!config&&!!key,start=video&&copied?key!.timestamp:Math.max(info.first,from);
  // Copied pictures end where the next key frame begins; the sound goes on as long.
  const past=video&&copied&&await sink!.getPacket(to,{metadataOnly:true}),next=past&&await sink!.getNextKeyPacket(past,{verifyKeyPackets:true});
  const end=video&&copied?next?next.timestamp:info.duration:Math.min(info.duration,to);
  if(video&&copied){
    const source=new EncodedVideoPacketSource(codec as "avc");
    output.addVideoTrack(source,{rotation:await video.getRotation()});
    pumps.push(async()=>{
      for await(const packet of sink!.packets(key!)){
        if(next&&packet.sequenceNumber>=next.sequenceNumber)break;
        // Pictures shown before the key frame lean on ones that were left out.
        if(packet.timestamp>=start)await source.add(packet.clone({timestamp:packet.timestamp-start}),{decoderConfig:config!});
      }
      source.close();
    });
  }else if(video){
    const source=new VideoSampleSource({codec:"avc",keyFrameInterval:1,latencyMode:"quality",bitrateMode:"variable",bitrate:Math.round(Math.min(80e6,Math.max(5e6,info.width*info.height*12)))});
    output.addVideoTrack(source);
    pumps.push(async()=>{
      const even=new OffscreenCanvas(info.width+info.width%2,info.height+info.height%2),g=even.getContext("2d",{alpha:false})!;
      for await(const sample of media.frames(start,end)){
        const at=Math.max(0,sample.timestamp-start),{duration}=sample;
        sample.draw(g,0,0,even.width,even.height);sample.close();
        const next=new VideoSample(even,{timestamp:at,duration});
        await source.add(next);next.close();
      }
      source.close();
    });
  }
  if(audio&&await audio.getCodec()==="aac"){
    const source=new EncodedAudioPacketSource("aac"),packets=new EncodedPacketSink(audio),config=await audio.getDecoderConfig();
    output.addAudioTrack(source);
    pumps.push(async()=>{
      for await(const packet of packets.packets(await packets.getPacket(start)??undefined)){
        if(packet.timestamp>=end)break;
        if(packet.timestamp>=start)await source.add(packet.clone({timestamp:packet.timestamp-start}),{decoderConfig:config!});
      }
      source.close();
    });
  }else if(audio){
    const source=new AudioBufferSource({codec:"aac",bitrate:192000});
    output.addAudioTrack(source);
    pumps.push(async()=>{
      for(let at=start;at<end;at+=10)await source.add(await media.sound(at,Math.min(end,at+10)));
      source.close();
    });
  }
  try{
    await output.start();
    await Promise.all(pumps.map(pump=>pump()));
    await output.finalize();
  }catch(error){await output.cancel().catch(()=>{});throw error;}
  const rate=video?(await video.computePacketStats(240)).averagePacketRate:0;
  return {from:start,to:end,copied,rate,width:info.width,height:info.height,sound:!!audio,samples:RATE};
}
