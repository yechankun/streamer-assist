const { test } = require('node:test');
const assert = require('node:assert/strict');
const { viewerCount, viewerPlatform, sampleViewerPoints, orderedViewerPoints, viewerGapStarts, nearestViewerIndex, unavailableViewerText } = require('./load-character.cjs')('viewer-chart.ts');
const point = (at, count, platform = 'chzzk') => ({ timestamp: 1000 + at, at,
  sources: [{ platform, count, available: count !== null, live: true }] });

test('switching to a broadcast without the selected platform uses the actual total', () => {
  const points = [point(0, 11), point(60000, 22), point(120000, 33)];
  const selected = viewerPlatform(points, 'youtube');
  assert.equal(selected, '');
  assert.deepEqual(points.map(row => viewerCount(row, selected)), [11, 22, 33]);
  assert.equal(viewerPlatform([point(0, 4, 'youtube')], 'youtube'), 'youtube');
});

test('long chart sampling preserves extrema and both edges of every unavailable interval', () => {
  const points = Array.from({ length: 1000 }, (_, i) => point(i * 1000, 10));
  points[501] = point(501000, 999);
  points[505] = point(505000, 1);
  points[509] = point(509000, null);
  const sampled = sampleViewerPoints(points);
  for (const index of [0, 501, 505, 508, 509, 510, 999]) assert.ok(sampled.includes(points[index]));
  assert.equal(Math.max(...sampled.map(row => viewerCount(row) ?? 0)), 999);
  assert.ok(sampled.length < points.length);
  assert.ok(sampled.every((row, i) => !i || row.at > sampled[i - 1].at));
  const mixed = points.map(row => ({ ...row, sources: [...row.sources, { platform: 'youtube', count: 2, available: true, live: true }] }));
  assert.equal(viewerCount(mixed[509]), null);
  assert.equal(viewerCount(mixed[509], 'youtube'), 2);
});

test('offline channel observations do not become live zero viewers, while totals and real live zeros remain exact',()=>{
  const offline={...point(0,100),sources:[...point(0,100).sources,{platform:'twitch',count:0,available:true,live:false}]};
  const liveZero={...offline,sources:offline.sources.map(source=>({...source,live:true}))};
  assert.equal(viewerCount(offline),100);assert.equal(viewerCount(offline,'twitch'),null);assert.equal(unavailableViewerText(offline,'twitch'),'방송 아님');assert.equal(viewerCount(liveZero,'twitch'),0);
  assert.equal(viewerPlatform([offline],'twitch'),'');assert.equal(viewerPlatform([offline,liveZero],'twitch'),'twitch');assert.equal(unavailableViewerText(point(0,null),'chzzk'),'조회 불가');
});

test('chronological chart and filtered-summary order retain stable same-time originals without mutating input',()=>{
  const original=[{...point(900000,120),seq:4},{...point(0,20),seq:1},{...point(720000,60),seq:3},{...point(0,25),seq:2}];
  const ordered=orderedViewerPoints(original);assert.deepEqual(ordered.map(row=>row.seq),[1,2,3,4]);assert.deepEqual(original.map(row=>row.seq),[4,1,3,2]);assert.equal(nearestViewerIndex(ordered,ordered[0].timestamp,2),1);assert.equal(nearestViewerIndex(ordered,-1),0);assert.equal(nearestViewerIndex(ordered,Infinity),3);
});

test('inspected original survives 300-to-301 display decimation even if the point leaves the plotted subset',()=>{
  const points=Array.from({length:300},(_,i)=>({...point(i*60000,i===30?42:i===60?79:10),seq:i+1})),chosen=points[31];
  const prior=sampleViewerPoints(points).slice();points.push({...point(300*60000,31),seq:301});const next=sampleViewerPoints(points);
  assert.equal(prior.length,300);assert.ok(next.length<points.length);assert.equal(points[nearestViewerIndex(points,chosen.timestamp,chosen.seq)],chosen);assert.equal(points[nearestViewerIndex(points,chosen.timestamp,chosen.seq)+1],points[32]);
});

test('display sampling retains real time-gap edges without mistaking decimation spacing for missing observations',()=>{
  const points=Array.from({length:1000},(_,i)=>point((i+(i>=501?30:0))*60000,10)),gaps=viewerGapStarts(points),sampled=sampleViewerPoints(points);
  assert.equal(gaps.size,1);assert.ok(gaps.has(points[501]));assert.ok(sampled.includes(points[500]));assert.ok(sampled.includes(points[501]));assert.ok(sampled.some((row,i)=>i&&row.timestamp-sampled[i-1].timestamp>90000&&!gaps.has(row)),'normal display decimation is still a continuous series');
});
