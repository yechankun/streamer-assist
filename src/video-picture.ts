import {cameraAt,closingFadeMs,textRuns,type Effect,type Focus,type ShotTiming} from "../electron/video-timing.mjs";
import {clamp} from "./video-frames";
import type {EditPlan} from "./video-render";
import {dialoguePainter} from "./video-lettering";

type Paint=OffscreenCanvasRenderingContext2D;
type Frame=OffscreenCanvas|HTMLCanvasElement;
const smooth=(t:number)=>{const u=clamp(t,0,1);return u*u*(3-2*u);};
const surface=(w:number,h:number)=>new OffscreenCanvas(Math.max(1,Math.round(w)),Math.max(1,Math.round(h)));

function crop(ctx:Paint,source:Frame,focus:Focus,dx:number,dy:number,w:number,h:number){
  const scale=Math.max(w/source.width,h/source.height)*focus.zoom;
  const cw=w/scale,ch=h/scale;
  const x=clamp(focus.x*source.width-cw/2,0,source.width-cw);
  const y=clamp(focus.y*source.height-ch/2,0,source.height-ch);
  ctx.drawImage(source,x,y,cw,ch,dx,dy,w,h);
}

function region(ctx:Paint,fx:Effect,t:number,store:Map<Effect,OffscreenCanvas>,scratch:()=>OffscreenCanvas) {
  if(t<fx.from || t>=fx.to || !fx.strength)return;
  const {width:w,height:h}=ctx.canvas;
  const p=(t-fx.from)/(fx.to-fx.from),move=smooth(p);
  const width=w*fx.w,height=h*fx.h;
  const x=w*(fx.x+(fx.endX-fx.x)*move)-width/2,y=h*(fx.y+(fx.endY-fx.y)*move)-height/2;
  const strength=fx.strength*smooth(p/.095)*smooth((1-p)/.095);
  ctx.save();
  ctx.beginPath();
  const outside=fx.kind==="isolate" || fx.kind==="light";
  if(fx.kind==="lift"){
    // Lift only the live region. Read from this frame before dimming the
    // field so the selected row remains in sync with the game.
    const source=scratch();
    source.getContext("2d")!.drawImage(ctx.canvas,0,0);
    const phase=strength/fx.strength;
    const scale=1+strength*Math.min(1.18,Math.max(0,Math.min(.81*w/width,.52*h/height)-1));
    const cx=x+width/2,cy=y+height/2;
    ctx.fillStyle="rgba(6,8,19,"+(.79*strength)+")";ctx.fillRect(0,0,w,h);
    ctx.translate(cx+(.5*w-cx)*phase,cy+(.43*h-cy)*phase);
    ctx.rotate(-.043*strength);ctx.scale(scale,scale);
    ctx.beginPath();ctx.roundRect(-width/2,-height/2,width,height,height*.095);
    ctx.shadowColor="#070812d9";ctx.shadowOffsetY=h*.012*phase;ctx.shadowBlur=h*.024*phase;
    ctx.fillStyle="#0b0c14";ctx.fill();
    ctx.shadowColor="transparent";ctx.strokeStyle="rgba(255,255,255,"+phase+")";ctx.lineWidth=h*.005;ctx.stroke();
    ctx.clip();ctx.imageSmoothingQuality="high";
    ctx.drawImage(source,x,y,width,height,-width/2,-height/2,width,height);
    ctx.restore();return;
  }
  if(fx.kind==="light"&&fx.shape==="ellipse"){
    // Feather the falloff so that following a person does not draw a new rim.
    ctx.translate(x+width/2,y+height/2);ctx.scale(width/2,height/2);
    const grad=ctx.createRadialGradient(0,0,.45,0,0,1.6);
    grad.addColorStop(0,"transparent");grad.addColorStop(1,"#090917");
    ctx.globalAlpha=strength;ctx.fillStyle=grad;ctx.fillRect(-5*w/width,-5*h/height,10*w/width,10*h/height);
    ctx.restore();return;
  }
  if(outside)ctx.rect(0,0,w,h);
  if(fx.shape==="ellipse")ctx.ellipse(x+width/2,y+height/2,width/2,height/2,0,0,Math.PI*2);
  else ctx.rect(x,y,width,height);
  ctx.clip("evenodd");
  ctx.globalAlpha=strength;
  if(fx.kind==="light"){
    ctx.fillStyle="#090917";ctx.fillRect(0,0,w,h);
  }else if(fx.kind==="freeze" || fx.kind==="pixel"){
    let plate=store.get(fx);
    if(!plate || fx.kind==="pixel"){
      const scale=fx.kind==="pixel"?Math.max(w,h)/230:Math.max(1,Math.max(width,height)/1920);
      plate??=surface(width/scale,height/scale);
      plate.getContext("2d")!.drawImage(ctx.canvas,x,y,width,height,0,0,plate.width,plate.height);
      store.set(fx,plate);
    }
    ctx.imageSmoothingEnabled=fx.kind!=="pixel";
    ctx.drawImage(plate,x,y,width,height);
  }else{
    const copy=scratch();
    copy.getContext("2d")!.drawImage(ctx.canvas,0,0);
    switch(fx.kind){
      case "isolate":
        ctx.filter="grayscale(1)";ctx.drawImage(copy,0,0);break;
      case "punch":{
        const zoom=1+strength*.95,cx=x+width/2,cy=y+height/2;
        ctx.globalAlpha=1;
        ctx.translate(cx,cy);ctx.scale(zoom,zoom);ctx.drawImage(copy,-cx,-cy);break;
      }
      case "mirror":
        ctx.translate(2*x+width,0);ctx.scale(-1,1);ctx.drawImage(copy,0,0);break;
      case "ripple":{
        const step=Math.max(2,Math.floor(height/140));
        ctx.globalAlpha=1;
        for(let j=0;j<height;j+=step){
          const shift=width*.058*Math.sin(3*Math.PI*j/height-2*Math.PI*p)*strength;
          ctx.drawImage(copy,0,y+j,w,step,shift,y+j,w,step);
        }
        break;
      }
      case "prism":{
        const shift=w*.015*strength*Math.sin(p*Math.PI);
        // Channel masks separate red and cyan without a full-frame CPU readback.
        const layer=store.get(fx)??surface(width,height),mask=layer.getContext("2d")!;store.set(fx,layer);
        for(const sign of [-1,1]){
          mask.globalCompositeOperation="source-over";
          mask.drawImage(copy,x+shift*sign,y,width,height,0,0,layer.width,layer.height);
          mask.globalCompositeOperation="multiply";
          mask.fillStyle=sign<0?"#ff0000":"#00ffff";mask.fillRect(0,0,layer.width,layer.height);
          ctx.globalCompositeOperation=sign<0?"source-over":"screen";
          ctx.drawImage(layer,x,y,width,height);
        }
        break;
      }
    }
  }
  ctx.restore();
}

