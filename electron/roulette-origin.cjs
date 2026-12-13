const {rouletteItems}=require('./roulette.cjs');
const platforms=new Set([...Object.keys(require('./platform-info.json')),'demo']);
function normalizeRouletteOrigin(value,lastImport) {
  if(value==null)return lastImport?{kind:'legacy'}:null;
  if(['manual','legacy','unknown'].includes(value?.kind))return{kind:value.kind};
  if(!value||!['poll','donation'].includes(value.kind)||typeof value.id!=='string'||!value.id||value.id.length>80||
    !Array.isArray(value.platforms)||!value.platforms.length||value.platforms.some(platform=>!platforms.has(platform)))return{kind:'legacy'};
  return{kind:value.kind,id:value.id,platforms:[...new Set(value.platforms)],collectedAt:Number.isFinite(value.collectedAt)&&value.collectedAt>=0?value.collectedAt:null};
}
function youtubeRouletteOrigin(origin,before) {
  if(!origin)return false;
  if(origin.kind==='manual'||origin.kind==='legacy')return false;
  if(origin.kind==='unknown')return true;
  return origin.platforms.includes('youtube')&&(before==null||origin.collectedAt==null||origin.collectedAt<=before);
}
// Include platforms retained after a live change or restored from older rounds.
// Both the public scoreboard and the derived wheel must use the same tally.
function pollTally(result) {
  const sources = [...new Set([...(result.platforms || []), ...(result.dataPlatforms || []),
    ...(result.settingsHistory || []).flatMap(row => [...(row.platforms || []), ...(row.config?.platforms || [])])])];
  const native = result.mode === 'native' && sources.includes('youtube');
  const chat = !native || sources.some(platform => platform !== 'youtube');
  const pending = native && (!Array.isArray(result.youtubeCounts) || result.youtubeCounts.length !== result.options.length ||
    (!result.active && !result.youtubeTallyFinal));
  const counts = pending ? null : result.options.map((_, i) =>
    (chat ? result.counts[i] : 0) + (native ? result.youtubeCounts[i] : 0));
  return { sources, counts };
}
function resolveRouletteImport(engine,payload) {
  // Older callers supplied only display values. Keep their import explicitly
  // unclassified instead of treating those values as a trusted source claim.
  if(!payload.result)return{title:payload.title.slice(0,100),items:rouletteItems(payload.items),origin:{kind:'legacy'}};
  const {kind,id}=payload.result;
  if(!['poll','donation'].includes(kind)||typeof id!=='string')throw Error('가져올 투표 결과를 확인하세요.');
  const result=kind==='poll'?engine.poll:engine.audience.donationPoll;
  if(!result||result.id!==id||result.active)throw Error('종료된 현재 투표 결과를 선택하세요.');
  if(result.resultsHidden)throw Error('투표 결과를 공개한 뒤 가져오세요.');
  const {sources,counts}=pollTally(result);
  if(!counts)throw Error('YouTube 집계가 끝난 뒤 가져오세요.');
  const items=rouletteItems(result.options.map((name,index)=>({name,weight:counts[index]})));
  return{title:result.question.slice(0,100),items,origin:normalizeRouletteOrigin({kind,id,platforms:sources,collectedAt:result.openedAt??result.startedAt})};
}
module.exports={normalizeRouletteOrigin,youtubeRouletteOrigin,resolveRouletteImport,pollTally};
