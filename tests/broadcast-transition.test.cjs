const {test}=require('node:test'),assert=require('node:assert/strict');
const {BroadcastMonitor}=require('../electron/broadcast-monitor.cjs');
test('reenabling detection can reconcile canonical offline state once without a second lookup, through the serialized lifecycle queue',async t=>{
 let reads=0,updates=0,active=0,maximum=0;
 const monitor=new BroadcastMonitor({reader:{read:async c=>{reads++;return{...c,live:false};}},onUpdate:async infos=>{active++;maximum=Math.max(maximum,active);assert.equal(infos[0].live,false);await new Promise(setImmediate);updates++;active--;},schedule:()=>null,cancel:()=>{}});
 t.after(()=>monitor.stop());monitor.configure([{platform:'chzzk',channelId:'fixture'}]);await new Promise(setImmediate);await monitor.updates;assert.equal(updates,1);
 await monitor.dispatch();assert.equal(updates,1);await monitor.dispatch(monitor.generation,true);assert.equal(updates,2);assert.equal(reads,1);assert.equal(maximum,1);
 monitor.stop();await monitor.dispatch(monitor.generation,true);assert.equal(updates,2,'forced reconciliation cannot restart a stopped monitor');
});
