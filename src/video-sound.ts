import {closingFadeMs,type Shot,type ShotTiming,type Score} from "../electron/video-timing.mjs";
import {clamp} from "./video-frames";

const hz=48000,tau=2*Math.PI;
const power=(db:number)=>10**(db/20);
const channels=(audio:AudioBuffer)=>Array.from({length:audio.numberOfChannels},(_,c)=>audio.getChannelData(c));
function buffer(length:number,numberOfChannels:number){return new AudioBuffer({length,numberOfChannels,sampleRate:hz});}

// Align short overlapping grains to the closest waveform. Both channels use
// the same offset so changing the tempo doesn't pitch-shift voices or split stereo.
export function retime(source:AudioBuffer,length:number) {
  if(length===source.length)return source;
  const output=buffer(length,source.numberOfChannels);
  const input=channels(source),out=channels(output);
  const hop=Math.min(768,Math.floor(Math.min(length,source.length)/2));
  if(hop<2)return output;
  for(let i=0;i<length;i+=hop){
    const target=clamp(Math.round(i*source.length/length),0,source.length-2*hop);
    let pos=target;
    if(i){
      let best=Infinity;
      const search=(lo:number,hi:number,step:number)=>{
        for(let p=Math.max(0,lo);p<=Math.min(hi,source.length-2*hop);p+=step){
          let err=Math.abs(p-target)*.000001;
          for(let k=0;k<Math.min(hop,length-i);k+=10){
            const d=out[0][i+k]-input[0][p+k];
            err+=d*d;
          }
          if(err<best){best=err;pos=p;}
        }
      };
      search(target-360,target+360,8);search(pos-7,pos+7,1);
    }
    for(let k=0;k<Math.min(2*hop,length-i);k++){
      const t=i && k<hop?.5-.5*Math.cos(Math.PI*k/hop):1;
      for(let c=0;c<input.length;c++)out[c][i+k]=out[c][i+k]*(1-t)+input[c][pos+k]*t;
    }
  }
  return output;
}
function noise(i:number){
  let z=Math.imul(i|0,0x45d9f3b);
  z=Math.imul((z>>>16)^z,0x45d9f3b);
  return (((z>>>16)^z)|0)/2147483648;
}
type Note={at:number;length:number;freq:number;level:number;pan:number;voice:Score["instrument"]|"pad"|"bass"|"hat"|"kick"|"snare"};

// Generate only events touching this block, including releases from previous
// blocks. Absolute sample indices make the composition reproducible on reopen.
function notes(score:Score,start:number,end:number,total:number){
  const beat=60/score.bpm,bar=4*beat;
  const scale={major:[0,2,4,5,7,9,11],minor:[0,2,3,5,7,8,10],dorian:[0,2,3,5,7,9,10]}[score.mode];
  function frequency(degree:number,oct:number){
    const n=degree-1;
    return 440*2**((48+score.root+12*(oct+Math.floor(n/7))+scale[n%7]-69)/12);
  }
  const events:Note[]=[];
  const add=(at:number,length:number,voice:Note["voice"],freq:number,level:number,pan=0)=>{
    if(at<end && at+length>start && at<total && level>0)events.push({at,length,voice,freq,level,pan});
  };
  // Resolve the final phrase on a downbeat instead of starting the loop
  // over in the last second. The same note tails survive block boundaries.
  const cadence=total>=bar*2 ? Math.floor((total-Math.min(beat*2,.95))/beat)*beat : total;
  for(let i=Math.max(0,Math.floor(start/bar)-2);i*bar<Math.min(end,cadence);i++){
    const at=i*bar,root=score.chords[i%score.chords.length];
    for(let k=0;k<3;k++)add(at+.019*k,bar+.38,"pad",frequency(root+2*k,0),.088,(k-1)*.64);
    add(at,beat*2.2,"bass",frequency(root,-1),.22);
    if(at+beat*2<cadence)add(at+beat*2,beat*1.8,"bass",frequency(root+(i%2?4:0),-1),.15);
    for(let k=0;k<8;k++){
      const index=8*i+k;
      const t=at+beat*k/2;
      if(t>=cadence)break;
      const key=score.melody[index%score.melody.length];
      if(key){
        const f=frequency(key,1),level=k%2?.19:.265;
        add(t,Math.min(1.5,beat*1.9),score.instrument,f,level,Math.sin(index*1.6)*.32);
        add(t+beat*.75,beat*1.45,score.instrument,f,level*.23,k%2?.6:-.6);
      }
      if(k%4===0)add(t,.35,"kick",50,score.drums*.5);
      if(k%4===2)add(t,.19,"snare",180,score.drums*.18);
      if(k%2)add(t,.09,"hat",0,score.drums*.11,k%4===1?-.46:.46);
    }
  }
  if(cadence<total){
    add(cadence,total-cadence,"bass",frequency(1,-1),.17);
    for(let n=0;n<3;n++)add(cadence+n*.026,total-cadence-n*.026,score.instrument,frequency(1+2*n,1),.14,(n-1)*.34);
  }
  return events;
}

