import {RATE} from "./media";
import {jpeg,stamp} from "./sheets";

// ITU-R BS.1770 K-weighting at 48 kHz.
function weighted(data:Float32Array){
  const stages=[[1.53512485958697,-2.69169618940638,1.19839281085285,-1.69065929318241,.73248077421585],
    [1,-2,1,-1.99004745483398,.99007225036621]];
  let input=data;
  for(const [b0,b1,b2,a1,a2] of stages){
    const out=new Float32Array(input.length);
    let x1=0,x2=0,y1=0,y2=0;
    for(let i=0;i<input.length;i++){
      const x=input[i],y=b0*x+b1*x1+b2*x2-a1*y1-a2*y2;
      x2=x1;x1=x;y2=y1;y1=y;out[i]=y;
    }
    input=out;
  }
  return input;
}
const db=(power:number)=>power>0?Math.max(-99,-.691+10*Math.log10(power)):-99;
const mean=(rows:number[])=>rows.length?rows.reduce((a,b)=>a+b,0)/rows.length:0;
export function measure(buffer:AudioBuffer,step=.5){
  const channels=Array.from({length:Math.min(2,buffer.numberOfChannels)},(_,i)=>buffer.getChannelData(i));
  if(channels.length===1)channels.push(channels[0]);
  const k=channels.map(weighted),hop=RATE/10,blocks=Math.floor(buffer.length/hop);
  const power=Array.from({length:blocks},(_,b)=>{
    let sum=0;
    for(const c of k)for(let i=b*hop;i<(b+1)*hop;i++)sum+=c[i]*c[i];
    return sum/hop;
  });
  const gate:number[]=[];
  for(let b=0;b+4<=blocks;b++)gate.push(mean(power.slice(b,b+4)));
  const loud=gate.filter(p=>db(p)>-70),floor=db(mean(loud))-10;
  let peak=0,clipped=0;
  for(const c of channels)for(let i=0;i<c.length;i++){
    const a=Math.abs(c[i]);
    if(a>peak)peak=a;
    if(a>=.999)clipped++;
  }
  const per=Math.max(1,Math.round(step*10)),curve:number[]=[];
  for(let b=0;b<blocks;b+=per)curve.push(Math.round(db(mean(power.slice(b,b+per)))));
  return {lufs:+db(mean(loud.filter(p=>db(p)>floor))).toFixed(1),peakDb:+(20*Math.log10(peak||1e-5)).toFixed(1),clipped,step:per/10,curve};
}

