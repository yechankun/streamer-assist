const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path');
const {TimelineStore}=require('./timeline-store.cjs'),{configure}=require('./capture-codec.cjs');
const store=configure(new TimelineStore(workerData.directory,{isEncryptionAvailable:()=>true,decryptString(){throw Error('이전 형식 기록은 변환 후 조회하세요.');}}),Buffer.from(workerData.key));
// Recovery and every write belong to the capture worker. A reader must never
// compact a half-finished deletion while another reader is using its snapshot.
store.recoverDeletion=id=>{const folder=store.safeFolder(id);if(folder&&fs.existsSync(path.join(folder,'deletion.enc')))throw Error('기록 복구 후 다시 조회하세요.');};
const requests=new Map();let tail=Promise.resolve();
parentPort.on('message',packet=>{
  if(packet.cancel){requests.get(packet.id)?.abort();return;}
  const controller=new AbortController();requests.set(packet.id,controller);
  tail=tail.then(async()=>{
    try{
      controller.signal.throwIfAborted();store.indexes.clear();
      const value=await store.queryAll(packet.sessions,packet.filters,{signal:controller.signal});
      parentPort.postMessage({id:packet.id,value});
    }catch(error){parentPort.postMessage({id:packet.id,error:error.message,canceled:controller.signal.aborted});}
    finally{requests.delete(packet.id);}
  });
});
