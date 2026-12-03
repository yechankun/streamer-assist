function retryAfterDelay(headers,now=Date.now()){
  const raw=headers?.get('retry-after')?.trim();if(!raw)return null;
  if(/^\d+(?:\.\d+)?$/.test(raw)){const delay=Number(raw)*1000;return Number.isSafeInteger(Math.ceil(delay))&&delay<=8640000000000000-now?delay:null;}
  if(!/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(raw))return null;
  const deadline=Date.parse(raw),serverDate=Date.parse(headers?.get('date'));
  return Number.isFinite(deadline)?Math.max(0,deadline-(Number.isFinite(serverDate)?serverDate:now)):null;
}
module.exports={retryAfterDelay};
