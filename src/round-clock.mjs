export class RoundClockClient{
 constructor({mono=()=>performance.now(),wall=()=>Date.now()}={}){this.mono=mono;this.wall=wall;this.entries=new Map();}
 sync(packet){
  if(!Array.isArray(packet))return;
  for(const row of packet){
   if(typeof row?.id!=='string'||!Number.isFinite(row.openedAt)||!Number.isFinite(row.time))continue;
   const previous=this.entries.get(row.id);
   if(previous?.openedAt===row.openedAt&&row.time<=previous.sample)continue;
   const time=previous?.openedAt===row.openedAt?Math.max(this.now(row.id),row.time):row.time;
   this.entries.set(row.id,{openedAt:row.openedAt,time,sample:row.time,mono:this.mono()});
  }
  while(this.entries.size>64)this.entries.delete(this.entries.keys().next().value);
 }
 now(id){const entry=this.entries.get(id);return entry?entry.time+Math.max(0,this.mono()-entry.mono):this.wall();}
}
const clocks=new RoundClockClient();
export const syncRoundClocks=packet=>clocks.sync(packet);
export const roundNow=id=>clocks.now(id);
