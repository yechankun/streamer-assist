export function rouletteColorSlot(item,index) {
  return Number.isInteger(item.colorSlot)&&item.colorSlot>=0&&item.colorSlot<12?item.colorSlot:index;
}
export function normalizeRouletteColors(items) {
  const used=new Set();
  return items.map((item,index)=>{
    let slot=rouletteColorSlot(item,index);
    if(used.has(slot))slot=Array.from({length:12},(_,number)=>number).find(number=>!used.has(number));
    used.add(slot);const {colorSlot,...value}=item;
    return slot===index?value:{...value,colorSlot:slot};
  });
}
