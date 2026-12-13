const {test}=require('node:test'),assert=require('node:assert/strict');
const {raffleReelLayout}=require('../electron/raffle-reel-layout.mjs');
const {AudienceTools}=require('../electron/audience.cjs');
function fixture(count){const tools=new AudienceTools();tools.startRaffle({title:'Fixture',platforms:['chzzk','youtube'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},1000);for(let i=0;i<count;i++)tools.ingest({platform:i%2?'youtube':'chzzk',userId:String(i),name:'Viewer '+i,text:'Entry',timestamp:1001},1001);let limit;const draw=tools.drawRaffle(false,1010,value=>{limit=value;return Math.floor(value/2);});assert.equal(limit,count);return{tools,draw};}

test('bounded reel windows preserve exact frozen identities and original indices across wraparound and restart',()=>{
 const {tools,draw}=fixture(12020),full=tools.getRaffleReel(draw.id),range=raffleReelLayout(full.length,68,620).range,window=tools.getRaffleReelWindow(draw.id,range);
 assert.equal(window.total,12020);assert.ok(window.rows.length<100);assert.equal(new Set(window.rows.map(row=>row.index)).size,window.rows.length);
 for(const row of window.rows)assert.deepEqual(row.participant,full[full.length-1-row.index]);assert.deepEqual(window.rows[0].participant,draw.winner);
 const saved=JSON.parse(JSON.stringify(tools.persisted())),restored=new AudienceTools(saved);assert.deepEqual(restored.getRaffleReelWindow(draw.id,range),window);
 tools.ingest({platform:draw.winner.platform,userId:draw.winner.userId,name:'Changed after draw',text:'New chat',timestamp:1011},1011);assert.deepEqual(tools.getRaffleReelWindow(draw.id,range),window);
 window.rows[0].participant.name='Mutated caller copy';assert.equal(tools.getRaffleReel(draw.id).at(-1).name,draw.winner.name);
});

test('viewport windows cover every reachable logical face throughout the complete original reel motion',()=>{
 for(const count of [1,2,20,137,12020]){
  const {tools,draw}=fixture(count);
  for(const height of [48,120])for(const viewportHeight of [1,200,600,2000,10000]){
   const layout=raffleReelLayout(count,height,viewportHeight),window=tools.getRaffleReelWindow(draw.id,layout.range),indices=new Set(window.rows.map(row=>row.index));assert.ok(layout.range.limit<=1024);
   for(let frame=0;frame<=200;frame++){
    const angle=layout.start*(1-frame/200)**3,front=-angle/layout.step;
    for(let offset=-layout.reach;offset<=layout.reach;offset++){
     const index=((Math.floor(front)+offset)%count+count)%count;
     assert.ok(indices.has(index),'reachable face '+index+' of '+count+' at '+frame+' in viewport '+viewportHeight);
    }
   }
  }
 }
});

test('a sparse draw stays readable through each quarter-turn, including the opening split',()=>{
 for(const count of [2,3])for(const height of [48,96])for(const viewport of [55,200,600,1080]){
   const {step,start,bend,radius}=raffleReelLayout(count,height,viewport);
   for(let angle=start;angle>=0;angle-=0.5){
     const relative=Math.abs(angle-Math.round(angle/step)*step);
     const tilt=relative*bend*Math.PI/180;
     assert.ok(Math.cos(tilt)>=0.49,'at least one participant faces the camera');
     assert.ok(radius*Math.sin(tilt)<viewport*0.34,'the nearest name clears the faded edge');
   }
 }
});

test('small reels and legacy results retain all actual identities without invented filler rows',()=>{
 for(const count of [1,2,20]){const {tools,draw}=fixture(count),window=tools.getRaffleReelWindow(draw.id,{start:-100,limit:100});assert.equal(window.total,count);assert.equal(window.rows.length,count);assert.equal(new Set(window.rows.map(row=>row.participant.key)).size,count);}
 const {tools,draw}=fixture(137),saved=JSON.parse(JSON.stringify(tools.persisted()));delete saved.raffleReel;
 assert.deepEqual(new AudienceTools(saved).getRaffleReelWindow(draw.id,{start:-40,limit:60}),{total:1,rows:[{index:0,participant:draw.winner}]});
});

test('reel-window requests reject stale draw IDs and invalid or excessive ranges',()=>{
 const {tools,draw}=fixture(2);for(const range of [{start:0,limit:0},{start:0,limit:1025},{start:0,limit:1.5},{start:Infinity,limit:2},{start:Number.MAX_SAFE_INTEGER,limit:2},{}])assert.throws(()=>tools.getRaffleReelWindow(draw.id,range));
 assert.throws(()=>tools.getRaffleReelWindow('stale',{start:0,limit:2}));
});
