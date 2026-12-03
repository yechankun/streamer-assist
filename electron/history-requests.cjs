class HistoryRequests {
  constructor(){this.readers=new Map();this.owners=new WeakSet();}
  cancel(owner,readerId){this.readers.get(owner)?.get(readerId)?.abort();}
  async run(owner,readerId,operation){
    if(!readerId)return operation();
    if(typeof readerId!=='string'||readerId.length>100)throw Error('기록 조회 요청을 확인하세요.');
    if(!this.owners.has(owner)){
      this.owners.add(owner);owner.once('closed',()=>{for(const controller of this.readers.get(owner)?.values()||[])controller.abort();this.readers.delete(owner);});
    }
    if(!this.readers.has(owner))this.readers.set(owner,new Map());
    const readers=this.readers.get(owner);readers.get(readerId)?.abort();
    const controller=new AbortController();readers.set(readerId,controller);
    try{const value=await operation(controller.signal);return controller.signal.aborted?{canceled:true}:value;}
    catch(error){if(controller.signal.aborted)return{canceled:true};throw error;}
    finally{if(readers.get(readerId)===controller)readers.delete(readerId);}
  }
}
module.exports={HistoryRequests};
