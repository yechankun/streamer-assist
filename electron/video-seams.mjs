// Restore missing AAC packet time only if the decoder collapsed the gap.
// Independent seeks or decoders already following PTS must not shift twice.
export function packetClock(gaps){
  let gap=0,offset=0;
  return (decoded,duration)=>{
    let timestamp=decoded+offset;
    while(gap<gaps.length&&timestamp>gaps[gap].at+duration*.5){
      const {at,resume}=gaps[gap++];
      if(Math.abs(timestamp-at-duration)<duration*.5&&resume-timestamp>duration*.5){
        offset+=resume-timestamp;
        timestamp=resume;
      }
    }
    return timestamp;
  };
}

// One final pass on the source PCM before asking the editor for a story.
// On a noisy stream the token alignment can put the junction INSIDE the
// final vowel. Compare relative speech-band energy instead of looking for
// digital silence. Never lengthen a word across a distinct new attack.
export function alignSpeechTails(lines,pcm,base) {
  if(!lines.length)return lines;
  const frames=Math.floor(pcm.length/160); // 10 ms at 16 kHz
  const energy=new Float64Array(frames+1);
  for(let i=0;i<frames;i++){
    let power=0;
    for(let j=i*160+2;j<(i+1)*160;j++){
      const v=pcm[j]-pcm[j-2];
      power+=v*v;
    }
    energy[i+1]=energy[i]+power/158;
  }
  const level=(i,n)=> (energy[i+n]-energy[i])/n;
  const out=lines.map(line=>[...line]);
  for(let i=0;i<out.length;i++){
    const current=out[i],next=out[i+1],end=current[1];
    const joint=next?.[0]===end;
    const at=Math.round((end-base)/10);
    // A correction can consume a short handle, never the following reply.
    const room=!next?620:joint?Math.min(620,(next[1]-end)*.3):next[0]-end-100;
    const stop=Math.min(at+Math.floor(Math.min(620,room)/10),frames-5);
    if(at<8||stop<at+10||end-current[0]<350)continue;
    const strength=level(at-5,9);
    if(strength<100**2||level(at-4,4)<strength*.25||level(at,4)<strength*.25)continue;
    let best=at,score=.43;
    for(let j=at+5;j<=stop;j++){
      const recent=level(j-4,8)/strength;
      if(recent>5)break;
      const cost=recent+(j-at)*.0015;
      if(cost<score){best=j;score=cost;}
      if(best>at&&j-best>=8)break;
    }
    if(best===at)continue;
    current[1]=base+best*10;
    if(joint)next[0]=current[1];
  }
  // A rejected neighbour can include the consonant immediately before a
  // trusted token. Reserve short handles at this *automatic* boundary only.
  // Preserve the centre of every rejected interval. User removals happen
  // after recognition, so their entire interval stays off limits.
  for(const [i,row] of out.entries()){
    if(row[2])continue;
    const limit=Math.floor((row[1]-row[0])*.3);
    if(out[i-1]?.[2]&&out[i-1][1]===row[0])row[0]+=Math.min(140,limit);
    if(out[i+1]?.[2]&&out[i+1][0]===row[1])row[1]-=Math.min(260,limit);
  }
  return out;
}
