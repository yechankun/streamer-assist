export type ResultPage = { start: number; text: string };
const segments = new Intl.Segmenter("ko", { granularity: "grapheme" });

// Measure the display without changing the source copied from the result.
export function paginateResult(text: string, width: number, rows: number, measure: (text: string) => number): ResultPage[] {
  if (!text) return [{ start: 0, text: "" }];
  const parts = [...segments.segment(text)], ends: number[] = [];
  const tab = Math.max(1, measure("    "));
  const size = (line: string) => {
    const chunks = line.split("\t"); let x = 0;
    for (let i = 0; i < chunks.length; i++) { x += measure(chunks[i]); if (i + 1 < chunks.length) x = (Math.floor(x / tab) + 1) * tab; }
    return x;
  };
  let start = 0, index = 0, lastBreak = -1, line = "";
  while (index < parts.length) {
    const part = parts[index];
    if (/^(?:\r\n|\r|\n)$/.test(part.segment)) {
      ends.push(part.index + part.segment.length); start = ++index; lastBreak = -1; line = ""; continue;
    }
    if (index > start && size(line + part.segment) > Math.max(1, width)) {
      const next = lastBreak > start ? lastBreak : index;
      ends.push(parts[next].index); index = start = next; lastBreak = -1; line = ""; continue;
    }
    line += part.segment;
    if (/^\s+$/u.test(part.segment)) lastBreak = index + 1;
    index++;
  }
  if (ends.at(-1) !== text.length) ends.push(text.length);
  const pages: ResultPage[] = []; let offset = 0;
  for (let row = 0; row < ends.length; row += Math.max(1, rows)) {
    const end = ends[Math.min(ends.length, row + Math.max(1, rows)) - 1];
    pages.push({ start: offset, text: text.slice(offset, end) }); offset = end;
  }
  while (pages.length > 1 && !pages.at(-1)!.text.trim()) {
    const tail = pages.pop()!; pages[pages.length - 1].text += tail.text;
  }
  return pages;
}

export function pageAtOffset(pages: ResultPage[], offset: number) {
  let page = 0;
  while (page + 1 < pages.length && pages[page + 1].start <= offset) page++;
  return page;
}
