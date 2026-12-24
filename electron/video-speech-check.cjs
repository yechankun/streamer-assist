"use strict";

// Recognition evidence is local and short lived. Only a verified line (or
// an empty time interval, never a second guess) crosses the IPC boundary.
const key=s=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
function quality(text,tokens){
  const word=key(text);
  const pa=/(?:안내(?:말씀|방송)(?:드리|드립|입니다)|(?:방문객|관람객|고객|탑승객|승객)여러분(?:께|들|안녕)|(?:안전선|질서유지|안전거리|통행|입장|퇴장|탑승|이동).{0,15}(?:협조|바랍니다|주시기바랍|주시기부탁))/.test(word);
  // The same stem with changing particles also appears in decoder loops.
  const words=text.split(/\s+/);
  const stems=words.map(w=>key(w).replace(/([가-힣]{2,})(에서|에게|은|는|이|가|을|를)$/u,"$1"));
  const loop=/(.{3,24})\1{3,}/u.test(word)||/^(.{9,})\1$/u.test(word)||
    stems.some((s,i)=>s.length>=2&&s===stems[i+1]&&s===stems[i+2]&&
      (s===stems[i+3]||new Set(words.slice(i,i+3)).size===3));
  const noise=!word||/^(?:silence|inaudible|music|applause|박수소리|음악소리|이시각세계였습니다)$|^(?:한글자막by|자막제공|中文字幕|字幕提供)/.test(word);
  const probs=(tokens??[]).filter(t=>typeof t?.text==="string"&&!t.text.startsWith("[_")&&key(t.text)&&
    Number.isFinite(t.p)&&t.p>=0&&t.p<=1).map(t=>t.p);
  const mean=probs.length?Math.exp(probs.reduce((n,p)=>n+Math.log(Math.max(.0001,p)),0)/probs.length):null;
  const weak=probs.filter(p=>p<.25).length;
  return {word,mean,unsafe:pa||loop||noise,risky:mean!==null&&(mean<.61||weak>=2&&weak>=probs.length*.18)};
}

// A different spectral balance and a fresh decoder context help distinguish
// stable speech from guesses under PA/reverb. Never modify the source audio.
function speechBand(pcm){
  const samples=new Int16Array(pcm),out=new Int16Array(samples.length);
  let y=0;
  for(let i=0;i<samples.length;i++){
    y=samples[i]-(samples[i-1]||0)+.94*y;
    out[i]=Math.min(32767,Math.max(-32768,Math.round(y*1.6)));
  }
  return out.buffer;
}

// One decode may place a sentence across two segments. Compare text only
// within the same time span and do not accept a common short interjection
// as corroboration for the whole sentence.
function agrees(word,other){
  if(!other||!word)return false;
  if(word===other)return true;
  if(word.length<5||other.length<5)return false;
  if(other.includes(word)&&other.length<=word.length*1.6)return true;
  const pairs=new Map();
  for(let i=1;i<word.length;i++){
    const pair=word.slice(i-1,i+1);
    pairs.set(pair,(pairs.get(pair)||0)+1);
  }
  let same=0;
  for(let i=1;i<other.length;i++){
    const pair=other.slice(i-1,i+1),n=pairs.get(pair);
    if(n){pairs.set(pair,n-1);same++;}
  }
  return 2*same>=.75*(word.length+other.length-2);
}
// Compare speech-band energy against the surrounding four seconds. A low
// volume alone is not a reason to reject a quiet speaker on a clean track.
function levelsFor(pcm){
  const s=new Int16Array(pcm),levels=[];
  for(let i=0;i<s.length;i+=320){
    let power=0;
    for(let j=i+2;j<Math.min(i+320,s.length);j++)power+=(s[j]-s[j-2])**2;
    levels.push(10*Math.log10(1+power/318));
  }
  return levels;
}
const percentile=(values,p)=>values.sort((a,b)=>a-b)[Math.floor(values.length*p)]??0;
function contrast(levels,offset){
  return (a,b)=>{
    const lo=Math.floor((a-offset)/20),hi=Math.ceil((b-offset)/20);
    const around=levels.slice(Math.max(0,lo-220),lo).concat(levels.slice(hi,hi+220));
    if(around.length<20)return Infinity;
    return percentile(levels.slice(lo,hi),.85)-percentile(around,.5);
  };
}

