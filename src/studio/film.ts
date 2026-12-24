import {AudioBufferSource,Mp4OutputFormat,Output,StreamTarget,VideoSample,VideoSampleSource} from "mediabunny";
import {Media,RATE} from "./media";
import {measure} from "./sound";
import {Sheet,layout,type Box} from "./sheets";
import {SoundFont,type Part} from "./instruments";
import {shown} from "./ink";
import {hushed,stems,taken} from "./stems";

// A film is code. Whatever canvas, WebGL and Web Audio can do to the footage is
// available; the module says what the picture is at a moment and what the sound is.
type Draw=OffscreenCanvasRenderingContext2D;
export type Film={
  width:number;height:number;fps:number;duration:number;loudness?:number|null;
  prepare?:(kit:Kit)=>unknown;
  frame:(ctx:Draw,time:number,kit:Kit)=>unknown;
  sound?:(audio:OfflineAudioContext,kit:Kit)=>unknown;
};
export type Material={fonts:{family:string;url:string;weight?:string}[];instruments?:string};
type Input=Exclude<TexImageSource,VideoFrame>;
export type Write=(position:number,data:ArrayBuffer)=>Promise<void>;
const limits={side:3840,fps:60,seconds:7200};

export class Kit{
  readonly state:Record<string,unknown>={};
  private pool:OffscreenCanvas[]=[];
  private used=new Map<string,Promise<OffscreenCanvas>>();
  private taken=0;
  private kept=new Map<string,Promise<OffscreenCanvas>>();
  private cleanups:(()=>void)[]=[];
  readonly heard:[number,number][]=[];
  constructor(private media:Media,private film:Film,private material:Material,private bank:{font?:Promise<SoundFont>}){}
  get width(){return this.film.width;}
  get height(){return this.film.height;}
  get fps(){return this.film.fps;}
  get duration(){return this.film.duration;}
  get source(){return this.media.info;}
  next(){this.used.clear();this.taken=0;}
  dispose(){
    for(const clean of this.cleanups)try{clean();}catch{}
    this.cleanups.length=0;
    this.pool.length=0;
    this.kept.clear();
  }
  private size(width?:number){
    const own=this.media.info,w=Math.max(2,Math.round(Math.min(own.width,width&&width>0?width:own.width)));
    return [w,Math.max(2,Math.round(w*own.height/Math.max(1,own.width)))];
  }
  private async take(time:number,canvas:OffscreenCanvas,[w,h]:number[]){
    if(!Number.isFinite(time))throw Error("kit.shot에 숫자가 아닌 시각이 들어왔습니다: "+time);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    const g=canvas.getContext("2d")!;
    g.reset();
    await this.media.draw(time,sample=>sample.draw(g,0,0,w,h));
    shown(canvas,time);
    return canvas;
  }
  // The source picture at a time. The canvas is recycled after this frame.
  shot(time:number,{width}:{width?:number}={}){
    const size=this.size(width),key=time.toFixed(4)+"/"+size[0];
    let ready=this.used.get(key);
    if(!ready){
      const canvas=this.pool[this.taken]??=new OffscreenCanvas(2,2);
      this.taken++;
      ready=this.take(time,canvas,size);
      this.used.set(key,ready);
    }
    return ready;
  }
  // The same picture kept for the whole film.
  still(time:number,{width}:{width?:number}={}){
    const size=this.size(width),key=time.toFixed(4)+"/"+size[0];
    let ready=this.kept.get(key);
    if(!ready){ready=this.take(time,new OffscreenCanvas(2,2),size);this.kept.set(key,ready);}
    return ready;
  }
  canvas(width:number,height:number){return new OffscreenCanvas(Math.max(1,Math.round(width)),Math.max(1,Math.round(height)));}
  async sound(from:number,to:number){
    if(!(to>from))throw Error("kit.sound의 구간이 올바르지 않습니다: "+from+"–"+to);
    this.heard.push([from,to]);
    if(hushed())return new AudioBuffer({numberOfChannels:2,sampleRate:RATE,length:Math.max(1,Math.round((to-from)*RATE))});
    return taken(await this.media.sound(from,to),from,to);
  }
  // Integrated loudness in LUFS, to match clips recorded at different levels.
  loudness(buffer:AudioBuffer){return measure(buffer).lufs;}
  // Repeatable randomness: the same moment must look the same every time it is drawn.
  random(seed:number){
    let a=Math.floor(seed*1e5)|0;
    return()=>{
      a=a+0x6d2b79f5|0;
      let t=Math.imul(a^a>>>15,1|a);
      t=t+Math.imul(t^t>>>7,61|t)^t;
      return ((t^t>>>14)>>>0)/4294967296;
    };
  }
  async instruments(){
    if(!this.material.instruments)throw Error("이 PC에 악기 음원이 준비되지 않았습니다. Web Audio로 소리를 만들어 주세요.");
    this.bank.font??=fetch(this.material.instruments).then(async r=>{
      if(!r.ok)throw Error("악기 음원을 읽을 수 없습니다.");
      return new SoundFont(await r.arrayBuffer());
    });
    return (await this.bank.font).presets;
  }
  async play(audio:BaseAudioContext,part:Part,destination?:AudioNode){
    await this.instruments();
    return (await this.bank.font!).play(audio,part,destination);
  }
  // A fragment shader as a function from pictures and numbers to a canvas.
  shader(fragment:string){
    const canvas=new OffscreenCanvas(2,2);
    const gl=canvas.getContext("webgl2",{premultipliedAlpha:true,preserveDrawingBuffer:true});
    if(!gl)throw Error("이 PC에서 WebGL을 사용할 수 없습니다.");
    const program=gl.createProgram();
    const attached:WebGLShader[]=[];
    const add=(type:number,text:string)=>{
      const shader=gl.createShader(type)!;
      gl.shaderSource(shader,text);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
        const log=gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw Error("셰이더 오류: "+log);
      }
      gl.attachShader(program,shader);attached.push(shader);
    };
    const textures=new Map<string,WebGLTexture>(),types=new Map<string,number>();
    const release=()=>{
      for(const tex of textures.values())gl.deleteTexture(tex);
      textures.clear();
      for(const s of attached)gl.deleteShader(s);
      gl.deleteProgram(program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
    try{
      add(gl.VERTEX_SHADER,"#version 300 es\nout vec2 uv;void main(){vec2 p=vec2(gl_VertexID%2,gl_VertexID/2)*2.;uv=p;gl_Position=vec4(p*2.-1.,0,1);}");
      add(gl.FRAGMENT_SHADER,/^\s*#version/.test(fragment)?fragment:"#version 300 es\nprecision highp float;in vec2 uv;out vec4 color;uniform vec2 size;\n"+fragment);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error("셰이더 오류: "+gl.getProgramInfoLog(program));
    }catch(error){release();throw error;}
    this.cleanups.push(release);
    for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
      const info=gl.getActiveUniform(program,i)!;
      types.set(info.name.replace("[0]",""),info.type);
    }
    return (inputs:Record<string,Input>={},values:Record<string,number|number[]>={},size:{width?:number;height?:number}={})=>{
      if(gl.isContextLost())throw Error("그래픽 장치가 멈춰 셰이더를 그릴 수 없습니다.");
      const width=Math.max(1,Math.round(size.width||this.width)),height=Math.max(1,Math.round(size.height||this.height));
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
      gl.viewport(0,0,width,height);gl.useProgram(program);
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(gl.getUniformLocation(program,"size"),width,height);
      let unit=0;
      for(const [name,image] of Object.entries(inputs)){
        const texture=textures.get(name)||gl.createTexture();
        textures.set(name,texture);
        gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
        for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])
          gl.texParameteri(gl.TEXTURE_2D,k,v);
        gl.uniform1i(gl.getUniformLocation(program,name),unit++);
      }
      for(const [name,value] of Object.entries(values)){
        const at=gl.getUniformLocation(program,name),type=types.get(name),list=[value].flat();
        if(!at)continue;
        if(type===gl.INT||type===gl.BOOL)gl.uniform1iv(at,list);
        else if(type===gl.INT_VEC2||type===gl.BOOL_VEC2)gl.uniform2iv(at,list);
        else if(type===gl.INT_VEC3||type===gl.BOOL_VEC3)gl.uniform3iv(at,list);
        else if(type===gl.INT_VEC4||type===gl.BOOL_VEC4)gl.uniform4iv(at,list);
        else if(type===gl.FLOAT_VEC2)gl.uniform2fv(at,list);
        else if(type===gl.FLOAT_VEC3)gl.uniform3fv(at,list);
        else if(type===gl.FLOAT_VEC4)gl.uniform4fv(at,list);
        else if(type===gl.FLOAT_MAT2)gl.uniformMatrix2fv(at,false,list);
        else if(type===gl.FLOAT_MAT3)gl.uniformMatrix3fv(at,false,list);
        else if(type===gl.FLOAT_MAT4)gl.uniformMatrix4fv(at,false,list);
        else gl.uniform1fv(at,list);
      }
      gl.drawArrays(gl.TRIANGLES,0,3);
      return canvas;
    };
  }
}

