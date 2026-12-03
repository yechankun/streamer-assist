type RaffleTime={active:boolean;openedAt:number;resumedAt?:number;closedAt?:number;endsAt?:number|null;closingAt?:number;elapsedMs?:number};
export function raffleElapsed(raffle:RaffleTime|null|undefined,now:number):number;