const N=2048;
function spectrum(re:Float64Array,im:Float64Array){
  for(let i=1,j=0;i<N;i++){
    let bit=N>>1;
    for(;j&bit;bit>>=1)j^=bit;
    j^=bit;
    if(i<j)[re[i],re[j]]=[re[j],re[i]];
  }
  for(let size=2;size<=N;size*=2){
    const half=size/2,angle=-2*Math.PI/size;
    for(let k=0;k<half;k++){
      const c=Math.cos(angle*k),s=Math.sin(angle*k);
      for(let i=k;i<N;i+=size){
        const j=i+half,x=c*re[j]-s*im[j],y=s*re[j]+c*im[j];
        re[j]=re[i]-x;im[j]=im[i]-y;re[i]+=x;im[i]+=y;
      }
    }
  }
}
export type Mark={at:number;text:string;to?:number};
// The models cannot hear. Waveform, spectrum and words on one time axis at least
// show onsets, gaps, beats, masking and what sits where.
export async function graph(buffer:AudioBuffer,from:number,marks:Mark[]=[]){
  const width=1480,wave=130,bands=250,left=44,rows=marks.length?4:0;
  const canvas=new OffscreenCanvas(width+left,wave+bands+24+rows*18),g=canvas.getContext("2d")!;
  g.fillStyle="#0c0d10";g.fillRect(0,0,canvas.width,canvas.height);
  const data=buffer.getChannelData(0),other=buffer.numberOfChannels>1?buffer.getChannelData(1):data;
  const x=(t:number)=>left+(t-from)/buffer.duration*width;
  g.fillStyle="#7fd1ff";
  for(let p=0;p<width;p++){
    let lo=0,hi=0;
    for(let i=Math.floor(p*data.length/width);i<Math.floor((p+1)*data.length/width);i++){
      const v=(data[i]+other[i])/2;if(v<lo)lo=v;if(v>hi)hi=v;
    }
    g.fillRect(left+p,wave/2-hi*wave/2,1,Math.max(1,(hi-lo)*wave/2));
  }
  const image=g.createImageData(width,bands),re=new Float64Array(N),im=new Float64Array(N);
  const bin=Array.from({length:bands+1},(_,i)=>40*400**(i/bands)*N/RATE);
  for(let p=0;p<width;p++){
    const start=Math.floor((p+.5)*data.length/width)-N/2;
    re.fill(0);im.fill(0);
    for(let i=0;i<N;i++){
      const j=start+i;
      if(j>=0&&j<data.length)re[i]=(data[j]+other[j])/2*(.5-.5*Math.cos(2*Math.PI*i/N));
    }
    spectrum(re,im);
    for(let b=0;b<bands;b++){
      let top=0;
      for(let i=Math.floor(bin[b]);i<=Math.max(Math.floor(bin[b]),Math.floor(bin[b+1])-1);i++)top=Math.max(top,re[i]*re[i]+im[i]*im[i]);
      const v=Math.min(1,Math.max(0,(10*Math.log10(top+1e-9)+45)/85)),o=((bands-1-b)*width+p)*4;
      image.data[o]=255*Math.min(1,v*1.6);image.data[o+1]=255*Math.max(0,v*1.7-.6);
      image.data[o+2]=255*(v<.4?v*1.3:Math.max(0,.9-v));image.data[o+3]=255;
    }
  }
  g.putImageData(image,left,wave);
  g.fillStyle="#8a8f99";g.font="11px 'Malgun Gothic',sans-serif";
  for(const hz of [100,300,1000,3000,10000]){
    g.fillText(hz>=1000?hz/1000+"k":String(hz),6,wave+bands-bands*Math.log(hz/40)/Math.log(400)+4);
  }
  const every=[.1,.25,.5,1,2,5,10,20,30,60].find(s=>buffer.duration/s<=24)||120;
  for(let i=Math.ceil(from/every-1e-6);i*every<=from+buffer.duration+1e-6;i++){
    g.fillStyle="#ffffff30";g.fillRect(x(i*every),0,1,wave+bands);
    g.fillStyle="#d8dbe0";g.fillText(stamp(i*every),x(i*every)+2,wave+bands+14);
  }
  const ends=Array(rows).fill(0);
  g.font="13px 'Malgun Gothic',sans-serif";
  for(const mark of marks){
    const at=Math.max(left,x(mark.at)),free=ends.findIndex(e=>e<=at),row=free<0?ends.indexOf(Math.min(...ends)):free;
    const y=wave+bands+20+row*18;
    g.fillStyle="#ffd36b";g.fillRect(at,y,2,15);
    if(mark.to)g.fillRect(at,y,Math.max(2,x(mark.to)-at),1);
    g.fillText(mark.text,at+4,y+12);
    ends[row]=at+8+g.measureText(mark.text).width;
  }
  return jpeg(canvas,.82);
}
// Mono 16 kHz for the recognisers on this PC.
export async function mono16(buffer:AudioBuffer){
  const context=new OfflineAudioContext(1,Math.max(1,Math.round(buffer.duration*16000)),16000);
  const node=context.createBufferSource();
  node.buffer=buffer;node.connect(context.destination);node.start();
  const data=(await context.startRendering()).getChannelData(0),pcm=new Int16Array(data.length);
  for(let i=0;i<pcm.length;i++)pcm[i]=Math.max(-32768,Math.min(32767,Math.round(data[i]*32767)));
  return pcm.buffer;
}
