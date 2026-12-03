type Session = {id:string;title?:string;startedAt:number};
export function sessionTimeLabel(session:Session):string;
export function sessionLabel(session:Session):string;
export function sessionExportStem(session:Session):string;
