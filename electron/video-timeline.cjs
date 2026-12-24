"use strict";

// The OTIO timeline is an editable assembly of the clean media, not a second
// copy of the flattened preview. Relative references survive moving the ZIP.
function timeline(cuts,audio,fps,music=false){
  const frames=ms=>Math.round(ms*fps/1000);
  const time=value=>({OTIO_SCHEMA:"RationalTime.1",rate:fps,value});
  const range=value=>({OTIO_SCHEMA:"TimeRange.1",start_time:time(0),duration:time(value)});
  const container={source_range:null,metadata:{},effects:[],markers:[],enabled:true};
  function clip(name,url,length,metadata={},available=length){
    const media={OTIO_SCHEMA:"ExternalReference.1",name:"",metadata:{},available_range:range(available),
      available_image_bounds:null,target_url:url};
    return {...container,OTIO_SCHEMA:"Clip.2",name,metadata,source_range:range(length),
      active_media_reference_key:"DEFAULT_MEDIA",media_references:{DEFAULT_MEDIA:media}};
  }
  const video=[];
  for(const [i,c] of cuts.entries()){
    // Outgoing media keeps a tail. The incoming clip starts at its first frame.
    const blend=frames(c.in+c.overlap)-frames(c.in);
    if(blend>0)video.push({OTIO_SCHEMA:"Transition.1",name:c.transition,transition_type:"SMPTE_Dissolve",
      metadata:{streamerAssist:{type:c.transition}},in_offset:time(0),out_offset:time(blend)});
    const length=Math.max(1,frames(c.out)-frames(c.in));
    video.push(clip(c.source+" · "+c.clip.split("/")[1].split(".")[0],c.clip,length,
      {streamerAssist:{...c,sourceInMs:c.start,sourceOutMs:c.end}},length+frames(c.out+(cuts[i+1]?.overlap||0))-frames(c.out)));
  }
  const tracks=[{...container,OTIO_SCHEMA:"Track.1",name:"Cuts",kind:"Video",children:video}];
  // Make picture-only callbacks editable without duplicating the media or
  // bringing back the original clip's speech. The dialogue stays on Audio.
  const replays=[];
  let cursor=0;
  for(const [i,c] of cuts.entries()){
    const r=c.recall;
    if(!r)continue;
    const p=cuts.find((p,j)=>j<i&&p.source===c.source&&p.start<=r.start&&p.end>=r.end);
    if(!p)continue;
    const start=frames(c.in+r.from*c.clipDuration),end=frames(Math.min(c.out,c.in+r.to*c.clipDuration));
    const length=end-start;
    if(length<1||start<cursor)continue;
    const begin=frames((r.start-p.start)*p.clipDuration/(p.end-p.start));
    const extent=frames((r.end-p.start)*p.clipDuration/(p.end-p.start))-begin;
    if(extent<1)continue;
    if(start>cursor)replays.push({...container,OTIO_SCHEMA:"Gap.1",name:"",source_range:range(start-cursor)});
    const item=clip("다시 보기 · "+(i+1),p.clip,length,{streamerAssist:r},frames(p.clipDuration));
    item.source_range.start_time=time(begin);
    if(length!==extent)item.effects=[{OTIO_SCHEMA:"LinearTimeWarp.1",name:"다시 보기",effect_name:"LinearTimeWarp",
      time_scalar:extent/length,metadata:{},enabled:true}];
    replays.push(item);cursor=end;
  }
  if(replays.length)tracks.push({...container,OTIO_SCHEMA:"Track.1",name:"Replays",kind:"Video",children:replays});
  const sound=(name,url)=>tracks.push({...container,OTIO_SCHEMA:"Track.1",name,kind:"Audio",
    children:[clip(name,url,Math.max(1,frames(cuts.at(-1).out)))]});
  if(audio)sound("Audio","audio.wav");
  if(music)sound("Music","music.wav");
  if(cuts.some(c=>c.sounds?.length))sound("Effects","effects.wav");
  return Buffer.from(JSON.stringify({OTIO_SCHEMA:"Timeline.1",name:"Streamer Assist",global_start_time:null,
    metadata:{},tracks:{...container,OTIO_SCHEMA:"Stack.1",name:"tracks",children:tracks}},null,2));
}
module.exports={timeline};
