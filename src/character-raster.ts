import { useSyncExternalStore } from "react";
import corrections from "./assets/characters/pixel-cleanup.json";

type RecordState = { url: string; ready: boolean; promise?: Promise<void>; listeners: Set<() => void>; subscribe: (listener: () => void) => () => void; snapshot: () => string };
const records = new Map<string, RecordState>();
const atlases = corrections.atlases as Record<string, { patches: number[][] }>;

function recordFor(atlas: string, source: string) {
  const key = atlas + "\0" + source;
  let record = records.get(key);
  if (record) return record;
  const patches = atlases[atlas]?.patches ?? [];
  record = { url: source, ready: patches.length === 0, listeners: new Set(), subscribe: () => () => {}, snapshot: () => source };
  const current = record;
  current.snapshot = () => current.url;
  current.subscribe = listener => {
    current.listeners.add(listener);
    if (!current.ready && !current.promise) current.promise = (async () => {
      try {
        const image = new Image(); image.src = source; await image.decode();
        const canvas = document.createElement("canvas"); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d"); if (!context) return;
        context.drawImage(image, 0, 0);
        // Exact native pixels, no smoothing or palette quantization. The small
        // correction list was measured offline; it is never computed in a draw.
        const pixels=context.getImageData(0,0,canvas.width,canvas.height),original=new Uint8ClampedArray(pixels.data);
        for (const [x, y, donorX, donorY] of patches) {
          const target=(y*canvas.width+x)*4,donor=(donorY*canvas.width+donorX)*4;
          for(let channel=0;channel<3;channel++)pixels.data[target+channel]=original[donor+channel];
        }
        context.putImageData(pixels,0,0);
        current.url = canvas.toDataURL("image/png");
      } finally {
        current.ready = true; current.listeners.forEach(notify => notify());
      }
    })().catch(() => { /* The unmodified local art remains usable on canvas failure. */ });
    return () => { current.listeners.delete(listener); };
  };
  records.set(key, current); return current;
}

export function useCharacterRaster(atlas: string, source: string) {
  const record = recordFor(atlas, source);
  const url = useSyncExternalStore(record.subscribe, record.snapshot, () => source);
  return { url, ready: record.ready };
}

export async function waitForCharacterRasters() {
  await Promise.all([...records.values()].map(record => record.promise));
}
