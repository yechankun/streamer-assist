// Archive timestamps have millisecond precision. Convert the user's minutes
// once, before any endpoint adds them to an absolute time or compares offsets.
export function minuteOffset(value) {
  if (value == null || String(value).trim() === '') return undefined;
  const minutes = Number(value), milliseconds = minutes * 60000;
  // Keep invalid bounds invalid for the existing server-side range validation.
  return Number.isFinite(minutes) && minutes >= 0 ? Math.round(milliseconds) : milliseconds;
}
