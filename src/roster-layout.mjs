export const nameGap=16;
export function fittingNames(widths,available,rows){
  let row=1,used=0;
  for(let index=0;index<widths.length;index++){
    const next=used?used+nameGap+widths[index]:widths[index];
    if(next>available&&used){if(++row>rows)return index;used=widths[index];}
    else used=next;
  }
  return widths.length;
}
export function rosterWindow(width,height,fontSize){
  const rowHeight=Math.ceil(fontSize*1.3)+12,rows=Math.max(1,Math.floor((height+4)/(rowHeight+4)));
  const badge=Math.min(44,Math.max(18,fontSize*.72));
  // Even an empty/zero-width name occupies its badge and button padding. This
  // bounds the needed data by viewport geometry, independently of IPC batch size.
  const minimumWidth=Math.min(width,Math.ceil(badge+18));
  const capacity=rows*Math.max(1,Math.floor((width+nameGap)/(minimumWidth+nameGap)));
  return{rowHeight,rows,badge,capacity};
}
export function previousNameStart(widths,available,rows){
  let low=0,high=widths.length;
  while(low<high){
    const middle=Math.floor((low+high)/2);
    if(fittingNames(widths.slice(middle),available,rows)===widths.length-middle)high=middle;
    else low=middle+1;
  }
  return low;
}
// Decide from the whole panel, before a footer can reduce the measured area.
export function rosterPageRows(widths,width,height,fontSize,total,offset,controlsSpace){
  const full=rosterWindow(width,height,fontSize).rows;
  const fitsAll=offset===0&&widths.length>=total&&fittingNames(widths,width,full)>=total;
  return fitsAll?full:rosterWindow(width,Math.max(0,height-controlsSpace),fontSize).rows;
}
