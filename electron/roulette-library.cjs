const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id)&&!['home','settings','timeline','raffle','poll','donation','__proto__','constructor','prototype'].includes(id);
const integer=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const {normalizeRouletteOrigin,youtubeRouletteOrigin}=require('./roulette-origin.cjs');
const {normalizeRouletteColors}=require('./roulette-color-slots.mjs');
function rouletteDraft(value={}) {
  if(!value||typeof value!=='object'||Array.isArray(value))value={};
  const input=Array.isArray(value['roulette.items'])&&value['roulette.items'].length&&value['roulette.items'].length<=12?value['roulette.items']:[{name:'',weight:1},{name:'',weight:1}];
  const items=normalizeRouletteColors(input.map((item,index)=>({id:index+1,name:typeof item?.name==='string'?item.name.slice(0,50):'',weight:typeof item?.weight==='number'&&Number.isFinite(item.weight)?item.weight:1,...(Number.isInteger(item?.colorSlot)&&item.colorSlot>=0&&item.colorSlot<12?{colorSlot:item.colorSlot}:{}),...(typeof item?.weightDraft==='string'?{weightDraft:item.weightDraft.slice(0,100)}:{})})));
  return {'roulette.title':typeof value['roulette.title']==='string'?value['roulette.title'].slice(0,100):'','roulette.items':items,
    'roulette.view':value['roulette.view']==='stage'?'stage':'setup',
    'roulette.lastImport':typeof value['roulette.lastImport']==='string'?value['roulette.lastImport'].slice(0,100):null,
    'roulette.dismissedRun':typeof value['roulette.dismissedRun']==='string'?value['roulette.dismissedRun'].slice(0,100):null,
    ...(value['roulette.origin']!=null||value['roulette.lastImport']?{'roulette.origin':normalizeRouletteOrigin(value['roulette.origin'],value['roulette.lastImport'])}:{})};
}
function meaningful(draft) {return !!draft['roulette.title']||draft['roulette.items'].some(item=>item.name||item.weight!==1||item.weightDraft!==undefined&&item.weightDraft!=='1');}
function mergePurges(rows) {
  const byId=new Map();
  for(const row of rows){const previous=byId.get(row.id);if(!previous||row.libraryGeneration>previous.libraryGeneration||row.libraryGeneration===previous.libraryGeneration&&row.generation>previous.generation)byId.set(row.id,row);}
  return [...byId.values()];
}
function normalizeLibrary(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
  const documents=Object.fromEntries(Object.entries(value.documents||{}).filter(([id,doc])=>validId(id)&&doc&&typeof doc==='object').map(([id,doc])=>{
    const draft=rouletteDraft(doc.purged?{}:doc.draft);if(!doc.purged&&meaningful(draft)&&!draft['roulette.origin'])draft['roulette.origin']={kind:'legacy'};
    return[id,{generation:integer(doc.generation),updated:integer(doc.updated),draft,...(doc.purged?{purged:true}:{})}];
  }));
  const queue=Array.isArray(value.purgeQueue)?mergePurges(value.purgeQueue.filter(row=>validId(row?.id)&&Number.isSafeInteger(row.generation)&&row.generation>=0&&Number.isSafeInteger(row.libraryGeneration)&&row.libraryGeneration>=0).map(row=>({id:row.id,generation:row.generation,libraryGeneration:row.libraryGeneration}))):[];
  return {generation:integer(value.generation),sequence:Math.max(integer(value.sequence),0,...Object.values(documents).map(doc=>doc.updated)),documents,...(queue.length?{purgeQueue:queue}:{})};
}
const libraryOf=value=>normalizeLibrary(value.rouletteLibrary)||{generation:0,sequence:0,documents:{}};
function putDocument(value,id,draft,generation) {
  if(!validId(id))return false;
  const library=libraryOf(value),previous=library.documents[id],saved=rouletteDraft(draft);
  if(!saved['roulette.origin'])saved['roulette.origin']={kind:'manual'};
  if(previous?.purged&&!meaningful(saved))return false;
  if(!previous&&!meaningful(saved))return false;
  const nextGeneration=generation??previous?.generation??0;
  if(previous&&previous.generation===nextGeneration&&JSON.stringify(previous.draft)===JSON.stringify(saved))return false;
  library.documents[id]={generation:nextGeneration,updated:++library.sequence,draft:saved};value.rouletteLibrary=library;return true;
}
function purgeYoutubeLibrary(value,before) {
  const library=libraryOf(value),ids=[],queue=[...(library.purgeQueue||[])];
  for(const[id,document]of Object.entries(library.documents))if(!document.purged&&youtubeRouletteOrigin(document.draft['roulette.origin'],before)){
    ids.push(id);library.documents[id]={generation:document.generation+1,updated:++library.sequence,purged:true,draft:rouletteDraft()};
    queue.push({id,generation:document.generation+1,libraryGeneration:library.generation});
  }
  if(queue.length)library.purgeQueue=mergePurges(queue);
  return{library,ids,purged:pendingRoulettePurges(library),legacy:Object.entries(library.documents).filter(([,doc])=>!doc.purged&&doc.draft['roulette.origin']?.kind==='legacy').map(([id])=>id)};
}
function pendingRoulettePurges(library) {
  return mergePurges([...(library.purgeQueue||[]),...Object.entries(library.documents).filter(([,doc])=>doc.purged).map(([id,doc])=>({id,generation:doc.generation,libraryGeneration:library.generation}))]);
}
module.exports={rouletteDraft,meaningful,normalizeLibrary,libraryOf,putDocument,purgeYoutubeLibrary,pendingRoulettePurges,validRouletteId:validId};
