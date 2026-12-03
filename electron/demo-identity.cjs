function canonicalKey(key){return typeof key==='string'?key.replace(/^demo:raffle-demo-([0-7])$/,'demo:demo-$1'):key;}
function canonicalPerson(person){
  if(person?.platform!=='demo'||typeof person.userId!=='string'||person.key!=='demo:'+person.userId)return person;
  const key=canonicalKey(person.key);
  return key===person.key?person:{...person,key,userId:key.slice(5)};
}
function canonicalDraw(draw){
  if(!draw)return draw;
  const winner=canonicalPerson(draw.winner);
  return winner===draw.winner?draw:{...draw,winner};
}
function normalizeDemoAudience(saved){
  const raffle=saved.raffle;if(!raffle)return saved;
  const oldKey=key=>canonicalKey(key)!==key,oldPerson=person=>canonicalPerson(person)!==person;
  if(!(raffle.candidates||[]).some(oldPerson)&&!(raffle.excludedWinners||[]).some(oldKey)&&!(raffle.draws||[]).some(draw=>oldPerson(draw.winner))&&!oldPerson(raffle.latestDraw?.winner)&&!(saved.raffleReel?.participants||[]).some(oldPerson))return saved;
  const candidates=new Map();
  for(const person of raffle.candidates||[]){
    const normalized=canonicalPerson(person),previous=candidates.get(normalized.key);
    if(!previous||(normalized.profileObservedAt??-Infinity)>(previous.profileObservedAt??-Infinity))candidates.set(normalized.key,normalized);
  }
  let latestDraw=canonicalDraw(raffle.latestDraw),reel=saved.raffleReel;
  if(reel){
    const unique=new Map();for(const person of reel.participants||[]){const normalized=canonicalPerson(person);unique.set(normalized.key,normalized);}
    const winnerKey=reel.id===latestDraw?.id?latestDraw.winner.key:null,winner=unique.get(winnerKey);
    if(winner)unique.delete(winnerKey);
    const participants=[...unique.values(),...(winner?[winner]:[])];
    reel={...reel,participants};
    if(latestDraw?.id===reel.id&&participants.length!==(saved.raffleReel.participants||[]).length)latestDraw={...latestDraw,participantCount:participants.length};
  }
  const draws=(raffle.draws||[]).map(draw=>draw.id===latestDraw?.id?latestDraw:canonicalDraw(draw));
  return{...saved,raffle:{...raffle,candidates:[...candidates.values()],draws,latestDraw,
    ...(Array.isArray(raffle.excludedWinners)?{excludedWinners:[...new Set(raffle.excludedWinners.map(canonicalKey))]}:{})},raffleReel:reel};
}
module.exports={normalizeDemoAudience};
