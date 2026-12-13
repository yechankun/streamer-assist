const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {suites,defaultSuites,reportName,collectSuiteFailures,speechLongCases,shardSuites}=require('../scripts/test-desktop.cjs');

test('four independent desktop shards cover every suite once and keep each suite intact',()=>{
 const shards=[1,2,3,4].map(index=>shardSuites(defaultSuites,index+'/4')),all=shards.flat();
 assert.equal(all.length,defaultSuites.length);assert.equal(new Set(all).size,all.length);assert.deepEqual([...all].sort(),[...defaultSuites].sort());assert.ok(shards.every(group=>group.length>=Math.floor(defaultSuites.length/4)&&group.length<=Math.ceil(defaultSuites.length/4)));
 assert.equal(new Set(shards.map(reportName)).size,4);assert.equal(shardSuites(defaultSuites),defaultSuites);
 for(const value of ['0/4','5/4','1/0','1/'+(defaultSuites.length+1),'bad'])assert.throws(()=>shardSuites(defaultSuites,value),/Desktop shard/);
});

test('collecting desktop failures still runs subsequent independent suites and retains every failure',async()=>{
 const visited=[];const failures=await collectSuiteFailures(['first','second','third'],async suite=>{visited.push(suite);if(suite!=='second')throw Error('failure '+suite);},true);
 assert.deepEqual(visited,['first','second','third']);assert.deepEqual(failures,[{suite:'first',message:'failure first'},{suite:'third',message:'failure third'}]);
});

test('desktop execution without keep-going still stops at its first failure',async()=>{
 const visited=[];await assert.rejects(collectSuiteFailures(['first','second'],async suite=>{visited.push(suite);throw Error('first failure');}),/first failure/);assert.deepEqual(visited,['first']);
});
const selected=['raffle-ux','raffle-navigation','raffle-continuity','raffle-recovery','live-stage','poll-controls','poll-display','vote-settings','poll-results','participation-guide','chat-guide','timer-controls','participation','participation-durability','history-clear','privacy','appearance','clock-controls','replay-timing'];
test('desktop reports keep existing short and full-run names',()=>{
 assert.equal(reportName(['poll-display','clock-controls']),'desktop-test-results-poll-display-clock-controls.json');assert.equal(reportName(suites),'desktop-test-results.json');
 assert.equal(reportName(defaultSuites),'desktop-test-results.json');
});

test('real Windows voice integration stays explicitly selectable without requiring Korean voice packs in CI',()=>{
 assert.ok(suites.includes('speech-native'));assert.ok(!defaultSuites.includes('speech-native'));assert.ok(defaultSuites.includes('speech'));assert.ok(defaultSuites.includes('speech-opening'));assert.ok(defaultSuites.includes('speech-failure'));assert.equal(suites.length-defaultSuites.length,1);
 assert.deepEqual(speechLongCases({CI:'true'}),['browser','browser-no-boundary','browser-start-only']);
 assert.deepEqual(speechLongCases({}),['windows','browser','browser-no-boundary','browser-start-only']);
 assert.deepEqual(speechLongCases({CI:'true',STREAMER_ASSIST_SPEECH_LONG_CASE:'windows'}),['windows']);
});
test('a long selected desktop run writes an actual bounded report without losing suite names',()=>{
 assert.ok(('desktop-test-results-'+selected.join('-')+'.json').length>255,'original component exceeds the Windows limit');const name=reportName(selected);assert.ok(name.length<140);assert.equal(name,path.basename(name));const directory=fs.mkdtempSync(path.join(os.tmpdir(),'assist-desktop-report-'));
 try{const file=path.join(directory,name),timings=selected.map(suite=>({suite,milliseconds:1}));fs.writeFileSync(file,JSON.stringify(timings));assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),timings);}finally{const resolved=path.resolve(directory);assert.equal(path.dirname(resolved),path.resolve(os.tmpdir()));assert.match(path.basename(resolved),/^assist-desktop-report-/);fs.rmSync(resolved,{recursive:true,force:true});}
});
test('different long selected runs cannot reuse the same report filename',()=>{
 assert.equal(reportName([...selected]),reportName(selected));assert.notEqual(reportName([...selected.slice(0,-1),'replay-controls']),reportName(selected));assert.notEqual(reportName([...selected].reverse()),reportName(selected));
});
