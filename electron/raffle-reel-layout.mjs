export function raffleReelLayout(total, height, viewportHeight) {
  const step=360/total,travel=Math.min(total*6,36),start=(travel+0.5)*step;
  const logicalRadius=total>2?height/(2*Math.tan(Math.PI/total)):height/2;
  const radius=Math.max(height*1.05,viewportHeight*0.58),bend=Math.max(1,logicalRadius*1.12/radius);
  const reach=Math.min(total,Math.ceil(90/(step*bend))+1);
  // Front moves from -(travel + .5) to zero. Include the entire reachable
  // arc, using original ring indices; no sampled or invented filler names.
  const limit=Math.min(total,travel+2*reach+2);
  return{step,start,radius,bend,reach,range:{start:limit===total?0:-travel-1-reach,limit}};
}
