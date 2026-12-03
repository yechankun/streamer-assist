export const AI_REQUEST_BYTES = 10 * 1024;
export const AI_REQUEST_UNITS = 6000;
export const analysisRequestLimit = mode => mode === 'cli' ? 9 * 1024 - 1 : AI_REQUEST_BYTES;

function pointBytes(point) { return point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4; }
export function utf8Length(value) {
  const text = String(value ?? ''); let bytes = 0;
  for (let i = 0; i < text.length;) { const point = text.codePointAt(i); bytes += pointBytes(point); i += point > 0xffff ? 2 : 1; }
  return bytes;
}
export function clipUtf8(value, maxBytes, maxUnits = Infinity) {
  const text = String(value ?? ''); let bytes = 0, end = 0;
  while (end < text.length) {
    const point = text.codePointAt(end), units = point > 0xffff ? 2 : 1, width = pointBytes(point);
    if (bytes + width > maxBytes || end + units > maxUnits) break;
    bytes += width; end += units;
  }
  return text.slice(0, end);
}
