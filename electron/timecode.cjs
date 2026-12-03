function timecode(ms, signed = false) {
  const s = Math.floor(Math.max(0, signed ? Math.abs(ms) : ms) / 1000);
  return (signed && ms < 0 ? "-" : "") + [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
}
module.exports = { timecode };