// Decoder loops also alternate two plausible phrases, each with high
// confidence. Bound the search and keep genuine short repetitions.
function loops(rows,scores){
  const bad=new Set();
  for(let i=0;i<rows.length;i++){
    const words=new Map();
    for(let j=i;j<Math.min(i+14,rows.length);j++){
      const word=scores.get(rows[j]).word;
      if(!word)break;
      if(j>i&&rows[j][0]-rows[j-1][1]>(words.size===1&&words.has(word)?3500:1500))break;
      words.set(word,(words.get(word)||0)+1);
      if(words.size>2)break;
      const duration=rows[j][1]-rows[i][0];
      if(duration>=8500&&j-i>=6||words.size===1&&duration>=5000&&
         (word.length>=8&&j-i>=2||word.length>=2&&j-i>=4)){
        for(let n=i;n<=j;n++){
          // A real first or last turn next to a long loop isn't part of it.
          if(words.get(scores.get(rows[n]).word)>1)bad.add(rows[n]);
        }
      }
    }
  }
  return bad;
}
function assessment(rows,stats,window){
  const cut=new Set(rows);
  const bad=loops(stats.original,stats.scores);
  const strength=window&&contrast(window.levels??=levelsFor(window.pcm),window.start);
  return stats.original.map(row=>{
    const [a,b]=row;
    const q=stats.scores.get(row);
    // Long, nearly empty Whisper windows are common with music and PA.
    const sparse=b-a>4500&&q.word.length<(b-a)/650;
    const rushed=q.word.length>=5&&/^[가-힣]+$/u.test(q.word)&&b-a<q.word.length*64;
    const low=q.mean!==null&&q.mean<.7&&strength&&strength(a,b)<(q.mean<.5?4:2.5);
    // A quiet voice can be identifiable in both takes. Require agreement
    // instead of throwing it away before the verification pass can hear it.
    const rejected=!cut.has(row)||bad.has(row)||q.unsafe||rushed;
    return {row,...q,risky:q.risky||!!low,loop:bad.has(row),unsafe:rejected||sparse,wide:sparse&&!rejected};
  });
}
function needsCheck(primary){
  return primary.some(p=>!p.unsafe&&p.risky&&p.mean>=.35);
}
function verify(primary,second=[]){
  const out=[];
  let j=0;
  for(const {row,word,mean,unsafe,risky} of primary){
    const [a,b]=row;
    if(b<=a)continue;
    let keep=!unsafe&&!risky;
    if(!unsafe&&risky&&mean>=.35){
      while(j<second.length&&second[j].row[1]<=a)j++;
      const candidates=[];
      for(let k=j;k<second.length&&second[k].row[0]<b;k++){
        const alt=second[k], [lo,hi]=alt.row;
        if(Math.min(hi,b)-Math.max(lo,a)<.45*Math.min(b-a,hi-lo))continue;
        // Two weak guesses of one syllable spread across several seconds
        // of crowd audio are not evidence that somebody answered a question.
        const drawnOut=word.length===1&&b-a>=1800&&mean<.5&&alt.mean<.6;
        if(alt.unsafe||alt.mean===null||alt.mean<.36||drawnOut){candidates.length=0;break;}
        candidates.push(alt.word);
      }
      keep=agrees(word,candidates.join(""));
    }
    if(keep)out.push(row);
    else if(out.at(-1)?.[2]===""&&a-out.at(-1)[1]<=250)out.at(-1)[1]=b;
    else out.push([a,b,""]);
  }
  return out;
}

