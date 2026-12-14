const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const UUID='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',ID=new RegExp('^'+UUID+'$','i');
const ROOT_FILE=/^(?:records(?:-legacy-[^\\/]+)?\.enc(?:\.corrupt-\d+|\.tmp)?|records-observations\.sqlite(?:\.tmp)?(?:-journal|-wal|-shm)?|sessions\.json(?:\.corrupt-\d+)?|replay-jobs\.enc(?:\.tmp)?|date-cleanup\.enc(?:\.tmp)?)$/;
const CLEAR_TEMP=new RegExp('^records\\.enc\\.clear-'+UUID+'\\.tmp$','i');
const {RECOVERY_TEMP}=require('./record-recovery.cjs');
const RECEIPT=new RegExp('^\\d{16}-'+UUID+'\\.enc(?:\\.tmp)?$','i');
// The primary checkpoint remains readable until the empty generation commits.
// Rename other owned paths first, so precommit failures can restore them.
class HistoryClear {
  constructor(root,storage,records,{preserveJobIds=()=>[]}={}){this.root=path.resolve(root);this.storage=storage;this.records=records;this.preserveJobIds=preserveJobIds;this.file=path.join(this.root,'history-clear.enc');this.queue=Promise.resolve();this.pendingCleanup=false;this.blocked=false;}
  exclusive(operation){const task=this.queue.then(operation,operation);this.queue=task.catch(()=>{});return task;}
  allowed(relative){return typeof relative==='string'&&relative!=='records.enc'&&(ROOT_FILE.test(relative)||CLEAR_TEMP.test(relative)||RECOVERY_TEMP.test(relative)||relative==='replay-work'||relative==='video-projects'||/^ai\/results\.enc(?:\.tmp(?:-[a-f0-9-]+)?)?$/i.test(relative)||new RegExp('^ai/jobs/'+UUID+'$','i').test(relative)||new RegExp('^timeline-data/(?:'+UUID+'|date-deletion\\.enc(?:\\.tmp)?)$','i').test(relative)||/^timeline-data\/receipts\/(?:(?:unmatched|corrupt|corrupt-unmatched)\/)?[^/]+$/.test(relative)&&RECEIPT.test(relative.split('/').at(-1)));}
  target(relative){
    if(!this.allowed(relative))throw Error('허용되지 않은 기록 정리 경로입니다.');
    const target=path.resolve(this.root,...relative.split('/'));if(!target.startsWith(this.root+path.sep))throw Error('허용되지 않은 기록 정리 경로입니다.');
    let parent=path.dirname(target);
    while(parent!==this.root){if(fs.existsSync(parent)&&fs.lstatSync(parent).isSymbolicLink())throw Error('허용되지 않은 기록 정리 경로입니다.');const next=path.dirname(parent);if(next===parent)throw Error('허용되지 않은 기록 정리 경로입니다.');parent=next;}
    return target;
  }
  stageRoot(plan){if(!ID.test(plan.id))throw Error('기록 정리 작업을 확인하세요.');const target=path.join(this.root,'history-clear-'+plan.id);if(fs.existsSync(target)&&(!fs.lstatSync(target).isDirectory()||fs.lstatSync(target).isSymbolicLink()))throw Error('허용되지 않은 기록 정리 경로입니다.');return target;}
  regular(file,directory=false){const stat=fs.lstatSync(file);if(stat.isSymbolicLink()||!(directory?stat.isDirectory():stat.isFile()))throw Error('허용되지 않은 기록 정리 파일입니다.');}
  collect(){
    const names=[];
    for(const name of fs.readdirSync(this.root))if(ROOT_FILE.test(name)||CLEAR_TEMP.test(name)||RECOVERY_TEMP.test(name)||name==='replay-work'||name==='video-projects')names.push(name);
    const preserved=new Set(this.preserveJobIds());
    for(const [parent,accept]of [['timeline-data',name=>ID.test(name)||/^date-deletion\.enc(?:\.tmp)?$/.test(name)],['timeline-data/receipts',name=>RECEIPT.test(name)],['timeline-data/receipts/unmatched',name=>RECEIPT.test(name)],['timeline-data/receipts/corrupt',name=>RECEIPT.test(name)],['timeline-data/receipts/corrupt-unmatched',name=>RECEIPT.test(name)],['ai',name=>/^results\.enc(?:\.tmp(?:-[a-f0-9-]+)?)?$/i.test(name)],['ai/jobs',name=>ID.test(name)&&!preserved.has(name)]]){
      const folder=path.join(this.root,parent);if(!fs.existsSync(folder))continue;this.regular(folder,true);
      for(const name of fs.readdirSync(folder))if(accept(name))names.push(parent+'/'+name);
    }
    return names.filter(name=>name!=='records.enc').map(relative=>{
      const file=this.target(relative),directory=relative==='replay-work'||relative==='video-projects'||relative.startsWith('ai/jobs/')||relative.startsWith('timeline-data/')&&ID.test(relative.slice(14));
      this.regular(file,directory);return relative;
    });
  }
  write(plan){
    if(!this.storage.isEncryptionAvailable())throw Error('암호화 저장소를 사용할 수 없습니다.');
    for(const file of [this.file,this.file+'.tmp'])if(fs.existsSync(file))this.regular(file);
    fs.writeFileSync(this.file+'.tmp',this.storage.encryptString(JSON.stringify(plan)),{flush:true});fs.renameSync(this.file+'.tmp',this.file);
  }
  read(){
    this.regular(this.file);const plan=JSON.parse(this.storage.decryptString(fs.readFileSync(this.file)));
    if(!ID.test(plan.id)||!Array.isArray(plan.paths)||new Set(plan.paths).size!==plan.paths.length)throw Error('기록 정리 작업을 확인하세요.');
    for(const relative of plan.paths)this.target(relative);this.stageRoot(plan);return plan;
  }
  async stage(plan){const folder=this.stageRoot(plan);fs.mkdirSync(folder);for(const [index,relative]of plan.paths.entries())fs.renameSync(this.target(relative),path.join(folder,String(index)));}
  async cleanup(plan){
    const folder=this.stageRoot(plan);
    if(fs.existsSync(folder)){
      const root=fs.realpathSync(this.root),resolved=fs.realpathSync(folder);if(!resolved.startsWith(root+path.sep))throw Error('허용되지 않은 기록 정리 경로입니다.');
      await fsp.rm(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:100});
    }
    const temp=this.target('records.enc.clear-'+plan.id+'.tmp');if(fs.existsSync(temp)){this.regular(temp);fs.unlinkSync(temp);}
    if(fs.existsSync(this.file)){this.regular(this.file);fs.unlinkSync(this.file);}
    this.pendingCleanup=false;this.blocked=false;
  }
  async rollback(plan){
    const folder=this.stageRoot(plan);
    for(let index=plan.paths.length-1;index>=0;index--){
      const backup=path.join(folder,String(index));if(!fs.existsSync(backup))continue;
      const target=this.target(plan.paths[index]);if(fs.existsSync(target))throw Error('기록 복구 경로가 사용 중입니다. 앱을 다시 실행해 복구하세요.');
      fs.renameSync(backup,target);
    }
    await this.cleanup(plan);
  }
  recover(){return this.exclusive(()=>this.recoverNow());}
  async recoverNow(){
    if(!fs.existsSync(this.file)){this.pendingCleanup=false;this.blocked=false;return{committed:false,pending:false};}
    this.blocked=true;
    const plan=this.read();let generation;
    try{generation=this.records.load().historyGeneration;}catch{this.blocked=true;throw Error('기록 정리 상태를 확인하지 못했습니다. 앱을 다시 실행해 복구하세요.');}
    if(generation===plan.id)return this.finish(plan);
    try{await this.rollback(plan);return{committed:false,pending:false};}catch(error){this.blocked=true;throw error;}
  }
  async finish(plan){try{await this.cleanup(plan);return{committed:true,pending:false};}catch{this.blocked=false;this.pendingCleanup=true;this.retryAt=Date.now()+5000;return{committed:true,pending:true};}}
  execute(commit){return this.exclusive(async()=>{
    const previous=await this.recoverNow();if(previous.pending)throw Error('이전 기록의 파일 정리를 완료한 뒤 삭제하세요.');
    const plan={id:randomUUID(),paths:this.collect()};this.write(plan);
    try{await this.stage(plan);await commit({id:plan.id,temporary:this.target('records.enc.clear-'+plan.id+'.tmp')});}
    catch(error){
      let committed;try{committed=this.records.load().historyGeneration===plan.id;}catch{this.blocked=true;throw Error('기록 정리 상태를 확인하지 못했습니다. 앱을 다시 실행해 복구하세요.');}
      if(committed)return this.finish(plan);
      try{await this.rollback(plan);}catch(rollbackError){this.blocked=true;throw rollbackError;}
      throw error;
    }
    return this.finish(plan);
  });}
}
module.exports={HistoryClear};
