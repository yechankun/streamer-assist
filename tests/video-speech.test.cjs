"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const {wave,spokenWords,VideoSpeech}=require("../electron/video-speech.cjs");
const {packetClock}=require("../electron/video-seams.mjs");

test("AAC clock restores a lost broadcast gap once and preserves already correct timestamps",()=>{
  const gap=[{at:1754.502336,resume:1755.547234},{at:1800,resume:1800.96}];
  const d=1024/44100;
  const clock=packetClock(gap);
  assert.equal(clock(gap[0].at,d),gap[0].at);
  assert.equal(clock(gap[0].at+d,d),gap[0].resume);
  const lost=gap[0].resume-gap[0].at-d;
  assert.ok(Math.abs(clock(1799-lost,d)-1799)<1e-6);
  assert.ok(Math.abs(clock(1800+d-lost,d)-1800.96)<1e-6);
  const native=packetClock(gap);
  for(const t of [gap[0].at,gap[0].resume,1800,1800.96,1900])assert.equal(native(t,d),t);
  assert.equal(packetClock(gap)(1900,d),1900);
});

test("PCM is sent as mono 16 kHz and words keep the time they were spoken at",()=>{
  const wav=wave(new Int16Array(16000*4).buffer);
  assert.equal(wav.readUInt32LE(24),16000);assert.equal(wav.readUInt32LE(40),128000);assert.equal(wav.readUInt16LE(22),1);
  const token=(text,t_dtw,p=.9)=>({text,t_dtw,p});
  const words=spokenWords(JSON.stringify({transcription:[{tokens:[token("[_BEG_]",0),token(" 처음",120),token("입니다",150,.4),token(".",155,.1),token(" ♪",200)]},{tokens:[token("다시",310)]}]}));
  assert.deepEqual(words.map(w=>[w.text,w.at,w.last,w.sure]),[["처음입니다.",1.2,1.55,.4],["다시",3.1,3.1,.9]]);
  assert.deepEqual(spokenWords('{"transcription":[]}'),[]);
  assert.throws(()=>spokenWords("not json"),/읽을 수/);
});
test("the user learns what has to be downloaded, and nothing can be heard before it is",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"speech-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const speech=new VideoSpeech(root),windows=process.platform==="win32"&&process.arch==="x64";
  speech.gpu=()=>false;
  assert.deepEqual(speech.missing(),windows?{megabytes:200}:undefined);
  speech.gpu=()=>true;
  assert.deepEqual(speech.missing(),windows?{megabytes:200,faster:1310}:undefined);
  assert.equal(await speech.bench(new AbortController().signal),undefined);
  speech.has=list=>/cuda/.test(list[0].name);
  assert.equal(speech.missing(),undefined);
});
test("a recogniser that cannot start here means nothing is written down, not a failed film",{skip:process.platform!=="win32"},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"speech-")),speech=new VideoSpeech(root),place=path.join(root,"video-speech"),tar=path.join(process.env.SystemRoot,"System32","tar.exe");
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const bin=path.join(root,"Release");fs.mkdirSync(bin);fs.mkdirSync(place);fs.writeFileSync(path.join(place,"model.bin"),"kept");
  for(const name of ["whisper.dll","ggml.dll"])fs.writeFileSync(path.join(bin,name),"");
  const pack=exe=>{fs.copyFileSync(exe,path.join(bin,"whisper-cli.exe"));execFileSync(tar,["-a","-cf",path.join(place,"tool.zip"),"-C",root,"Release"]);};
  speech.ready={turbo:false,list:[{name:"tool.zip"},{name:"model.bin"}]};
  pack(path.join(process.env.SystemRoot,"System32","find.exe")); // starts, but not as asked
  assert.equal(await speech.bench(new AbortController().signal),undefined);
  assert.deepEqual(fs.readdirSync(place).sort(),["model.bin","tool.zip"]);
  pack(process.execPath);
  const able=await speech.bench(new AbortController().signal);
  assert.equal(typeof able.words,"function");await able.close();
  assert.deepEqual(fs.readdirSync(place).sort(),["model.bin","tool.zip"]);
});
test("what a sudden shutdown left unpacked is cleared, and nothing else",{skip:process.platform!=="win32"},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"speech-")),speech=new VideoSpeech(root),place=path.join(root,"video-speech");
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(place,"run-old"),{recursive:true});fs.mkdirSync(path.join(place,"compiled"));
  fs.writeFileSync(path.join(place,"run-old","whisper.dll"),"old");fs.writeFileSync(path.join(place,"model.bin"),"kept");
  speech.ready={turbo:false,list:[{name:"missing.zip"},{name:"model.bin"}]};
  await assert.rejects(speech.bench(new AbortController().signal),/인식할 수 없습니다/);
  assert.deepEqual(fs.readdirSync(place).sort(),["compiled","model.bin"]);
});
