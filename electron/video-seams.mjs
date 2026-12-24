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
