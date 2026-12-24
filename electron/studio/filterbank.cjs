"use strict";

// The sound recogniser's front end (Kaldi with snip_edges off): 25 ms frames,
// 10 ms hop, centred with mirrored edges, unit floats, bands from 20 to 7600 Hz.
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

const wide=filters(7600);
function filterbank(pcm){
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

module.exports={filterbank};
