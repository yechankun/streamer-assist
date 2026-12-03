// Resolve IPC only after the manager has validated and durably admitted work.
// The long collection/analysis continues independently after that point.
function admitReplayTask(start,onFailure=()=>{}){
  const ready=Promise.withResolvers();let admitted=false,task;
  const accept=()=>{admitted=true;ready.resolve({started:true});};
  try{task=start(accept);}catch(error){ready.reject(error);return ready.promise;}
  void Promise.resolve(task).then(()=>{
    if(!admitted)ready.reject(Error('다시보기 작업을 시작하지 못했습니다.'));
  },error=>{if(admitted)onFailure(error);else ready.reject(error);});
  return ready.promise;
}
module.exports={admitReplayTask};
