const {test}=require('node:test'),assert=require('node:assert/strict');
const {RoundClocks,retainRoundClocks}=require('../electron/round-clocks.cjs');
const {RoundClockClient}=require('../src/round-clock.mjs');
function fixture(){let wall=1000000,mono=0;return{clock:new RoundClocks(null,{wall:()=>wall,mono:()=>mono}),client:new RoundClockClient({wall:()=>wall,mono:()=>mono}),wall:()=>wall,mono:()=>mono,advance(ms){wall+=ms;mono+=ms;},shift(ms){wall+=ms;}};}

test('recording markers, duration and renderer packets follow physical time through wall corrections',t=>{
 const {Engine}=require('../electron/engine.cjs');for(const shift of [-30000,30000])for(const offset of [0,60]){
  const f=fixture();t.mock.method(Date,'now',f.wall);const e=new Engine({}, {roundClocks:f.clock}),session=e.start('clock',offset);f.advance(100);const first=e.mark('first');f.shift(shift);f.advance(100);const second=e.mark('second');
  assert.equal(second.at-first.at,100);const packets=f.clock.packet(e.clockTools());f.client.sync(packets);assert.equal(f.client.now(session.id),1000200);const planned=e.prepareStop();e.stop();assert.deepEqual(e.persisted(),planned);assert.equal(session.endedAt-session.startedAt,offset*1000+200);
 }
});

test('queued originals keep raw wall stamps and the recording receipt sampled before a correction',t=>{
 const {Engine}=require('../electron/engine.cjs'),f=fixture();t.mock.method(Date,'now',f.wall);const events=[],e=new Engine({}, {roundClocks:f.clock,journal:{appendBatch(_,rows){events.push(...rows);},state(){return{analysis:{participants:new Map()}};}}});e.start('queued');f.advance(100);const received=f.wall(),stamps=e.roundStamp(received);f.shift(-30000);f.advance(100);e.ingest({id:'queued',platform:'chzzk',userId:'one',text:'original',timestamp:received},received,{roundTimes:stamps});
 const event=events.find(row=>row.type==='chat');assert.equal(event.timestamp,1000100);assert.equal(event.receivedAt,1000100);assert.equal(event.recordingReceivedAt,1000100);
});

test('recording clocks survive checkpoints, selective cleanup and restoration after a correction',t=>{
 const {Engine}=require('../electron/engine.cjs'),f=fixture();t.mock.method(Date,'now',f.wall);const e=new Engine({}, {roundClocks:f.clock}),session=e.start('restore',60);f.advance(2000);f.shift(-30000);e.mark('before restart');const saved=structuredClone(e.checkpoint()),cleaned=retainRoundClocks(saved);assert.equal(cleaned.roundClocks.entries.length,1);assert.equal(cleaned.roundClocks.entries[0].id,session.id);f.advance(500);
 const restored=new Engine(cleaned,{roundClocks:new RoundClocks(cleaned.roundClocks,{wall:f.wall,mono:f.mono})});assert.equal(restored.recordingNow(),1002500);assert.equal(restored.mark('after restart').at,62500);assert.equal(restored.stop().endedAt,1002500);
});

test('recording auto-highlights use source positions and retain the arrival cooldown across restart',t=>{
 const {Engine}=require('../electron/engine.cjs'),f=fixture();t.mock.method(Date,'now',f.wall);const e=new Engine({}, {roundClocks:f.clock}),session=e.start('delayed',120);const burst=engine=>{for(let i=0;i<15;i++)engine.ingest({platform:'chzzk',id:'message-'+f.mono()+'-'+i,userId:'v'+i%5,text:'ㅋㅋ',timestamp:f.wall()-30000});};burst(e);assert.equal(session.markers[0].at,90000);assert.equal(session.markers[0].detectedAt,1000000);const saved=structuredClone(e.checkpoint()),restored=new Engine(saved,{roundClocks:new RoundClocks(saved.roundClocks,{wall:f.wall,mono:f.mono})});f.advance(45000);burst(restored);assert.equal(restored.current.markers.length,1);f.shift(-30000);f.advance(1);restored.ingest({platform:'chzzk',id:'after-boundary',userId:'v0',text:'ㅋㅋ',timestamp:1045001});assert.equal(restored.current.markers.length,2);assert.equal(restored.current.markers[1].detectedAt,1045001);
});

