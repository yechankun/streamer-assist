const {test}=require('node:test'),assert=require('node:assert/strict');
const {pollAnnouncement}=require('../electron/platforms.cjs');
const {donationAnnouncement}=require('../electron/chat-guide.cjs');
const prefix='!'+'투'.repeat(11),question='질'.repeat(100),options=[1,2,3,4].map(i=>'같'.repeat(49)+i);
const base={question,options,chatPrefix:prefix,mode:'chat',platforms:['youtube'],votePolicy:'latest'};
function complete(text,poll){
 assert.ok(text.length<=200,text.length+' UTF-16 units');assert.ok(text.isWellFormed());
 for(let i=1;i<=poll.options.length;i++){
  const command=poll.mode==='native'&&poll.platforms.length===1?String(i):poll.chatPrefix+i;
  assert.ok(text.includes(command+':'),'command '+i);
  const label=text.split(command+': ')[1]?.split(/ \/ | \| /)[0];
  assert.ok(label?.includes('…')&&label.endsWith(String(i)),'distinctive suffix '+i);
 }
}
test('long YouTube guides retain each complete command, label suffix and actual choice-change rules',()=>{
 for(const mode of ['chat','native'])for(const platforms of [['youtube'],['youtube','chzzk','twitch']]){
  const poll={...base,mode,platforms};const text=pollAnnouncement(poll);complete(text,poll);
  if(mode==='native')assert.match(text,/YouTube 실시간 투표에서 선택 · (?:1인 1표 · )?선택 변경 불가/);
  if(mode==='chat'||platforms.length>1)assert.match(text,/재입력 시 선택 변경/);
 }
 assert.deepEqual(base.options,options);assert.equal(base.question,question);
});
test('compact donation copy preserves full amounts, currency, accumulation and anonymous exclusions',()=>{
 for(const plural of [true,false])for(const currency of ['KRW','USD','JPY','EUR','GBP','CAD','AUD'])for(const minimumMicros of [1,1000000000,999999999999999]){
  const poll={...base,platforms:currency==='KRW'?['chzzk','youtube']:['youtube'],donation:{currency,minimumMicros,plural}};
  const text=donationAnnouncement(poll);assert.ok(text.length<=200);assert.ok(text.isWellFormed());
  for(let i=1;i<=4;i++)assert.ok(text.includes(prefix+i+':'));
  assert.ok(text.includes((minimumMicros/1e6).toLocaleString('ko-KR',{maximumFractionDigits:6})+' '+currency));assert.match(text,/익명 후원 제외/);
  if(plural){assert.match(text,/당 1표/);assert.match(text,/건별 내림/);assert.match(text,/추가 후원은 누적/);}else{assert.match(text,/이상 · 1인 1표/);assert.match(text,/추가 후원 시 1표만 변경/);assert.match(text,/금액 배수 표 유지/);}
 }
});
test('short guides and non-YouTube destinations retain their full descriptions',()=>{
 const short={...base,question:'Q',options:['A','B'],chatPrefix:'!'};
 const text=pollAnnouncement(short);assert.match(text,/Q \| !1: A \/ !2: B/);assert.doesNotMatch(text,/…/);
 const other=pollAnnouncement({...base,platforms:['chzzk','twitch']});assert.ok(other.length>200);assert.ok(other.includes(question));assert.ok(other.includes(options[3]));
 const donation=donationAnnouncement({...short,donation:{currency:'KRW',minimumMicros:1e9,plural:true}});assert.match(donation,/Q \| !1: A \/ !2: B/);assert.doesNotMatch(donation,/…/);
});
test('shortening preserves complete emoji, combining marks and joined graphemes',()=>{
 const atom='👩🏽‍💻',poll={...base,question:(atom+'방송').repeat(7),options:[1,2,3,4].map(i=>atom.repeat(5)+i),chatPrefix:'!'};
 const text=pollAnnouncement(poll);assert.ok(text.length<=200);assert.ok(text.isWellFormed());
 const withoutAtoms=text.replaceAll(atom,'');assert.doesNotMatch(withoutAtoms,/[\p{Emoji_Modifier}\u200d]/u);
 for(let i=1;i<=4;i++)assert.ok(text.includes('!'+i+':'));
});

test('restored donation guides describe the exact movable vote after plural and single-vote history',()=>{
 const {AudienceTools}=require('../electron/audience.cjs');
 for(const mixed of [false,true]){
  let audience=new AudienceTools();const config={question:'Q',options:['A','B'],platforms:['youtube'],chatPrefix:'!',currency:'KRW',minimumMicros:1e9,plural:!mixed,timerSeconds:null};
  audience.startDonation(config,1000);
  const donate=(id,amountMicros,index,now)=>audience.ingest({kind:'donation',platform:'youtube',id,userId:'same-viewer',name:'Fixture viewer',currency:'KRW',amountMicros,text:'!'+index,timestamp:now},now);
  const edit=(plural,now)=>audience.updateDonation({...config,plural,id:audience.donationPoll.id,revision:audience.donationPoll.settingsRevision||0,optionIndices:[0,1]},now);
  donate('first',mixed?1e9:3e9,1,1100);if(mixed){edit(true,1200);donate('second',2e9,1,1300);}edit(false,1400);
  audience=new AudienceTools(JSON.parse(JSON.stringify(audience.persisted())));assert.deepEqual(audience.donationPoll.counts,[3,0]);
  const guide=donationAnnouncement(audience.donationPoll);assert.match(guide,/추가 후원 시 1표만 변경/);assert.match(guide,/금액 배수 표 유지/);
  donate('first',mixed?1e9:3e9,1,1100);assert.deepEqual(audience.donationPoll.counts,[3,0]);
  donate('next',1e9,2,1500);assert.deepEqual(audience.donationPoll.counts,mixed?[2,1]:[3,1]);
 }
});
