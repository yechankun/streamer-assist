const prefix="streamer-assist-roulette-",documentPrefix=prefix+"document.",versionKey=prefix+"library-version";
import {readRouletteCaches as readStoredRoulettes,clearRouletteCaches as clearStoredRoulettes} from '../electron/roulette-cache-cleanup.mjs';
type Context={id:string;draft:Record<string,unknown>;rouletteGeneration?:number;rouletteDocumentGeneration?:number};
const version=()=>{const value=Number(localStorage.getItem(versionKey));return Number.isSafeInteger(value)&&value>=0?value:0;};
const legacyKey=(field:string,id:string)=>prefix+field+(id==='roulette'?'':'.'+id);
function parse(text:string|null){try{return text?JSON.parse(text):null;}catch{return null;}}
export function cacheRouletteField(context:Context,key:string,value:unknown){
  if(key!=='roulette.items'&&key!=='roulette.title')return;
  try{
    const generation=context.rouletteGeneration||0,documentGeneration=context.rouletteDocumentGeneration||0;
    if(version()>generation)return;
    const old=parse(localStorage.getItem(documentPrefix+context.id));if(old?.generation>documentGeneration)return;
    const draft:Record<string,unknown>=old?.generation===documentGeneration&&old?.libraryGeneration===generation&&!old.removed?{...old.draft}:{
      'roulette.title':context.draft['roulette.title']??localStorage.getItem(legacyKey('title',context.id))??'',
      'roulette.items':context.draft['roulette.items']??parse(localStorage.getItem(legacyKey('items',context.id)))??[{name:'',weight:1},{name:'',weight:1}]};
    draft[key]=value;
    delete draft['roulette.view'];
    const items=Array.isArray(draft['roulette.items'])?draft['roulette.items']:[];
    if(!old&&!draft['roulette.title']&&!items.some((item:{name?:string;weight?:number;weightDraft?:string})=>item.name||item.weight!==1||item.weightDraft!==undefined&&item.weightDraft!=='1'))return;
    // Cache a whole document atomically, before submitting its field to the
    // host. A failed host write still leaves the user's latest local edits.
    localStorage.setItem(documentPrefix+context.id,JSON.stringify({generation:documentGeneration,libraryGeneration:generation,draft}));
  }catch{}
}
export function readRouletteCaches(){
  try{return readStoredRoulettes(localStorage);}catch{return{generation:0,documents:[]};}
}
export function clearRouletteCaches(generation:number){
  try{clearStoredRoulettes(localStorage,generation);}catch{}
}
