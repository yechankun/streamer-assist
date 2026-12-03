const {test}=require('node:test');
const assert=require('node:assert/strict');
const {BroadcastMonitor}=require('../electron/broadcast-monitor.cjs');
const {PlatformWorker}=require('../electron/platform-worker.cjs');
const turn=()=>new Promise(setImmediate);
const channel={platform:'twitch',channelId:'123',name:'Test'};

test('a newer socket observation supersedes in-flight success and failure, but permits a fresh REST correction',async t=>{
  for(const reject of [false,true]){
    let now=1000,held,updates=[];
    const monitor=new BroadcastMonitor({reader:{read:async c=>held?held.promise:{...c,live:true,broadcastId:'A',startedAt:500,observedAt:now}},
      clock:()=>now,onUpdate:infos=>updates.push(infos),schedule:()=>null,cancel:()=>{}});
    t.after(()=>monitor.stop());monitor.configure([channel]);await turn();
    held=Promise.withResolvers();const stale=monitor.poll();now=2000;
    await monitor.observe({...channel,live:false});
    assert.equal(monitor.status.twitch.live,false);
    if(reject)held.reject(Error('old failure'));else held.resolve({...channel,live:true,broadcastId:'A',observedAt:1000});
    await stale;assert.equal(monitor.status.twitch.live,false);assert.equal(monitor.status.twitch.error,'');
    held=Promise.withResolvers();const staleEnd=monitor.poll();now=3000;
    await monitor.observe({...channel,live:true,broadcastId:'B',startedAt:2500});
    held.resolve({...channel,live:false,observedAt:2000});await staleEnd;
    assert.equal(monitor.status.twitch.broadcastId,'B');assert.equal(monitor.status.twitch.startedAt,2500);assert.equal(monitor.status.twitch.key,'twitch:123:B');
    await monitor.observe({...channel,channelId:'other',live:false});assert.equal(monitor.status.twitch.live,true);
    held=null;now=4000;monitor.reader.read=async c=>({...c,live:false,observedAt:now});await monitor.poll();
    assert.equal(monitor.status.twitch.live,false);assert.equal(updates.at(-1)[0].observedAt,4000);
  }
});

test('broadcast lifecycle callbacks do not overlap and queued callbacks use the latest state or retire with their generation',async t=>{
  const entered=Promise.withResolvers(),released=Promise.withResolvers();let active=0,maximum=0,calls=[];
  const monitor=new BroadcastMonitor({reader:{read:async c=>({...c,live:true,broadcastId:'A'})},schedule:()=>null,cancel:()=>{},
    onUpdate:async infos=>{active++;maximum=Math.max(maximum,active);calls.push(infos[0]);if(calls.length===1){entered.resolve();await released.promise;}active--;}});
  t.after(()=>monitor.stop());monitor.configure([channel]);await entered.promise;
  const offline=monitor.observe({...channel,live:false});const online=monitor.observe({...channel,live:true,broadcastId:'B'});
  assert.equal(monitor.status.twitch.broadcastId,'B');assert.equal(calls.length,1);
  released.resolve();await Promise.all([offline,online]);assert.equal(maximum,1);assert.ok(calls.slice(1).every(info=>info.live===true&&info.broadcastId==='B'));
  const before=calls.length,retired=monitor.observe({...channel,live:false});monitor.stop();await retired;assert.equal(calls.length,before);
});

test('a socket observation invalidates both cached broadcast data and the shared older request',async()=>{
  const worker=new PlatformWorker('twitch'),held=Promise.withResolvers();let calls=0;
  const reader={read:async()=>++calls===1?held.promise:{...channel,live:true,broadcastId:'B'}};
  const old=worker.readBroadcast(channel,1000,reader);await turn();worker.invalidateBroadcast();
  const fresh=await worker.readBroadcast(channel,2000,reader,30000);assert.equal(fresh.broadcastId,'B');assert.equal(calls,2);
  held.resolve({...channel,live:false,broadcastId:'A'});await old;
  assert.equal((await worker.readBroadcast(channel,2001,reader,30000)).broadcastId,'B');assert.equal(calls,2);
  worker.invalidateBroadcast();await worker.readBroadcast(channel,2002,reader,30000);assert.equal(calls,3);
});
