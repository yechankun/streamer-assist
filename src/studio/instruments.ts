import {played} from "./stems";

// Plays the sampled instruments of a General MIDI SoundFont (sf2, or sf3 with Ogg
// samples) into any audio graph. Notes are plain data, so a score can be written,
// changed and heard again without a sequencer.
type Zone={gen:Map<number,number>;low:number;high:number;soft:number;hard:number;target:number};
type Header={name:string;start:number;end:number;loopStart:number;loopEnd:number;rate:number;root:number;cents:number;packed:boolean};
export type Note=[at:number,duration:number,pitch:number|string,velocity?:number];
export type Part={instrument:string|number;notes:Note[];at?:number;gain?:number;pan?:number;bank?:number};

const names:{[name:string]:number}={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
export function pitchOf(note:number|string){
  if(typeof note==="number")return note;
  const m=/^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(note.trim());
  if(!m)throw Error("음 이름을 읽을 수 없습니다: "+note+" (예: C4, F#3, Bb2 또는 MIDI 번호)");
  return names[m[1].toUpperCase()]+(m[2]==="#"||m[2]==="♯"?1:m[2]?-1:0)+(+m[3]+1)*12;
}
const cents=(v:number)=>2**(v/1200);
export class SoundFont{
  readonly presets:{name:string;program:number;bank:number}[]=[];
  private presetZones:Zone[][]=[];
  private instrumentZones:Zone[][]=[];
  private headers:Header[]=[];
  private samples=new Map<number,Promise<AudioBuffer>>();
  private smpl=0;
  constructor(private bytes:ArrayBuffer){
    const view=new DataView(bytes),chunks=new Map<string,[number,number]>();
    const tag=(at:number)=>String.fromCharCode(...new Uint8Array(bytes,at,4));
    const text=(at:number)=>String.fromCharCode(...new Uint8Array(bytes,at,20)).split("\0")[0].trim();
    for(let at=12;at+8<=bytes.byteLength;){
      const size=view.getUint32(at+4,true);
      if(tag(at)==="LIST")for(let i=at+12;i+8<=at+8+size;){
        const length=view.getUint32(i+4,true);
        chunks.set(tag(i),[i+8,length]);
        i+=8+length+length%2;
      }
      at+=8+size+size%2;
    }
    const rows=(name:string,size:number)=>{
      const [at,length]=chunks.get(name)||[0,0];
      return Array.from({length:Math.floor(length/size)},(_,i)=>at+i*size);
    };
    this.smpl=chunks.get("smpl")![0];
    const zones=(owners:number[],bagAt:number,bags:string,gens:string,targetGen:number)=>{
      const bag=rows(bags,4).map(at=>view.getUint16(at,true)),gen=rows(gens,4);
      return owners.slice(0,-1).map((at,i)=>{
        const list:Zone[]=[];
        let common=new Map<number,number>();
        for(let b=view.getUint16(at+bagAt,true);b<view.getUint16(owners[i+1]+bagAt,true);b++){
          const own=new Map<number,number>();
          for(let k=bag[b];k<bag[b+1];k++){
            const op=view.getUint16(gen[k],true);
            own.set(op,[41,43,44,53].includes(op)?view.getUint16(gen[k]+2,true):view.getInt16(gen[k]+2,true));
          }
          const target=own.get(targetGen);
          if(target===undefined){if(!list.length)common=own;continue;}
          const all=new Map([...common,...own]),keys=all.get(43)??0x7f00,force=all.get(44)??0x7f00;
          list.push({gen:all,target,low:keys&255,high:keys>>8,soft:force&255,hard:force>>8});
        }
        return list;
      });
    };
    const presets=rows("phdr",38),instruments=rows("inst",22);
    for(const at of presets.slice(0,-1))this.presets.push({name:text(at),program:view.getUint16(at+20,true),bank:view.getUint16(at+22,true)});
    this.presetZones=zones(presets,24,"pbag","pgen",41);
    this.instrumentZones=zones(instruments,20,"ibag","igen",53);
    this.headers=rows("shdr",46).map(at=>({name:text(at),start:view.getUint32(at+20,true),end:view.getUint32(at+24,true),
      loopStart:view.getUint32(at+28,true),loopEnd:view.getUint32(at+32,true),rate:view.getUint32(at+36,true),
      root:view.getUint8(at+40),cents:view.getInt8(at+41),packed:!!(view.getUint16(at+44,true)&16)}));
  }
  find(instrument:string|number,bank?:number){
    const key=String(instrument).toLowerCase(),wantedBank=bank??0;
    let i=typeof instrument==="number"
      ?this.presets.findIndex(p=>p.program===instrument&&p.bank===wantedBank)
      :this.presets.findIndex(p=>p.name.toLowerCase()===key&&(bank===undefined||p.bank===bank));
    if(i<0&&typeof instrument==="string")i=this.presets.findIndex(p=>p.name.toLowerCase()===key);
    if(i<0&&typeof instrument==="string")i=this.presets.findIndex(p=>p.name.toLowerCase().includes(key)&&(bank===undefined||p.bank===bank));
    if(i<0&&typeof instrument==="string")i=this.presets.findIndex(p=>p.name.toLowerCase().includes(key));
    if(i<0){
      const sample=this.presets.filter(p=>bank===undefined||p.bank===bank).slice(0,8).map(p=>p.program+":"+p.name).join(", ");
      throw Error("악기를 찾을 수 없습니다: "+instrument+(sample?" (예: "+sample+" … 또는 await kit.instruments()로 목록 확인)":""));
    }
    return i;
  }
  private sample(id:number){
    let ready=this.samples.get(id);
    if(!ready){
      const h=this.headers[id];
      ready=(async()=>{
        const context=new OfflineAudioContext(1,1,Math.min(192000,Math.max(8000,h.rate)));
        if(h.packed)return context.decodeAudioData(this.bytes.slice(this.smpl+h.start,this.smpl+h.end));
        const pcm=new Int16Array(this.bytes.slice(this.smpl+h.start*2,this.smpl+h.end*2)),buffer=context.createBuffer(1,Math.max(1,pcm.length),context.sampleRate);
        const data=buffer.getChannelData(0);
        for(let i=0;i<pcm.length;i++)data[i]=pcm[i]/32768;
        return buffer;
      })();
      this.samples.set(id,ready);
    }
    return ready;
  }
  // Schedules every note and returns the node that carries the part.
  async play(audio:BaseAudioContext,part:Part,destination:AudioNode=audio.destination){
    const preset=this.find(part.instrument,part.bank),out=audio.createGain();
    out.gain.value=part.gain??1;
    if(part.pan){const pan=audio.createStereoPanner();pan.pan.value=part.pan;out.connect(pan).connect(destination);}
    else out.connect(destination);
    for(const [start,duration,pitch,force=.7] of part.notes){
      const key=Math.round(pitchOf(pitch)),bend=(pitchOf(pitch)-key)*100;
      const velocity=Math.max(1,Math.min(127,Math.round(force<=1?force*127:force)));
      const at=(part.at||0)+start;
      if(at<0||at>=(audio as OfflineAudioContext).length/audio.sampleRate)continue;
      const inside=(z:Zone)=>key>=z.low&&key<=z.high&&velocity>=z.soft&&velocity<=z.hard;
      for(const outer of this.presetZones[preset].filter(inside)){
        for(const zone of this.instrumentZones[outer.target].filter(inside)){
          const value=(id:number,fallback:number)=>(zone.gen.get(id)??fallback)+(outer.gen.get(id)??0);
          const h=this.headers[zone.target],buffer=await this.sample(zone.target);
          const node=audio.createBufferSource(),envelope=audio.createGain();
          played(node);
          node.buffer=buffer;
          const root=(zone.gen.get(58)??-1)>=0?zone.gen.get(58)!:h.root;
          node.playbackRate.value=cents((key-root)*value(56,100)+value(51,0)*100+value(52,0)+h.cents+bend);
          const mode=(zone.gen.get(54)??0)&3,base=h.packed?0:h.start;
          if(mode===1||mode===3){
            node.loop=true;
            node.loopStart=(h.loopStart-base+value(2,0))/h.rate;
            node.loopEnd=(h.loopEnd-base+value(3,0))/h.rate;
          }
          const level=10**(-Math.max(0,value(48,0)*.4)/200)*(velocity/127)**2;
          const time=(id:number)=>cents(Math.max(-12000,value(id,-12000)));
          const attack=at+time(33),top=attack+Math.max(.001,time(34)),hold=top+time(35),decay=Math.max(.001,time(36));
          const sustain=Math.max(1e-5,10**(-Math.max(0,value(37,0))/200)),release=Math.min(12,Math.max(.02,time(38)));
          const off=Math.max(top,at+duration),gain=envelope.gain;
          gain.setValueAtTime(0,at);gain.setValueAtTime(0,attack);gain.linearRampToValueAtTime(level,top);
          // SoundFont decay falls a fixed number of decibels per second.
          const fall=decay*Math.min(1,-20*Math.log10(sustain)/100);
          if(off>hold){
            gain.setValueAtTime(level,hold);
            const until=Math.min(off,hold+Math.max(.001,fall)),depth=fall>.001?sustain**((until-hold)/fall):sustain;
            gain.exponentialRampToValueAtTime(level*depth,Math.max(hold+.001,until));
            gain.setValueAtTime(level*depth,Math.max(hold+.001,off));
          }else gain.setValueAtTime(level,off);
          gain.setTargetAtTime(0,Math.max(hold+.001,off),release/7);
          let tail:AudioNode=node;
          const cutoff=8.176*cents(value(8,13500));
          if(cutoff<18000){
            const filter=audio.createBiquadFilter();
            filter.frequency.value=Math.min(cutoff,audio.sampleRate/2);
            filter.Q.value=Math.max(0,value(9,0)/10);
            tail=tail.connect(filter);
          }
          tail=tail.connect(envelope);
          const pan=value(17,0)/500;
          if(pan){const side=audio.createStereoPanner();side.pan.value=Math.max(-1,Math.min(1,pan));tail=tail.connect(side);}
          tail.connect(out);
          node.start(at);
          if(node.loop)node.stop(off+release+.1);
          else node.stop(Math.max(off+release,at+.05)+.1);
        }
      }
    }
    return out;
  }
}
