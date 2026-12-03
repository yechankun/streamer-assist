export function purgeRouletteCaches(storage:Storage,generation:number,documents:{id:string;generation:number;libraryGeneration?:number}[]):void;
export function readRouletteCaches(storage:Storage):{generation:number;documents:{id:string;generation:number;draft:Record<string,unknown>}[]};
export function clearRouletteCaches(storage:Storage,generation:number):void;
