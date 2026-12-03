export type RoundClockPacket={id:string;openedAt:number;time:number}[];
export class RoundClockClient{
 constructor(options?:{mono?:()=>number;wall?:()=>number});
 sync(packet:unknown):void;
 now(id?:string):number;
}
export function syncRoundClocks(packet:unknown):void;
export function roundNow(id?:string):number;