for(const kind of ['poll','raffle','donation'])test(kind+' receipt quantization preserves opening and closing milliseconds',()=>{
 const {Engine}=require('../electron/engine.cjs');let wall=1000000,mono=0;const clock=new RoundClocks(null,{wall:()=>wall,mono:()=>mono}),engine=new Engine({}, {roundClocks:clock});
 const config={title:'boundary',question:'boundary',options:['A','B'],platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:false,entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:1};
 const round=kind==='poll'?engine.createPoll(config.question,config.options,'chat',config.platforms,'!',1,wall):kind==='raffle'?engine.audience.startRaffle(config,wall):engine.audience.startDonation(config,wall);
 const opened=round.openedAt,read=()=>kind==='raffle'?engine.audience.getRaffleParticipants({id:round.id}).total:round.counts[0];let sequence=0;
 const ingest=(received,sent)=>{wall=received+1;mono=received-opened+0.1;engine.ingest({platform:'chzzk',id:'boundary-'+(++sequence),userId:'person-'+sequence,name:'Person '+sequence,text:'!1',timestamp:sent,...(kind==='donation'?{kind:'donation',currency:'KRW',amountMicros:1000000}:{})},received);};
 ingest(opened,opened-1);assert.equal(read(),0,'a pre-opening original stays excluded');ingest(opened,opened);console.log('Receipt boundary '+kind+': '+JSON.stringify({opened,receipt:clock.at(round,opened),source:clock.sourceTime(opened,opened,clock.at(round,opened),round),count:read()}));assert.equal(read(),1,'the opening millisecond must count');ingest(opened+999,opened+999);assert.equal(read(),2,'a pre-deadline receipt counts');ingest(opened+1000,opened+999);assert.equal(read(),2,'an earlier original received at the deadline stays excluded');
});

