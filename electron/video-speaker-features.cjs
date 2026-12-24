"use strict";

// WeSpeaker's Kaldi front end. Input is signed 16 kHz PCM, not unit floats.
// 25 ms frames, 10 ms hop, snip_edges, no dither or energy coefficient.
const width=400,hop=160,n=512,bins=80;
const window=Float64Array.from({length:width},(_,i)=>(.5-.5*Math.cos(2*Math.PI*i/(width-1)))**.85);
const reverse=Uint16Array.from({length:n},(_,i)=>{
  let index=0;
  for(let m=n;m>1;m>>=1,i>>=1)index=index*2+(i&1);
  return index;
});
const cos=Float64Array.from({length:n/2},(_,i)=>Math.cos(2*Math.PI*i/n));
const sin=Float64Array.from({length:n/2},(_,i)=>-Math.sin(2*Math.PI*i/n));
const mel=hz=>1127*Math.log1p(hz/700);
const filters=high=>{
  const spacing=(mel(high)-mel(20))/(bins+1);
  return Array.from({length:bins},(_,b)=>{
    const row=[];
    for(let i=1;i<n/2;i++){
      const weight=1-Math.abs((mel(i*16000/n)-mel(20))/spacing-b-1);
      if(weight>0)row.push(i,weight);
    }
    return row;
  });
};
const weights=filters(8000);

// In-place radix-2 FFT, with bit-reversed input. Reuse the real buffer
// for the one-sided power spectrum.
function power(re,im){
  for(let half=1;half<n;half*=2){
    const step=n/(2*half);
    for(let i=0;i<n;i+=2*half){
      for(let k=i,j=0;k<i+half;k++,j+=step){
        const p=k+half;
        const x=cos[j]*re[p]-sin[j]*im[p],y=sin[j]*re[p]+cos[j]*im[p];
        re[p]=re[k]-x;im[p]=im[k]-y;
        re[k]+=x;im[k]+=y;
      }
    }
  }
  for(let i=0;i<n/2;i++)re[i]=re[i]*re[i]+im[i]*im[i];
}

function filterbank(pcm){
  const frames=Math.max(0,1+Math.floor((pcm.length-width)/hop));
  const data=new Float32Array(frames*bins),mean=new Float64Array(bins);
  const re=new Float64Array(n),im=new Float64Array(n);
  for(let f=0;f<frames;f++){
    const at=f*hop;
    let dc=0;
    for(let i=0;i<width;i++)dc+=pcm[at+i];
    dc/=width;
    re.fill(0);im.fill(0);
    let prev=pcm[at]-dc;
    for(let i=0;i<width;i++){
      const s=pcm[at+i]-dc;
      re[reverse[i]]=(s-.97*prev)*window[i];
      prev=s;
    }
    power(re,im);
    for(let b=0;b<bins;b++){
      const row=weights[b];
      let sum=0;
      for(let j=0;j<row.length;j+=2)sum+=re[row[j]]*row[j+1];
      const value=Math.log(Math.max(2**-23,sum));
      data[f*bins+b]=value;
      mean[b]+=value;
    }
  }
  for(let i=0;i<data.length;i++)data[i]-=mean[i%bins]/frames;
  return data;
}

// The sound recogniser's front end (Kaldi with snip_edges off): frames are
// centred, edges mirrored, samples are unit floats, bands end at 7600 Hz.
const wide=filters(7600);
function centredFilterbank(pcm){
  const frames=Math.floor((pcm.length+hop/2)/hop),data=new Float32Array(frames*bins);
  const re=new Float64Array(n),im=new Float64Array(n),frame=new Float64Array(width);
  for(let f=0;f<frames;f++){
    let dc=0;
    for(let i=0;i<width;i++){
      let at=f*hop+hop/2-width/2+i;
      while(at<0||at>=pcm.length)at=at<0?-at-1:2*pcm.length-1-at;
      frame[i]=pcm[at]/32768;dc+=frame[i]/width;
    }
    re.fill(0);im.fill(0);
    for(let i=0;i<width;i++)re[reverse[i]]=(frame[i]-dc-.97*(frame[Math.max(0,i-1)]-dc))*window[i];
    power(re,im);
    for(let b=0;b<bins;b++){
      let sum=0;
      for(let j=0;j<wide[b].length;j+=2)sum+=re[wide[b][j]]*wide[b][j+1];
      data[f*bins+b]=Math.log(Math.max(2**-23,sum));
    }
  }
  return data;
}

async function openEncoder(model){
  const ort=require("onnxruntime-node");
  const net=await ort.InferenceSession.create(model,{
    executionProviders:["cpu"],intraOpNumThreads:2,interOpNumThreads:1,
    executionMode:"sequential",enableCpuMemArena:false,
  });
  return {
    async encode(pcm){
      const features=filterbank(pcm);
      const input=new ort.Tensor("float32",features,[1,features.length/bins,bins]);
      const result=await net.run({[net.inputNames[0]]:input});
      const vector=Float32Array.from(result[net.outputNames[0]].data);
      for(const tensor of Object.values(result))tensor.dispose();
      input.dispose();
      const norm=Math.hypot(...vector);
      if(!Number.isFinite(norm)||norm<1e-6)throw Error("목소리 특징을 추출할 수 없습니다.");
      for(let i=0;i<vector.length;i++)vector[i]/=norm;
      return vector;
    },
    close:()=>net.release(),
  };
}
module.exports={filterbank,centredFilterbank,openEncoder};
