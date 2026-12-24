import {Media} from "./media";
import {contact,type Box} from "./sheets";
import {graph,measure,mono16,type Mark} from "./sound";
import {Projector,type Material} from "./film";
import {motion} from "./motion";
import {cut,split} from "./parts";
import type {SoundFont} from "./instruments";

// The page of a hidden window. It has no network and no access to the app; the
// host asks for one thing at a time and receives pictures, samples or a film.
type Host={
  serve:(handler:(name:string,payload:unknown)=>Promise<unknown>)=>void;
  write:(position:number,data:ArrayBuffer,name?:string)=>Promise<void>;
  progress:(value:number)=>void;
};
declare global{interface Window{studio:Host}}

type View={of:"source"|"film";times:number[];columns?:number;width?:number;box?:Box};
type Span={of:"source"|"film";from:number;to:number};
let media:Media|undefined,projector:Projector|undefined;
let material:Material={fonts:[]};
const bank:{font?:Promise<SoundFont>}={};
const source=()=>{if(!media)throw Error("영상을 먼저 열어야 합니다.");return media;};
const film=()=>{if(!projector)throw Error("film.js가 아직 없습니다.");return projector;};

function part(buffer:AudioBuffer,from:number,to:number){
  const a=Math.max(0,Math.round(from*buffer.sampleRate)),b=Math.min(buffer.length,Math.round(to*buffer.sampleRate));
  const out=new AudioBuffer({numberOfChannels:buffer.numberOfChannels,sampleRate:buffer.sampleRate,length:Math.max(1,b-a)});
  for(let c=0;c<buffer.numberOfChannels;c++)out.copyToChannel(buffer.getChannelData(c).subarray(a,b),c);
  return out;
}
const sound=async({of,from,to}:Span)=>of==="film"?part(await film().sound(),from,to):source().sound(from,to);

const actions:Record<string,(payload:never)=>Promise<unknown>>={
  async open({url,materials}:{url:string;materials?:Material}){
    media?.close();
    if(materials)material=materials;
    media=await Media.open(url);
    return media.info;
  },
  async look({of,times,...options}:View){
    return of==="film"?film().look(times,options):contact(source(),times,options);
  },
  async probe({times}:{times:number[]}){return film().probe(times);},
  async levels({step=.5,...span}:Span&{step?:number}){return measure(await sound(span),step);},
  async pcm(span:Span){return mono16(await sound(span));},
  async graph({marks,...span}:Span&{marks?:Mark[]}){return graph(await sound(span),span.from,marks);},
  async motion({from=0,to=source().info.duration}:{from?:number;to?:number}){return motion(source(),from,to,window.studio.progress);},
  async film({code}:{code:string}){
    projector?.close();projector=undefined;
    projector=await Projector.load(code,source(),material,bank);
    const {width,height,fps,duration}=projector.film;
    return {width,height,fps,duration};
  },
  // Which stretches of the source are heard, to point out words cut in half.
  async heard(){await film().sound();return film().kit.heard;},
  async instruments(){return film().kit.instruments();},
  async render(){return film().render((position,data)=>window.studio.write(position,data),window.studio.progress);},
  // Several named files at once, all inside the one folder the host has opened.
  async split({code}:{code:string}){return split(code,source(),material,bank,name=>(position,data)=>window.studio.write(position,data,name),window.studio.progress);},
  async cut({name,from,to}:{name:string;from:number;to:number}){return cut(source(),from,to,(position,data)=>window.studio.write(position,data,name));},
};
window.studio.serve(async(name,payload)=>{
  if(!Object.hasOwn(actions,name))throw Error("Unknown stage action.");
  try{return await actions[name](payload as never);}
  catch(error){
    // A browser's own errors, such as a failed encode, lose their words on the way out.
    const {message,name:kind}=(error??{}) as Error;
    throw Error(message||kind||String(error));
  }
});
