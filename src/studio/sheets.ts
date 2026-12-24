import type {Media} from "./media";

// Every tool speaks plain seconds, so nothing has to be converted on the way.
export const stamp=(t:number)=>String(+t.toFixed(2))+"s";
// People look for a scene on the player's clock instead.
const clock=(t:number)=>[t/3600,t/60%60,t%60].map(n=>String(Math.floor(n)).padStart(2,"0")).join(":");
export async function jpeg(canvas:OffscreenCanvas,quality=.8){
  return new Uint8Array(await (await canvas.convertToBlob({type:"image/jpeg",quality})).arrayBuffer());
}
export type Box=[number,number,number,number];
type Paint=(g:OffscreenCanvasRenderingContext2D,x:number,y:number,w:number,h:number)=>void;

// Frames with their time printed under each one, so any remark about a picture
// can be traced back to a moment.
export class Sheet{
  private canvas:OffscreenCanvas;
  private g:OffscreenCanvasRenderingContext2D;
  private index=0;
  private readonly bar:number;
  constructor(readonly count:number,readonly columns:number,readonly cell:{width:number;height:number},private readonly say=stamp){
    this.bar=cell.width<200?15:cell.width<500?20:26;
    this.canvas=new OffscreenCanvas(columns*cell.width,Math.ceil(count/columns)*(cell.height+this.bar));
    this.g=this.canvas.getContext("2d")!;
    this.g.fillStyle="#111";this.g.fillRect(0,0,this.canvas.width,this.canvas.height);
  }
  add(at:number,paint:Paint|null|undefined){
    const {width,height}=this.cell,i=this.index++;
    const x=i%this.columns*width,y=Math.floor(i/this.columns)*(height+this.bar);
    if(paint)paint(this.g,x,y,width-2,height);
    this.g.fillStyle="#fff";this.g.font="600 "+(this.bar-4)+"px 'Malgun Gothic',sans-serif";
    this.g.textBaseline="middle";
    this.g.fillText(this.say(at),x+4,y+height+this.bar/2,width-8);
  }
  done(quality?:number){return jpeg(this.canvas,quality);}
}
export function layout(count:number,aspect:number,columns?:number,width?:number){
  columns=Math.min(count,columns||(count<=1?1:count<=4?2:count<=9?3:count<=16?4:count<=30?5:count<=48?6:8));
  // Tall pictures would otherwise make a sheet the model has to shrink again.
  const rows=Math.ceil(count/columns);
  const cell=Math.max(16,Math.floor(Math.min(width||Infinity,1536/columns,1900*aspect/rows)));
  return {columns,cell:{width:cell,height:Math.max(8,Math.round((cell-2)/aspect))}};
}
export async function contact(media:Media,times:number[],options:{columns?:number;width?:number;box?:Box;quality?:number;clock?:boolean}={}){
  const {width,height}=media.info,box=options.box;
  const [bx,by,bw,bh]=box?[box[0]*width,box[1]*height,box[2]*width,box[3]*height]:[0,0,width,height];
  const {columns,cell}=layout(times.length,bw/bh,options.columns,options.width);
  const sheet=new Sheet(times.length,columns,cell,options.clock?clock:stamp);
  let full:OffscreenCanvas|undefined;
  for await(const {at,sample} of media.stills(times)){
    sheet.add(at,sample&&((g,x,y,w,h)=>{
      if(!box){sample.draw(g,x,y,w,h);return;}
      full??=new OffscreenCanvas(width,height);
      sample.draw(full.getContext("2d")!,0,0,width,height);
      g.imageSmoothingQuality="high";
      g.drawImage(full,bx,by,bw,bh,x,y,w,h);
    }));
  }
  return sheet.done(options.quality);
}