function typography(ctx:Paint,text:string,style:string,position:string,amount:number,accent:string,matte:number) {
  if(!text || amount<=0)return;
  const {width:w,height:h}=ctx.canvas;
  const pop=style==="impact",card=style==="card",label=style==="label",bar=style==="bar";
  let size=Math.round(Math.min(h*.052,w*.056)*(card?1.28:pop?1.38:label?.82:1));
  ctx.save();
  ctx.globalAlpha=amount;
  ctx.textAlign="center";ctx.textBaseline="middle";ctx.lineJoin="round";
  const lines:string[]=[];
  do{
    lines.length=0;
    ctx.font=(pop||card?"900 ":"700 ")+size+"px 'Malgun Gothic',sans-serif";
    let line="";
    for(const word of text.split(/(\n|[^\S\n]+)/)){
      if(word==="\n"){if(line.trim())lines.push(line.trim());line="";continue;}
      if(line && ctx.measureText(line+word).width>w*.84){lines.push(line.trim());line="";}
      for(const letter of word){
        if(ctx.measureText(line+letter).width>w*.84){lines.push(line.trim());line="";}
        line+=letter;
      }
    }
    if(line.trim())lines.push(line.trim());
    if(lines.length<=3 || size<14)break;
    size=Math.floor(size*.9);
  }while(true);
  const width=Math.max(...lines.map(l=>ctx.measureText(l).width))+size*.96;
  const block=lines.length*size*1.32+size*.34;
  const margin=h*(matte+.065)+block/2;
  const anchor=position==="top"?margin:position==="middle"?h*.5:h-margin;
  ctx.translate(label||card?w*.052+width/2:w*.5,anchor+(1-amount)*size*.18);
  if(pop)ctx.scale(.88+amount*.12,.88+amount*.12);
  if(bar){
    ctx.fillStyle="rgba(7,10,17,.87)";
    ctx.beginPath();ctx.roundRect(-width/2,-block/2,width,block,size*.17);ctx.fill();
  }
  if(card || label){
    ctx.shadowBlur=size*.19;ctx.shadowOffsetY=size*.045;ctx.shadowColor="#000b";
  }
  ctx.fillStyle=pop?accent:"#ffffff";
  ctx.strokeStyle=card?"#09091b59":"#060710e6";ctx.lineWidth=size*(card||label?.025:.12);
  for(const [i,l] of lines.entries()){
    const y=(i-(lines.length-1)/2)*size*1.32;
    if(!bar)ctx.strokeText(l,0,y);
    ctx.fillText(l,0,y);
  }
  ctx.restore();
}

