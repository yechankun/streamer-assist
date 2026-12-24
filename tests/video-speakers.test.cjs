"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {filterbank}=require("../electron/video-speaker-features.cjs");
const {classify,observe}=require("../electron/video-speakers.cjs");
const {VideoSpeech}=require("../electron/video-speech.cjs");
const {EventEmitter}=require("node:events");

const alex=[1,0,0],sun=[0,1,0];

test("speaker filterbank uses 25/10 ms, removes DC and the per-bin mean",()=>{
  const pcm=Int16Array.from({length:16000},(_,i)=>Math.round((1+i/16000)*Math.sin(i*.21)*3000));
  const f=filterbank(pcm);
  assert.equal(f.length,98*80);
  assert.deepEqual(f,filterbank(pcm.map(n=>n+145)));
  assert.ok(f.some(x=>x>1));
  for(let i=0;i<80;i++){
    let mean=0;
    for(let j=i;j<f.length;j+=80)mean+=f[j]/98;
    assert.ok(Math.abs(mean)<1e-5);
  }
  assert.equal(filterbank(new Int16Array(399)).length,0);
});

test("returning voices share a stable label across distant blocks and mixed or weak turns stay blank",async()=>{
  const turns=[],pcm=new Int16Array(16000*8).fill(-500);
  const encoder={encode:async data=>Float32Array.from(data[0]>0?alex:sun)};
  pcm.fill(500,0,16000*2);
  await observe(encoder,turns,new Int16Array(16000),0,[[0,1000,"무음 오인식"]]);
  for(const start of [0,120000,850000]){
    await observe(encoder,turns,pcm,start,[
      [start,start+1800,"여기"],[start+2000,start+4200,"갈까요"],
      [start+4200,start+4600,"아"],[start+4600,start+6100,""],
      [start+6200,start+7800,"- 맞아 - 네"],
    ]);
  }
  assert.equal(turns.length,6);
  turns.push({at:860000,ms:4200,v:alex,ends:[alex,sun]},
    {at:865000,ms:720,v:[.707,.707,0]},{at:868000,ms:2000,v:[0,0,1]});
  const ids=classify(turns);
  assert.deepEqual(ids,[[0,1],[2000,2],[120000,1],[122000,2],[850000,1],[852000,2]]);
  assert.deepEqual(classify([]),[]);
  assert.deepEqual(classify([{at:0,ms:1800,v:alex}]),[]);
  assert.deepEqual(classify(turns.slice(0,6).reverse()),ids);
});

test("worker replies are scoped to the calling window and source then cleared on finish and cancellation",async()=>{
  const speech=new VideoSpeech("."),id=crypto.randomUUID(),owner=new EventEmitter();
  let closed=0;
  const caller={webContents:owner},payload={id,sessionId:"s",clipId:"a",start:0,pcm:new ArrayBuffer(96000)};
  const setup={caller,payload,check(){},projects:{read(){},clip:()=>({duration:4000})}};
  speech.current={id,sessionId:"s",ready:true,owner,stop(){},controller:new AbortController(),timer:{refresh(){}},
    speakers:{ask:async msg=>msg.type==="read"?true:[[0,1]],close(){closed++;}}};
  speech.recognize=async()=>[[0,1300,"반갑습니다"]];
  await speech.handle("video-speech-read",setup);
  const command="video-speech-speakers";
  await assert.rejects(speech.handle(command,{...setup,caller:{webContents:{}}}),/만료/);
  assert.deepEqual(await speech.handle(command,{...setup,payload:{...payload,clipId:"b"}}),[]);
  assert.deepEqual(await speech.handle(command,setup),[[0,1]]);
  assert.deepEqual(await speech.handle(command,setup),[]);
  speech.close();
  assert.equal(closed,1);
});
