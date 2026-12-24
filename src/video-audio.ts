import { AudioBufferSink, EncodedPacketSink, type InputAudioTrack } from "mediabunny";
import { packetClock } from "../electron/video-seams.mjs";

// Some Windows AAC decoders output a continuous sample clock across a
// missing group of packets. A seek into the same track then starts on a
// different clock. Detect holes using container PTS, without loading audio
// payloads twice. Decoders that already honor PTS need no correction.
export async function* sourceAudio(track:InputAudioTrack,start:number,end:number,signal:AbortSignal){
  const gaps:{at:number;resume:number}[]=[];
  if(await track.getCodec()==="aac"){
    const packets=new EncodedPacketSink(track);
    const options={metadataOnly:true};
    const first=await packets.getPacket(start,options)??undefined;
    let prev:number|undefined;
    for await(const packet of packets.packets(first,undefined,options)){
      signal.throwIfAborted();
      if(packet.timestamp>=end)break;
      if(prev!==undefined&&packet.timestamp-prev>.07)gaps.push({at:prev,resume:packet.timestamp});
      prev=packet.timestamp;
    }
  }
  const sourceTimestamp=packetClock(gaps);
  for await(const sample of new AudioBufferSink(track).buffers(start,end)){
    signal.throwIfAborted();
    const timestamp=sourceTimestamp(sample.timestamp,sample.buffer.duration);
    if(timestamp>=end)break;
    yield {timestamp,buffer:sample.buffer};
  }
}
