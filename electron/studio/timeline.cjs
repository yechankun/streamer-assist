"use strict";

// What an editing program needs to go on from a finished film: which stretch of
// the recording is on screen when, the captions, and a project that opens with
// everything already in place. Only numbers and text; no files are touched here.
const pad=(n,size=2)=>String(n).padStart(size,"0");
const clock=(seconds,mark=",")=>{
  const ms=Math.max(0,Math.round(seconds*1000));
  return pad(Math.floor(ms/3600000))+":"+pad(Math.floor(ms/60000)%60)+":"+pad(Math.floor(ms/1000)%60)+mark+pad(ms%1000,3);
};

// `shots` holds, for every frame, the moments of the recording drawn in it.
// Moments that keep moving at one pace are one shot; a jump begins another. A
// picture may be held for a few frames before it moves on, as in stop motion.
function runs(shots,fps){
  const done=[],usual=1/fps;
  let open=[],count=0;
  shots.forEach((times,frame)=>{
    const left=new Set(times),next=[],pairs=[];
    for(const run of open)for(const t of left){
      const step=t-run.times.at(-1),off=Math.abs(step-(run.step??usual)),pace=step/run.held/usual;
      // Turning round to play backwards is a cut to an editor.
      if(run.pace*step<0&&Math.abs(step)>usual/4)continue;
      if(!step||(run.step===undefined?Math.abs(step)<=1:off<=Math.max(2.5*usual,Math.abs(run.step)*.5))||
        run.held*usual<=.25&&(run.pace===undefined?Math.abs(pace)<=4:Math.abs(pace-run.pace)<=Math.max(.5,Math.abs(run.pace)*.5)))pairs.push({run,t,step,off,pace});
    }
    for(const {run,t,step,pace} of pairs.sort((a,b)=>a.off-b.off)){
      if(run.next||!left.delete(t))continue;
      run.next=true;run.step=step;run.times.push(t);next.push(run);
      if(step){run.pace=pace;run.moved=run.times.length-1;run.longest=Math.max(run.longest,run.held);run.held=1;}else run.held++;
    }
    for(const run of open)if(!run.next)done.push(run);
    for(const run of next)run.next=false;
    open=[...next,...[...left].map(t=>({from:frame,times:[t],order:count++,held:1,longest:1,moved:0}))];
  });
  done.push(...open);
  const rows=done.map(({from,times,order,moved,longest})=>{
    const to=from+times.length,speed=moved?(times.at(-1)-times[0])/moved*fps:times.length>1?0:1;
    const steady=times.every((t,i)=>Math.abs(times[0]+speed*i/fps-t)<=.08+(longest-1)*usual*Math.abs(speed));
    return {from,to,times,order,start:times[0],end:times.at(-1)+Math.max(0,speed)/fps,low:Math.min(...times),high:Math.max(...times)+1/fps,speed:Math.abs(speed-1)<.03?1:Math.abs(speed)<.02?0:+speed.toFixed(3),steady};
  }).sort((a,b)=>a.from-b.from||b.to-a.to||a.order-b.order);
  // Two neighbouring frames blended for slow motion are one shot, not two.
  const near=(a,b,frame)=>Math.abs(a.times[frame-a.from]-b.times[frame-b.from])<=.1;
  return rows.filter((b,i)=>!rows.some((a,k)=>k!==i&&a.from<=b.from&&a.to>=b.to&&(a.to-a.from>b.to-b.from||k<i)&&near(a,b,b.from)&&near(a,b,b.to-1)))
    .map(({times,order,...row})=>row);
}
// Files to cut from the recording: every stretch used, with room to trim, once.
function stretches(spans,duration,{handle,longest}){
  const out=[];
  for(const [from,to] of spans.filter(([a,b])=>b-a<=longest).map(([a,b])=>[Math.max(0,a-handle),Math.min(duration,b+handle)]).sort((a,b)=>a[0]-b[0])){
    const last=out.at(-1);
    if(last&&from<=last[1]+1&&Math.max(to,last[1])-last[0]<=longest)last[1]=Math.max(last[1],to);
    else out.push([from,to]);
  }
  return out;
}
const srt=(cues,fps)=>cues.filter(c=>c.texts.length).map((c,i)=>(i+1)+"\r\n"+clock(c.from/fps)+" --> "+clock(c.to/fps)+"\r\n"+c.texts.join("\r\n")+"\r\n").join("\r\n");
const cell=value=>{
  const text=String(value??"");
  // A caption beginning with = must not become a formula in a spreadsheet.
  return '"'+(/^[=+\-@\t]/.test(text)&&!/^-?[\d.]+$/.test(text)?"'":"")+text.replace(/"/g,'""')+'"';
};
const csv=rows=>"\ufeff"+rows.map(row=>row.map(cell).join(",")).join("\r\n")+"\r\n";

// Final Cut Pro 7 XML, which Premiere Pro and DaVinci Resolve both import.
const escape=text=>String(text).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"");
const el=(name,...inner)=>{
  const given=inner[0]&&typeof inner[0]==="object"&&!Array.isArray(inner[0])?inner.shift():{};
  const [tag]=[name+Object.entries(given).map(([k,v])=>" "+k+'="'+escape(v)+'"').join("")],body=inner.flat(9).filter(v=>v!==undefined&&v!==false).join("");
  return body?"<"+tag+">"+body+"</"+name+">":"<"+tag+"/>";
};
const flag=value=>value?"TRUE":"FALSE";
const rateOf=fps=>{const timebase=Math.max(1,Math.round(fps)),ntsc=Math.abs(fps-timebase*1000/1001)<.004&&Math.abs(fps-timebase)>.004;return {timebase,ntsc,real:ntsc?timebase*1000/1001:timebase};};
const rate=({timebase,ntsc})=>el("rate",el("timebase",timebase),el("ntsc",flag(ntsc)));
const address=file=>{
  const parts=file.replace(/\\/g,"/").split("/"),host=file.startsWith("\\\\")?parts.splice(0,3)[2]:"localhost";
  return "file://"+host+"/"+parts.filter(Boolean).map(p=>encodeURIComponent(p).replace(/%3A/g,"%3a")).join("/");
};

