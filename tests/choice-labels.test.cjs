const {test}=require('node:test'),assert=require('node:assert/strict');
const {Engine}=require('../electron/engine.cjs');
const {rouletteItems,spinRoulette}=require('../electron/roulette.cjs');
const composed='가',decomposed=composed.normalize('NFD');
const donation=options=>({question:'Q',options,platforms:['chzzk'],chatPrefix:'!',currency:'KRW',minimumMicros:1000000,plural:false});
test('canonically identical Korean labels cannot create separate number poll choices',()=>{
  const engine=new Engine();assert.throws(()=>engine.createPoll('Q',[composed,decomposed],'chat',['chzzk']),/서로/);
});
test('canonically identical Korean labels cannot create separate donation choices',()=>{
  const engine=new Engine();assert.throws(()=>engine.audience.startDonation(donation([composed,decomposed])),/서로/);
});
test('live choice edits reject Korean normalization duplicates without changing the ballot or counts',()=>{
  const engine=new Engine();engine.createPoll('Q',['가','나'],'chat',['chzzk'],'!',null,1000);
  const before=structuredClone(engine.poll);
  assert.throws(()=>engine.updatePoll({id:before.id,revision:0,question:'Q',options:[composed,decomposed],optionIndices:[0,1],platforms:['chzzk'],chatPrefix:'!'},1100),/서로/);
  assert.deepEqual(engine.poll,before);
});
test('roulette rejects canonical Korean duplicates and format-only candidates before selecting a ticket',()=>{
  assert.throws(()=>rouletteItems([{name:composed,weight:1},{name:decomposed,weight:1}]),/서로/);
  for(const name of ['\u200b','\u2060','\ufeff','\u115f\u1160',' \u200b '])
    assert.throws(()=>spinRoulette([{name,weight:1},{name:'Normal',weight:1}],()=>assert.fail('draw must not run')),/항목|이름|표시/);
});
test('accepted labels are canonical while meaningful emoji and intentional inner spaces remain intact',()=>{
  const names=[decomposed,'👩‍💻','노란  우산'];
  assert.deepEqual(rouletteItems(names.map(name=>({name,weight:1}))).map(item=>item.name),['가','👩‍💻','노란  우산']);
  const engine=new Engine();engine.createPoll('Q',[decomposed,'나'],'chat',['chzzk']);assert.deepEqual(engine.poll.options,['가','나']);
  assert.deepEqual(engine.audience.startDonation(donation([decomposed,'나'])).options,['가','나']);
});
