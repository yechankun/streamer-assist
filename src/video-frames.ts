export type Shot = {at: number; data: string};
export function clock(ms:number) {
  const value = Math.floor(Math.abs(ms) / 1000);
  return (ms < 0 ? "−" : "") + [Math.floor(value/3600), Math.floor(value/60)%60, value%60]
    .map(n => String(n).padStart(2,"0")).join(":");
}
export function readClock(value:string) {
  const match = /^([-−+]?)(\d{1,3}):([0-5]?\d):([0-5]?\d)$/.exec(value.trim());
  if (!match) return null;
  const seconds = Number(match[2])*3600 + Number(match[3])*60 + Number(match[4]);
  return (match[1] && match[1]!=="+" ? -1 : 1) * seconds * 1000;
}
export const clamp = (n:number, min:number, max:number) => Math.max(min, Math.min(n,max));

// A player that lost its decoder loads again and stays where it was.
export function reload(video:HTMLVideoElement) {
  const {currentTime,paused}=video;
  video.autoplay=!paused;
  video.load();
  video.currentTime=currentTime;
}

function ready(video:HTMLVideoElement, event:string, signal:AbortSignal) {
  return new Promise<void>((resolve,reject) => {
    const done = () => { clear(); resolve(); };
    const fail = () => { clear(); reject(new Error("영상 장면을 읽지 못했습니다. 재생 가능한 파일인지 확인해 주세요.")); };
    const clear = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort",fail);
      video.removeEventListener("error",fail);
      video.removeEventListener(event,done);
    };
    const timer = window.setTimeout(fail,15000);
    signal.addEventListener("abort",fail,{once:true});
    video.addEventListener("error",fail,{once:true});
    video.addEventListener(event,done,{once:true});
    if (signal.aborted) fail();
  });
}

export function shotTimes(from:number,to:number,count:number) {
  const length=Math.max(1,Math.min(count,Math.ceil((to-from)/450)));
  return Array.from({length},(_,i)=>Math.floor(from+(i+0.5)*(to-from)/length));
}

// Use an isolated, muted decoder. Sequential bounded seeks leave the player's
// position, soundtrack and play state alone even for multi-hour recordings.
export async function extractShots(url:string, from:number, to:number, count:number, signal:AbortSignal) {
  const decoder = document.createElement("video");
  decoder.crossOrigin = "anonymous";
  decoder.muted = true;
  decoder.preload = "auto";
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d",{alpha:false});
  if (!ctx) throw Error("미리보기를 만들 수 없습니다.");
  try {
    decoder.src = url;
    await ready(decoder,"loadeddata",signal);
    const scale = Math.min(1, 640 / Math.max(decoder.videoWidth, decoder.videoHeight));
    canvas.width = Math.max(1,Math.round(decoder.videoWidth*scale));
    canvas.height = Math.max(1,Math.round(decoder.videoHeight*scale));
    const times = shotTimes(from,to,count);
    const length = times.length;
    const result:Shot[] = [];
    for (const at of times) {
      signal.throwIfAborted();
      decoder.currentTime = at/1000;
      await ready(decoder,"seeked",signal);
      ctx.drawImage(decoder,0,0,canvas.width,canvas.height);
      let data = "";
      for (const quality of [.79,.62,.45,.3,.18]) {
        data = canvas.toDataURL("image/jpeg",quality).split(",")[1];
        if (data && data.length * length <= 1780000) break;
      }
      if (!data || data.length * length > 1780000) throw Error("장면 용량이 큽니다. 장면 수를 줄여 주세요.");
      result.push({at,data});
    }
    return result;
  } finally {
    decoder.removeAttribute("src");
    decoder.load();
    canvas.width = canvas.height = 0;
  }
}