// `video` and `audio` are lists of tracks from the bottom up; a track is a list
// of clips {media,start,end,in,name,off}, with start and end in frames of the film
// and `in` in seconds of the media file {path,name,duration,fps,width,height,sound}.
function project({name,fps,width,height,frames,video,audio}){
  const own=rateOf(fps),ids=new Map();
  let count=0;
  const file=media=>{
    if(ids.has(media))return el("file",{id:ids.get(media)});
    const id="file-"+(ids.size+1),speed=rateOf(media.fps||fps);
    ids.set(media,id);
    return el("file",{id},el("name",escape(media.name)),el("pathurl",escape(address(media.path))),rate(speed),el("duration",Math.round(media.duration*speed.real)),
      el("timecode",rate(speed),el("string","00:00:00:00"),el("frame",0),el("displayformat","NDF")),
      el("media",
        media.width&&el("video",el("samplecharacteristics",rate(speed),el("width",media.width),el("height",media.height),el("anamorphic","FALSE"),el("pixelaspectratio","square"),el("fielddominance","none"))),
        media.sound&&el("audio",el("samplecharacteristics",el("depth",media.depth||16),el("samplerate",48000)),el("channelcount",2))));
  };
  const clip=(row,extra={},...inner)=>{
    const speed=rateOf(row.media.fps||fps),from=Math.round((row.in||0)*speed.real),long=Math.round((row.end-row.start)/own.real*speed.real);
    return el("clipitem",{id:"clipitem-"+(++count),...extra},el("name",escape(row.name||row.media.name)),el("enabled",flag(!row.off)),
      el("duration",Math.round(row.media.duration*speed.real)),rate(speed),el("start",row.start),el("end",row.end),el("in",from),el("out",from+long),
      el("alphatype",row.media.clear?"straight":"none"),file(row.media),...inner);
  };
  const pictures=video.map(track=>el("track",track.map(row=>clip(row)),el("enabled","TRUE"),el("locked","FALSE")));
  // Stereo is two tracks side by side that the program folds back into one.
  const sounds=audio.flatMap(track=>[0,1].map(side=>el("track",{currentExplodedTrackIndex:side,totalExplodedTrackCount:2,premiereTrackType:"Stereo"},
    track.map(row=>clip(row,{premiereChannelType:"stereo"},el("sourcetrack",el("mediatype","audio"),el("trackindex",side+1)))),
    el("enabled","TRUE"),el("locked","FALSE"),el("outputchannelindex",side+1))));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'+el("xmeml",{version:"4"},el("sequence",{id:"sequence-1",explodedTracks:"true"},
    el("duration",frames),rate(own),el("name",escape(name)),
    el("media",
      el("video",el("format",el("samplecharacteristics",rate(own),el("width",width),el("height",height),el("anamorphic","FALSE"),el("pixelaspectratio","square"),el("fielddominance","none"),el("colordepth",24))),pictures),
      el("audio",el("numOutputChannels",2),el("format",el("samplecharacteristics",el("depth",16),el("samplerate",48000))),
        el("outputs",[1,2].map(n=>el("group",el("index",n),el("numchannels",1),el("downmix",0),el("channel",el("index",n))))),sounds)),
    el("timecode",rate(own),el("string","00:00:00:00"),el("frame",0),el("displayformat","NDF"))))+"\n";
}
module.exports={runs,stretches,srt,csv,project,clock};
