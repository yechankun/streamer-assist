const {dayKey}=require('./timeline-history.cjs');
function matchesDeletedDates(item,deletions){
  const scope=item.preview?.scope||item.scope||{},ids=new Set(scope.sessionId?[scope.sessionId]:scope.sessionIds||item.scopeSessionIds||[]);
  const ranges=item.preview?.sourceRanges;
  if(Array.isArray(ranges))return deletions.some(deletion=>ranges.some(range=>{
    if(range.sessionId!==deletion.id||!Number.isFinite(range.from)||!Number.isFinite(range.to))return false;
    const zone=deletion.timeZone||item.preview?.sourceTimeZone;
    return deletion.dates.some(date=>date>=dayKey(range.from,zone)&&date<=dayKey(range.to,zone));
  }));
  // Older results lack absolute provenance. Keep known elapsed bounds; do not
  // assume that unknown or different calendar zones describe the same day.
  return deletions.some(deletion=>{
    if(ids.size&&!ids.has(deletion.id))return false;
    let from=-Infinity,to=Infinity;
    if(Number.isFinite(deletion.startedAt)){
      if(Number.isFinite(scope.from))from=deletion.startedAt+scope.from;
      if(Number.isFinite(scope.to))to=deletion.startedAt+scope.to;
    }
    return deletion.dates.some(date=>{
      if(Number.isFinite(from)&&date<dayKey(from,deletion.timeZone))return false;
      if(Number.isFinite(to)&&date>dayKey(to,deletion.timeZone))return false;
      if(!deletion.timeZone)return(!scope.dateFrom||date>=scope.dateFrom)&&(!scope.dateTo||date<=scope.dateTo);
      return true;
    });
  });
}
module.exports={matchesDeletedDates};
