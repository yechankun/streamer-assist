const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {HistoryRequests}=require('../electron/history-requests.cjs');
test('canceling a reader waits for its operation acknowledgment and leaves other readers alone',async()=>{
 const requests=new HistoryRequests(),owner=new EventEmitter(),ack=Promise.withResolvers();let signal,settled=false;
 const first=requests.run(owner,'old',async s=>{signal=s;await ack.promise;s.throwIfAborted();}).then(value=>{settled=true;return value;});
 const second=requests.run(owner,'other',async s=>{assert.equal(s.aborted,false);return 42;});requests.cancel(owner,'old');assert.equal(signal.aborted,true);await Promise.resolve();assert.equal(settled,false);ack.resolve();assert.deepEqual(await first,{canceled:true});assert.equal(await second,42);
});
test('late scope cancellation cannot abort a replacement or another window, closed windows cancel their readers',async()=>{
 const requests=new HistoryRequests(),owner=new EventEmitter(),other=new EventEmitter(),ack=Promise.withResolvers();let replacement,foreign;
 const a=requests.run(owner,'new-scope',async s=>{replacement=s;await ack.promise;s.throwIfAborted();return 1;});
 const b=requests.run(other,'new-scope',async s=>{foreign=s;await ack.promise;s.throwIfAborted();return 2;});
 requests.cancel(owner,'old-scope');assert.equal(replacement.aborted,false);owner.emit('closed');assert.equal(replacement.aborted,true);assert.equal(foreign.aborted,false);ack.resolve();assert.deepEqual(await a,{canceled:true});assert.equal(await b,2);assert.equal(requests.readers.size,1);
});
