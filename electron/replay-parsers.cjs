const crypto=require("node:crypto");
const CHZZK_VALIDATION_VERSION=1;
function replayRecordId(platform,kind,id){return 'record:'+platform+':'+crypto.createHash('sha256').update((kind==='donation'?'donation':'chat')+':'+id).digest('hex');}
function hiddenReplay(row){return(row?.msgStatusType||row?.messageStatusType)==='HIDDEN';}
function chzzkMessageIds(row,source){
  if(row?.messageId)return{id:String(row.messageId),legacyIds:[]};
  const profile=replayObject(row?.profile),extras=replayObject(row?.extras),original=Number(row?.messageTime),offset=Number(row?.playerMessageTime),amount=Number(extras.payAmount);
  const anonymous=!!(amount>0&&(extras.isAnonymous||row?.userIdHash==='anonymous'||profile.userIdHash==='anonymous')),userId=anonymous?null:row?.userIdHash||profile.userIdHash||null;
  const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const id=hash([source.videoId,userId,Number.isFinite(original)&&original>0?original:null,Number.isFinite(original)&&original>0?null:offset,row?.messageTypeCode??row?.msgTypeCode??null,row?.content,Number.isFinite(amount)&&amount>0?amount:0]);
  const legacyIds=[row?.extras,extras,JSON.stringify(extras)].map(value=>hash([source.videoId,userId,original,offset,row?.messageTypeCode,row?.content,value]));
  return{id,legacyIds:[...new Set(legacyIds)].filter(value=>value!==id)};
}
function videoReference(input){
  if(typeof input!=="string"||input.length>2048)throw Error("다시보기 주소를 확인하세요.");
  let u;try{u=new URL(input.trim());}catch{throw Error("YouTube·Twitch·치지직 다시보기 주소를 입력하세요.");}
  if(u.protocol!=="https:"||u.username||u.password)throw Error("HTTPS 다시보기 주소를 사용하세요.");
  const host=u.hostname.toLowerCase();let platform,id;
  if(["www.youtube.com","youtube.com","m.youtube.com","youtu.be"].includes(host)){platform="youtube";id=host==="youtu.be"?u.pathname.slice(1):u.searchParams.get("v")||u.pathname.match(/^\/(?:live|shorts)\/([\w-]+)/)?.[1];if(!/^[\w-]{11}$/.test(id||""))throw Error("YouTube 영상 주소를 확인하세요.");}
  else if(["www.twitch.tv","twitch.tv"].includes(host)){platform="twitch";id=u.pathname.match(/^\/videos\/(\d+)\/?$/)?.[1];if(!id)throw Error("Twitch 다시보기 영상 주소를 입력하세요.");}
  else if(host==="chzzk.naver.com"){platform="chzzk";id=u.pathname.match(/^\/video\/(\d+)\/?$/)?.[1];if(!id)throw Error("치지직 다시보기 영상 주소를 입력하세요.");}
  else throw Error("지원하는 다시보기 플랫폼을 선택하세요.");
  return{platform,videoId:id,url:platform==="youtube"?"https://www.youtube.com/watch?v="+id:platform==="twitch"?"https://www.twitch.tv/videos/"+id:"https://chzzk.naver.com/video/"+id};
}
function twitchReplay(row,source){
  if(!row||typeof row._id!=="string"||!row.message)return null;
  const timestamp=Date.parse(row.created_at),offset=Number(row.content_offset_seconds)*1000;
  const text=typeof row.message.body==="string"?row.message.body:(row.message.fragments||[]).map(f=>f.text||"").join("");
  if(!text)return null;
  const estimate=Number(row.message.bits_spent),estimated=Number.isSafeInteger(estimate)&&estimate>0&&estimate<=2147483647;
  return{platform:"twitch",id:row._id,userId:row.commenter?._id||row.commenter?.id||null,name:row.commenter?.display_name||row.commenter?.name||"",text,timestamp:Number.isFinite(timestamp)?timestamp:source.startedAt+offset,replayTimeBasis:Number.isFinite(timestamp)?"platform":"video-offset",subscriber:(row.message.user_badges||[]).some(b=>["subscriber","founder"].includes(b._id)),roles:(row.message.user_badges||[]).map(b=>b._id).filter(Boolean),replay:true,videoId:source.videoId,offsetMs:offset,...(estimated?{replayBitsEstimate:estimate,replayDonationText:'TwitchDownloader 추정: '+estimate+' Bits'}:{})};
}
function chzzkReplay(row,source){
  if(hiddenReplay(row))return null;
  if(typeof row?.content!=="string")throw Error('다시보기 메시지 본문 형식을 확인할 수 없습니다. 같은 페이지에서 다시 시도하세요.');
  const profile = replayObject(row.profile), extras = replayObject(row.extras);
  const offset=row.playerMessageTime==null||row.playerMessageTime===''?NaN:Number(row.playerMessageTime),original=Number(row.messageTime);
  if(!(Number.isFinite(original)&&original>0)&&!(Number.isFinite(offset)&&Number.isFinite(source.startedAt)))throw Error('다시보기 메시지 시각을 확인할 수 없습니다. 같은 페이지에서 다시 시도하세요.');
  const amount=Number(extras.payAmount),donation=Number.isSafeInteger(amount)&&amount>0&&Number.isSafeInteger(amount*1000000);
  const anonymous=donation&&(extras.isAnonymous||row.userIdHash==="anonymous"||profile.userIdHash==="anonymous");
  const userId=anonymous?null:row.userIdHash||profile.userIdHash||null;
  const {id,legacyIds}=chzzkMessageIds(row,source);
  return{platform:"chzzk",id,legacyIds,userId,name:anonymous?"익명 후원":profile.nickname||"",text:row.content,timestamp:Number.isFinite(original)&&original>0?original:source.startedAt+offset,replayTimeBasis:Number.isFinite(original)&&original>0?"platform":"video-offset",subscriber:!anonymous&&profile.subscriptionMonths>0,replay:true,videoId:source.videoId,...(Number.isFinite(offset)?{offsetMs:offset}:{}),...(donation?{kind:"donation",currency:"KRW",amountMicros:amount*1000000,providerType:"replay"}:{})};
}
function replayObject(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
async function *jsonArrayObjects(stream,property="comments",rootObject=false){
  const decoder=new(require("node:string_decoder").StringDecoder)("utf8");
  let inString=false,escaped=false,depth=0,string="",key=null,afterColon=false,targetDepth=null,objectDepth=null,parts=[],found=false;
  for await(const buffer of stream){const chunk=decoder.write(Buffer.isBuffer(buffer)?buffer:Buffer.from(buffer));let start=objectDepth!==null?0:-1;
    for(let i=0;i<chunk.length;i++){const c=chunk[i];
      if(inString){if(escaped){escaped=false;if(objectDepth===null)string+=c;}else if(c==="\\"){escaped=true;if(objectDepth===null)string+=c;}else if(c==='"'){inString=false;if(depth===1&&objectDepth===null)key=string;}else if(objectDepth===null)string+=c;continue;}
      if(c==='"'){inString=true;string="";continue;}
      if(c===':'){afterColon=true;continue;}
      if(c==='['){depth++;if(!rootObject&&afterColon&&key===property&&depth===2){targetDepth=depth;found=true;}afterColon=false;}
      else if(c==='{'){depth++;if(rootObject&&afterColon&&key===property&&depth===2||targetDepth!==null&&depth===targetDepth+1&&objectDepth===null){objectDepth=depth;parts=[];start=i;found=true;}}
      else if(c==='}'){if(objectDepth!==null&&depth===objectDepth){parts.push(chunk.slice(start,i+1));const text=parts.join("");if(text.length>4*1024*1024)throw Error("다시보기 메시지가 너무 큽니다.");yield JSON.parse(text);objectDepth=null;parts=[];start=-1;if(rootObject)return;}depth--;}
      else if(c===']'){if(depth===targetDepth){targetDepth=null;return;}depth--;}
      else if(c===','){afterColon=false;key=null;}
    }if(objectDepth!==null&&start>=0){parts.push(chunk.slice(start));if(parts.reduce((n,p)=>n+p.length,0)>4*1024*1024)throw Error("다시보기 메시지가 너무 큽니다.");}
  }
  if(objectDepth!==null||targetDepth!==null)throw Error("다시보기 채팅 파일이 끝까지 다운로드되지 않았습니다.");
  if(!found&&!rootObject)throw Error("다시보기 채팅 파일의 comments 배열을 확인하세요.");
}
async function jsonObject(stream,property){for await(const value of jsonArrayObjects(stream,property,true))return value;return null;}
module.exports={videoReference,twitchReplay,chzzkReplay,jsonArrayObjects,jsonObject,replayRecordId,chzzkMessageIds,hiddenReplay,CHZZK_VALIDATION_VERSION};
