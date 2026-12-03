const pad=value=>String(value).padStart(2,'0');
export function sessionTimeLabel(session){
  const at=new Date(session.startedAt);
  return `${at.getFullYear()}-${pad(at.getMonth()+1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}
export function sessionLabel(session){return `${sessionTimeLabel(session)} · ${session.title||'방송 기록'}`;}
export function sessionExportStem(session){return `stream-${sessionTimeLabel(session).replace(' ','-').replaceAll(':','')}-${session.id.slice(0,8)}`;}
