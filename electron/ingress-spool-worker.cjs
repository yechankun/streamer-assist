const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {encode,decode}=require('./capture-codec.cjs');
const directory=path.resolve(workerData.directory),key=Buffer.from(workerData.key),NAME=/^\d{16}-[a-f0-9-]+\.enc$/;
fs.mkdirSync(directory,{recursive:true});
function folder(unmatched=false){
  const name=unmatched===true?'unmatched':unmatched===false?'':['corrupt','corrupt-unmatched'].includes(unmatched)?unmatched:null;
  if(name===null)throw Error('허용되지 않은 수신 기록 경로입니다.');
  const target=name?path.join(directory,name):directory;
  if(fs.existsSync(target)&&(!fs.lstatSync(target).isDirectory()||fs.lstatSync(target).isSymbolicLink()))throw Error('허용되지 않은 수신 기록 경로입니다.');
  fs.mkdirSync(target,{recursive:true});return target;
}
function file(name,unmatched=false){
  if(typeof name!=='string'||!NAME.test(name))throw Error('수신 기록 이름을 확인하세요.');
  const target=path.join(folder(unmatched),name);
  try{const stat=fs.lstatSync(target);if(!stat.isFile()||stat.isSymbolicLink())throw Error('허용되지 않은 수신 기록 파일입니다.');}catch(error){if(error.code!=='ENOENT')throw error;}
  return target;
}
function list(unmatched=false){return fs.readdirSync(folder(unmatched)).filter(name=>NAME.test(name)).sort();}
function read(name,unmatched=false){
  // Path/read failures remain retryable I/O errors. Only bytes actually read
  // but impossible to decode/interpret are isolated as damaged receipts.
  const bytes=fs.readFileSync(file(name,unmatched));
  try{const rows=decode(bytes,key);if(!Array.isArray(rows)||!rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row)&&row.message&&typeof row.message==='object'&&!Array.isArray(row.message)))throw Error('receipt schema');return rows;}
  catch{throw Object.assign(Error('암호화 수신 기록을 읽지 못했습니다.'),{code:'RECEIPT_CORRUPT'});}
}
function write(name,rows,unmatched=false){
  const target=file(name,unmatched),temp=target+'.tmp';
  if(fs.existsSync(temp)&&fs.lstatSync(temp).isSymbolicLink())throw Error('허용되지 않은 임시 수신 기록 파일입니다.');
  fs.writeFileSync(temp,encode(rows,key),{flush:true});fs.renameSync(temp,target);
}
function remove(name,unmatched=false){fs.rmSync(file(name,unmatched),{force:true});}
function merge(first,second){
  const rows=new Map();
  for(const row of [...first,...second])rows.set(crypto.createHash('sha256').update(JSON.stringify(row)).digest('hex'),row);
  return [...rows.values()].sort((a,b)=>(a.receiptSequence??a.now??0)-(b.receiptSequence??b.now??0));
}
function isolateCorrupt(name,unmatched){
  const area=unmatched?'corrupt-unmatched':'corrupt',source=file(name,unmatched);let target=file(name,area);
  // A second damaged copy with the same name must not overwrite the first.
  if(fs.existsSync(target))target=file(name.slice(0,17)+crypto.randomUUID()+'.enc',area);
  fs.renameSync(source,target);
}
function readHealthy(name,unmatched=false){try{return read(name,unmatched);}catch(error){if(error.code!=='RECEIPT_CORRUPT')throw error;isolateCorrupt(name,unmatched);return null;}}
function corruptCount(){return['corrupt','corrupt-unmatched'].reduce((total,area)=>total+(fs.existsSync(path.join(directory,area))?list(area).length:0),0);}
function assertReadable(){if(corruptCount())throw Error('손상된 수신 기록의 삭제 범위를 확인할 수 없습니다. 파일을 복구하거나 전체 기록을 삭제한 뒤 다시 시도하세요.');}
function restoreCorrupt(){
  for(const [area,unmatched]of [['corrupt',false],['corrupt-unmatched',true]]){
    if(!fs.existsSync(path.join(directory,area)))continue;
    for(const name of list(area)){
      let rows;try{rows=read(name,area);}catch(error){if(error.code==='RECEIPT_CORRUPT')continue;throw error;}
      preserve(name,rows,unmatched);remove(name,area);
    }
  }
}
function unmatchedCount(){return list(true).reduce((total,name)=>total+(readHealthy(name,true)?.length||0),0);}
function preserve(name,rows,unmatched){
  const target=file(name,unmatched),previous=fs.existsSync(target)?readHealthy(name,unmatched)||[]:[];
  write(name,merge(previous,rows),unmatched);
}
parentPort.on('message',({id,action,args=[]})=>{
  try{
    let value;const [name,rows]=args;
    if(action==='write'){write(name,rows);value=true;}
    else if(action==='read-many'){if(!Array.isArray(name)||name.length>20)throw Error('수신 기록 묶음을 확인하세요.');value=name.flatMap(n=>read(n));}
    else if(action==='remove-many'){for(const n of name)remove(n);value=true;}
    else if(action==='read')value=read(name);
    else if(action==='remove'){remove(name);value=true;}
    else if(action==='list')value=list();
    else if(action==='read-known'){
      if(!Array.isArray(name)||name.length>20)throw Error('수신 기록 묶음을 확인하세요.');
      const known=new Set(rows),kept=[],events=[],counts={};
      for(const n of name){
        const all=readHealthy(n);if(!all)continue;const unknown=all.filter(row=>row.sessionId&&!known.has(row.sessionId)),valid=all.filter(row=>!row.sessionId||known.has(row.sessionId));
        if(unknown.length){
          // The recovery copy is durable before the active file is changed.
          preserve(n,unknown,true);valid.length?write(n,valid):remove(n);
        }
        if(valid.length){kept.push(n);events.push(...valid);counts[n]=valid.length;}
      }
      value={names:kept,rows:events,counts,unmatched:unmatchedCount()};
    }else if(action==='quarantine'){
      preserve(name,rows,true);value=unmatchedCount();
    }else if(action==='restore-unmatched'){
      restoreCorrupt();
      const known=new Set(name);
      for(const n of list(true)){
        const all=readHealthy(n,true);if(!all)continue;const restored=all.filter(row=>known.has(row.sessionId)),remaining=all.filter(row=>!known.has(row.sessionId));
        if(restored.length){preserve(n,restored,false);remaining.length?write(n,remaining,true):remove(n,true);}
      }
      value=unmatchedCount();
    }else if(action==='purge-unmatched'){
      // Undecodable bytes have no reliable platform/date attribution. Never
      // report targeted privacy deletion as complete while retaining them.
      assertReadable();
      const platform=name,before=rows;
      for(const n of list(true)){
        const all=readHealthy(n,true);if(!all)continue;const remaining=all.filter(row=>row.message?.platform!==platform||(Number.isFinite(before)&&Number.isFinite(row.now)&&row.now>before));
        if(remaining.length!==all.length)remaining.length?write(n,remaining,true):remove(n,true);
      }
      value=unmatchedCount();assertReadable();
    }else if(action==='clear-history'){
      for(const unmatched of [false,true,'corrupt','corrupt-unmatched']){
       if(typeof unmatched==='string'&&!fs.existsSync(path.join(directory,unmatched)))continue;
       for(const name of fs.readdirSync(folder(unmatched))){
        if(!NAME.test(name)&&!(name.endsWith('.tmp')&&NAME.test(name.slice(0,-4))))continue;
        const target=path.join(folder(unmatched),name),stat=fs.lstatSync(target);
        if(!stat.isFile()||stat.isSymbolicLink())throw Error('허용되지 않은 수신 기록 파일입니다.');
        fs.rmSync(target,{force:true});
      }
      }
      value=0;
    }else if(action==='clear-unmatched'){
      for(const unmatched of [true,'corrupt-unmatched']){if(typeof unmatched==='string'&&!fs.existsSync(path.join(directory,unmatched)))continue;for(const n of list(unmatched))remove(n,unmatched);}value=0;
    }else if(action==='assert-readable'){
      assertReadable();value=true;
    }else throw Error('지원하지 않는 수신 기록 요청');
    parentPort.postMessage({id,value,corrupt:corruptCount()});
  }catch(error){let corrupt;try{corrupt=corruptCount();}catch{}parentPort.postMessage({id,error:error.message,corrupt});}
});