// An instant replay is a picture-only L-cut. Keep it unmistakably separate
// from the current action without covering the dialogue or the game HUD.
function callback(ctx:Paint,footage:Frame,now:Frame,r:NonNullable<EditPlan["cuts"][number]["recall"]>,
  progress:number,accent:string,matte:number){
  const {width:w,height:h}=ctx.canvas,split=r.layout==="split",wide=w>=h;
  const rw=split&&wide?w/2:w,rh=split&&!wide?h/2:h;
  const focus={...r,zoom:Math.min(2,r.zoom*(1+.045*smooth(progress)))};
  ctx.save();
  ctx.imageSmoothingQuality="high";
  crop(ctx,footage,focus,0,0,rw,rh);
  if(split){
    crop(ctx,now,{x:.5,y:.5,zoom:1},w-rw,h-rh,rw,rh);
    ctx.fillStyle="#0c0e11";ctx.fillRect(wide?rw-3:0,wide?0:rh-3,wide?6:w,wide?h:6);
  }
  const u=Math.max(1,Math.min(w/46,h/26)),x=u*.82,y=matte*h+u*.8;
  ctx.translate(x,y);
  ctx.fillStyle="#0a0d12ed";
  ctx.beginPath();ctx.roundRect(0,0,5.03*u,u*1.04,u*.12);ctx.fill();
  ctx.fillStyle=accent;
  for(const k of [.66,1.04]){
    ctx.beginPath();ctx.moveTo(k*u,.23*u);ctx.lineTo((k-.38)*u,.52*u);ctx.lineTo(k*u,.81*u);ctx.fill();
  }
  ctx.fillStyle="white";ctx.font="bold "+Math.round(.66*u)+"px 'Malgun Gothic',sans-serif";
  ctx.textBaseline="middle";ctx.fillText("다시 보기",u*1.37,u*.49);
  ctx.fillStyle=accent;ctx.fillRect(0,u*1.04,u*5.03*progress,u*.07);
  ctx.restore();
}