// A long block may contain an excellent exchange, several minutes of PA,
// and another exchange. Give separate foreground passages fresh contexts.
// Loudness can nominate a passage, never verify the words.
function recoveryWindows(window,rows,primary=[],limit=4){
  const duration=window.pcm.byteLength/32;
  const known=rows.filter(r=>r[2]);
  if(duration<24000||known.reduce((n,[a,b])=>n+b-a,0)>duration*.55)return [];
  const levels=window.levels??=levelsFor(window.pcm);
  const repeats=primary.filter(p=>p.loop);
  const candidates=[];
  for(let i=0;i+200<levels.length;i+=25){
    const at=window.start+(i+100)*20;
    if(known.some(([a,b])=>a<at+1800&&b>at-1800))continue;
    const nearby=levels.slice(Math.max(0,i-300),i).concat(levels.slice(i+200,i+500));
    const floor=percentile(nearby,.5);
    if(floor<32)continue;
    const part=levels.slice(i,i+200);
    const peak=percentile(part,.9);
    const loop=repeats.some(p=>p.row[0]<=at&&p.row[1]>at);
    const score=peak-(floor+percentile(part,.18))*.5+(loop?1:0);
    if(score<6||peak-floor<4)continue;
    const near=known.some(([a,b])=>a<at+7000&&b>at-7000);
    candidates.push({score:score+Number(near),at,loop});
  }
  const out=[];
  for(const {at,loop} of candidates.sort((a,b)=>b.score-a.score)){
    const from=Math.min(Math.max(0,at-window.start-(loop?5000:7000)),duration-14000);
    const start=window.start+from;
    if(out.some(p=>Math.abs(p.start-start)<12000))continue;
    out.push({start,pcm:window.pcm.slice(from*32,(from+14000)*32),loop});
    if(out.length>=Math.min(limit,Math.ceil(duration/30000)))break;
  }
  return out;
}
function recoveryWindow(window,rows,primary){return recoveryWindows(window,rows,primary,1)[0];}

// Simultaneous speakers sometimes lock both long decodes into emitting a
// dash every two seconds. Shift the decoder context twice inside the longest
// such dropout. No words from a rejected line participate in this retry.
function dropoutWindows(window,rows,primary){
  let span,best;
  for(const {word,row:[a,b]} of primary){
    if(word){span=undefined;continue;}
    if(!span||a-span.end>450)span={start:a,count:0};
    span.end=b;
    span.count++;
    if(span.count<4||b-span.start<17000||best&&b-span.start<=best.end-best.start)continue;
    if(!rows.some(([lo,hi,text])=>text&&key(text).length>=4&&
       (hi<=span.start&&span.start-hi<=8000||lo>=b&&lo-b<=8000)))continue;
    best={...span};
  }
  if(!best)return [];
  const middle=(best.start+best.end)/2;
  const left=Math.min(best.end-17000,Math.max(best.start,Math.round((middle-6000)/500)*500));
  if(rows.some(([a,b,text])=>text&&a<left+14000&&b>left+3000))return [];
  return [left,left+3000].map(start=>{
    const offset=(start-window.start)*32;
    return {start,pcm:window.pcm.slice(offset,offset+14000*32)};
  });
}

async function recoverDropout(window,rows,primary,read){
  const [early,late]=dropoutWindows(window,rows,primary);
  if(!early)return rows;
  const first=await read(early);
  const candidates=first.filter(p=>!p.unsafe&&p.mean>=.45&&p.word.length>=3&&p.row[0]>=late.start);
  if(!candidates.length)return rows;
  const second=await read(late);
  // Overlapping voices may shift one boundary. Require the words and a
  // close onset, or two strong readings ending on the very same syllable.
  const matches=(p,s)=>!s.unsafe&&s.mean>=.45&&s.word===p.word&&
    (Math.abs(p.row[0]-s.row[0])<=800||p.word.length>=5&&Math.min(s.mean,p.mean)>=.8&&
      Math.abs(p.row[1]-s.row[1])<=150&&Math.abs(p.row[0]-s.row[0])<=1200);
  const confirmed=candidates.filter(p=>second.some(s=>matches(p,s)));
  const result=recover(rows,confirmed,second);
  // A quick reply can disappear into the next speaker at the right edge.
  // Give one adjacent question/answer a fresh context. It must still match
  // an independent reading before any of its words enter the transcript.
  const reply=candidates.find(p=>p.mean>=.8&&p.word.length>=4&&!confirmed.includes(p)&&
    !result.some(([a,b,text])=>text&&a<p.row[1]&&b>p.row[0])&&
    confirmed.some(q=>q.word.length>=4&&q.row[1]<=p.row[0]&&p.row[0]-q.row[1]<=500&&
      /[?？]|(?:왜|누가|어디|언제|어떻게)/.test(q.row[2]+p.row[2])));
  if(!reply)return result;
  const start=Math.min(window.start+window.pcm.byteLength/32-14000,
    Math.max(window.start,Math.round((reply.row[0]-5500)/500)*500));
  if(Math.min(Math.abs(start-early.start),Math.abs(start-late.start))<1000)return result;
  const offset=(start-window.start)*32;
  const other=await read({start,pcm:window.pcm.slice(offset,offset+14000*32)});
  return recover(result,[reply],other.filter(s=>matches(reply,s)));
}

