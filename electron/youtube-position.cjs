const POSITION_MAX_AGE=require('./youtube-consent.cjs').RETENTION_DAYS*86400000;
function youtubePosition(value,now=Date.now()){
  if(value?.version!==1||!['channelId','liveChatId'].every(key=>typeof value[key]==='string'&&value[key])||
    !['openedAt','committedAt'].every(key=>Number.isSafeInteger(value[key])&&value[key]>=0)||value.committedAt<=now-POSITION_MAX_AGE||
    value.pageToken!=null&&typeof value.pageToken!=='string')return null;
  return{version:1,channelId:value.channelId,liveChatId:value.liveChatId,pageToken:value.pageToken||null,openedAt:value.openedAt,committedAt:value.committedAt};
}
function boundYoutubePosition(value,channelId,liveChatId,now=Date.now()){
  const position=youtubePosition(value,now);
  return position&&position.channelId===channelId&&position.liveChatId===liveChatId?position:null;
}
function sameYoutubePosition(a,b){return a===b||!!a&&!!b&&['version','channelId','liveChatId','pageToken','openedAt'].every(key=>a[key]===b[key]);}
module.exports={youtubePosition,boundYoutubePosition,sameYoutubePosition,POSITION_MAX_AGE};
