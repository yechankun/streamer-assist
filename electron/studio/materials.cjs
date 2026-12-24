"use strict";

// Typefaces, sampled instruments and a sound recogniser the films can use.
// Fetched once from pinned addresses, checked by hash; nothing is sent.
const fs=require("node:fs");
const path=require("node:path");
const {verified,download}=require("../video-speech.cjs");

const font=(family,name,at,size,sha,look,weight)=>({kind:"font",family,look,weight,name,size,sha,
  url:"https://raw.githubusercontent.com/google/fonts/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/"+at});
const tagging="https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/resolve/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95/";
const files=[
  font("Noto Sans KR","NotoSansKR.ttf","notosanskr/NotoSansKR%5Bwght%5D.ttf",10414588,
    "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252","중립적인 고딕, 굵기 100–900","100 900"),
  font("IBM Plex Sans KR","IBMPlexSansKR-Bold.ttf","ibmplexsanskr/IBMPlexSansKR-Bold.ttf",2875584,
    "9d82a8be5330f6d7b53121262867b402baca672eb69b852928f06d185d357f7d","단정하고 기계적인 고딕"),
  font("Black Han Sans","BlackHanSans-Regular.ttf","blackhansans/BlackHanSans-Regular.ttf",998424,
    "31960809284026681774a8e52dc19ebcad26cf69b0ad9d560f288296fbb52739","두껍고 힘 있는 제목체"),
  font("Do Hyeon","DoHyeon-Regular.ttf","dohyeon/DoHyeon-Regular.ttf",879764,
    "35644be7f28e0a68a447b1f7af351dcde5674b870f24f7b5f43e26d00b4ab653","각진 간판 글씨"),
  font("Jua","Jua-Regular.ttf","jua/Jua-Regular.ttf",2119352,
    "769677aef240bfc3b9965f2b50748075bff885e6c6992fc591a3fb268279f898","둥글고 친근한 붓 간판"),
  font("Bagel Fat One","BagelFatOne-Regular.ttf","bagelfatone/BagelFatOne-Regular.ttf",1585984,
    "9286944032c5a9b20ad70940105417beae14013e0b4f5fc292425afdc4330245","통통하고 장난스러운 글씨"),
  font("Gasoek One","GasoekOne-Regular.ttf","gasoekone/GasoekOne-Regular.ttf",1061372,
    "73a6b8e0d12a56f0a070f19b44a93ae050f98eb926da5d2a7c8d6db92bd8d9c3","네모를 꽉 채운 극도로 두꺼운 글씨"),
  font("Gugi","Gugi-Regular.ttf","gugi/Gugi-Regular.ttf",990856,
    "c0b1f979979cfc309fb2438fa9464f96173353e0c4842cc7a5919658184ed9d3","복고풍 기하 글씨"),
  font("Cute Font","CuteFont-Regular.ttf","cutefont/CuteFont-Regular.ttf",1027936,
    "c403227fe6288a8c1423ca48e93fd7efc81e3b81053f7d17adcf659bd95fa4c3","작은 픽셀 느낌의 귀여운 글씨"),
  font("DotGothic16","DotGothic16-Regular.ttf","dotgothic16/DotGothic16-Regular.ttf",2069236,
    "3ad9af88726d42b40f7f365f0dcac785af73cf20ea6f1d5b44e57cc21150b8f1","일본어·라틴 비트맵 (한글 없음)"),
  font("Orbit","Orbit-Regular.ttf","orbit/Orbit-Regular.ttf",784480,
    "5d0206fb0a9e3eeac51aff8d4a6dbb7613d63fc435f1a51f96dc35cefb5f9f87","가늘고 넓은 SF 느낌"),
  font("Nanum Myeongjo","NanumMyeongjo-ExtraBold.ttf","nanummyeongjo/NanumMyeongjo-ExtraBold.ttf",3180888,
    "60c0077fce069ba90ae97c0a3679f6eb3712e0ca637bdd0c15b72d335ec46db7","굵은 신문 명조"),
  font("Gowun Batang","GowunBatang-Bold.ttf","gowunbatang/GowunBatang-Bold.ttf",8178712,
    "dbfcaa646e5831e7478524924f02906f550285a5050699b4e38c9950b3ec4b94","부드러운 책 명조"),
  font("Song Myung","SongMyung-Regular.ttf","songmyung/SongMyung-Regular.ttf",2035300,
    "7f90ab20250911560212cc5819c7b205f9c6644bb96b65095d89fcae096bbf58","옛 활자 명조"),
  font("Diphylleia","Diphylleia-Regular.ttf","diphylleia/Diphylleia-Regular.ttf",1947768,
    "a0f505e19758bbe69da3e1cdd89fac74e69e851aa82195a61c861bcee7a53293","가늘고 우아한 명조"),
  font("Grandiflora One","GrandifloraOne-Regular.ttf","grandifloraone/GrandifloraOne-Regular.ttf",2342680,
    "592da2454a6626ee68558e220df28808b95f7dd140cd1ceb8a0d72b777f157ad","섬세한 장식 글씨"),
  font("Moirai One","MoiraiOne-Regular.ttf","moiraione/MoiraiOne-Regular.ttf",2102128,
    "432f48aa773510211ac50c9d8130e50fe135c4d8c05645828ccde7e652ea8106","줄무늬가 어른거리는 실험적 제목체"),
  font("Yeon Sung","YeonSung-Regular.ttf","yeonsung/YeonSung-Regular.ttf",2511004,
    "49ac2a11009f5f58307d377911eb45d210cf4c1d379d9eca38fb4cdad5491ef6","옛 극장 간판 붓글씨"),
  font("Nanum Pen Script","NanumPenScript-Regular.ttf","nanumpenscript/NanumPenScript-Regular.ttf",3201664,
    "6f0d1ab29c7894010dc88831fb7a0a51edb79136e450344183de5b1a8b52bd43","볼펜 손글씨"),
  font("Nanum Brush Script","NanumBrushScript-Regular.ttf","nanumbrushscript/NanumBrushScript-Regular.ttf",3564804,
    "27ceaf578c96f594cdf07fe0181b251790acbb746a164e45c1f6473f89911a31","흘려 쓴 붓글씨"),
  font("Dokdo","Dokdo-Regular.ttf","dokdo/Dokdo-Regular.ttf",2150860,
    "5b3a3d8d28af31fa9adec3fc5da81a88b52e1ff39ed3930c1db787aa4e79c36d","거칠고 마른 붓"),
  font("East Sea Dokdo","EastSeaDokdo-Regular.ttf","eastseadokdo/EastSeaDokdo-Regular.ttf",3178684,
    "8cebb39d375134fdbcedef9bf4ec4f6c3f02c39ed0aacd6e83f7a0f435e593b2","날카롭게 날린 붓"),
  font("Gaegu","Gaegu-Bold.ttf","gaegu/Gaegu-Bold.ttf",2962664,
    "cc38a4af9506a45254d1ce07c589ec473d9e5f0be319e5a77b17c214903f8c1c","어린이 연필 글씨"),
  font("Bebas Neue","BebasNeue-Regular.ttf","bebasneue/BebasNeue-Regular.ttf",61400,
    "08e4623805102d819f58601e46e345648846075e363b2ceb23313c2d1c83ec73","좁고 높은 영문·숫자 제목체"),
  font("Anton","Anton-Regular.ttf","anton/Anton-Regular.ttf",170812,
    "a4ba3a92350ebb031da0cb47630ac49eb265082ca1bc0450442f4a83ab947cab","두껍고 좁은 영문·숫자 포스터체"),
  {kind:"instruments",name:"MuseScore_General.sf3",size:39900972,sha:"5b85b6c2c61d10b2b91cddd41efcce7b25cd31c8271d511c73afafbef20b6fa3",
    url:"https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3"},
  {kind:"tagger",name:"audio-tagging-small.onnx",size:27038066,sha:"69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c",
    url:tagging+"model.int8.onnx"},
  {kind:"labels",name:"audio-tagging-labels.csv",size:14675,sha:"cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429",
    url:tagging+"class_labels_indices.csv"},
];
const megabytes=Math.ceil(files.reduce((n,f)=>n+f.size,0)/1e6);

