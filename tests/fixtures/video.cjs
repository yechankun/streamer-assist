// Synthetic VP8 fixture. Generated locally to exercise real Chromium decoding,
// duration metadata and seeking without a binary asset, account or capture device.
const assert = require("node:assert/strict");
async function makeVideo(win) {
  async function encode() {
    const canvas = document.createElement("canvas");
    canvas.width=768; canvas.height=432;
    const ctx=canvas.getContext("2d"), chunks=[];
    const encoder=new VideoEncoder({
      output:chunk=>{const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);chunks.push(Array.from(bytes));},
      error:error=>{throw error;}
    });
    encoder.configure({codec:"vp8",width:768,height:432,framerate:2,bitrate:400000,hardwareAcceleration:"prefer-software"});
    for (let i=0;i<48;i++) {
      const t=i/48, night=i>=30;
      const sky=ctx.createLinearGradient(0,0,0,400);
      sky.addColorStop(0,night?"#192457":i>14?"#674797":"#2967aa");
      sky.addColorStop(.74,night?"#9e6e99":i>14?"#ff9762":"#84dfed");
      sky.addColorStop(1,"#ffc890");
      ctx.fillStyle=sky;ctx.fillRect(0,0,768,432);
      ctx.fillStyle=night?"#ccefff":"#fff0a5";
      ctx.beginPath();ctx.arc(570-130*t,night?92:85+t*269,47,0,Math.PI*2);ctx.fill();
      for (let j=0;j<4;j++){
        ctx.fillStyle=["#796f9e","#454875","#2c3656","#151e3e"][j];
        ctx.beginPath();ctx.moveTo(0,432);
        for(let x=0;x<=780;x+=12)ctx.lineTo(x,233+j*40+37*Math.sin(x/79+j*3+t*6)+8*Math.sin(x/14+j));
        ctx.lineTo(780,432);ctx.fill();
      }
      ctx.save();ctx.translate(105+t*590,150+Math.sin(i/4)*47);
      ctx.fillStyle="#f8d9a4";ctx.fillRect(-8,27,16,16);
      ctx.beginPath();ctx.ellipse(0,0,30,35,0,0,Math.PI*2);ctx.fillStyle="#ff7357";ctx.fill();
      ctx.beginPath();ctx.ellipse(0,0,13,35,0,0,Math.PI*2);ctx.fillStyle="#ffdf82";ctx.fill();ctx.restore();
      ctx.fillStyle="white";ctx.font="bold 18px sans-serif";ctx.fillText("SKY TRAIL   /   03",32,42);
      ctx.font="bold 24px monospace";ctx.fillText(String(1250+25*i).padStart(5,"0"),660,44);
      const frame=new VideoFrame(canvas,{timestamp:i*500000,duration:500000});
      encoder.encode(frame,{keyFrame:i%4===0});frame.close();
      if(i%8===7)await encoder.flush();
    }
    await encoder.flush();encoder.close();return chunks;
  }
  const frames=await win.webContents.executeJavaScript("("+encode+")()");
  assert.equal(frames.length,48);
  const tag = (hex,...values)=>{
    const data=Buffer.concat(values.map(v=>Buffer.isBuffer(v)?v:Buffer.from(v)));
    const size=Buffer.alloc(4);size.writeUInt32BE(data.length+0x10000000);
    return Buffer.concat([Buffer.from(hex,"hex"),size,data]);
  };
  const duration=Buffer.alloc(8);duration.writeDoubleBE(24000);
  const header=tag("1a45dfa3",tag("4282","webm"),tag("4287",[2]),tag("4285",[2]));
  const info=tag("1549a966",tag("2ad7b1",[15,66,64]),tag("4489",duration),tag("4d80","test"),tag("5741","test"));
  const tracks=tag("1654ae6b",tag("ae",tag("d7",[1]),tag("73c5",[1]),tag("83",[1]),tag("86","V_VP8"),
    tag("e0",tag("b0",[3,0]),tag("ba",[1,176]))));
  const blocks=frames.map((data,index)=>tag("a3",[129,(index*500)>>8,(index*500)&255,data[0]&1?0:128],data));
  return Buffer.concat([header,tag("18538067",info,tracks,tag("1f43b675",tag("e7",[0]),...blocks))]);
}
module.exports={makeVideo};
