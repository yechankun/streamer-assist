const {voteCommand}=require('./vote-input.cjs');
const {platformNames}=require('./participation-platforms.cjs');
const YOUTUBE_CHAT_LIMIT=200;
const segmenter=new Intl.Segmenter('ko',{granularity:'grapheme'});
function elider(value){
  const text=value.replace(/\s+/gu,' ').trim(),segments=Array.from(segmenter.segment(text),row=>row.segment);
  return budget=>{
    if(text.length<=budget)return text;
    if(budget<1)return '';
    let left='',right='',first=0,last=segments.length-1;
    const front=Math.ceil((budget-1)*0.6);
    while(first<=last&&left.length+segments[first].length<=front)left+=segments[first++];
    while(last>=first&&left.length+right.length+segments[last].length+1<=budget)right=segments[last--]+right;
    return left+'…'+right;
  };
}
function fitChatGuide(poll,full,{label,commands,tail}){
  if(!poll.platforms?.includes('youtube')||full.length<=YOUTUBE_CHAT_LIMIT)return full;
  // Commands and rules are immutable. Shorten only descriptive text, preserving
  // both ends and whole graphemes so similar labels keep their distinguishing suffix.
  const fields=[poll.question,...poll.options],cut=fields.map(elider),budgets=fields.map(text=>text.length),values=cut.map((fn,i)=>fn(budgets[i]));
  const render=()=>`[${label}] ${values[0]} | ${commands.map((command,i)=>command+': '+values[i+1]).join(' / ')} | ${tail}`;
  let result=render();
  while(result.length>YOUTUBE_CHAT_LIMIT){
    const longest=Math.max(...budgets),index=budgets.indexOf(longest);
    if(!longest)throw Error('참여 안내의 필수 명령과 규칙이 채팅 길이를 초과합니다.');
    values[index]=cut[index](--budgets[index]);result=render();
  }
  return result;
}
function donationAnnouncement(poll){
  const price=(poll.donation.minimumMicros/1000000).toLocaleString('ko-KR',{maximumFractionDigits:6});
  const targets=platformNames(poll.platforms),where=targets?targets+' ':'';
  const commands=poll.options.map((_,i)=>voteCommand(poll.chatPrefix??'',i+1));
  const rules=price+' '+poll.donation.currency+(poll.donation.plural?'당 1표 · 건별 내림 · 추가 후원은 누적':' 이상 · 1인 1표 · 추가 후원 시 1표만 변경 · 금액 배수 표 유지')+' · 익명 후원 제외';
  const full='[도네 투표] '+poll.question+' | '+poll.options.map((name,i)=>commands[i]+': '+name).join(' / ')+' | '+where+'후원 메시지 앞에 선택 번호 입력 · '+rules;
  return fitChatGuide(poll,full,{label:'도네 투표',commands,tail:where+'후원 메시지 앞에 명령 입력 · '+rules});
}
module.exports={fitChatGuide,donationAnnouncement};
