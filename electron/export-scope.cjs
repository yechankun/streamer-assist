const {datesOf}=require('./timeline-history.cjs');
const {ChatAnalysis}=require('./chat-analysis.cjs');
const {elapsedRange}=require('./elapsed-range.cjs');
const {searchText}=require('./history-search.mjs');
function exportScope(input={}){
  const range=elapsedRange(input,'내보낼 시간 범위를 확인하세요.');
  const from=Number.isFinite(range.from)?range.from:null,to=Number.isFinite(range.to)?range.to:null;
  const platform=input.platform||'',kind=input.kind||'all',participantKey=input.participantKey||'';
  if(!['','chzzk','youtube','twitch','demo'].includes(platform)||!['all','chat','donation','viewers'].includes(kind))throw Error('내보낼 기록 종류를 확인하세요.');
  if(typeof participantKey!=='string'||participantKey.length>128||input.text!=null&&typeof input.text!=='string')throw Error('내보낼 검색 조건을 확인하세요.');
  const text=searchText(input.text),dates=datesOf(input.dates||[]);
  return from!==null||to!==null||platform||kind!=='all'||participantKey||text||dates.length?{from,to,platform,kind,participantKey,text,dates}:null;
}
// Search matches nicknames as well as messages. Keep the full query for
// filtering only, even when the selected scope has no matching rows.
function exportScopeMetadata(scope, includeIdentity) {
  if (!scope || includeIdentity || (!scope.text && !scope.participantKey)) return scope;
  return {
    ...scope, text: "", participantKey: "",
    ...(scope.text ? { textFiltered: true } : {}),
    ...(scope.participantKey ? { participantFiltered: true } : {}),
  };
}
function inTime(event,session,scope,dayOf){
  const at=(event.timestamp??event.observedAt)-session.startedAt;
  return (scope.from===null||at>=scope.from)&&(scope.to===null||at<=scope.to)&&(!scope.dates.length||scope.dates.includes(dayOf(event)));
}
function scopedEvent(event,session,scope,dayOf){
  if(!['chat','donation','viewers'].includes(event.type)||!inTime(event,session,scope,dayOf))return null;
  if(event.type==='viewers'){
    if(scope.text||scope.participantKey||!['all','viewers'].includes(scope.kind))return null;
    if(!scope.platform)return event;
    const sources=(event.sources||[]).filter(source=>source.platform===scope.platform);
    return sources.length?{...event,sources}:null;
  }
  if(scope.kind!=='all'&&event.type!==scope.kind||scope.platform&&event.platform!==scope.platform||scope.participantKey&&event.participantKey!==scope.participantKey)return null;
  const needle=scope.text.toLocaleLowerCase();
  return !needle||[event.text||'',event.displayName||''].some(value=>value.normalize('NFC').toLocaleLowerCase().includes(needle))?event:null;
}
function scopedMarkers(session,scope,dayOf){
  return (session.markers||[]).filter(marker=>!scope||inTime({timestamp:session.startedAt+marker.at},session,scope,dayOf)&&
    (!scope.platform||!(marker.platform||marker.evidence?.platform)||(marker.platform||marker.evidence?.platform)===scope.platform));
}
function scopedSummary(analysis,session,scope){
  const result=analysis.snapshot();
  result.viewers=[...analysis.viewers].sort((a,b)=>a.timestamp-b.timestamp||a.seq-b.seq).map(point=>({...point,at:point.timestamp-session.startedAt}));
  result.segments=result.bins.map(bin=>({from:bin.minute*60000,to:(bin.minute+1)*60000,chats:bin.chats}));
  result.scope=scope;return result;
}
async function* scopedEvents(journal,session,seq,scope,analysis,includeIdentity){
  let batch=[],previousProfile=null;
  async function* flush(){
    const keys=includeIdentity?[...new Set(batch.map(item=>item.event.participantKey).filter(Boolean))]:[];
    const ids=keys.length&&journal.participantIds?await journal.participantIds(session,keys):null;
    for(const {event,profile}of batch){
      if(event.participantKey){
        const platformUserId=ids?.get(event.participantKey);
        const actor={...profile,type:'participant',key:event.participantKey,platform:event.platform,
          displayName:event.displayName??profile?.displayName??'',subscriber:event.subscriber??profile?.subscriber??null,roles:event.roles??profile?.roles??[],
          observedAt:event.timestamp,...(platformUserId?{platformUserId}:{})};
        analysis.accept(actor,session.startedAt);yield actor;
      }
      analysis.accept(event,session.startedAt);yield event;
    }
    batch=[];
  }
  for await(const event of journal.events(session)){
    if(event.seq>seq)continue;
    if(event.type==='participant'){previousProfile=event;continue;}
    const selected=scopedEvent(event,session,scope,journal.dayOf.bind(journal));
    if(selected)batch.push({event:selected,profile:previousProfile?.key===selected.participantKey?previousProfile:undefined});
    previousProfile=null;
    if(batch.length>=200)yield*flush();
  }
  if(batch.length)yield*flush();
}
function describeExportScope(scope){
  if(!scope)return '전체 범위';
  const names={chzzk:'치지직',youtube:'YouTube',twitch:'Twitch',demo:'테스트'},kinds={chat:'채팅',donation:'후원',viewers:'시청자 수'};
  return [scope.from!==null||scope.to!==null?(scope.from===null?'처음':scope.from/60000)+'~'+(scope.to===null?'끝':scope.to/60000)+'분':'전체 시간',
    scope.platform?names[scope.platform]:'모든 플랫폼',scope.participantKey||scope.participantFiltered?'선택한 시청자':'',scope.text?'검색: '+scope.text.slice(0,32):scope.textFiltered?'검색 조건 적용':'',
    kinds[scope.kind]||'',scope.dates.length?scope.dates.length+'일':''].filter(Boolean).join(' · ');
}
module.exports={exportScope,exportScopeMetadata,describeExportScope,scopedEvent,scopedMarkers,scopedSummary,scopedEvents,ChatAnalysis};
