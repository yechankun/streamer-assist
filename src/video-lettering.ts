import type {CaptionCue,Shot} from "../electron/video-timing.mjs";

type Paint=OffscreenCanvasRenderingContext2D;
type Run=CaptionCue & {start:number;end:number};
type Quote={cue:CaptionCue;start:number;end:number};
const ink="#10101a";
const colors=["#84efde","#ffcf5a","#c7acff","#ff937c","#73caff","#ff99c3","#c1ea74","#f0b68f"];
const font=(size:number,weight=900)=>weight+" "+size+"px 'Noto Sans KR','Malgun Gothic',sans-serif";
const ramp=(x:number)=>Math.min(1,Math.max(0,x));

// Measure whole words first. A second pass balances two short lines and
// keeps the reveal on the same line when it fits.
function wrap(ctx:Paint,text:string,width:number,word?:string){
  const result:string[]=[];
  for(let para of text.split("\n")){
    if(word)para=para.replace(word,word.replaceAll(" ","\u00a0"));
    const measure=(s:string)=>ctx.measureText(s).width;
    const add=(s:string)=>{if(s.trim())result.push(s.trim().replaceAll("\u00a0"," "));};
    if(measure(para)<=width){add(para);continue;}
    const pieces=para.split(/ +/);
    let at=-1,best=Infinity;
    for(let i=1;i<pieces.length;i++){
      const a=measure(pieces.slice(0,i).join(" ")),b=measure(pieces.slice(i).join(" "));
      if(Math.max(a,b)<=width&&Math.abs(a-b)<best){at=i;best=Math.abs(a-b);}
    }
    if(at>0){add(pieces.slice(0,at).join(" "));add(pieces.slice(at).join(" "));continue;}
    let line="";
    for(const piece of pieces){
      if(line&&measure(line+" "+piece)>width){add(line);line="";}
      if(line)line+=" ";
      for(const ch of piece){
        if(measure(line+ch)>width){add(line);line="";}
        line+=ch;
      }
    }
    add(line);
  }
  return result;
}

function tag(ctx:Paint,name:string,color:string,x:number,y:number,size:number,width:number){
  const h=size*1.04;
  ctx.save();ctx.translate(x,y);
  ctx.rotate(-.032);
  const skew=h*.105;
  ctx.beginPath();ctx.moveTo(skew,-h/2);ctx.lineTo(width,-h/2);
  ctx.lineTo(width-skew,h/2);ctx.lineTo(0,h/2);ctx.closePath();
  ctx.lineJoin="round";ctx.strokeStyle=ink;ctx.lineWidth=size*.15;
  ctx.shadowColor=ink;ctx.shadowOffsetY=size*.06;ctx.stroke();ctx.shadowColor="transparent";
  ctx.fillStyle=color;ctx.fill();
  ctx.fillStyle=ink;ctx.textAlign="center";ctx.font=font(size*.68);
  ctx.fillText(name,width/2,-.025*size,width-.48*size);
  ctx.restore();
}

function lettering(ctx:Paint,run:Run,color:string,size:number,lines:string[],tagWidth:number,stack:boolean,accent:string){
  const bold=run.punch,step=size*1.24;
  const draw=(text:string,x:number,y:number,fill:string)=>{
    ctx.fillStyle=fill;
    ctx.strokeStyle=ink;
    ctx.lineWidth=size*(bold?.205:.175);
    ctx.shadowColor="#050514d9";ctx.shadowBlur=size*.065;ctx.shadowOffsetY=size*(bold?.095:.066);
    ctx.strokeText(text,x,y);ctx.shadowColor="transparent";ctx.fillText(text,x,y);
  };
  const widths=lines.map(line=>ctx.measureText(line).width);
  const left=-(Math.max(...widths)+(stack?0:tagWidth))/2;
  const center=stack?0:tagWidth/2;
  const first=-step*(lines.length-1)/2;
  if(run.speaker)tag(ctx,run.speaker,color,stack?Math.max(left,-tagWidth/2)-size*.03:left,
    stack?first-size*1.13:first,size,tagWidth-size*.28);
  for(const [i,line] of lines.entries()){
    const y=first+i*step;
    const word=run.word,split=word?line.indexOf(word):-1;
    if(!word||split<0){draw(line,center,y,bold&&!word?accent:"white");continue;}
    // Paint the border as one string, then recolor the exact substring.
    draw(line,center,y,"#ffffff");
    const a=ctx.measureText(line.slice(0,split)).width,b=ctx.measureText(word).width;
    ctx.fillStyle=accent;
    ctx.fillText(word,center-widths[i]/2+a+b/2,y);
  }
}

