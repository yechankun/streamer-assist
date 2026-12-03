const fs=require('node:fs'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {encode,decode}=require('./capture-codec.cjs');
const checkpointContext=Symbol('record checkpoint owner');
const checkpointMarkers=Symbol('accepted manual markers');
const JOURNAL_NAME='records-observations.sqlite';
function regular(file){for(const suffix of ['', '-journal','-wal','-shm']){let stat;try{stat=fs.lstatSync(file+suffix);}catch(error){if(error.code==='ENOENT')continue;throw error;}if(!stat.isFile()||stat.isSymbolicLink())throw Error('최신 채팅 저장 경로를 확인하세요.');}}
function removeJournal(file){regular(file);for(const suffix of ['-journal','-wal','-shm',''])if(fs.existsSync(file+suffix))fs.unlinkSync(file+suffix);}
function rowKey(binding,key){return crypto.createHmac('sha256',Buffer.from(binding.key,'hex')).update(key).digest('hex');}
function readJournal(file,binding){
  regular(file);if(!fs.existsSync(file))return{retired:true,rows:[]};
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    const id=db.prepare('SELECT id FROM checkpoint LIMIT 1').get()?.id;
    if(!binding||id!==binding.id)return{retired:true,rows:[]};
    let roundClocks;const rows=[];for(const row of db.prepare('SELECT actor,data FROM observations').all()){
      const value=decode(Buffer.from(row.data),Buffer.from(binding.key,'hex'));
      if(row.actor==='#round-clocks'){
        if(value?.kind!=='round-clocks'||!value.value||typeof value.value!=='object')throw Error('참여 시계 복원 정보를 확인하세요.');
        roundClocks=value.value;continue;
      }
      if(typeof value?.key!=='string'||rowKey(binding,value.key)!==row.actor)throw Error('최신 채팅 계정을 확인하세요.');
      rows.push(value);
    }
    return{retired:false,rows,roundClocks};
  }finally{db.close();}
}
function writeJournal(file,binding,rows,roundClocks){
  regular(file);const fresh=!fs.existsSync(file),target=fresh?file+'.tmp':file;
  if(fresh)removeJournal(target);const db=new DatabaseSync(target);
  try{
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS checkpoint(id TEXT NOT NULL); CREATE TABLE IF NOT EXISTS observations(actor TEXT PRIMARY KEY,data BLOB NOT NULL); BEGIN IMMEDIATE');
    try{
      if(db.prepare('SELECT id FROM checkpoint LIMIT 1').get()?.id!==binding.id){db.exec('DELETE FROM observations; DELETE FROM checkpoint');db.prepare('INSERT INTO checkpoint VALUES(?)').run(binding.id);}
      const insert=db.prepare('INSERT INTO observations(actor,data) VALUES(?,?) ON CONFLICT(actor) DO UPDATE SET data=excluded.data');
      for(const row of rows)insert.run(rowKey(binding,row.key),encode(row,Buffer.from(binding.key,'hex')));
      if(roundClocks)insert.run('#round-clocks',encode({kind:'round-clocks',value:roundClocks},Buffer.from(binding.key,'hex')));
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }finally{db.close();}
  if(fresh)fs.renameSync(target,file);
}
module.exports={checkpointContext,checkpointMarkers,JOURNAL_NAME,readJournal,writeJournal,removeJournal};
