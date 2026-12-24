// Synthetic VP8 fixture. Generated locally to exercise real Chromium decoding,
// duration metadata and seeking without a binary asset, account or capture device.
const assert = require("node:assert/strict");
async function makeVideo(win,coast=false) {
  async function encode(coast) {
    const canvas = document.createElement("canvas");
    canvas.width=768; canvas.height=432;
    const ctx=canvas.getContext("2d"), chunks=[];
    const encoder=new VideoEncoder({
      output:chunk=>{const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);chunks.push(Array.from(bytes));},
      error:error=>{throw error;}
    });
    encoder.configure({codec:"vp8",width:768,height:432,framerate:10,bitrate:900000,hardwareAcceleration:"prefer-software"});
    for (let k=0;k<240;k++) {
      const i=k/5,t=i/48, night=i>=30;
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
      if(coast){
        ctx.fillStyle=night?"#10203e":"#16587d";ctx.fillRect(0,265,768,170);
        for(let j=0;j<95;j++){
          ctx.fillStyle=j%4?"#88d3f241":"#ffe6ab99";
          ctx.fillRect((j*153+30*Math.sin(i/5+j)+760)%768,275+(j*37)%152,8+j%24,2);
        }
        ctx.fillStyle="#161b37";ctx.beginPath();ctx.ellipse(618,318,121,41,0,0,Math.PI*2);ctx.fill();
        ctx.fillStyle="#f2d3af";ctx.fillRect(582,192,32,117);
        ctx.fillStyle="#e06447";ctx.fillRect(582,224,32,31);ctx.fillRect(575,184,46,10);
        ctx.fillStyle="#161b37";ctx.fillRect(578,147,40,37);
        ctx.fillStyle="#fff0a5";ctx.fillRect(585,155,26,29);
        ctx.fillStyle="#ffe7923a";ctx.beginPath();ctx.moveTo(590,170);ctx.lineTo(0,112+70*Math.sin(i/3));ctx.lineTo(0,225+70*Math.sin(i/3));ctx.fill();
      }
      ctx.save();ctx.translate(coast?56+t*480:105+t*590,140+Math.sin(i/4)*47);
      ctx.fillStyle="#f8d9a4";ctx.fillRect(-8,27,16,16);
      ctx.beginPath();ctx.ellipse(0,0,30,35,0,0,Math.PI*2);ctx.fillStyle="#ff7357";ctx.fill();
      ctx.beginPath();ctx.ellipse(0,0,13,35,0,0,Math.PI*2);ctx.fillStyle="#ffdf82";ctx.fill();ctx.restore();
      ctx.fillStyle="white";ctx.font="bold 18px sans-serif";ctx.fillText(coast?"SKY TRAIL   /   04":"SKY TRAIL   /   03",32,42);
      ctx.font="bold 24px monospace";ctx.fillText(String((coast?2500:1250)+25*Math.floor(i)).padStart(5,"0"),660,44);
      const frame=new VideoFrame(canvas,{timestamp:k*100000,duration:100000});
      encoder.encode(frame,{keyFrame:k%20===0});frame.close();
      if(k%40===39)await encoder.flush();
    }
    await encoder.flush();encoder.close();return chunks;
  }
  const frames=await win.webContents.executeJavaScript("("+encode+")("+coast+")");
  assert.equal(frames.length,240);
  const tag = (hex,...values)=>{
    const data=Buffer.concat(values.map(v=>Buffer.isBuffer(v)?v:Buffer.from(v)));
    const size=Buffer.alloc(4);size.writeUInt32BE(data.length+0x10000000);
    return Buffer.concat([Buffer.from(hex,"hex"),size,data]);
  };
  const duration=Buffer.alloc(8);duration.writeDoubleBE(24000);
  const header=tag("1a45dfa3",tag("4282","webm"),tag("4287",[2]),tag("4285",[2]));
  const info=tag("1549a966",tag("2ad7b1",[15,66,64]),tag("4489",duration),tag("4d80","test"),tag("5741","test"));
  // A quiet, synthesized arpeggio changes register at the scene cut. No audio
  // device is opened. This catches an export that accidentally drops the soundtrack.
  async function encodeSound(){
    const packets=[];
    const audio=new AudioEncoder({output:chunk=>{
      const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);packets.push([...data]);
    },error:error=>{throw error;}});
    audio.configure({codec:"opus",numberOfChannels:1,sampleRate:48000,bitrate:48000});
    for(let i=0;i<24;i++){
      const data=Float32Array.from({length:48000},(_,n)=>{
        const t=n%24000/48000,f=[220,330,440,330,262,392,494,392][(i*2+Math.floor(n/24000))%8];
        return .075*Math.sin(2*Math.PI*f*t*(i<15?1:2))*Math.min(1,t*90)*Math.exp(-8*t);
      });
      const block=new AudioData({format:"f32",sampleRate:48000,numberOfChannels:1,numberOfFrames:data.length,timestamp:i*1000000,data});
      audio.encode(block);block.close();
    }
    await audio.flush();audio.close();return packets.slice(0,1200);
  }
  const sound=await win.webContents.executeJavaScript("("+encodeSound+")()");
  const rate=Buffer.alloc(4);rate.writeFloatBE(48000);
  const tracks=tag("1654ae6b",tag("ae",tag("d7",[1]),tag("73c5",[1]),tag("83",[1]),tag("86","V_VP8"),
    tag("e0",tag("b0",[3,0]),tag("ba",[1,176]))),
    tag("ae",tag("d7",[2]),tag("73c5",[2]),tag("83",[2]),tag("86","A_OPUS"),
      tag("63a2","OpusHead",[1,1,0,0,128,187,0,0,0,0,0]),tag("e1",tag("b5",rate),tag("9f",[1]))));
  const blocks=[];
  sound.forEach((packet,index)=>{
    const stamp=index*20;
    if(index%5===0){
      const frame=frames[index/5];
      blocks.push(tag("a3",[129,stamp>>8,stamp&255,frame[0]&1?0:128],frame));
    }
    blocks.push(tag("a3",[130,stamp>>8,stamp&255,128],packet));
  });
  return Buffer.concat([header,tag("18538067",info,tracks,tag("1f43b675",tag("e7",[0]),...blocks))]);
}
module.exports={makeVideo};
