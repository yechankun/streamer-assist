// Each participation round keeps its own wall-time domain, advanced only by a
// monotonic clock. New rounds start in the current wall-time domain.
class RoundClocks{
 constructor(saved,{wall=()=>Date.now(),mono=()=>performance.now()}={}){
  this.wall=wall;this.mono=mono;this.entries=new Map();const now=wall(),at=mono();
  this.referenceMono=at;this.reference=Number.isFinite(saved?.reference)&&Number.isFinite(saved?.wall)?saved.reference+Math.max(0,now-saved.wall):now;
  if(Number.isFinite(saved?.wall)&&Array.isArray(saved.entries))for(const row of saved.entries.slice(0,16))if(typeof row?.id==='string'&&Number.isFinite(row.openedAt)&&Number.isFinite(row.time))this.entries.set(row.id,{openedAt:row.openedAt,time:row.time+Math.max(0,now-saved.wall),mono:at});
 }
 register(round){
  if(!round?.id||!Number.isFinite(round.openedAt))return null;
  let entry=this.entries.get(round.id);
  if(!entry||entry.openedAt!==round.openedAt){entry={openedAt:round.openedAt,time:this.wall(),mono:this.mono()};this.entries.set(round.id,entry);}
  return entry;
 }
 now(round){const entry=this.register(round);return entry?entry.time+Math.max(0,this.mono()-entry.mono):this.wall();}
 at(round,wallAt,stamps){
  if(!round?.id)return wallAt;
  if(stamps)return Number.isFinite(stamps[round.id])?stamps[round.id]:-Infinity;
  const adjustment=this.now(round)-this.wall();
  // Date.now receipt stamps have integer-millisecond precision. A fractional
  // sampling difference must not move an opening receipt before the round or
  // a deadline receipt back inside it. Real wall-clock corrections still map.
  return wallAt+(Math.abs(adjustment)<1?0:adjustment);
 }
 stamp(rounds,wallAt=this.wall()){
  const result={$source:this.sourceAt(wallAt)};for(const round of rounds)if(round?.id)result[round.id]=this.at(round,wallAt);return result;
 }
 sourceAt(wallAt=this.wall()){return this.reference+Math.max(0,this.mono()-this.referenceMono)+(wallAt-this.wall());}
 sourceTime(timestamp,wallAt,roundAt,round){
  if(!Number.isFinite(timestamp)||!Number.isFinite(roundAt))return timestamp;
  const entry=this.register(round);
  if(entry){const measured=entry.time-(this.reference+entry.mono-this.referenceMono);
   // Provider timestamps and Date.now use integer milliseconds. A fractional
   // sampling difference alone is not a wall-clock correction at admission.
   const delta=Math.abs(measured)<1?0:measured;
   if(Math.abs(timestamp-(roundAt-delta))<=120000)return timestamp+delta;}
  // Also handle a machine that started with the wrong UTC clock and then
  // corrected it. Only admission is translated; original timestamps stay intact.
  return Math.abs(wallAt-timestamp)<=120000?timestamp-(wallAt-roundAt):timestamp;
 }
 wallDeadline(round,time){return Number.isFinite(time)?this.wall()+time-this.now(round):null;}
 packet(rounds){
  const ids=new Set(rounds.filter(Boolean).map(round=>round.id));for(const id of this.entries.keys())if(!ids.has(id))this.entries.delete(id);
  return rounds.filter(Boolean).map(round=>({id:round.id,openedAt:round.openedAt,time:this.now(round)}));
 }
 checkpoint(rounds){return{wall:this.wall(),reference:this.sourceAt(),entries:rounds.filter(Boolean).map(round=>({id:round.id,openedAt:round.openedAt,time:this.now(round)}))};}
}
function retainRoundClocks(state){
 if(!state.roundClocks?.entries)return state;
 const ids=new Set([state.poll,state.audience?.raffle,state.audience?.donationPoll,state.current].filter(Boolean).map(round=>round.id));
 return{...state,roundClocks:{...state.roundClocks,entries:state.roundClocks.entries.filter(row=>ids.has(row?.id))}};
}
module.exports={RoundClocks,retainRoundClocks};
