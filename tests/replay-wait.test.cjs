const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{performance}=require('node:perf_hooks');
const {ReplayProviders,retryAfterDelay}=require('../electron/replay-providers.cjs'),{ReplayTools}=require('../electron/replay-tools.cjs');
const response=value=>({ok:true,json:async()=>value}),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('server dates handle clock skew, expired hints, zero delay and invalid hints',()=>{
 const now=Date.parse('2026-12-03T01:00:00Z'),headers=(retry,date)=>({get:name=>name==='retry-after'?retry:date??null});
 assert.equal(retryAfterDelay(headers('Thu, 03 Dec 2026 00:00:05 GMT','Thu, 03 Dec 2026 00:00:00 GMT'),now),5000);
 assert.equal(retryAfterDelay(headers('Thu, 03 Dec 2026 01:00:05 GMT'),now),5000);
 assert.equal(retryAfterDelay(headers('Thu, 03 Dec 2026 00:00:00 GMT'),now),0);
 assert.equal(retryAfterDelay(headers('0'),now),0);assert.equal(retryAfterDelay(headers('90'),now),90000);
 for(const value of [null,'','invalid','Infinity','-5','10000000000000000000'])assert.equal(retryAfterDelay(headers(value),now),null);
});

test('long waits are not shortened to thirty seconds and a different origin remains usable',async()=>{
 const controller=new AbortController(),waiting=Promise.withResolvers(),provider=new ReplayProviders({requestsPerSecond:1000,onWait:info=>waiting.resolve(info),fetcher:async url=>url.includes('limited.invalid')?{ok:false,status:429,headers:{get:name=>name==='retry-after'?'90':null}}:response({other:true})});
 const task=assert.rejects(provider.json('https://limited.invalid/chat',controller.signal),{name:'AbortError'});const hint=await waiting.promise;assert.ok(hint.until-Date.now()>89000);
 assert.deepEqual(await provider.json('https://other.invalid/list'),{other:true});controller.abort();await task;
});

test('concurrent requests recheck an extended wait after leaving the rate queue',async()=>{
 const calls=[],provider=new ReplayProviders({requestsPerSecond:20,fetcher:async url=>{calls.push({url,at:performance.now()});if(calls.length===1)return{ok:false,status:429,headers:{get:name=>name==='retry-after'?'0.15':null}};return response({ok:true});}});
 await Promise.all([provider.json('https://fixture.invalid/one'),provider.json('https://fixture.invalid/two')]);assert.equal(calls.length,3);assert.ok(calls.slice(1).every(call=>call.at-calls[0].at>=145));
});

test('cancelling a shared download subscriber leaves the owner and other subscribers intact',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'replay-wait-test-')),entered=Promise.withResolvers(),release=Promise.withResolvers();let installs=0;
 const tools=new ReplayTools(root);tools.install=async()=>{installs++;entered.resolve();await release.promise;return'fixture-helper';};t.after(async()=>{release.resolve();await tools.close();fs.rmSync(root,{recursive:true,force:true});});
 const owner=tools.ensure('twitch');await entered.promise;const cancel=new AbortController(),cancelled=assert.rejects(tools.ensure('twitch',cancel.signal),{name:'AbortError'}),remaining=tools.ensure('twitch',new AbortController().signal);cancel.abort();await cancelled;assert.equal(tools.installing.size,1);release.resolve();assert.equal(await owner,'fixture-helper');assert.equal(await remaining,'fixture-helper');assert.equal(installs,1);
 const alreadyAborted=new AbortController();alreadyAborted.abort();await assert.rejects(tools.ensure('twitch',alreadyAborted.signal),{name:'AbortError'});assert.equal(installs,1);
});

test('a date-form Retry-After is not retried before the advertised deadline',async()=>{
 const deadline=Math.floor((Date.now()+4000)/1000)*1000,calls=[];const provider=new ReplayProviders({requestsPerSecond:1000,fetcher:async()=>{calls.push(Date.now());return calls.length===1?{ok:false,status:429,headers:{get:name=>name==='retry-after'?new Date(deadline).toUTCString():null}}:response({complete:true});}});
 await provider.json('https://fixture.invalid/chats?position=2000');console.log('Date-form wait baseline: '+JSON.stringify({advertised:deadline-calls[0],actual:calls[1]-calls[0]}));assert.ok(calls[1]>=deadline-5,'do not request early');assert.equal(calls.length,2);
});

test('pausing a request and changing speed retains its server wait on resume',async()=>{
 const received=Promise.withResolvers(),controller=new AbortController(),calls=[];const provider=new ReplayProviders({requestsPerSecond:1000,fetcher:async()=>{calls.push(performance.now());if(calls.length===1){received.resolve();return{ok:false,status:429,headers:{get:name=>name==='retry-after'?'0.4':null}};}return response({complete:true});}});
 const pending=assert.rejects(provider.json('https://fixture.invalid/chats',controller.signal),{name:'AbortError'});await received.promise;await new Promise(setImmediate);controller.abort();await pending;provider.requestsPerSecond=5000;
 await provider.json('https://fixture.invalid/chats');console.log('Resumed wait baseline: '+JSON.stringify({actual:calls[1]-calls[0]}));assert.ok(calls[1]-calls[0]>=390);assert.equal(calls.length,2);
});

test('a cancelled subscriber stops waiting for an independently owned helper download',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'replay-wait-test-')),entered=Promise.withResolvers(),release=Promise.withResolvers();let requests=0;
 const tools=new ReplayTools(root,{fetcher:async(_url,{signal})=>{requests++;entered.resolve();return new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Object.assign(Error('fixture download aborted'),{name:'AbortError'})),{once:true});release.promise.then(()=>resolve({ok:false,status:503}));});}});
 t.after(async()=>{release.resolve();await tools.close();fs.rmSync(root,{recursive:true,force:true});});
 const download=tools.ensure('twitch').catch(error=>error);await entered.promise;const controller=new AbortController();let settled=false;
 const subscriber=tools.ensure('twitch',controller.signal).then(value=>{settled=true;return value;},error=>{settled=true;return error;});controller.abort();await sleep(50);const cancelledPromptly=settled;
 console.log('Shared download cancellation baseline: '+JSON.stringify({settled,requests,installing:tools.installing.size}));release.resolve();await download;const failure=await subscriber;assert.equal(cancelledPromptly,true);assert.equal(failure.name,'AbortError');assert.equal(requests,1);
});