// The gain at every sample that keeps peaks below the ceiling without changing
// anything that already fits.
function limit(buffer:AudioBuffer,gain:number,ceiling=.89){
  const data=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i)),ahead=Math.round(RATE*.004);
  const need=new Float32Array(buffer.length+ahead).fill(1),gains=new Float32Array(buffer.length);
  for(let i=0;i<buffer.length;i++){
    let peak=0;
    for(const c of data)peak=Math.max(peak,Math.abs(c[i]*gain));
    need[i]=peak>ceiling?ceiling/peak:1;
  }
  // The lowest gain wanted within the look-ahead window, then a slow release.
  const queue:number[]=[];
  let head=0,now=1;
  const release=1-Math.exp(-1/(RATE*.12));
  for(let i=0;i<buffer.length+ahead;i++){
    while(queue.length>head&&need[queue[queue.length-1]]>=need[i])queue.pop();
    queue.push(i);
    if(queue[head]<i-ahead)head++;
    const at=i-ahead;
    if(at<0)continue;
    const want=need[queue[head]];
    now=want<now?want:now+(want-now)*release;
    gains[at]=gain*now;
  }
  return gains;
}
function scale(buffer:AudioBuffer,gains?:Float32Array){
  if(gains)for(let c=0;c<buffer.numberOfChannels;c++){
    const data=buffer.getChannelData(c);
    for(let i=0;i<data.length;i++)data[i]*=gains[i];
  }
  return buffer;
}