function voice(note:Note,t:number,sample:number) {
  const p=t*tau*note.freq,env=Math.min(1,(note.length-t)/.09);
  const sin=Math.sin,exp=Math.exp;
  switch(note.voice){
    case "kick":return sin(tau*(t*48+2.6*(1-exp(-44*t))))*exp(-14*t);
    case "snare":return (noise(sample)+.56*sin(p))*exp(-21*t);
    case "hat":return (noise(sample)-noise(sample-1))*.5*exp(-48*t);
    case "bass":return (sin(p)+.13*sin(2*p))*Math.min(1,t*60)*env*exp(-1.6*t);
    case "pad":return (sin(p)+sin(p*1.002))*.5*Math.min(1,t*4,(note.length-t)*2.7);
    case "glass":return (sin(p)+.28*sin(3.007*p)*exp(-6*t))*exp(-3.8*t)*Math.min(1,t*400)*env;
    case "pluck":return sin(p+.65*exp(-18*t)*sin(2*p))*exp(-7*t)*Math.min(1,t*600)*env;
    case "strings":return (.6*sin(p)+.38*sin(p*1.004)+.2*sin(p*2))*Math.min(1,t*5,(note.length-t)*3.5);
    default:return (sin(p)+.24*sin(2*p)*exp(-4*t)+.13*sin(3*p)*exp(-8*t))*exp(-3*t)*Math.min(1,t*170)*env;
  }
}

function scoreBlock(score:Score,at:number,length:number,total:number){
  const block=buffer(length,2),data=channels(block);
  for(const n of notes(score,at/hz,(at+length)/hz,total/hz)){
    const level=n.level*power(score.db)*2.1;
    const L=level*Math.sqrt(1-n.pan),R=level*Math.sqrt(1+n.pan);
    for(let i=Math.max(0,Math.ceil(n.at*hz)-at);i<Math.min(length,Math.ceil((n.at+n.length)*hz)-at);i++){
      const value=voice(n,(at+i)/hz-n.at,at+i);
      data[0][i]+=value*L;data[1][i]+=value*R;
    }
  }
  return block;
}

function cues(cuts:Shot[],times:ShotTiming[]){
  return cuts.flatMap((c,i)=>(c.sounds||[]).map(s=>({kind:s.kind,volume:power(s.db),
    lead:c.mute?Math.round(Math.min(1200,s.at*times[i].span)*48):0,
    release:c.mute?Math.round(Math.min(2400,(1-s.at)*times[i].span)*48):0,
    at:48*(times[i].start+Math.round(s.at*times[i].span))})));
}
function effects(list:ReturnType<typeof cues>,at:number,length:number){
  const block=buffer(length,2),data=block.getChannelData(0);
  for(const s of list){
    // Muted inserts must never restore rejected dialogue. Build an attack
    // and a decaying resonant tail around the director's exact hit instead.
    if(s.lead||s.release){
      for(let i=Math.max(0,s.at-at-s.lead);i<Math.min(length,s.at-at+s.release);i++){
        const j=at+i-s.at,t=j/hz,impact=s.kind==="impact";
        const phase=tau*(impact?1:1.5);
        const p=j<0?1+j/s.lead:j/s.release;
        const air=(noise(at+i)+noise(at+i-1)+noise(at+i-2))/3;
        const v=j<0?(Math.sin(phase*(110*t+28*t*t))*.23+air*.25)*p*p*Math.min(1,-t*95):
          (.29*Math.sin(phase*(83*t+.43*Math.sin(4*t)))+.16*Math.sin(phase*125*t)+air*.08)*
          Math.exp(-2.45*p)*Math.min(1,t*28,(1-p)*6);
        data[i]+=s.volume*v;
      }
    }
    const stop=s.kind==="swish"?.28:s.kind==="impact"?.5:s.kind==="click"?.075:.92;
    if(s.at>=at+length || s.at+hz*stop<=at)continue;
    for(let i=Math.max(0,s.at-at);i<Math.min(length,s.at-at+hz*stop);i++){
      const t=(at+i-s.at)/hz,p=t*tau;
      const sample=s.kind==="swish"?(noise(at+i)+noise(at+i-1)+noise(at+i-2))/3*Math.sin(Math.PI*t/stop)**2:
        s.kind==="impact"?(Math.sin(p*(54+98*Math.exp(-21*t)))+.32*noise(i)*Math.exp(-25*t))*Math.exp(-10*t):
        s.kind==="click"?Math.sin(p*1230)*Math.exp(-69*t):
        (.6*Math.sin(p*880)+.32*Math.sin(p*1320)+.15*Math.sin(p*1760))*Math.exp(-5*t);
      data[i]+=sample*s.volume*Math.min(1,t*450,(stop-t)*100);
    }
  }
  block.copyToChannel(data,1);return block;
}

