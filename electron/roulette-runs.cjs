const {randomUUID}=require('node:crypto');
const {spinRoulette}=require('./roulette.cjs');

// One draw can be observed by multiple tool instances. Its result and clock
// belong to the main process, never to the renderer awaiting an IPC reply.
class RouletteRuns {
  constructor({notify=()=>{},enabled=()=>true,now=()=>performance.now(),draw=spinRoulette}={}) {
    Object.assign(this,{notify,enabled,now,draw});this.runs=new Map();
  }
  busy(id) { const run=this.runs.get(id);return !!run&&(run.phase==='ready'||run.phase==='running'&&this.now()-run.startedMono<run.durationMs); }
  prepare(id,{requestId,items,rotation=0,title=''}) {
    if(typeof requestId!=='string'||!requestId.length||requestId.length>80||!Number.isFinite(rotation)||rotation<0||rotation>1e12||typeof title!=='string'||title.length>100)throw Error('룰렛 요청을 확인하세요.');
    const previous=this.runs.get(id);
    if(previous?.requestId===requestId)return {...structuredClone(previous.result),runId:previous.id,requestId};
    if(this.busy(id))throw Error('룰렛이 멈춘 뒤 다시 시도하세요.');
    const result=this.draw(items),prefix=result.items.slice(0,result.index).reduce((sum,item)=>sum+item.weight,0);
    const stop=(360-(prefix+result.items[result.index].weight/2)/result.totalWeight*360)%360;
    const run={id:randomUUID(),requestId,title,result,phase:'ready',rotationFrom:rotation,
      rotationTo:Math.ceil(rotation/360)*360+Math.max(3,Math.round(result.durationMs/1000))*360+stop,
      startedMono:0,startedAt:0,durationMs:result.durationMs,animate:false,timer:null};
    this.remove(id);this.runs.set(id,run);
    return {...structuredClone(result),runId:run.id,requestId};
  }
  start(id,runId) {
    const run=this.runs.get(id);if(!run||run.id!==runId)throw Error('현재 룰렛 결과를 확인하세요.');
    if(run.phase==='ready'){
      run.animate=this.enabled()!==false;run.durationMs=run.animate?run.result.durationMs:0;
      run.startedMono=this.now();run.startedAt=Date.now();run.phase=run.durationMs?'running':'finished';
      if(run.durationMs){run.timer=setTimeout(()=>{if(run.phase!=='running')return;run.phase='finished';run.timer=null;this.notify();},run.durationMs);run.timer.unref?.();}
      this.notify();
    }
    return this.snapshot(id);
  }
  disable() {
    let changed=false;for(const run of new Set(this.runs.values()))if(run.phase==='running'){
      clearTimeout(run.timer);run.timer=null;run.phase='finished';run.animate=false;changed=true;
    }
    // A ready draw has not started yet: its receiving renderer will acknowledge
    // it using the latest saved preference, including a later change back on.
    if(changed)this.notify();
  }
  share(source,target) { const run=this.runs.get(source);if(run)this.runs.set(target,run); }
  remove(id,expected) {
    const run=this.runs.get(id);if(!run||expected&&run.id!==expected)return false;
    this.runs.delete(id);if(![...this.runs.values()].includes(run))clearTimeout(run.timer);return true;
  }
  snapshot(id) {
    const run=this.runs.get(id);if(!run)return null;
    const elapsedMs=run.phase==='ready'?0:Math.min(run.durationMs,Math.max(0,this.now()-run.startedMono));
    return {id:run.id,requestId:run.requestId,title:run.title,result:structuredClone(run.result),
      phase:run.phase==='running'&&elapsedMs>=run.durationMs?'finished':run.phase,
      rotationFrom:run.rotationFrom,rotationTo:run.rotationTo,startedAt:run.startedAt,
      durationMs:run.durationMs,elapsedMs,animate:run.animate};
  }
  dispose() { for(const run of new Set(this.runs.values()))clearTimeout(run.timer);this.runs.clear(); }
}
module.exports={RouletteRuns};
