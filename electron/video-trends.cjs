"use strict";
const sax=require("sax");
const day=86400000;
const feeds=[
  {id:"youtube",publisher:"YouTube 한국",url:"https://blog.youtube/intl/ko-kr/rss/",limit:75,
    relevance:/culture-and-trends|creator-of-the-month|웹시리즈|인기 주제|쇼츠|숏폼|트렌드/i},
  {id:"meme",publisher:"Know Your Meme",url:"https://knowyourmeme.com/editorials.rss",limit:35,
    relevance:/memes?|trend|remix|edits?|tiktok|viral|explained/i},
  {id:"editing",publisher:"No Film School",url:"https://nofilmschool.com/feeds/feed.rss",limit:60,
    relevance:/\b(editing|cuts?|cutting|editor|pacing|montage|transitions?|entering a scene|color grading|look library|storytelling|sound design|cinematography|composition|framing|post.production|soundtrack|sound mixing)\b/i},
];
function clean(text,max){
  return text.replace(/<[^>]{0,500}>/g," ").replace(/https?:\/\/\S+/gi," ").replace(/&(?:nbsp|amp|quot|#\d+);/ig," ")
    .replace(/[\u0000-\u001f\u202a-\u202e<>]+/g," ").replace(/\s+/g," ").trim().slice(0,max);
}
function safeArticle(feed,value){
  try{
    const url=new URL(value);
    if(url.protocol!=="https:"||url.origin!==new URL(feed.url).origin||url.username||url.password||url.href.length>500||url.pathname==="/")return;
    if(feed.id==="youtube" && !url.pathname.startsWith("/intl/ko-kr/"))return;
    if(feed.id==="meme" && !url.pathname.startsWith("/editorials/"))return;
    return url.origin+url.pathname;
  }catch{return;}
}
function articles(feed,xml,now=Date.now()){
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))return [];
  const parser=sax.parser(false,{lowercase:true});
  const items=[],seen=new Set();
  let item,tag,depth=0;
  parser.onopentag=({name})=>{
    if(name==="item")item={title:"",pubdate:"",link:"",description:""};
    if(item)depth++;
    tag=depth===2?name:"";
  };
  parser.ontext=parser.oncdata=value=>{
    if(item && Object.hasOwn(item,tag) && item[tag].length<2048)item[tag]+=value.slice(0,2048);
  };
  parser.onclosetag=name=>{
    if(item)depth--;
    tag="";
    if(name!=="item" || !item)return;
    const article=item;item=undefined;
    const stamp=Date.parse(article.pubdate),url=safeArticle(feed,article.link.trim()),title=clean(article.title,140);
    if(!Number.isFinite(stamp)||stamp>now||stamp<now-day*feed.limit ||!url||!title||seen.has(url)||
      !feed.relevance.test(title+" "+url)||/cast your vote|gift guide|sponsored|percent off|firmware|쇼핑 제휴/i.test(title))return;
    if(feed.id==="meme" && /shoot(er|ing)|murder|victim|massacre|suicide|nsfw|racis|bimbof|porn|assault|tragedy|terroris/i.test(title+" "+url))return;
    seen.add(url);
    items.push({category:feed.id,publisher:feed.publisher,url,title,date:new Date(stamp).toISOString().slice(0,10),
      summary:clean(article.description,180)});
  };
  parser.write(xml).close();
  return items.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
}

async function readFeed(feed,fetchImpl){
  // Fixed publisher feeds only. Never turn video data or an AI response into
  // a network address, a search query or a fetch of an embedded asset.
  const response=await fetchImpl(feed.url,{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(5200),
    headers:{accept:"application/rss+xml, application/xml, text/xml"}});
  if(!response.ok||!response.body)throw Error();
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    if((size+=chunk.byteLength)>1024*1024)throw Error();
    chunks.push(chunk);
  }
  return articles(feed,Buffer.concat(chunks).toString("utf8"));
}

let cache,pending;
async function research(){
  if(cache && Date.now()>=cache.at && Date.now()-cache.at<(cache.complete?3*3600000:180000))return cache.rows;
  if(pending)return pending;
  pending=Promise.all(feeds.map(feed=>readFeed(feed,fetch).catch(()=>[]))).then(results=>{
    const rows=results.flat().map((r,i)=>({...r,id:"R"+(i+1)}));
    cache={at:Date.now(),rows,complete:results.every(result=>result.length)};
    return rows;
  }).finally(()=>{pending=undefined;});
  return pending;
}
module.exports={feeds,articles,readFeed,research,safeArticle};
