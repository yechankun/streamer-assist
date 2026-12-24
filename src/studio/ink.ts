// Watches a film being drawn: which moments of the source and which words end up
// in each picture. The words can also be left out, or drawn in plain white or
// black, which shows exactly how much of every pixel is lettering.
export type Ink="own"|"none"|"white"|"black";
export type Word={text:string;x:number;y:number;size:number;from:object};
type Marks={frame:number;times:Set<number>;words:Word[]};
type Context=CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D;
type Styles={fillStyle:Context["fillStyle"];strokeStyle:Context["strokeStyle"];shadowColor:string;filter:string};

let ink:Ink="own",frame=0,written=0,ready=false;
let marks=new WeakMap<object,Marks>();
const twins=new WeakMap<CanvasGradient,Record<"white"|"black",CanvasGradient>>();
const plain={white:"255,255,255",black:"0,0,0"};
const masks=new Set(["source-in","source-atop"]);
const picture=/\p{Extended_Pictographic}/u;

export const use=(next:Ink)=>{ink=next;};
export const next=()=>{frame++;};
export const count=()=>written;
export const on=(canvas:object)=>marks.get(canvas);
export function forget(){marks=new WeakMap();frame=written=0;}
// Something drawn in an earlier frame is gone once the canvas is drawn on again.
function sheet(canvas:object){
  let row=marks.get(canvas);
  if(!row||row.frame!==frame)marks.set(canvas,row={frame,times:new Set(),words:[]});
  return row;
}
export const shown=(canvas:object,time:number)=>{sheet(canvas).times.add(+time.toFixed(4));};
function pass(from:object,to:object,box?:number[]){
  const row=marks.get(from);
  if(!row||from===to)return;
  const own=sheet(to),[x,y,w,h]=box||[];
  for(const time of row.times)own.times.add(time);
  // A strip of prepared captions shows only the part that is copied.
  own.words.push(...row.words.filter(word=>!box||word.x>x-word.size&&word.x<x+w+word.size&&word.y>y-word.size&&word.y<y+h+word.size));
}
function tinted(style:Context["fillStyle"],to:"white"|"black"):Context["fillStyle"]{
  if(typeof style==="string"){
    const alpha=/^rgba\(.*,\s*([\d.]+)\)$/.exec(style)?.[1]??(/^#[0-9a-f]{8}$/i.test(style)?String(parseInt(style.slice(7),16)/255):"1");
    return "rgba("+plain[to]+","+alpha+")";
  }
  return style instanceof CanvasGradient&&twins.get(style)?.[to]||"rgb("+plain[to]+")";
}
function dyed(g:Context,to:"white"|"black",draw:()=>void,photo=false){
  const {fillStyle,strokeStyle,shadowColor,filter}=g as Context&Styles;
  if(photo)g.filter=(filter==="none"?"":filter+" ")+"brightness(0)"+(to==="white"?" invert(1)":"");
  else{g.fillStyle=tinted(fillStyle,to);g.strokeStyle=tinted(strokeStyle,to);}
  g.shadowColor=tinted(shadowColor,to) as string;
  try{draw();}finally{Object.assign(g,{fillStyle,strokeStyle,shadowColor,filter});}
}

export function watch(){
  if(ready)return;
  ready=true;
  for(const proto of [CanvasRenderingContext2D.prototype,OffscreenCanvasRenderingContext2D.prototype] as Context[]){
    const wrap=(name:string,make:(old:(...args:unknown[])=>unknown)=>(this:Context,...args:never[])=>unknown)=>{
      const table=proto as unknown as Record<string,(...args:unknown[])=>unknown>;
      table[name]=make(table[name]) as (...args:unknown[])=>unknown;
    };
    for(const name of ["fillText","strokeText"])wrap(name,old=>function(this:Context,text:string,x:number,y:number,...rest:never[]){
      written++;
      const draw=()=>{old.call(this,text,x,y,...rest);};
      if(this.globalAlpha>.04&&String(text).trim()){
        const {a,b,c,d,e,f}=this.getTransform(),size=(parseFloat(/([\d.]+)px/.exec(this.font)?.[1]||"16"))*Math.hypot(c,d);
        sheet(this.canvas).words.push({text:String(text),x:a*x+c*y+e,y:b*x+d*y+f,size,from:this.canvas});
      }
      if(ink==="own")draw();
      else if(ink!=="none")dyed(this,ink,draw,picture.test(text));
    });
    // Colour poured into letters is part of the letters.
    for(const name of ["fillRect","fill"])wrap(name,old=>function(this:Context,...args:never[]){
      const draw=()=>{old.apply(this,args);};
      if((ink==="white"||ink==="black")&&masks.has(this.globalCompositeOperation)&&marks.get(this.canvas)?.words.length)dyed(this,ink,draw);
      else draw();
    });
    wrap("drawImage",old=>function(this:Context,...args:never[]){
      const [image]=args as unknown[],[,x,y,w,h]=args as number[],poured=masks.has(this.globalCompositeOperation)&&!!marks.get(this.canvas)?.words.length;
      if(this.globalAlpha>.04)pass(image as object,this.canvas,args.length===9?[x,y,w,h]:undefined);
      const draw=()=>{old.apply(this,args);};
      if((ink==="white"||ink==="black")&&poured)dyed(this,ink,draw,true);
      else draw();
    });
    for(const name of ["createLinearGradient","createRadialGradient","createConicGradient"])wrap(name,old=>function(this:Context,...args:never[]){
      const own=old.apply(this,args) as CanvasGradient;
      twins.set(own,{white:old.apply(this,args) as CanvasGradient,black:old.apply(this,args) as CanvasGradient});
      return own;
    });
  }
  const add=CanvasGradient.prototype.addColorStop,probe=new OffscreenCanvas(1,1).getContext("2d")!;
  CanvasGradient.prototype.addColorStop=function(at,color){
    add.call(this,at,color);
    const pair=twins.get(this);
    if(!pair)return;
    probe.fillStyle="#000";probe.fillStyle=color;
    for(const to of ["white","black"] as const)add.call(pair[to],at,tinted(probe.fillStyle,to) as string);
  };
  const upload=WebGL2RenderingContext.prototype.texImage2D as (...args:unknown[])=>void;
  (WebGL2RenderingContext.prototype as unknown as Record<string,unknown>).texImage2D=function(this:WebGL2RenderingContext,...args:unknown[]){
    const image=args.at(-1);
    if(image instanceof OffscreenCanvas||image instanceof HTMLCanvasElement)pass(image,this.canvas);
    upload.apply(this,args);
  };
}

// The words of a picture as someone would read them: letters into lines, lines
// from top to bottom, each once even when an outline and a fill were drawn.
export function read(words:Word[]){
  const groups=new Map<object,{y:number;size:number;parts:Word[]}[]>();
  for(const word of words){
    let lines=groups.get(word.from);
    if(!lines)groups.set(word.from,lines=[]);
    let line=lines.find(l=>Math.abs(l.y-word.y)<Math.min(l.size,word.size)*.45);
    if(!line)lines.push(line={y:word.y,size:word.size,parts:[]});
    if(!line.parts.some(p=>p.text===word.text&&Math.abs(p.x-word.x)<word.size*.4))line.parts.push(word);
  }
  const texts:string[]=[];
  for(const lines of groups.values())for(const {parts} of lines.sort((a,b)=>a.y-b.y)){
    let text="",last:Word|undefined;
    for(const part of parts.sort((a,b)=>a.x-b.x)){
      // Letters set one by one stand about their own width apart.
      const width=last?[...last.text].reduce((n,c)=>n+(/[ -~]/.test(c)?.58:1),0)*last.size:0;
      text+=(last&&part.x-last.x>width+part.size*.12?" ":"")+part.text;
      last=part;
    }
    text=text.replace(/\s+/g," ").trim();
    if(text&&!texts.includes(text))texts.push(text);
  }
  return texts;
}
