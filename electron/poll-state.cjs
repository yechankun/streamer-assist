function restoreLegacyTally(poll){
  // Old engines archived the response counts without a final-tally flag or
  // recording ownership field. Keep their provenance distinct from new API
  // confirmations; never upgrade an explicit missing/provisional modern tally.
  if(!poll||poll.mode!=='native'||poll.active!==false||Object.hasOwn(poll,'recordingId')||Object.hasOwn(poll,'youtubeTallyFinal')||poll.pendingYoutubeFinal||poll.youtubeTallyUnavailable||!poll.youtubeId||!Number.isFinite(poll.openedAt)||!Number.isFinite(poll.closedAt)||poll.closedAt<poll.openedAt||!Array.isArray(poll.options)||!Array.isArray(poll.youtubeCounts)||poll.youtubeCounts.length!==poll.options.length||!poll.youtubeCounts.length||!poll.youtubeCounts.every(n=>Number.isSafeInteger(n)&&n>=0))return false;
  poll.youtubeTallyFinal=true;poll.youtubeTallySource='legacy-stored';return true;
}
function archivePoll(state,poll){
  if(!poll?.id||poll.active!==false)return;
  const result=structuredClone(poll),index=state.pollResults.findIndex(row=>row.id===result.id);
  if(index<0)state.pollResults.push(result);else state.pollResults[index]=result;
  const session=result.recordingId&&(state.current?.id===result.recordingId?state.current:state.sessions.find(row=>row.id===result.recordingId));
  if(session){session.polls||=[];const index=session.polls.findIndex(row=>row.id===result.id);if(index<0)session.polls.push(structuredClone(result));else session.polls[index]=structuredClone(result);}
}
function finalizePoll(poll,now){
  const pending=poll.pendingYoutubeFinal;
  if(pending){
    if(pending.counts){poll.youtubeCounts=pending.counts.slice();poll.youtubeTallyFinal=true;delete poll.youtubeTallyUnavailable;delete poll.youtubeTallySource;}
    else{poll.youtubeTallyFinal=false;if(pending.unavailable)poll.youtubeTallyUnavailable=true;}
    poll.youtubeClosed=true;delete poll.pendingYoutubeFinal;
  }
  // Native votes remain open at YouTube until its close is confirmed. Its
  // requested timer is not evidence of the server's actual closed state.
  if(poll.active!==false||!Number.isFinite(poll.closedAt))poll.closedAt=Math.min(poll.closedAt??now,now,poll.closingAt??now,poll.mode==='native'?now:poll.endsAt??now);
  delete poll.closingAt;delete poll.closingSequence;poll.active=false;return poll;
}
function endPoll(state,now){if(state.poll)archivePoll(state,finalizePoll(state.poll,now));}
module.exports={archivePoll,finalizePoll,endPoll,restoreLegacyTally};