function place(error:unknown,url:string){
  const e=error as Error,lines=[...String(e?.stack||"").matchAll(/:(\d+):(\d+)\)?$/gm)]
    .filter(m=>String(e.stack).slice(0,m.index).split("\n").at(-1)!.includes(url)).slice(0,4).map(m=>m[1]);
  return (e?.message||String(error))+(lines.length?" (film.js "+lines.map(n=>n+"행").join(" ← ")+")":"");
}
async function syntax(url:string){
  // Only a script element reports where a module fails to parse.
  return new Promise<string>(resolve=>{
    const script=document.createElement("script");
    const done=(text:string)=>{removeEventListener("error",caught);script.remove();resolve(text);};
    const caught=(e:ErrorEvent)=>{e.preventDefault();done(e.message.replace(/^Uncaught /,"")+" (film.js "+e.lineno+"행 "+e.colno+"열)");};
    addEventListener("error",caught);
    script.type="module";script.src=url;
    script.onload=script.onerror=()=>setTimeout(()=>done("film.js를 읽을 수 없습니다."));
    document.head.append(script);
  });
}

export class Projector{
  private canvas:OffscreenCanvas;
  private ctx:Draw;
  private track?:Promise<AudioBuffer>;
  private gains?:Float32Array;
  private constructor(readonly film:Film,readonly kit:Kit,private url:string){
    this.canvas=new OffscreenCanvas(film.width,film.height);
    this.ctx=this.canvas.getContext("2d",{alpha:false})!;
  }
  static async load(code:string,media:Media,material:Material,bank:{font?:Promise<SoundFont>}){
    const url=URL.createObjectURL(new Blob([code],{type:"text/javascript"}));
    let film:Film;
    try{film=(await import(/* @vite-ignore */url)).default;}
    catch(error){throw Error(error instanceof SyntaxError?await syntax(url):place(error,url));}
    if(!film||typeof film.frame!=="function")throw Error("film.js는 frame(ctx,t,kit)를 가진 객체를 export default 해야 합니다.");
    for(const [key,max] of [["width",limits.side],["height",limits.side],["fps",limits.fps],["duration",limits.seconds]] as const)
      if(!(film[key]>0&&film[key]<=max))throw Error("film."+key+" 값을 확인하세요 (0 초과 "+max+" 이하).");
    if(film.width%2||film.height%2)throw Error("film.width와 film.height는 짝수여야 합니다.");
    // Every known typeface named in the code is ready before the first frame.
    // Declaring 100-900 keeps Chromium from smearing bold single-weight faces with faux-bold.
    const loaded=new Set([...document.fonts].map(f=>f.family.replace(/"/g,"")+f.weight));
    await Promise.all(material.fonts.filter(f=>code.includes(f.family)&&!loaded.has(f.family+(f.weight||"100 900"))).map(async f=>{
      document.fonts.add(await new FontFace(f.family,"url("+f.url+")",{weight:f.weight||"100 900"}).load());
    }));
    const kit=new Kit(media,film,material,bank),self=new Projector(film,kit,url);
    try{await film.prepare?.(kit);}catch(error){self.close();throw Error("prepare: "+place(error,url));}
    return self;
  }
  async draw(time:number){
    this.ctx.reset();
    this.kit.next();
    try{await this.film.frame(this.ctx,time,this.kit);}
    catch(error){throw Error("frame("+time.toFixed(3)+"): "+place(error,this.url));}
    return this.canvas;
  }
  async look(times:number[],options:{columns?:number;width?:number;box?:Box}={}){
    const {width,height}=this.film,b=options.box||[0,0,1,1],box=[b[0]*width,b[1]*height,b[2]*width,b[3]*height];
    const {columns,cell}=layout(times.length,box[2]/box[3],options.columns,options.width);
    const sheet=new Sheet(times.length,columns,cell);
    for(const t of times){
      const picture=await this.draw(Math.min(Math.max(0,t),this.film.duration-1/this.film.fps));
      sheet.add(t,(g,x,y,w,h)=>{g.imageSmoothingQuality="high";g.drawImage(picture,box[0],box[1],box[2],box[3],x,y,w,h);});
    }
    return sheet.done();
  }
  async probe(times:number[]){
    const w=64,h=Math.max(8,Math.round(64*this.film.height/this.film.width));
    const small=new OffscreenCanvas(w,h),g=small.getContext("2d",{willReadFrequently:true})!;
    let blank=0;
    for(const t of times){
      const picture=await this.draw(Math.min(Math.max(0,t),this.film.duration-1/this.film.fps));
      g.drawImage(picture,0,0,w,h);
      const {data}=g.getImageData(0,0,w,h);
      let light=0;
      for(let i=0;i<data.length;i+=4)light+=data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722;
      if(light/(w*h)<4)blank++;
    }
    return {blank,total:times.length};
  }
  sound(){
    return this.track??=(async()=>{
      const audio=new OfflineAudioContext(2,Math.ceil(this.film.duration*RATE),RATE);
      this.kit.heard.length=0;
      try{await this.film.sound?.(audio,this.kit);}catch(error){throw Error("sound: "+place(error,this.url));}
      const buffer=await audio.startRendering(),{lufs,peakDb}=measure(buffer);
      const target=this.film.loudness===undefined?-14:this.film.loudness;
      // Cap automatic boost at +24 dB so near-silent tracks do not turn into static.
      const gain=target===null||lufs<=-70?1:Math.min(10**(24/20),10**((target-lufs)/20));
      return scale(buffer,this.gains=gain!==1||peakDb>-1?limit(buffer,gain):undefined);
    })();
  }
  // What each kind of sound adds to the finished track.
  async stems(){
    const {sound,duration}=this.film;
    if(!sound)return {heard:[],parts:[]};
    await this.sound();
    const found=await stems(audio=>sound.call(this.film,audio,this.kit),duration);
    for(const {buffer} of found.parts)scale(buffer,this.gains);
    return found;
  }
  async render(write:Write,progress:(value:number)=>void,draw=(_frame:number,at:number)=>this.draw(at)){
    const {width,height,fps,duration}=this.film,frames=Math.max(1,Math.round(duration*fps));
    const sound=this.film.sound?await this.sound():undefined;
    const output=new Output({
      target:new StreamTarget(new WritableStream({write:({position,data})=>write(position,data.slice().buffer)}),{chunked:true,chunkSize:2**21}),
      format:new Mp4OutputFormat({fastStart:"reserve"}),
    });
    const video=new VideoSampleSource({codec:"avc",keyFrameInterval:1,latencyMode:"quality",bitrateMode:"variable",
      bitrate:Math.round(Math.min(80e6,Math.max(5e6,width*height*fps*(fps>30?.17:.24))))});
    output.addVideoTrack(video,{frameRate:fps,maximumPacketCount:frames+8});
    const audio=sound&&new AudioBufferSource({codec:"aac",bitrate:192000});
    if(audio)output.addAudioTrack(audio,{maximumPacketCount:Math.ceil(duration*RATE/1024)+64});
    await output.start();
    try{
      let heard=0;
      for(let i=0;i<frames;i++){
        const at=i/fps;
        if(audio&&sound&&heard*RATE<sound.length&&at>=heard-1){
          const from=heard*RATE,part=new AudioBuffer({numberOfChannels:2,sampleRate:RATE,length:Math.min(RATE,sound.length-from)});
          for(const c of [0,1])part.copyToChannel(sound.getChannelData(c).subarray(from,from+part.length),c);
          await audio.add(part);heard++;
        }
        const sample=new VideoSample(await draw(i,at),{timestamp:at,duration:1/fps});
        await video.add(sample);sample.close();
        if(i%15===0)progress(i/frames);
      }
      while(audio&&sound&&heard*RATE<sound.length){
        const from=heard*RATE,part=new AudioBuffer({numberOfChannels:2,sampleRate:RATE,length:Math.min(RATE,sound.length-from)});
        for(const c of [0,1])part.copyToChannel(sound.getChannelData(c).subarray(from,from+part.length),c);
        await audio.add(part);heard++;
      }
      await output.finalize();
    }catch(error){await output.cancel().catch(()=>{});throw error;}
    return {width,height,fps,duration:frames/fps};
  }
  close(){this.kit.dispose();URL.revokeObjectURL(this.url);}
}