// A host may clarify an earlier remark after a pause filled by other
// voices. The filtered take can hear that sentence when the initial one
// cannot. Start fresh from the previous confirmed turn, not the noise.
// This nominates one window only. Its words still need two matching takes.
function followUpWindow(window,rows,other){
  const known=rows.filter(r=>r[2]);
  if(!known.length)return;
  const end=window.start+window.pcm.byteLength/32;
  let best;
  for(const {row:[a,b],word,mean,unsafe} of other){
    if(unsafe||mean<.65||word.length<6||b-a>7500||b-a<600)continue;
    const prev=known.findLast(([,hi])=>hi<=a);
    if(!prev||a-prev[1]>10000||b-prev[0]>16500||known.some(([lo,hi])=>lo<b&&hi>a))continue;
    const earlier=key(prev[2]);
    const shared=Array.from({length:word.length-1},(_,i)=>word.slice(i,i+2)).some(pair=>earlier.includes(pair));
    const score=mean+Number(shared)*.3+Math.min(14,word.length)*.02;
    if(best&&best.score>=score)continue;
    const start=Math.max(window.start,Math.round((prev[0]-300)/100)*100);
    const stop=Math.min(end,b+1500);
    if(stop-start>=3000)best={start,stop,score};
  }
  if(best)return {start:best.start,pcm:window.pcm.slice((best.start-window.start)*32,(best.stop-window.start)*32)};
}
function recover(rows,local,check){
  const out=rows.slice();
  const matches=local.map(({row:[a,b,text],word,mean,unsafe})=>{
    const question=word.length>=3&&/[?？]/.test(text);
    if(unsafe||mean<(question ? .30 : .36)||word.length<2||b-a<320||b-a>7500)return;
    for(const p of check){
      if(p.mean<.36||Math.max(a,p.row[0])>=Math.min(b,p.row[1]))continue;
      // An otherwise credible long timestamp can corroborate a narrower
      // reading, but is never itself inserted into the edit.
      if(p.wide&&word===p.word&&mean>=.7&&p.mean>=.7&&word.length>=5&&
         Math.abs(a-p.row[0])<1500)return {...p,position:p.row[0],exact:true};
      if(p.unsafe)continue;
      const overlap=Math.min(b,p.row[1])-Math.max(a,p.row[0]);
      if(Math.abs(p.row[0]-a)<2200&&overlap>=.4*Math.min(b-a,p.row[1]-p.row[0])){
        if(p.word===word)return {...p,position:p.row[0],exact:true};
        if(word.length>=6&&p.word.length>=6&&Math.abs(word.length-p.word.length)<=1&&
           word.replace(/^[아어난]/,"")===p.word.replace(/^[아어난]/,""))
          return {...p,position:p.row[0]};
      }
      // The verification pass sometimes joins several turns. Match whole
      // clauses, never arbitrary substrings in a longer claim.
      const clauses=p.row[2].split(/[.!?。！？]+/u).map(key).filter(Boolean);
      const index=clauses.findIndex(s=>s===word||word.length>=5&&"아"+s===word);
      if(index>=0&&clauses.length>1&&clauses.length<=4&&p.row[1]-p.row[0]<=10000)
        return {...p,position:p.row[0]+index,merged:true};
    }
  });
  function strong(i){
    const match=matches[i];
    if(!match)return false;
    const {word,mean}=local[i];
    if(match.merged)return mean>=.8;
    if(match.exact&&word.length>=5&&mean+match.mean>=.96)return true;
    return word.length>=3&&match.mean>=.62&&mean>=.64;
  }
  for(const [i,{row,word}] of local.entries()){
    const [a,b]=row;
    if(!matches[i])continue;
    const question=matches[i].exact&&word.length>=3&&/[?？]/.test(row[2]);
    if(!strong(i)&&![i-1,i+1].some(j=>strong(j)&&local[j].word!==word&&
        Math.max(a,local[j].row[0])-Math.min(b,local[j].row[1])<(question&&j>i?3000:1000)&&
        (matches[j].position-matches[i].position)*(j-i)>0))continue;
    // A long decode sometimes parks the last tokens of a competing guess
    // on the first syllable of the next line. Two high-confidence local
    // readings can move that onset earlier. Keep the original wording, end
    // and every neighbouring turn. This only runs before transcript review.
    const same=out.find(([lo,hi,text])=>lo<b&&hi>a&&key(text)===word);
    let insert=row;
    if(same){
      const shift=same[0]-a;
      if(!matches[i].exact||local[i].mean<.75||matches[i].mean<.75||word.length<3||
         shift<200||shift>1000||Math.abs(a-matches[i].row[0])>180||Math.abs(same[1]-b)>500||
         out.some(([lo,hi,text])=>text&&lo<same[0]&&hi>a))continue;
      insert=[a,same[1],same[2]];
      out.splice(out.indexOf(same),1);
    }else if(out.some(([lo,hi,text])=>text&&(lo<b&&hi>a||key(text)===word&&Math.abs(lo-a)<1600)))continue;
    const end=insert[1];
    for(let i=out.length-1;i>=0;i--){
      const [lo,hi]=out[i];
      if(lo<end&&hi>a)out.splice(i,1,...(lo<a?[[lo,a,""]]:[]),...(hi>end?[[end,hi,""]]:[]));
    }
    out.push(insert);
  }
  return out.sort((a,b)=>a[0]-b[0]);
}
// Revisit the setup of a confirmed exchange if the second take dropped
// its question, or two takes agree on the words but not their boundaries.
// Always compare against the original take again before filling a gap.
function contextWindow(window,accepted,original,second){
  const known=accepted.filter(r=>r[2]);
  const end=window.start+window.pcm.byteLength/32;
  for(const {row:[a,b,text],word,unsafe,mean} of original){
    if(unsafe||mean<.36||word.length<2||known.some(([l,r])=>l<b&&r>a))continue;
    const answer=known.find(([l])=>l>=b&&l-b<3000);
    const question=answer&&/[?？]|^(?:어떤|누가|왜|어디|무엇|어떻게)/.test(text.trim());
    const shorter=second.find(p=>!p.unsafe&&p.word===word&&p.mean>=.55&&p.row[1]>a&&p.row[0]<b&&
      b-a>p.row[1]-p.row[0]+1800);
    if(!question&&!shorter)continue;
    let lo,hi;
    if(question){
      const reply=known.find(([l])=>l>=answer[1]&&l-answer[1]<=1200)??answer;
      lo=a-850;hi=Math.min(lo+12000,reply[1]+200);
    }else{
      lo=shorter.row[0]-1800;hi=shorter.row[1]+2200;
    }
    lo=Math.max(window.start,Math.round(lo/100)*100);hi=Math.min(end,Math.round(hi/100)*100);
    if(hi-lo<2400||hi-lo>12500)continue;
    return {start:lo,pcm:window.pcm.slice((lo-window.start)*32,(hi-window.start)*32)};
  }
}
module.exports={quality,speechBand,assessment,needsCheck,verify,recoveryWindow,recoveryWindows,dropoutWindows,recoverDropout,followUpWindow,recover,contextWindow};