class Materials{
  constructor(root){this.root=path.join(root,"studio-materials");this.ready=new Map();}
  file(name){return this.ready.get(name);}
  path(kind){return this.ready.get(files.find(f=>f.kind===kind).name);}
  async missing(signal){
    const list=[];
    for(const spec of files){
      if(this.ready.has(spec.name))continue;
      const file=path.join(this.root,spec.name);
      if(await verified(file,spec,signal))this.ready.set(spec.name,file);
      else list.push(spec);
    }
    return list;
  }
  async fetch(signal,progress){
    const list=await this.missing(signal),all=list.reduce((n,f)=>n+f.size,0);
    await fs.promises.mkdir(this.root,{recursive:true});
    let done=0;
    for(const spec of list){
      signal?.throwIfAborted();
      await download(this.root,spec,signal);
      this.ready.set(spec.name,path.join(this.root,spec.name));
      progress?.((done+=spec.size)/all);
    }
  }
  fonts(){return files.filter(f=>f.kind==="font"&&this.ready.has(f.name));}
  list(){
    const url=name=>"streamer-video://studio/material/"+encodeURIComponent(name),band=files.find(f=>f.kind==="instruments").name;
    return {fonts:this.fonts().map(f=>({family:f.family,url:url(f.name),...(f.weight?{weight:f.weight}:{})})),
      ...(this.ready.has(band)?{instruments:url(band)}:{})};
  }
}
module.exports={Materials,files,megabytes};
