type Line=[number,number,string];
export function packetClock(gaps:{at:number;resume:number}[]):(decoded:number,duration:number)=>number;
export function alignSpeechTails(lines:Line[],pcm:Int16Array,base:number):Line[];
