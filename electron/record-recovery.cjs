const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {checkpointContext,checkpointMarkers}=require('./record-observations.cjs');
const RECOVERY_TEMP=/^records\.enc\.(?:stage|write-(?:applied|planned)-[01])\.tmp$/;
// The encrypted parent can be several MiB during a busy draw. Read the
// actual bytes on every checkpoint so external changes are still detected.
function fileDigest(file) {
  const digest = createHash('sha256');
  const chunk = Buffer.allocUnsafe(64 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let count;
    while ((count = fs.readSync(fd, chunk, 0, chunk.length, null)) !== 0)
      digest.update(chunk.subarray(0, count));
    return digest.digest('hex');
  } finally { fs.closeSync(fd); }
}
function source(store){return fs.existsSync(store.file)?{kind:'primary',file:store.file}:fs.existsSync(store.legacy)?{kind:'legacy',file:store.legacy}:{kind:'none',file:null};}
function regular(file){const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('임시 기록 경로를 확인하세요.');return stat;}
function read(file,storage){regular(file);return JSON.parse(storage.decryptString(Buffer.from(fs.readFileSync(file,'utf8'),'base64')));}
function envelope(store,value){
  const parent=source(store);store.recoveryClock=Math.max(Date.now()*1000,(store.recoveryClock||0)+1);
  return{version:1,sequence:store.recoveryClock,parent:parent.kind,digest:parent.file?fileDigest(parent.file):null,
    applied:!!value[checkpointContext],markers:value[checkpointMarkers]||[]};
}
function sessions(value){return[value?.current,...(Array.isArray(value?.sessions)?value.sessions:[])].filter(session=>session&&typeof session.id==='string');}
function manual(marker){return marker&&typeof marker.id==='string'&&(marker.kind==='manual'||!marker.kind&&!marker.evidence)&&typeof marker.label==='string'&&marker.label.length<=300&&Number.isFinite(marker.at)&&marker.at>=0&&typeof marker.timecode==='string';}
function engineState(value){return value&&/^[a-f0-9]{64}$/i.test(value.identitySalt)&&Array.isArray(value.sessions)&&value.audience&&typeof value.audience==='object'&&!Array.isArray(value.audience);}
function recover(store,base){
  const parent=source(store),digest=parent.file?fileDigest(parent.file):null,primaryTime=parent.file?regular(parent.file).mtimeMs:0;
  const names=fs.readdirSync(store.directory).filter(name=>name==='records.enc.tmp'||RECOVERY_TEMP.test(name)),pending=[];
  for(const name of names){
    const file=path.join(store.directory,name);let value;try{value=read(file,store.storage);}catch{continue;}
    if(!value||typeof value!=='object'||Array.isArray(value))continue;
    const intent=value.recordRecovery;
    if(intent?.version===1&&Number.isSafeInteger(intent.sequence)&&intent.sequence>=0){
      store.recoveryClock=Math.max(store.recoveryClock||0,intent.sequence);
      if(intent.parent===parent.kind&&intent.digest===digest&&typeof intent.applied==='boolean'&&engineState(value)&&(!base.identitySalt||base.identitySalt===value.identitySalt))pending.push({file,value,intent});
    }else if(!Object.hasOwn(value,'recordRecovery')&&name==='records.enc.tmp'&&engineState(value)&&engineState(base)&&value.identitySalt===base.identitySalt&&value.historyGeneration===base.historyGeneration&&regular(file).mtimeMs>=primaryTime){
      pending.push({file,value,intent:null});
    }
  }
  pending.sort((a,b)=>(b.intent?.sequence||0)-(a.intent?.sequence||0));
  const full=pending.find(row=>row.intent?.applied),result=full?full.value:base;
  let added=0;
  for(const row of pending){
    if(row===full||row.value.identitySalt!==result.identitySalt||row.value.historyGeneration!==result.historyGeneration)continue;
    if(full&&(row.intent?.sequence||0)<=full.intent.sequence)continue;
    const accepted=row.intent?new Set((Array.isArray(row.intent.markers)?row.intent.markers:[]).filter(pair=>Array.isArray(pair)&&pair.length===2).map(pair=>JSON.stringify(pair))):null;
    const targets=new Map(sessions(result).map(session=>[session.id,session]));
    for(const from of sessions(row.value)){
      const to=targets.get(from.id);if(!to)continue;const ids=new Set((to.markers||[]).map(marker=>marker.id));
      for(const marker of from.markers||[])if(manual(marker)&&!ids.has(marker.id)&&(!accepted||accepted.has(JSON.stringify([from.id,marker.id])))){
        (to.markers||=[]).push({id:marker.id,kind:'manual',label:marker.label,at:marker.at,timecode:marker.timecode});ids.add(marker.id);added++;
      }
    }
    // The latest complete snapshot's accepted-marker list is authoritative.
    // Older attempts must not bring back a deliberately removed marker.
    break;
  }
  if(full||added){
    store.recoveryNotice='임시 저장본에 남은 변경사항을 복원했습니다.';store.recoveryPending=true;
    if(full&&!added&&parent.kind==='primary')try{fs.renameSync(full.file,store.file);store.recoveryPending=false;}catch{/* Keep the complete candidate until normal persistence can retry. */}
  }
  return result;
}
function writeSlot(store,applied){
  const slots=[0,1].map(index=>path.join(store.directory,'records.enc.write-'+(applied?'applied':'planned')+'-'+index+'.tmp'));
  const age=file=>{try{const value=read(file,store.storage),sequence=value?.recordRecovery?.sequence;return Number.isSafeInteger(sequence)&&sequence>=0?sequence:-1;}catch{return -1;}};
  return slots.sort((a,b)=>age(a)-age(b))[0];
}
function clearStaged(store,{committed=false}={}){
  const parent=source(store),digest=parent.file?fileDigest(parent.file):null;
  for(const name of fs.readdirSync(store.directory).filter(name=>RECOVERY_TEMP.test(name))){
    const file=path.join(store.directory,name);regular(file);
    if(!committed){let value;try{value=read(file,store.storage);}catch{}const intent=value?.recordRecovery;
      if(intent?.version===1&&intent.parent===parent.kind&&intent.digest===digest&&(intent.applied||intent.markers?.length))throw Error('임시 저장 변경분을 전체 기록에 저장한 뒤 정리하세요.');}
    fs.unlinkSync(file);
  }
}
module.exports={RECOVERY_TEMP,envelope,recover,writeSlot,clearStaged};
