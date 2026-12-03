import type { TimelineAnalysis } from "./timeline-types";

export function visibleChatMinutes(bins: TimelineAnalysis["bins"], duration: number, from?: number, to?: number) {
  const firstObserved = bins.reduce((first, bin) => Math.min(first, bin.minute), 0);
  const lastObserved = bins.reduce((last, bin) => Math.max(last, bin.minute), firstObserved);
  const start = from == null ? firstObserved : Math.ceil(from);
  const end = to == null ? Math.max(start, lastObserved, Math.floor(Math.max(0, duration) / 60000)) : Math.floor(to);
  const first = Math.max(start, end - 99);
  if (first > end) return [];
  const counts = new Map(bins.filter(bin => bin.minute >= first && bin.minute <= end).map(bin => [bin.minute, bin.chats]));
  const peak = Math.max(1, ...counts.values());
  // Iterate the bounded display window, including minutes with no matching chat.
  return Array.from({ length: end - first + 1 }, (_, index) => {
    const minute = first + index, chats = counts.get(minute) || 0;
    return { minute, chats, height: chats / peak * 100 };
  });
}
