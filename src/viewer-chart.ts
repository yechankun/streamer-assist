import type { ViewerPoint } from "./timeline-types";

// The monitor normally samples every 30 seconds. Three missed intervals are
// shown as a gap; no observations or zero counts are invented for that interval.
export const viewerGapMs = 90000;
export const orderedViewerPoints = (points: ViewerPoint[]) => [...points].sort((a,b)=>a.timestamp-b.timestamp||(a.seq??0)-(b.seq??0));
export const viewerGapStarts = (points:ViewerPoint[]) => new Set(points.filter((point,i)=>i>0&&point.timestamp-points[i-1].timestamp>viewerGapMs));
export const viewerPlatforms = (points:ViewerPoint[]) => [...new Set(points.flatMap(point=>point.sources.filter(source=>source.live!==false).map(source=>source.platform)))];
export function nearestViewerIndex(points:ViewerPoint[], timestamp:number, seq?:number):number {
  let low=0,high=points.length;
  while(low<high){const middle=(low+high)>>>1;if(points[middle].timestamp<timestamp)low=middle+1;else high=middle;}
  if(seq!==undefined)for(let i=low;i<points.length&&points[i].timestamp===timestamp;i++)if(points[i].seq===seq)return i;
  if(low===points.length)return Math.max(0,low-1);
  return low>0&&timestamp-points[low-1].timestamp<=points[low].timestamp-timestamp?low-1:low;
}
export function unavailableViewerText(point:ViewerPoint, platform:string):string {
  const sources=point.sources.filter(source=>source.platform===platform);
  return platform&&sources.length&&sources.every(source=>source.live===false)?'방송 아님':'조회 불가';
}

export function viewerCount(point: ViewerPoint, platform = ""): number | null {
  const sources = platform ? point.sources.filter(source => source.platform === platform) : point.sources;
  return !sources.length || sources.some(source => (platform && source.live===false) || !source.available || source.count === null)
    ? null : sources.reduce((total, source) => total + (source.count || 0), 0);
}

export function viewerPlatform(points: ViewerPoint[], selected: string): string {
  return viewerPlatforms(points).some(platform=>platform===selected) ? selected : "";
}

export function sampleViewerPoints(points: ViewerPoint[], platform = "", buckets = 300): ViewerPoint[] {
  if (points.length <= buckets) return points;
  const keep = new Set([0, points.length - 1]);
  const counts = points.map(point => viewerCount(point, platform));
  // Each display bucket retains its extrema. Preserve both sides of every
  // unavailable interval so decimation cannot draw a line across missing data.
  for (let i = 1; i < points.length; i++)
    if ((counts[i] === null) !== (counts[i - 1] === null)||points[i].timestamp-points[i-1].timestamp>viewerGapMs) { keep.add(i - 1); keep.add(i); }
  const width = Math.ceil(points.length / buckets);
  for (let start = 0; start < points.length; start += width) {
    let minimum = -1, maximum = -1;
    for (let i = start; i < Math.min(start + width, points.length); i++) {
      const count = counts[i];
      if (count === null) continue;
      if (minimum < 0 || count < counts[minimum]!) minimum = i;
      if (maximum < 0 || count > counts[maximum]!) maximum = i;
    }
    if (minimum >= 0) keep.add(minimum);
    if (maximum >= 0) keep.add(maximum);
  }
  return [...keep].sort((a, b) => a - b).map(index => points[index]);
}
