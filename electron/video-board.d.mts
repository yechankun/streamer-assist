type Span={start:number;end:number};
type Sample={at:number;score:number;light:number;look:Uint8Array};
export function sheetCounts(ranges:Span[]):number[];
export function fingerprint(pixels:Uint8ClampedArray):Uint8Array;
export function boardTimes(range:Span & {cues:number[]},points:Sample[],dialogue:[number,number,string,number?][]|undefined,limit:number):number[];
