function participantRange({offset=0,limit=30}={}){
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>120)
    throw Error('참여 시청자 명단 범위를 확인하세요.');
  return{offset,limit};
}
function publicParticipant(person){
  return{key:person.key,platform:person.platform,displayName:person.displayName,
    chats:person.chats,donations:person.donations,subscriber:person.subscriber,roles:person.roles,
    firstSeenAt:person.firstSeenAt,lastSeenAt:person.lastSeenAt,nameChanges:person.nameChanges??Math.max(0,(person.names?.length||0)-1)};
}
module.exports={participantRange,publicParticipant};
