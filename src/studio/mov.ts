// A QuickTime file of PNG pictures: the plainest kind of video with a transparent
// background that both Premiere Pro and DaVinci Resolve open by themselves.
type Write=(position:number,data:ArrayBuffer)=>Promise<void>;
const join=(parts:Uint8Array[])=>{
  const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
  let at=0;
  for(const part of parts){out.set(part,at);at+=part.length;}
  return out;
};
const u32=(...values:number[])=>{const out=new DataView(new ArrayBuffer(values.length*4));values.forEach((v,i)=>out.setUint32(i*4,v));return new Uint8Array(out.buffer);};
const u16=(...values:number[])=>{const out=new DataView(new ArrayBuffer(values.length*2));values.forEach((v,i)=>out.setUint16(i*2,v));return new Uint8Array(out.buffer);};
const u64=(value:number)=>u32(Math.floor(value/2**32),value>>>0);
const text=(value:string)=>new TextEncoder().encode(value);
const box=(type:string,...parts:Uint8Array[])=>{const body=join(parts);return join([u32(body.length+8),text(type),body]);};
const matrix=u32(0x10000,0,0,0,0x10000,0,0,0,0x40000000);

export class PngMovie{
  private at=0;
  private queue:Promise<void>=Promise.resolve();
  private offsets:number[]=[];
  private sizes:number[]=[];
  constructor(private write:Write,private size:{width:number;height:number;fps:number}){
    // The length of the picture data is filled in when it is known.
    this.put(join([box("ftyp",text("qt  "),u32(0x20050300),text("qt  ")),u32(1),text("mdat"),u64(16)]));
  }
  get frames(){return this.sizes.length;}
  private put(data:Uint8Array,position=this.at){
    if(position===this.at)this.at+=data.length;
    this.queue=this.queue.then(()=>this.write(position,data.slice().buffer));
    return this.queue;
  }
  add(png:Uint8Array){
    this.offsets.push(this.at);this.sizes.push(png.length);
    return this.put(png);
  }
  async done(){
    const {width,height,fps}=this.size,n=this.sizes.length,scale=Math.round(fps*1000),length=n*1000;
    const entry=box("png ",u32(0),u16(0,1,0,0),u32(0,0,0),u16(width,height),u32(0x480000,0x480000,0),u16(1),new Uint8Array(32),u16(32,0xffff));
    const table=box("stbl",box("stsd",u32(0,1),entry),box("stts",u32(0,1,n,1000)),box("stsc",u32(0,1,1,1,1)),
      box("stsz",u32(0,0,n,...this.sizes)),box("co64",u32(0,n),join(this.offsets.map(u64))));
    const handler=(kind:string,type:string)=>box("hdlr",u32(0),text(kind+type),u32(0,0,0),new Uint8Array(1));
    const media=box("mdia",box("mdhd",u32(0,0,0,scale,length),u16(0,0)),handler("mhlr","vide"),
      box("minf",box("vmhd",u32(1),u16(0,0,0,0)),handler("dhlr","url "),box("dinf",box("dref",u32(0,1),box("url ",u32(1)))),table));
    const track=box("trak",box("tkhd",u32(7,0,0,1,0,length,0,0),u16(0,0,0,0),matrix,u32(width*65536,height*65536)),
      box("edts",box("elst",u32(0,1,length,0,0x10000))),media);
    const end=this.at;
    await this.put(box("moov",box("mvhd",u32(0,0,0,scale,length,0x10000),u16(0x100,0),u32(0,0),matrix,u32(0,0,0,0,0,0,2)),track));
    // ftyp is 20 bytes long, then the 64-bit form of an atom's length.
    this.queue=this.queue.then(()=>this.write(28,u64(end-20).slice().buffer));
    await this.queue;
  }
}
