const {test}=require('node:test'),assert=require('node:assert/strict');
const {RouletteRuns}=require('../electron/roulette-runs.cjs'),{spinRoulette}=require('../electron/roulette.cjs');
const items=[{name:'A',weight:1},{name:'B',weight:3}],draw=input=>spinRoulette(input,()=>0,{minDurationMs:4000,maxDurationMs:4000});
test('pending roulette requests are idempotent and reject a second draw without selecting another winner',t=>{
  let draws=0;const runs=new RouletteRuns({draw:input=>{draws++;return draw(input);}});t.after(()=>runs.dispose());
  const reply=runs.prepare('a',{requestId:'request',items});assert.equal(runs.busy('a'),true);assert.equal(runs.prepare('a',{requestId:'request',items}).runId,reply.runId);assert.equal(draws,1);
  assert.throws(()=>runs.prepare('a',{requestId:'other',items}),/멈춘/);assert.equal(draws,1);const snapshot=runs.snapshot('a');snapshot.result.items[0].name='tampered';assert.equal(runs.snapshot('a').result.name,'A');
});
test('cloning a pending draw shares one operation; a later draw in a completed copy is independent',t=>{
  const runs=new RouletteRuns({draw,enabled:()=>false});t.after(()=>runs.dispose());const first=runs.prepare('a',{requestId:'request',items});runs.share('a','b');assert.equal(runs.busy('b'),true);
  runs.start('b',first.runId);assert.equal(runs.snapshot('a').phase,'finished');assert.equal(runs.snapshot('b').id,first.runId);assert.equal(runs.start('a',first.runId).id,first.runId);
  const next=runs.prepare('b',{requestId:'next',items});assert.notEqual(next.runId,first.runId);assert.equal(runs.snapshot('a').id,first.runId);assert.equal(runs.snapshot('b').phase,'ready');
});
test('roulette elapsed time and its shared completion ignore wall-clock corrections',t=>{
  t.mock.timers.enable({apis:['setTimeout']});let monotonic=100,wall=1000,notifications=0;t.mock.method(Date,'now',()=>wall);
  const runs=new RouletteRuns({draw,now:()=>monotonic,notify:()=>notifications++});t.after(()=>runs.dispose());const reply=runs.prepare('a',{requestId:'request',items});runs.start('a',reply.runId);
  monotonic+=1500;wall+=3600000;runs.share('a','moved');assert.equal(runs.snapshot('moved').elapsedMs,1500);assert.equal(runs.start('moved',reply.runId).durationMs,4000);
  wall-=7200000;monotonic+=2499;assert.equal(runs.busy('moved'),true);monotonic++;t.mock.timers.tick(4000);assert.equal(runs.snapshot('a').phase,'finished');assert.equal(runs.snapshot('moved').phase,'finished');assert.equal(notifications,2);
});
test('disabling an active spin keeps its result and never replays it; ready replies use the latest preference',t=>{
  let enabled=true;const runs=new RouletteRuns({draw,enabled:()=>enabled});t.after(()=>runs.dispose());const first=runs.prepare('a',{requestId:'request',items});runs.start('a',first.runId);enabled=false;runs.disable();assert.equal(runs.snapshot('a').phase,'finished');assert.equal(runs.snapshot('a').result.name,'A');assert.equal(runs.snapshot('a').animate,false);enabled=true;runs.start('a',first.runId);assert.equal(runs.snapshot('a').phase,'finished');
  enabled=false;const pending=runs.prepare('a',{requestId:'next',items});runs.disable();assert.equal(runs.snapshot('a').phase,'ready');enabled=true;runs.start('a',pending.runId);assert.equal(runs.snapshot('a').phase,'running');
});
test('failed roulette requests retain the preceding result; removing a copy preserves the other observer',t=>{
  const runs=new RouletteRuns({draw,enabled:()=>false});t.after(()=>runs.dispose());const reply=runs.prepare('a',{requestId:'request',items});runs.start('a',reply.runId);assert.throws(()=>runs.prepare('a',{requestId:'bad',items:[{name:'',weight:1}]}));assert.equal(runs.snapshot('a').id,reply.runId);
  runs.share('a','b');assert.equal(runs.remove('a','stale'),false);assert.equal(runs.remove('a',reply.runId),true);assert.equal(runs.snapshot('b').result.name,'A');assert.equal(runs.snapshot('a'),null);
});