function filmNoise() {
  const tile=surface(140,140),ctx=tile.getContext("2d")!,image=ctx.createImageData(140,140);
  let seed=17;
  for(let i=0;i<image.data.length;i+=4){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    image.data[i]=image.data[i+1]=image.data[i+2]=seed>>>24;
    image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  return tile;
}

// Canvas filters, region capture and motion are composable. An outgoing shot
// retains its own freeze frames until the last frame of its transition.
export function painter(plan:EditPlan,index:number,timing:ShotTiming) {
  const cut=plan.cuts[index],{duration,span,blend}=timing;
  const runs=textRuns(cut,span),accent=plan.accent||"#ffe294";
  const matte=plan.matte||0;
  const dialogue=dialoguePainter(plan.cuts,index,runs,matte,accent);
  const store=new Map<Effect,OffscreenCanvas>();
  const noise=plan.grain?filmNoise():undefined;
  let scratch:OffscreenCanvas|undefined;
  function scene(ctx:Paint,source:Frame,ms:number,footage?:Frame){
    const {width:w,height:h}=ctx.canvas,t=clamp(ms/duration,0,1);
    const detail=cut.detail && t>=(cut.detail.from??0)&&t<(cut.detail.to??1)?cut.detail:undefined;
    if(footage&&cut.recall){
      const r=cut.recall;
      callback(ctx,footage,source,r,(t-r.from)/(r.to-r.from),accent,matte);
      return;
    }
    ctx.save();
    ctx.imageSmoothingQuality="high";
    const grade=cut.grade;
    if(grade)ctx.filter="brightness("+2**grade.exposure+") contrast("+grade.contrast+") saturate("+grade.saturation+")";
    const main=cameraAt(cut,t);
    if(detail?.layout==="split"){
      const rw=w>h?w/2:w,rh=w>h?h:h/2;
      crop(ctx,source,main,0,0,rw,rh);
      crop(ctx,source,detail,w-rw,h-rh,rw,rh);
      ctx.filter="none";ctx.fillStyle="#12131a";ctx.fillRect(w>h?rw-2:0,w>h?0:rh-2,w>h?4:w,w>h?h:4);
    }else{
      crop(ctx,source,main,0,0,w,h);
      if(detail){
        const enter=smooth(((t-(detail.from??0))*duration)/140);
        const exit=smooth((((detail.to??1)-t)*duration)/115);
        const iw=w*(w>h?.32:.45),ih=iw*.64;
        const left=detail.corner[1]==="l"?w*.04:w*.96-iw;
        let top=detail.corner[0]==="t"?h*(matte+.05):h*(.95-matte)-ih;
        const position=detail.corner[0]==="t"?"top":"bottom";
        if(runs.some(run=>run.position===position&&run.start<(detail.to??1)*duration&&run.end>(detail.from??0)*duration))
          top+=h*(position==="top"?.145:-.145);
        ctx.save();
        if(detail.from!=null){
          ctx.globalAlpha=enter*exit;
          ctx.translate(0,(1-enter*exit)*h*.026);
        }
        ctx.shadowColor="#000a";ctx.shadowBlur=h*.025;ctx.shadowOffsetY=h*.008;
        ctx.fillStyle="#0a0c0f";ctx.fillRect(left,top,iw,ih);
        ctx.shadowColor="transparent";
        crop(ctx,source,detail,left,top,iw,ih);
        ctx.filter="none";ctx.strokeStyle=accent;ctx.lineWidth=Math.max(2,w*.002);ctx.strokeRect(left,top,iw,ih);
        ctx.restore();
      }
    }
    ctx.filter="none";
    if(grade?.warmth){
      ctx.globalCompositeOperation="soft-light";
      ctx.globalAlpha=Math.abs(grade.warmth)*.45;
      ctx.fillStyle=grade.warmth>0?"#ff993e":"#509efa";ctx.fillRect(0,0,w,h);
    }
    ctx.restore();
    for(const fx of cut.effects||[])region(ctx,fx,t,store,()=>scratch??=surface(w,h));
  }
  function finish(ctx:Paint,ms:number,previous?:OffscreenCanvas) {
    const {width:w,height:h}=ctx.canvas;
    if(previous && ms<blend){
      ctx.save();
      const f=smooth(ms/blend);
      if(cut.transition==="slide")ctx.drawImage(previous,-f*w,0);
      else if(cut.transition==="wipe"){
        ctx.beginPath();ctx.rect(f*w,0,w*(1-f),h);ctx.clip();ctx.drawImage(previous,0,0);
      }else{ctx.globalAlpha=1-f;ctx.drawImage(previous,0,0);}
      ctx.restore();
    }
    if(plan.vignette){
      const shade=ctx.createRadialGradient(w/2,h/2,0,w/2,h/2,Math.hypot(w,h)/2);
      shade.addColorStop(.25,"transparent");shade.addColorStop(1,"rgba(0,0,0,"+plan.vignette+")");
      ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
    }
    if(noise){
      ctx.save();
      ctx.globalAlpha=plan.grain!;ctx.globalCompositeOperation="overlay";
      const pattern=ctx.createPattern(noise,"repeat")!;
      pattern.setTransform(new DOMMatrix().translate(Math.floor(ms*.37)%140,Math.floor(ms*.31)%140));
      ctx.fillStyle=pattern;ctx.fillRect(0,0,w,h);
      ctx.restore();
    }
    if(matte){ctx.fillStyle="black";ctx.fillRect(0,0,w,h*matte);ctx.fillRect(0,h*(1-matte),w,h*matte);}
    const titleSpan=Math.min(2500,span*.45);
    const opening=!index&&ms<titleSpan && plan.title;
    const closing=index===plan.cuts.length-1&&span-ms<titleSpan && plan.ending;
    if(opening || closing){
      const a=smooth((titleSpan-(opening?ms:span-ms))/Math.min(350,titleSpan*.35));
      const shade=ctx.createLinearGradient(0,h*.55,0,h);
      shade.addColorStop(0,"transparent");shade.addColorStop(1,"rgba(4,7,15,"+a*.58+")");
      ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
      typography(ctx,opening||closing||"","card","bottom",a,accent,matte);
    }
    if(!opening&&!closing)dialogue.echo(ctx,ms);
    for(const cue of runs){
      if(ms<cue.start || ms>=cue.end)continue;
      if(cue.style==="speech"){
        dialogue.say(ctx,cue,ms,!!opening||!!closing||cue.position==="top");
        continue;
      }
      const a=smooth(Math.min(ms-cue.start,cue.end-ms)/Math.min(cue.style==="impact"?75:140,(cue.end-cue.start)*.22));
      typography(ctx,cue.text,cue.style,(opening||closing)&&cue.position==="bottom"?"top":cue.position,a,accent,matte);
    }
    const last=index===plan.cuts.length-1;
    if(cut.fade || last){
      const enter=cut.fade?clamp(1-ms/Math.min(300,span/4),0,1):0;
      const release=Math.min(last?closingFadeMs(cut):300,span/4);
      const exit=release?clamp(1-(span-ms)/release,0,1):0;
      ctx.fillStyle="rgba(0,0,0,"+Math.max(enter,exit)+")";ctx.fillRect(0,0,w,h);
    }
  }
  return {scene,finish};
}
