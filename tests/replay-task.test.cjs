const {test}=require('node:test'),assert=require('node:assert/strict');
const {admitReplayTask}=require('../electron/replay-task.cjs');

test('task IPC waits for admission and then releases while collection continues',async()=>{
 const gate=Promise.withResolvers();let accept,settled=false;
 const reply=admitReplayTask(callback=>{accept=callback;return gate.promise;});void reply.then(()=>{settled=true;});await Promise.resolve();assert.equal(settled,false);
 accept();assert.deepEqual(await reply,{started:true});assert.equal(settled,true);gate.resolve();
});
test('pre-admission rejection belongs to the caller and never becomes a global warning',async()=>{
 for(const immediate of [true,false]){const warnings=[];await assert.rejects(admitReplayTask(()=>{if(immediate)throw Error('busy');return Promise.reject(Error('busy'));},error=>warnings.push(error)),/busy/);assert.deepEqual(warnings,[]);}
});
test('an admitted unexpected failure is observed without undoing the accepted response',async()=>{
 const gate=Promise.withResolvers(),warned=Promise.withResolvers();const reply=admitReplayTask(accept=>{accept();return gate.promise;},error=>warned.resolve(error));assert.equal((await reply).started,true);gate.reject(Error('save failed'));assert.equal((await warned.promise).message,'save failed');
});
test('an operation that finishes without being admitted is not reported as started',async()=>{
 await assert.rejects(admitReplayTask(async()=>{}),/시작하지 못했습니다/);
});
