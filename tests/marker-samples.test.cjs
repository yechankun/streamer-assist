const {test}=require('node:test'),assert=require('node:assert/strict');
const {ChatWindow}=require('../electron/chat-window.cjs');
const {MarkerSamples,migrateMarkerSamples}=require('../electron/marker-samples.cjs');
const cases=[
  ['a'.repeat(299)+'😀tail','a'.repeat(299)],
  ['b'.repeat(298)+'😀tail','b'.repeat(298)+'😀'],
  ['c'.repeat(298)+'👩‍💻tail','c'.repeat(298)],
  ['d'.repeat(299)+'e\u0301tail','d'.repeat(299)],
  ['e'.repeat(298)+'🇰🇷tail','e'.repeat(298)],
  ['f'.repeat(299)+'1️⃣tail','f'.repeat(299)],
  ['g'.repeat(299)+'가tail','g'.repeat(299)],
  ['h'.repeat(299)+'👍🏽tail','h'.repeat(299)],
  ['short 😀👩‍💻 e\u0301','short 😀👩‍💻 e\u0301'],
  ['i'.repeat(301),'i'.repeat(300)],
];

test('live highlight examples preserve whole emoji and combining graphemes within the existing 300-unit budget',()=>{
  for(const [original,expected]of cases){const window=new ChatWindow();window.push('viewer',original,1000,'chzzk','event');assert.deepEqual(window.sampleTexts(1000),[expected]);assert.ok(window.sampleTexts(1000)[0].isWellFormed());}
});

test('archived marker IDs and both legacy excerpt fingerprints resolve to intact examples without changing originals',()=>{
  for(const [original,expected]of cases){
    const event={id:'event',type:'chat',text:original,timestamp:1500,receivedAt:1500};
    const session={startedAt:1000,markers:[{id:'marker',kind:'auto',at:1000,evidence:{sampleIds:['event']}}]};
    let samples=new MarkerSamples(session);samples.accept(event);assert.deepEqual(samples.resolved()[0].evidence.samples,[expected]);
    for(const stored of new Set([original.slice(0,300),expected])){
      const legacy={startedAt:1000,markers:[{id:'marker',kind:'auto',at:1000,evidence:{samples:[stored]}}]};migrateMarkerSamples(legacy);assert.equal(legacy.markers[0].evidence.samples,undefined);samples=new MarkerSamples(legacy);samples.accept(event);assert.deepEqual(samples.resolved()[0].evidence.samples,[expected]);
    }
    assert.equal(event.text,original);
  }
});