// Outgoing handles are mixed with the next shot, never counted twice in the
// program audio. Stems share the program clock and remain editable separately.
export function soundtrack(cuts:Shot[],times:ShotTiming[],score?:Score){
  const total=times.at(-1)!.end*48;
  const events=cues(cuts,times);
  // Score entrances land on the first beat of a phrase. Do not start a
  // short cue halfway through a note from a silent stretch of the film.
  const phrases:{start:number;end:number}[]=[];
  for(const [i,t] of times.entries()){
    const prior=phrases[i-1];
    const entry=prior && (cuts[i-1].music??1)>0 && (cuts[i].music??1)>0?prior:{start:t.start*48,end:0};
    entry.end=t.end*48;
    phrases.push(entry);
  }
  let tail:AudioBuffer|undefined,duck=1,gain=1;
  return (audio:AudioBuffer,index:number,offset:number)=>{
    const cut=cuts[index],timing=times[index];
    const start=offset*48,at=timing.start*48+start,span=timing.span*48;
    const length=clamp(span-start,0,audio.length);
    const data=channels(audio);
    let sum=0;
    for(const row of data)for(let i=0;i<row.length;i+=4)sum+=row[i]*row[i];
    const rms=Math.sqrt(4*sum/(audio.length*audio.numberOfChannels));
    const target=cut.mute?0:(rms<.006?1:clamp(.105/rms,.45,2.25))*power(cut.gainDb??0);
    if(!start)gain=target;
    const overlap=tail && !start?channels(tail):undefined;
    if(!start)tail=undefined;
    if(length<audio.length && !tail)tail=buffer(timing.tail*48,data.length);
    const extra=tail && channels(tail);
    const release=index===cuts.length-1?Math.max(384,closingFadeMs(cut)*48):cut.fade?14400:384;
    for(let i=0;i<audio.length;i++){
      const j=start+i,remain=timing.duration*48-j;
      let fade=Math.min(1,j/(cut.fade?14400:384),remain/release);
      if(j<timing.blend*48)fade*=Math.sin(Math.PI*.5*j/(timing.blend*48));
      if(j>=span)fade*=Math.cos(Math.PI*.5*(j-span)/(timing.tail*48));
      const volume=fade*(gain+(target-gain)*Math.min(1,i/19200));
      for(let c=0;c<data.length;c++){
        const value=data[c][i]*volume+(overlap?.[c][i]??0);
        data[c][i]=Math.abs(value)<.8?value:Math.sign(value)*(.8+.17*Math.tanh((Math.abs(value)-.8)/.17));
        if(j>=span)extra![c][j-span]=data[c][i];
      }
    }
    gain=target;
    if(!length)return;
    const dry=buffer(length,data.length);
    for(let c=0;c<data.length;c++)dry.copyToChannel(data[c].subarray(0,length),c);
    const {start:first,end:last}=phrases[index];
    const level=cut.music??1,prior=first===timing.start*48?level:(cuts[index-1].music??1);
    const music=score && (level?scoreBlock(score,at-first,length,last-first):buffer(length,2));
    const fx=events.length?effects(events,at,length):undefined;
    const mix=buffer(length,data.length);
    const rows=channels(mix),song=music&&channels(music),sfx=fx&&channels(fx);
    for(let i=0;i<length;i++){
      const peak=Math.max(Math.abs(data[0][i]),Math.abs(data[1]?.[i]??0));
      const wanted=peak>.04?.36:1;
      duck+=(wanted-duck)*(wanted<duck?.002:.00005);
      const strength=level+(prior-level)*Math.max(0,1-(start+i)/5760);
      for(let c=0;c<rows.length;c++){
        if(song){
          const v=song[c][i]*duck*strength*Math.min(1,(at+i-first)/3600,(last-at-i)/Math.min(33600,(last-first)/4));
          song[c][i]=Math.abs(v)<.8?v:Math.sign(v)*(.8+.15*Math.tanh((Math.abs(v)-.8)/.15));
        }
        if(sfx)sfx[c][i]*=Math.min(1,(total-at-i)/1800);
        const value=data[c][i]+(song?.[c][i]??0)+(sfx?.[c][i]??0);
        rows[c][i]=Math.abs(value)<.84?value:Math.sign(value)*(.84+.14*Math.tanh((Math.abs(value)-.84)/.14));
      }
    }
    return {dry,music,fx,mix,at};
  };
}
