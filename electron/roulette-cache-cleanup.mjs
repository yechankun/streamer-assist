// This exact function runs in the renderer and in a host-initiated scrub. Keep
// it self-contained so the host can execute it without exposing a new IPC API.
export function readRouletteCaches(storage) {
  const prefix='streamer-assist-roulette-',documentPrefix=prefix+'document.',documents=new Map();
  const rawVersion=Number(storage.getItem(prefix+'library-version')),generation=Number.isSafeInteger(rawVersion)&&rawVersion>=0?rawVersion:0;
  const parse=text=>{try{return text?JSON.parse(text):null;}catch{return null;}};
  const keyOf=(field,id)=>prefix+field+(id==='roulette'?'':'.'+id);
  for(const key of Object.keys(storage))if(key.startsWith(documentPrefix)){
    const value=parse(storage.getItem(key));if(value?.libraryGeneration!==generation||typeof value.draft?.['roulette.title']!=='string'||!Array.isArray(value.draft?.['roulette.items']))continue;
    const id=key.slice(documentPrefix.length);documents.set(id,{id,generation:Number(value.generation)||0,draft:{'roulette.title':value.draft['roulette.title'],'roulette.items':value.draft['roulette.items']}});
  }
  for(const key of Object.keys(storage))for(const field of ['items','title']){
    const base=prefix+field;if(key!==base&&!key.startsWith(base+'.'))continue;
    const id=key===base?'roulette':key.slice(base.length+1);if(documents.has(id))continue;
    documents.set(id,{id,generation:0,draft:{'roulette.title':storage.getItem(keyOf('title',id))||'','roulette.items':parse(storage.getItem(keyOf('items',id)))}});
  }
  return{generation,documents:[...documents.values()]};
}
export function clearRouletteCaches(storage,generation) {
  const prefix='streamer-assist-roulette-',versionKey=prefix+'library-version';
  if((Number(storage.getItem(versionKey))||0)>=generation)return;
  for(const key of Object.keys(storage))if(key.startsWith(prefix)&&key!==versionKey){
    if(key.startsWith(prefix+'document.')){
      let value;try{value=JSON.parse(storage.getItem(key));}catch{}
      if(Number.isSafeInteger(value?.libraryGeneration)&&value.libraryGeneration>=generation)continue;
    }
    storage.removeItem(key);if(storage.getItem(key)!==null)throw Error('이전 룰렛 화면 저장소 정리를 완료하지 못했습니다.');
  }
  storage.setItem(versionKey,String(generation));
  if(storage.getItem(versionKey)!==String(generation))throw Error('룰렛 초기화 상태를 저장하지 못했습니다.');
}
export function purgeRouletteCaches(storage,generation,documents) {
  const prefix='streamer-assist-roulette-',version=Number(storage.getItem(prefix+'library-version'))||0;
  if(version>generation)return;
  for(const document of documents){
    if(!document||!(/^[a-zA-Z0-9_-]{1,80}$/).test(document.id)||!Number.isSafeInteger(document.generation)||document.generation<0)throw Error('룰렛 정리 범위를 확인하세요.');
    const retiredGeneration=document.libraryGeneration??generation;
    if(version>retiredGeneration)continue;
    const suffix=document.id==='roulette'?'':'.'+document.id,key=prefix+'document.'+document.id;
    storage.removeItem(prefix+'items'+suffix);storage.removeItem(prefix+'title'+suffix);
    let old;try{old=JSON.parse(storage.getItem(key));}catch{}
    // An equal/newer generation contains edits made after the old data was
    // retired. A delayed scrub must not erase that new manual document.
    if(old?.libraryGeneration>retiredGeneration||old?.libraryGeneration===retiredGeneration&&old?.generation>=document.generation)continue;
    const marker=JSON.stringify({generation:document.generation,libraryGeneration:retiredGeneration,removed:true});
    storage.setItem(key,marker);
    if(storage.getItem(key)!==marker)throw Error('룰렛 화면 저장소 정리를 완료하지 못했습니다.');
  }
}
