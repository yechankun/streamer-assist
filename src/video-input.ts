import {CustomSource,Input,MATROSKA,MP4,QTFF,WEBM} from "mediabunny";

const failure=(message:string):never=>{throw Error(message);};
// The existing revocable, local-only protocol checks size and mtime for each range.
// Never materialize a whole broadcast as a Blob or read from an AI-supplied URL.
export function inputFor(url:string,signal:AbortSignal) {
  if (!/^streamer-video:\/\/clip\/[a-f0-9-]+$/.test(url)) failure("영상을 다시 연결해 주세요.");
  const unavailable = "원본 영상을 읽을 수 없습니다. 파일을 다시 연결해 주세요.";
  const source = new CustomSource({
    async getSize(){
      const response = await fetch(url,{method:"HEAD",signal});
      const size = Number(response.headers.get("Content-Length"));
      if(!response.ok || !Number.isSafeInteger(size) || size<=0) failure(unavailable);
      return size;
    },
    async read(start,end){
      const response = await fetch(url,{headers:{Range:"bytes="+start+"-"+(end-1)},signal});
      if(response.status!==206 || !response.body) return failure(unavailable);
      return response.body;
    },
    prefetchProfile:"fileSystem", maxCacheSize:8*1024*1024,
    handleUnhandledError:()=>{}, // cancellation may reject an unused prefetch
  });
  return new Input({source,formats:[MP4,QTFF,WEBM,MATROSKA]});
}
