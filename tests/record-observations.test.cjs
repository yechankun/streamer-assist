const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{Engine}=require('../electron/engine.cjs'),{RecordStore}=require('../electron/record-store.cjs'),{HistoryClear}=require('../electron/history-clear.cjs');
const {stripYoutubeRecords,expireYoutubeRecords,cleanRecordRecovery}=require('../electron/youtube-data.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'assist-observations-')),key=crypto.randomBytes(32);t.after(()=>{assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));assert.ok(!fs.lstatSync(root).isSymbolicLink());fs.rmSync(root,{recursive:true,force:true});});const storage={isEncryptionAvailable:()=>true,encryptString(text){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,cipher.update(text),cipher.final(),cipher.getAuthTag()]);},decryptString(bytes){const decipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));decipher.setAuthTag(bytes.subarray(-16));return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString();}};const records=new RecordStore(root,storage),engine=new Engine();engine.audience.startRaffle({title:'Fixture',platforms:['chzzk','youtube'],entryMode:'keyword',keyword:'!join',subscribersOnly:false,excludeWinners:false},1000);const chat=(platform,userId,text,at=2000,name='Fixture viewer')=>engine.ingest({platform,userId,name,text,id:platform+':'+userId+':'+at,timestamp:at},at);chat('chzzk','private-a','!join');chat('youtube','private-a','!join');records.save(engine.checkpoint());return{root,storage,records,engine,chat,reload:()=>new Engine(new RecordStore(root,storage).load())};}

test('latest participant updates leave the large base untouched and use bounded encrypted actor rows across reloads',t=>{
 const {records,engine,chat,reload}=fixture(t),base=fs.readFileSync(records.file);
 for(let i=0;i<60;i++){chat('chzzk','private-a','PRIVATE latest '+i,2100+i);assert.equal(records.canSaveObservations(engine),true);records.saveObservations(engine);}
 assert.deepEqual(fs.readFileSync(records.file),base);assert.equal(fs.statSync(records.observations).size<65536,true);assert.equal(engine.observationChanges.size,0);
 const value=reload();assert.equal(value.audience.lastChats.get('chzzk:private-a').text,'PRIVATE latest 59');assert.equal(value.audience.lastChats.get('youtube:private-a').text,'!join');assert.equal(value.audience.candidates.get('chzzk:private-a').profileObservedAt,2159);
 assert.equal(fs.readFileSync(records.observations).includes(Buffer.from('PRIVATE latest')),false);assert.equal(fs.readFileSync(records.observations).includes(Buffer.from('private-a')),false);
 assert.equal(Object.hasOwn(records.load(),'recordObservations'),false);assert.doesNotMatch(JSON.stringify(value.snapshot()),/recordObservations|PRIVATE latest/);
 const db=new DatabaseSync(records.observations,{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM observations').get().n,1);}finally{db.close();}
});

test('structural edits require a full checkpoint, fold latest chats and retire the old journal generation',t=>{
 const {records,engine,chat,reload}=fixture(t);chat('chzzk','private-a','Latest preserved',2100);records.saveObservations(engine);const old=fs.readFileSync(records.observations);
 chat('chzzk','private-a','Changed visible name',2200,'New name');assert.equal(records.canSaveObservations(engine),false);records.save(engine.checkpoint());assert.equal(fs.existsSync(records.observations),false);assert.equal(reload().audience.candidates.get('chzzk:private-a').name,'New name');
 fs.writeFileSync(records.observations,old);assert.equal(reload().audience.lastChats.get('chzzk:private-a').text,'Changed visible name','an old journal cannot overwrite a newer full checkpoint');records.clearObservationRecovery();assert.equal(fs.existsSync(records.observations),false);
});

test('a prepared state or cleaned engine never inherits observation-only write authority',t=>{
 const {records,engine,chat}=fixture(t);chat('chzzk','private-a','Latest',2100);records.save(engine.checkpoint(engine.persisted()));assert.equal(records.canSaveObservations(engine),false);
 records.save(engine.checkpoint());engine.applyCleanedState(stripYoutubeRecords(engine.checkpoint()));assert.equal(records.canSaveObservations(engine),false);assert.throws(()=>records.saveObservations(engine),/전체 방송 상태/);
});

test('SQLite transaction failure preserves all prior actor rows and the pending changes until retry',t=>{
 const {records,engine,chat,reload}=fixture(t);for(const platform of ['chzzk','youtube'])chat(platform,'private-a','Old '+platform,2100);records.saveObservations(engine);for(const platform of ['chzzk','youtube'])chat(platform,'private-a','New '+platform,2200);
 const prepare=DatabaseSync.prototype.prepare;let writes=0;DatabaseSync.prototype.prepare=function(sql){const statement=prepare.call(this,sql);if(sql.startsWith('INSERT INTO observations'))return{run(...args){if(++writes===2)throw Error('fixture second row failure');return statement.run(...args);}};return statement;};
 try{assert.throws(()=>records.saveObservations(engine),/fixture second row/);}finally{DatabaseSync.prototype.prepare=prepare;}
 assert.equal(engine.observationChanges.size,2);for(const platform of ['chzzk','youtube'])assert.equal(reload().audience.lastChats.get(platform+':private-a').text,'Old '+platform);
 records.saveObservations(engine);for(const platform of ['chzzk','youtube'])assert.equal(reload().audience.lastChats.get(platform+':private-a').text,'New '+platform);
});

test('initial journal replacement failure does not publish a partial database or lose its retry',t=>{
 const {records,engine,chat,reload}=fixture(t),base=fs.readFileSync(records.file);chat('chzzk','private-a','Private retry',2100);const rename=fs.renameSync;fs.renameSync=(from,to)=>{if(to===records.observations)throw Error('fixture journal locked');return rename(from,to);};
 try{assert.throws(()=>records.saveObservations(engine),/fixture journal/);}finally{fs.renameSync=rename;}
 assert.equal(fs.existsSync(records.observations),false);assert.deepEqual(fs.readFileSync(records.file),base);assert.equal(reload().audience.lastChats.get('chzzk:private-a').text,'!join');assert.equal(engine.observationChanges.size,1);
 records.saveObservations(engine);assert.equal(reload().audience.lastChats.get('chzzk:private-a').text,'Private retry');assert.equal(fs.existsSync(records.observations+'.tmp'),false);
});

test('a failed full checkpoint preserves the journal and its binding until the successful replacement',t=>{
 const {records,engine,chat,reload}=fixture(t);chat('chzzk','private-a','Durable private update',2100);records.saveObservations(engine);const journal=fs.readFileSync(records.observations),rename=fs.renameSync;chat('chzzk','private-a','New name and chat',2200,'New name');fs.renameSync=(from,to)=>{if(to===records.file)throw Error('fixture base locked');return rename(from,to);};
 try{assert.throws(()=>records.save(engine.checkpoint()),/fixture base/);}finally{fs.renameSync=rename;}
 assert.deepEqual(fs.readFileSync(records.observations),journal);assert.equal(reload().audience.lastChats.get('chzzk:private-a').text,'Durable private update');records.save(engine.checkpoint());assert.equal(reload().audience.lastChats.get('chzzk:private-a').text,'New name and chat');
});

test('history clear rollback and commit include the private journal and its interrupted temporary file',async t=>{
 const {root,storage,records,engine,chat,reload}=fixture(t);chat('chzzk','private-a','Before clear',2100);records.saveObservations(engine);fs.writeFileSync(records.observations+'.tmp','owned incomplete journal');const journal=fs.readFileSync(records.observations),cleaner=new HistoryClear(root,storage,records),rename=fs.renameSync;fs.renameSync=(from,to)=>{if(to===records.file)throw Error('fixture clear locked');return rename(from,to);};
 try{await assert.rejects(cleaner.execute(({id,temporary})=>records.save({...new Engine().checkpoint(),historyGeneration:id},{temporary})),/fixture clear/);}finally{fs.renameSync=rename;}
 assert.deepEqual(fs.readFileSync(records.observations),journal);assert.equal(reload().audience.lastChats.get('chzzk:private-a').text,'Before clear');await cleaner.execute(({id,temporary})=>records.save({...new Engine().checkpoint(),historyGeneration:id},{temporary}));assert.deepEqual(fs.readdirSync(root),['records.enc']);assert.equal(reload().audience.lastChats.size,0);
});

test('YouTube removal and retention fold and purge journal data without losing the retained platform',t=>{
 for(const retention of [false,true]){const {records,engine,chat,reload}=fixture(t);chat('chzzk','private-a','Retained CHZZK update',2100);chat('youtube','private-a','Removed YouTube update',2200);records.saveObservations(engine);assert.throws(()=>records.clearObservationRecovery(),/전체 기록에 저장/);
  const before=Date.now()-30*86400000,saved=records.load(),cleaned=retention?expireYoutubeRecords(saved,[],before):stripYoutubeRecords(saved);records.save(cleaned);cleanRecordRecovery(records,[],retention?before:undefined);assert.equal(fs.existsSync(records.observations),false);const restored=reload();assert.equal(restored.audience.lastChats.get('chzzk:private-a').text,'Retained CHZZK update');assert.equal(restored.audience.lastChats.has('youtube:private-a'),false);
 }
});

test('corrupt observation data is reported separately while the original base remains readable and unchanged',t=>{
 const {root,storage,records,engine,chat}=fixture(t);chat('chzzk','private-a','Saved private update',2100);records.saveObservations(engine);const base=fs.readFileSync(records.file);fs.writeFileSync(records.observations,'fixture damaged database');const restored=new RecordStore(root,storage);assert.throws(()=>restored.load(),error=>error.code==='OBSERVATIONS_CORRUPT');assert.deepEqual(fs.readFileSync(records.file),base);assert.equal(new Engine(restored.load({observations:false})).audience.lastChats.get('chzzk:private-a').text,'!join');
});

test('observation-only checkpoints preserve corrected participation clocks and remaining time through restart',t=>{
 const {records,storage,root}=fixture(t),{RoundClocks}=require('../electron/round-clocks.cjs');
 for(const shift of [-3600000,3600000]){
  let wall=10000000,mono=0;const options={wall:()=>wall,mono:()=>mono},engine=new Engine({}, {roundClocks:new RoundClocks(null,options)});
  engine.audience.startRaffle({title:'Clock',platforms:['chzzk'],entryMode:'any',keyword:'',subscribersOnly:false,excludeWinners:false,timerSeconds:60},wall);
  const chat=text=>engine.ingest({platform:'chzzk',userId:'viewer',text,id:text,timestamp:wall},wall);
  chat('Join');records.save(engine.checkpoint());wall+=2000;mono+=2000;wall+=shift;chat('After clock correction');assert.equal(records.canSaveObservations(engine),true);records.saveObservations(engine);
  wall+=500;mono+=500;const saved=new RecordStore(root,storage).load(),restored=new Engine(saved,{roundClocks:new RoundClocks(saved.roundClocks,options)});
  assert.equal(restored.roundNow(restored.audience.raffle),10002500);assert.equal(restored.audience.lastChats.get('chzzk:viewer').text,'After clock correction');assert.equal(restored.roundClocks.wallDeadline(restored.audience.raffle,restored.audience.raffle.endsAt)-wall,57500);
 }
});

test('retired-journal cleanup failure keeps YouTube deletion pending without resurrecting its rows',t=>{
 const {records,engine,chat,reload}=fixture(t);chat('chzzk','private-a','Kept private update',2100);chat('youtube','private-a','Deleted private update',2200);records.saveObservations(engine);const unlink=fs.unlinkSync;fs.unlinkSync=file=>{if(file===records.observations)throw Error('fixture journal unlink locked');return unlink(file);};
 try{records.save(stripYoutubeRecords(records.load()));assert.ok(records.cleanupError);assert.equal(reload().audience.lastChats.has('youtube:private-a'),false);assert.equal(reload().audience.lastChats.get('chzzk:private-a').text,'Kept private update');assert.throws(()=>cleanRecordRecovery(records),/fixture journal unlink/);}finally{fs.unlinkSync=unlink;}
 cleanRecordRecovery(records);assert.equal(fs.existsSync(records.observations),false);
});

test('an unexpected directory cannot redirect private journal reads, writes or recovery cleanup',t=>{
 const {records,engine,chat}=fixture(t);fs.mkdirSync(records.observations);chat('chzzk','private-a','Private update',2100);assert.throws(()=>records.saveObservations(engine),/저장 경로/);assert.throws(()=>records.load(),error=>error.code==='OBSERVATIONS_CORRUPT');assert.equal(engine.observationChanges.size,1);assert.equal(fs.readdirSync(records.observations).length,0);
});
