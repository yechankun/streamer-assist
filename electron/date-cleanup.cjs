const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {datesOf,dayKey}=require('./timeline-history.cjs');
const ID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// A confirmed deletion rolls forward until derived data and originals agree.
class DateCleanup{
  constructor(root,storage){this.file=path.join(path.resolve(root),'date-cleanup.enc');this.storage=storage;this.pending=null;this.flight=null;this.retryAt=0;}
  regular(file){if(fs.existsSync(file)){const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('날짜 삭제 작업 파일을 확인하세요.');}}
  validate(plan){
    if(!plan||!ID.test(plan.id)||typeof plan.timeZone!=='string'||!['ai','raw','metadata'].includes(plan.phase)||!Array.isArray(plan.targets)||!plan.targets.length)throw Error('날짜 삭제 작업을 확인하세요.');
    dayKey(0,plan.timeZone);
    for(const target of plan.targets)if(!ID.test(target.id)||!Number.isFinite(target.startedAt)||!datesOf(target.dates).length)throw Error('날짜 삭제 대상을 확인하세요.');
    return plan;
  }
  load(){this.regular(this.file);if(!fs.existsSync(this.file))return null;return this.pending=this.validate(JSON.parse(this.storage.decryptString(fs.readFileSync(this.file))));}
  save(plan){
    this.validate(plan);if(!this.storage.isEncryptionAvailable())throw Error('암호화 기록을 사용할 수 없습니다.');
    this.regular(this.file);this.regular(this.file+'.tmp');
    fs.writeFileSync(this.file+'.tmp',this.storage.encryptString(JSON.stringify(plan)),{flush:true});fs.renameSync(this.file+'.tmp',this.file);this.pending=plan;
  }
  begin({targets,timeZone}){if(this.pending)throw Error('이전 날짜 기록 정리를 완료한 뒤 삭제하세요.');this.save({id:randomUUID(),phase:'ai',targets,timeZone});}
  run({purge,remove,finalize}){
    if(this.flight)return this.flight;if(!this.pending)return Promise.resolve();
    this.flight=(async()=>{
      if(this.pending.phase==='ai'){await purge(this.pending);this.save({...this.pending,phase:'raw'});}
      if(this.pending.phase==='raw'){await remove(this.pending);this.save({...this.pending,phase:'metadata'});}
      await finalize(this.pending);
      this.regular(this.file);fs.unlinkSync(this.file);this.pending=null;this.retryAt=0;
    })().catch(error=>{this.retryAt=Date.now()+5000;throw error;}).finally(()=>{this.flight=null;});
    return this.flight;
  }
  forget(){this.pending=null;this.retryAt=0;}
}
module.exports={DateCleanup};