test('submillisecond clock quantization cannot exclude a vote sent at the round opening millisecond',()=>{
 const {Engine}=require('../electron/engine.cjs');
 for(const fraction of [-0.9,-0.1,0.1,0.9]){
  let wall=1000000,mono=0;const clock=new RoundClocks(null,{wall:()=>wall,mono:()=>mono}),engine=new Engine({}, {roundClocks:clock});
  wall=1000100;mono=100+fraction;const poll=engine.createPoll('boundary',['A','B'],'chat',['chzzk'],'!',null,wall);
  engine.ingest({id:'before',platform:'chzzk',userId:'before',text:'!1',timestamp:wall-1},wall);assert.equal(poll.counts[0],0,'a message sent before opening stays excluded');
  engine.ingest({id:'opening',platform:'chzzk',userId:'opening',text:'!1',timestamp:wall},wall);console.log('Opening clock baseline: '+JSON.stringify({fraction,openedAt:poll.openedAt,mapped:clock.sourceTime(wall,wall,clock.now(poll),poll),votes:poll.counts[0]}));assert.equal(poll.counts[0],1);
 }
});
test('round deadlines and receipt stamps survive wall-clock corrections in both directions',()=>{
 for(const shift of [3600000,-3600000]){const f=fixture(),round={id:'raffle',openedAt:f.wall()};f.clock.register(round);f.advance(2000);f.shift(shift);assert.equal(f.clock.now(round),1002000);assert.equal(f.clock.stamp([round])[round.id],1002000);assert.equal(f.clock.wallDeadline(round,1008000)-f.wall(),6000);f.advance(6000);assert.equal(f.clock.now(round),1008000);}
});
test('new rounds start in the corrected domain while existing rounds keep their domain',()=>{
 const f=fixture(),first={id:'first',openedAt:f.wall()};f.clock.register(first);f.advance(1000);f.shift(-3600000);const next={id:'next',openedAt:f.wall()};f.clock.register(next);f.advance(1000);assert.equal(f.clock.now(first),1002000);assert.equal(f.clock.now(next),f.wall());const stamps=f.clock.stamp([first,next]);assert.equal(stamps.first-stamps.next,3600000);
});
test('queued receipt retains its admission time and cannot enter a round created later',()=>{
 const f=fixture(),first={id:'old',openedAt:f.wall()};const stamps=f.clock.stamp([first]);f.advance(1000);f.shift(3600000);assert.equal(f.clock.at(first,1000000,stamps),1000000);assert.equal(f.clock.at({id:'new',openedAt:f.wall()},f.wall(),stamps),-Infinity);
});
test('checkpoint preserves corrected clocks over restart and does not prune live entries',()=>{
 const f=fixture(),first={id:'old',openedAt:f.wall()};f.clock.register(first);f.advance(2000);f.shift(3600000);const saved=f.clock.checkpoint([first]);f.clock.checkpoint([]);assert.ok(f.clock.entries.has('old'));f.advance(500);const restored=new RoundClocks(saved,{wall:f.wall,mono:f.mono});assert.equal(restored.now(first),1002500);assert.equal(restored.wallDeadline(first,1008000)-f.wall(),5500);
});
test('renderer clocks keep advancing while host and renderer wall clocks change',()=>{
 const f=fixture(),round={id:'old',openedAt:f.wall()};f.client.sync(f.clock.packet([round]));f.advance(1000);f.shift(-3600000);assert.equal(f.client.now('old'),1001000);f.client.sync([{id:'old',openedAt:round.openedAt,time:1000500}]);assert.equal(f.client.now('old'),1001000);f.advance(1000);f.client.sync([{id:'old',openedAt:round.openedAt,time:999999}]);assert.equal(f.client.now('old'),1002000);const late=new RoundClockClient({wall:f.wall,mono:f.mono});late.sync(f.clock.packet([round]));assert.equal(late.now('old'),1002000);
});
test('cleanup retains only clocks belonging to retained rounds without mutating its input',()=>{
 const saved={poll:{id:'keep'},roundClocks:{wall:123,entries:[{id:'keep'},{id:'removed'},null]}};assert.deepEqual(retainRoundClocks(saved).roundClocks.entries,[{id:'keep'}]);assert.equal(saved.roundClocks.entries.length,3);
});
test('corrected clocks preserve the latest unrecorded winner opening through restart',()=>{
 const {Engine}=require('../electron/engine.cjs');
 for(const shift of [3600000,-3600000]){
  const f=fixture(),engine=new Engine({}, {roundClocks:f.clock});engine.audience.startRaffle({title:'opening',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false},f.wall());
  f.advance(100);engine.ingest({platform:'chzzk',userId:'viewer',text:'before',timestamp:1000100},f.wall());f.shift(shift);f.advance(100);engine.ingest({platform:'chzzk',userId:'viewer',text:'after',timestamp:1000200},f.wall());
  assert.equal(engine.audience.lastChats.get('chzzk:viewer').text,'after');const draw=engine.audience.drawRaffle(false,engine.roundNow(engine.audience.raffle),()=>0);assert.equal(engine.audience.winnerChat.lastMessage.text,'after');const saved=engine.checkpoint(),restored=new Engine(saved,{roundClocks:new RoundClocks(saved.roundClocks,{wall:f.wall,mono:f.mono})});assert.equal(restored.audience.winnerChat?.drawId,draw.id);assert.equal(restored.audience.winnerChat?.lastMessage?.text,'after');
 }
});
test('a fresh round after a clock correction admits original provider timestamps',()=>{
 const {Engine}=require('../electron/engine.cjs');for(const shift of [3600000,-3600000]){
  const f=fixture(),engine=new Engine({}, {roundClocks:f.clock}),config={title:'after correction',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false};f.advance(1000);f.shift(shift);engine.audience.startRaffle(config,f.wall());f.advance(100);engine.ingest({platform:'chzzk',userId:'viewer',text:'fresh',timestamp:1001100},f.wall());assert.equal(engine.audience.candidates.size,1);assert.equal(engine.audience.lastChats.get('chzzk:viewer').timestamp,1001100);
 }
});
test('provider admission also handles an initially incorrect clock corrected after recruitment starts',()=>{
 for(const initialError of [3600000,-3600000]){
  let wall=1000000+initialError,mono=0;const clock=new RoundClocks(null,{wall:()=>wall,mono:()=>mono}),round={id:'initial-error',openedAt:wall};clock.register(round);mono=1000;wall=1001000;assert.equal(clock.sourceTime(1001000,wall,clock.now(round),round),1001000+initialError);
 }
});
test('manual deadline edits and native YouTube updates use the existing round domain',()=>{
 const {Engine}=require('../electron/engine.cjs');for(const shift of [3600000,-3600000]){
  const f=fixture(),e=new Engine({}, {roundClocks:f.clock}),p=e.createPoll('native',['A','B'],'native',['youtube'],'!',8,f.wall());p.youtubeId='native-id';f.advance(1000);f.shift(shift);e.updateYoutubePoll({id:'native-id',snippet:{pollDetails:{metadata:{options:[{tally:'3'},{tally:'1'}]}}}},f.wall());assert.deepEqual(e.poll.youtubeCounts,[3,1]);e.updateYoutubePoll({id:'native-id',snippet:{pollDetails:{status:'closed',metadata:{options:[{tally:'4'},{tally:'2'}]}}}},f.wall());assert.equal(e.poll.closedAt,1001000);assert.equal(e.poll.youtubeTallyFinal,true);
  e.audience.startRaffle({title:'edit',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:8},f.wall());f.advance(1000);const before=e.roundNow(e.audience.raffle);e.audience.configureRaffle({id:e.audience.raffle.id,changes:{timerSeconds:2}});assert.equal(e.audience.raffle.endsAt,before+2000);f.advance(2000);e.audience.expire();assert.equal(e.audience.raffle.active,false);const closed=e.audience.raffle.closedAt;f.advance(1000);e.audience.resumeRaffle(e.audience.raffle.id);assert.equal(e.audience.raffle.endsAt,closed+3000);
 }
});
