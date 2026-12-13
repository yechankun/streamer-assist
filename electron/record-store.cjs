const fs = require("node:fs");
const path = require("node:path");
const {randomBytes,randomUUID}=require('node:crypto');
const {checkpointContext,JOURNAL_NAME,readJournal,writeJournal,removeJournal}=require('./record-observations.cjs');
const {saveChatObservation,applyChatObservations}=require('./chat-openings.cjs');
const {RECOVERY_TEMP,envelope,recover,writeSlot,clearStaged}=require('./record-recovery.cjs');
// Preserve the existing on-disk encoding and fsync boundary without also
// materializing a second complete copy of the encrypted session as a string.
function writeEncrypted(file, bytes) {
  const block = 3 * 32768; // Only the last base64 block may contain padding.
  if (bytes.length <= block) return fs.writeFileSync(file, bytes.toString("base64"), { flush: true });
  const fd = fs.openSync(file, "w");
  try {
    for (let i = 0; i < bytes.length; i += block) {
      let pending = bytes.toString("base64", i, i + block);
      while (pending.length) {
        const written = fs.writeSync(fd, pending, null, "latin1");
        if (!written) throw Error("방송 기록 파일을 끝까지 쓰지 못했습니다.");
        pending = pending.slice(written);
      }
    }
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}
class RecordStore {
  constructor(directory, storage) {
    this.directory = path.resolve(directory);
    this.storage = storage;
    this.file = path.join(this.directory, "records.enc");
    this.legacy = path.join(this.directory, "sessions.json");
    this.observations=path.join(this.directory,JOURNAL_NAME);this.binding=null;this.context=null;this.retiredJournal=false;
  }
  available() {
    return (
      this.storage.isEncryptionAvailable() &&
      (process.platform !== "linux" ||
        this.storage.getSelectedStorageBackend?.() !== "basic_text")
    );
  }
  load({observations=true,recoverPending=false}={}) {
    let value;
    if (fs.existsSync(this.file)) {
      if (!this.available())
        throw new Error(
          "암호화 기록을 여는 Windows 보안 저장소를 사용할 수 없습니다.",
        );
      value=JSON.parse(
        this.storage.decryptString(
          Buffer.from(fs.readFileSync(this.file, "utf8"), "base64"),
        ),
      );
    }else value=fs.existsSync(this.legacy)?JSON.parse(fs.readFileSync(this.legacy,'utf8')):{};
    this.recoveryClock=Math.max(this.recoveryClock||0,Number.isSafeInteger(value.recordRecovery?.sequence)?value.recordRecovery.sequence:0);
    if(recoverPending)value=recover(this,value);
    delete value.recordRecovery;
    if (fs.existsSync(this.file)||value.audience) {
      this.historyGeneration=value.historyGeneration;
      this.binding=value.recordObservations||null;delete value.recordObservations;
      if(this.binding&&(this.binding.version!==1||!/^[a-f0-9-]{36}$/.test(this.binding.id)||!/^[a-f0-9]{64}$/.test(this.binding.key)))throw Error('최신 채팅 암호화 정보를 확인하세요.');
      if(observations&&fs.existsSync(this.observations))try{
        const journal=readJournal(this.observations,this.binding);this.retiredJournal=journal.retired;
        if(!journal.retired){applyChatObservations(value,journal.rows);if(journal.roundClocks)value.roundClocks=journal.roundClocks;}
      }catch{throw Object.assign(Error('최신 채팅 복원 정보를 읽지 못했습니다. 기존 방송 기록과 저장소를 보존했습니다.'),{code:'OBSERVATIONS_CORRUPT'});}
      return value;
    }
    return value;
  }
  save(value,options={}) {
    let temporary=options.temporary??this.file+'.tmp';
    const generation=value.historyGeneration||this.historyGeneration;
    if(temporary!==this.file+'.tmp'&&(path.dirname(temporary)!==this.directory||!/^records\.enc\.clear-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp$/i.test(path.basename(temporary))))
      throw Error('허용되지 않은 기록 저장 경로입니다.');
    if(options.temporary===undefined&&value[checkpointContext]===null)temporary=this.file+'.stage.tmp';
    if (!this.available())
      throw new Error(
        "Windows 보안 저장소를 사용할 수 없어 기록을 저장하지 못했습니다.",
      );
    const binding=value.audience||this.binding?{version:1,id:randomUUID(),key:randomBytes(32).toString('hex')}:null;
    const intent=envelope(this,value);if(options.temporary!==undefined){intent.applied=false;intent.markers=[];}
    const encrypted = this.storage.encryptString(JSON.stringify({
      ...value, ...(generation ? { historyGeneration: generation } : {}),
      ...(binding ? { recordObservations: binding } : {}), recordRecovery: intent,
    }));
    const writing=writeSlot(this,intent.applied);
    try{const stat=fs.lstatSync(writing);if(!stat.isFile()||stat.isSymbolicLink())throw Error('임시 기록 경로를 확인하세요.');}catch(error){if(error.code!=='ENOENT')throw error;}
    writeEncrypted(writing, encrypted);this.recoveryPending=true;fs.renameSync(writing,temporary);
    const legacyFiles=[];
    // Preserve a recoverable encrypted copy before removing the old plaintext.
    for (const name of fs
      .readdirSync(this.directory)
      .filter((n) => /^sessions\.json(?:\.corrupt-\d+)?$/.test(n))) {
      const original = path.join(this.directory, name);
      const backup = path.join(
        this.directory,
        "records-legacy-" + name + ".enc",
      );
      const content = JSON.stringify({
        rawLegacyDataBase64: fs.readFileSync(original).toString("base64"),
      });
      const tempBackup = backup + ".tmp";
      fs.writeFileSync(
        tempBackup,
        this.storage.encryptString(content).toString("base64"),
        {flush:true},
      );
      fs.renameSync(tempBackup, backup);
      legacyFiles.push(original);
    }
    fs.renameSync(temporary,this.file);
    this.historyGeneration=generation;
    this.binding=binding;this.context=value[checkpointContext]||null;this.context?.acknowledge();this.retiredJournal=true;
    // Once the primary checkpoint is committed, cleanup cannot turn that
    // successful state transition into a reported failure.
    this.cleanupError='';
    this.recoveryPending=false;
    try{clearStaged(this,{committed:true});}catch{this.cleanupError='이전 임시 기록 정리를 다시 시도합니다.';}
    try{removeJournal(this.observations);removeJournal(this.observations+'.tmp');}catch{this.cleanupError='이전 최신 채팅 저장소 정리를 다시 시도합니다.';}
    for(const original of legacyFiles)try{fs.unlinkSync(original);}catch{this.cleanupError='이전 평문 기록을 정리하지 못했습니다.';}
  }
  canSaveObservations(owner){return!!this.binding&&this.context?.owner===owner.checkpointOwner&&this.context.revision===owner.revision-owner.observationRevision;}
  saveObservations(owner){
    if(!this.canSaveObservations(owner))throw Error('전체 방송 상태를 먼저 저장하세요.');
    if(!this.available())throw Error('Windows 보안 저장소를 사용할 수 없어 최신 채팅을 저장하지 못했습니다.');
    const rows=[...owner.observationChanges].map(key=>saveChatObservation(owner.audience,key)).filter(Boolean);
    const clocks=owner.roundClocks?.checkpoint([owner.poll,owner.audience.raffle,owner.audience.donationPoll]);
    if(rows.length||clocks)writeJournal(this.observations,this.binding,rows,clocks);
    owner.observationChanges.clear();this.retiredJournal=false;
  }
  clearObservationRecovery(){
    if(fs.existsSync(this.observations)&&!this.retiredJournal){const journal=readJournal(this.observations,this.binding);if(!journal.retired&&(journal.rows.length||journal.roundClocks))throw Error('최신 채팅 변경분을 전체 기록에 저장한 뒤 정리하세요.');}
    removeJournal(this.observations);removeJournal(this.observations+'.tmp');
  }
  backupCorrupt() {
    const file = fs.existsSync(this.file) ? this.file : this.legacy;
    if (fs.existsSync(file))
      fs.copyFileSync(file, file + ".corrupt-" + Date.now());
  }
  clearRecovery() {
    if(this.recoveryPending===true)throw Error('임시 저장 변경분을 전체 기록에 저장한 뒤 정리하세요.');
    this.clearObservationRecovery();
    this.clearStagedRecovery();
    for (const name of fs.readdirSync(this.directory))
      if (
        (/^records(?:-legacy-.+)?\.enc(?:\.corrupt-\d+|\.tmp)?$/.test(name)||/^sessions\.json(?:\.corrupt-\d+)?$/.test(name)) &&
        name !== "records.enc"
      )
        fs.unlinkSync(path.join(this.directory, name));
  }
  clearStagedRecovery(){clearStaged(this,{committed:this.recoveryPending===false});}
}
module.exports = { RecordStore };
