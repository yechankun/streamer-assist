const {createHash}=require('node:crypto');
const {rankedCounts}=require('./ranked-counts.cjs');
// Full identities for long phrases remain bounded hashes. Only the ten most
// repeated long originals retain a display string; ties keep first-seen order.
class RepeatCounts extends Map{
  constructor(saved=[],texts=[]){super(saved);this.texts=new Map(texts);this.orders=new Map([...this.keys()].map((key,index)=>[key,index]));}
  accept(value){
    const text=value.trim().toLowerCase().replace(/\s+/g,' ');if(!text)return true;
    const long=text.length>200,key=long?'h:'+createHash('sha256').update(text).digest('hex'):'s:'+text;
    if(!this.has(key)){if(this.size>=10000)return false;this.orders.set(key,this.size);}
    const count=(this.get(key)||0)+1;this.set(key,count);
    if(long&&count>1){
      if(!this.texts.has(key)&&this.texts.size>=10){
        let worst;for(const candidate of this.texts.keys())if(!worst||this.get(candidate)<this.get(worst)||this.get(candidate)===this.get(worst)&&this.orders.get(candidate)>this.orders.get(worst))worst=candidate;
        if(count<this.get(worst)||count===this.get(worst)&&this.orders.get(key)>this.orders.get(worst))return true;
        this.texts.delete(worst);
      }
      this.texts.set(key,text);
    }
    return true;
  }
  ranked(){return rankedCounts(this,10,1).flatMap(row=>{
    const text=row.text.startsWith('s:')?row.text.slice(2):row.text.startsWith('h:')?this.texts.get(row.text):row.text;
    return text==null?[]:[{text,count:row.count}];
  });}
}
module.exports={RepeatCounts};
