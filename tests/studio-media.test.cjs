"use strict";
// The source as films see it, with the decoder and the browser's canvases and
// audio replaced by counters. Real decoding is covered by the film-studio suite.
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),ts=require("typescript");
const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,"../src/studio/media.ts"),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;

async function open({width=1920,height=1080,fps=60,duration=20,broken=()=>false}={}){
  const seen={runs:0,decoded:0,bytes:0,peak:0,mixes:0};
  const total=Math.round(duration*fps);
  class VideoSampleSink{
    async* samples(from=0,to=Infinity){
      const run=++seen.runs;
      for(let n=Math.max(0,Math.floor(from*fps+1e-6));n<total&&n/fps<to;n++){
        if(broken(run,n))throw Error("cannot decode");
        seen.decoded++;
        yield {timestamp:n/fps,duration:1/fps,close(){},draw(g){g.canvas.shows={frame:n,width:g.canvas.width};}};
      }
    }
  }
  class OffscreenCanvas{
    constructor(width,height){Object.assign(this,{width,height});}
    getContext(){return {canvas:this,clearRect(){},drawImage:image=>{this.shows=image.shows;}};}
  }
  const createImageBitmap=async canvas=>{
    const size=canvas.width*canvas.height*4;
    seen.peak=Math.max(seen.peak,seen.bytes+=size);
    return {shows:canvas.shows,close(){seen.bytes-=size;}};
  };
  class AudioBuffer{
    constructor({numberOfChannels,length,sampleRate}){
      Object.assign(this,{numberOfChannels,length,sampleRate,data:Array.from({length:numberOfChannels},()=>new Float32Array(length))});
    }
    getChannelData(c){return this.data[c];}
    copyToChannel(from,c,at=0){this.data[c].set(from,at);}
  }
  class OfflineAudioContext{
    constructor(channels,length,rate){this.out=new AudioBuffer({numberOfChannels:channels,length,sampleRate:rate});}
    createBufferSource(){
      const node={connect(){},start:(_at,offset)=>{
        const skip=Math.round(offset*48000);
        for(const channel of this.out.data)channel.set(node.buffer.data[0].subarray(skip,skip+channel.length));
      }};
      return node;
    }
    async startRendering(){seen.mixes++;return this.out;}
  }
  const tone=Float32Array.from({length:48000},(_,i)=>Math.sin(i/20)/2);
  async function* sourceAudio(){
    const buffer=new AudioBuffer({numberOfChannels:1,length:tone.length,sampleRate:48000});
    buffer.copyToChannel(tone,0);
    yield {timestamp:0,buffer};
  }
  const video={canDecode:async()=>true,getDisplayWidth:async()=>width,getDisplayHeight:async()=>height,getFirstTimestamp:async()=>0};
  const input={getPrimaryVideoTrack:async()=>video,getPrimaryAudioTrack:async()=>({canDecode:async()=>true}),computeDuration:async()=>duration,dispose(){}};
  const modules={mediabunny:{VideoSampleSink},"../video-render":{inputFor:()=>input},"../video-audio":{sourceAudio}},api={};
  vm.runInNewContext(code,{exports:api,require:name=>modules[name],OffscreenCanvas,createImageBitmap,AudioBuffer,OfflineAudioContext,AbortController,Float32Array});
  const media=await api.Media.open("clip");
  const show=async time=>{
    const g=new OffscreenCanvas(width,height).getContext("2d");
    await media.draw(time,sample=>sample.draw(g,0,0,width,height));
    return g.canvas.shows;
  };
  return {media,seen,show,fps};
}

test("a film that rewrites source samples does not change the source",async()=>{
  const {media,seen}=await open(),first=await media.sound(0,.5),original=first.getChannelData(0).slice();
  assert.ok(original.some(v=>v>.4));
  for(let round=0;round<3;round++){
    const heard=await media.sound(0,.5);
    assert.ok(heard.getChannelData(0).every((v,i)=>v===original[i]),"asked again, round "+(round+1));
    for(const channel of [0,1])heard.getChannelData(channel).fill(0);
    first.getChannelData(0).fill(1);
  }
  assert.equal(seen.mixes,1,"the stretch is still prepared only once");
});
for(const [name,width,height] of [["1080p",1920,1080],["1440p",2560,1440],["4K",3840,2160]])
  test("reverse playback of "+name+" keeps every moment and the full picture within its memory",async()=>{
    const {media,seen,show,fps}=await open({width,height}),frames=120;
    for(let n=0;n<frames;n++){
      const at=600-n;
      assert.deepEqual({...await show((at+.5)/fps)},{frame:at,width});
    }
    assert.ok(seen.peak<=256*1024*1024,"held "+Math.round(seen.peak/1e6)+" MB");
    assert.ok(seen.runs<=frames/6,seen.runs+" separate reads for "+frames+" frames");
    // Forward again, straight past the moments that were kept.
    for(let n=0;n<frames;n++)assert.deepEqual({...await show((481+n+.5)/fps)},{frame:481+n,width});
    media.close();
    assert.equal(seen.bytes,0,"nothing stays behind");
  });
test("a blurred copy behind the same moment does not hide reverse playback",async()=>{
  const {seen,show,fps}=await open();
  for(let n=0;n<60;n++)for(let copy=0;copy<2;copy++)assert.equal((await show((600-n+.5)/fps)).frame,600-n);
  assert.ok(seen.runs<=6,seen.runs+" separate reads");
});
test("two shots running forward slightly apart are read once each",async()=>{
  const {seen,show,fps}=await open();
  for(let n=0;n<120;n++)for(const late of [0,18])assert.equal((await show((600+n-late+.5)/fps)).frame,600+n-late);
  assert.ok(seen.runs<=4,seen.runs+" separate reads");
});
test("one unreadable stretch does not end every later picture",async()=>{
  // The second read is the first one made ahead for reverse playback.
  const {seen,show,fps}=await open({broken:run=>run===2});
  for(let n=0;n<30;n++)assert.equal((await show((600-n+.5)/fps)).frame,600-n);
  assert.ok(seen.runs>2);
});