// Keep a single transparent strip per active shot, never an entire frame per
// subtitle. Static lettering stays on integer pixels throughout the sentence.
export function dialoguePainter(cuts:Shot[],index:number,runs:Run[],matte:number,accent:string){
  const cast=new Map<string,string>();
  const cited=new Set(runs.map(r=>r.echoAt).filter(v=>v!=null));
  const past=new Map<number,CaptionCue>();
  for(let i=0;i<=index;i++){
    const c=cuts[i];
    for(const q of c.captions||[]){
      if(q.speaker&&!cast.has(q.speaker))cast.set(q.speaker,colors[cast.size%colors.length]);
      if(i<index&&c.source===cuts[index].source&&!c.mute&&q.sourceStart!=null&&cited.has(q.sourceStart))past.set(q.sourceStart,q);
    }
  }
  const quotes:Quote[]=[];
  for(const r of runs){
    const q=r.echoAt!=null?past.get(r.echoAt):undefined;
    if(!q||!r.punch||q.text.length>40||q.text===r.text)continue;
    const start=Math.max(0,r.start-1850),end=Math.min(r.end,r.start+900);
    if(end-start>1400&&!runs.some(s=>s.position==="top"&&s.start<end&&s.end>start))quotes.push({cue:q,start,end});
  }
  let strip:OffscreenCanvas|undefined,active:Run|undefined;
  let half=0,size=0,shift=0,slant=0;
  function say(ctx:Paint,r:Run,ms:number,top:boolean){
    const {width:w,height:h}=ctx.canvas,bold=r.punch;
    if(!strip||active!==r){
      active=r;
      let lines:string[]=[],tagWidth=0,stack=false;
      size=Math.max(8,Math.round(Math.min(h*(bold?.083:.059),w*(bold?.078:.06))));
      ctx.save();
      do{
        const tagSize=font(size*.68);
        ctx.font=tagSize;
        tagWidth=r.speaker?Math.min(w*.44,ctx.measureText(r.speaker).width+size*1.05):0;
        ctx.font=font(size);
        stack=!!tagWidth&&w<h*1.18;
        lines=wrap(ctx,r.text,w*.875-(stack?0:tagWidth),r.word);
        if(lines.length<=2||size<=9)break;
        size=Math.floor(size*.91);
      }while(true);
      ctx.restore();
      slant=bold&&w>h?-.023:0;
      shift=stack?Math.round(size*.59):0;
      half=Math.ceil((lines.length*1.24+.32)*size/2+shift+Math.abs(slant)*w/2);
      strip=new OffscreenCanvas(w,2*half);
      const plate=strip.getContext("2d")!;
      plate.translate(w/2,half+shift);plate.rotate(slant);
      plate.textAlign="center";plate.textBaseline="middle";plate.lineJoin="round";plate.font=font(size);
      lettering(plate,r,cast.get(r.speaker||"")||accent,size,lines,tagWidth,stack,accent);
    }
    const x=w/2,y=top?Math.round(h*(matte+.037))+half:h-Math.round(h*(matte+.042))-half;
    const elapsed=ms-r.start;
    ctx.save();
    ctx.translate(x,y);
    if(bold&&elapsed<195&&r.end-r.start>400){
      const t=ramp(elapsed/195),hit=1+.075*Math.sin(2*Math.PI*t)*(1-t);
      ctx.scale(hit,hit);
      ctx.translate(0,(1-t)**3*size*.32);
    }
    ctx.drawImage(strip,-x,-half);ctx.restore();
  }
  function echo(ctx:Paint,ms:number){
    const q=quotes.find(item=>ms>=item.start&&ms<item.end);
    if(!q)return;
    const {width:w,height:h}=ctx.canvas;
    if(h>w||cuts[index].recall)return;
    ctx.save();
    const size=Math.min(h*.036,w*.77/(q.cue.text.length+6));
    const color=cast.get(q.cue.speaker||"")||accent;
    const enter=ramp((ms-q.start)/175),leave=ramp((q.end-ms)/180);
    ctx.globalAlpha=enter*leave;
    const label=q.cue.speaker||"앞서",text="“"+q.cue.text+"”";
    ctx.font=font(size,800);
    const length=ctx.measureText(text).width;
    ctx.font=font(size*.8);
    const a=ctx.measureText(label).width;
    const total=a+length+size*2.75;
    ctx.translate((w-total)/2,h*(matte+.062)+size*.83-(1-enter)**2*size*.35);
    ctx.fillStyle="#0a0a15db";ctx.fillRect(0,-size*.86,total,size*1.72);
    ctx.fillStyle=color;ctx.fillRect(0,-size*.86,size*.13,size*1.72);
    ctx.textAlign="left";ctx.textBaseline="middle";
    ctx.fillText(label,size*.95,-size*.06);
    ctx.font=font(size,800);ctx.fillStyle="#fff";
    ctx.fillText(text,a+size*1.92,-size*.06);
    ctx.restore();
  }
  return {say,echo};
}
