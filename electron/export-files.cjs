const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const targets=new Map(),pending=new Set();

// Prepare a complete sibling file before replacing the destination. Commit
// ordering is shared by every export format and follows the request order,
// even when an older archive read finishes after a newer export has completed.
function writeExport(file,write,withSnapshot){
  const target=path.resolve(file),key=process.platform==='win32'?target.toLowerCase():target;
  let state=targets.get(key);
  if(!state){state={issued:0,committed:0,active:0,commit:Promise.resolve()};targets.set(key,state);}
  const ticket=++state.issued;state.active++;
  const temporary=path.join(path.dirname(target),'.streamer-assist-'+randomUUID()+'.tmp');
  const perform=async()=>{
    await write(temporary);
    const handle=await fs.open(temporary,'r+');
    try{await handle.sync();}finally{await handle.close();}
    const commit=state.commit.catch(()=>{}).then(async()=>{
      if(ticket<state.committed)return false;
      await fs.rename(temporary,target);state.committed=ticket;return true;
    });
    state.commit=commit;return commit;
  };
  const task=(async()=>{
    try{return await (withSnapshot?withSnapshot(perform):perform());}
    finally{
      try{await fs.rm(temporary,{force:true});}
      finally{if(--state.active===0)targets.delete(key);}
    }
  })();
  pending.add(task);task.then(()=>pending.delete(task),()=>pending.delete(task));return task;
}
async function settleExports(){while(pending.size)await Promise.allSettled([...pending]);}
module.exports={writeExport,settleExports};
