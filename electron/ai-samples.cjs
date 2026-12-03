const { createHash } = require('node:crypto');

function slot(seed, upper) {
  return createHash('sha256').update(seed).digest().readUInt32LE(0) % upper;
}
function availableViewers(row) {
  if (Array.isArray(row.sources)) return row.sources.some(source =>
    Number.isSafeInteger(source.count) && source.count >= 0 && source.available !== false);
  return Number.isSafeInteger(row.viewers) && row.viewers >= 0;
}

// Bound each reservoir independently so frequent telemetry cannot erase a
// rare chat/donation or the only successful viewer observation.
class EventSamples {
  constructor(limit) { this.limit = limit; this.groups = new Map(); this.total = 0; }
  get length() { return Math.min(this.total, this.limit); }
  accept(row, seed) {
    const key = row.type === 'viewers' ? availableViewers(row) ? 'available' : 'unavailable' : row.type;
    let group = this.groups.get(key);
    if (!group) this.groups.set(key, group = { rows: [], seen: 0 });
    this.total++; group.seen++;
    if (group.rows.length < this.limit) group.rows.push(row);
    else { const index = slot(seed, group.seen); if (index < this.limit) group.rows[index] = row; }
  }
  selected() {
    const rows = key => this.groups.get(key)?.rows || [];
    const valid = rows('available'), unknown = rows('unavailable'), viewers = [];
    for (let i = 0; i < Math.max(valid.length, unknown.length); i++) {
      if (valid[i]) viewers.push(valid[i]);
      if (unknown[i]) viewers.push(unknown[i]);
    }
    const groups = [rows('chat'), rows('donation'), viewers], selected = [];
    for (let i = 0; selected.length < this.length; i++)
      for (const group of groups) if (group[i] && selected.length < this.limit) selected.push(group[i]);
    return selected;
  }
}

// Byte-budget reduction keeps one record of every observed type and one
// successful viewer observation. If even those cannot fit, fail explicitly.
function removableSample(rows) {
  const counts = new Map(); let available = 0;
  for (const row of rows) { counts.set(row.type, (counts.get(row.type) || 0) + 1); if (row.type === 'viewers' && availableViewers(row)) available++; }
  let selected = -1, largest = -1;
  rows.forEach((row, index) => {
    if (counts.get(row.type) <= 1 || row.type === 'viewers' && availableViewers(row) && available <= 1) return;
    const bytes = Buffer.byteLength(JSON.stringify(row));
    if (bytes > largest) { selected = index; largest = bytes; }
  });
  return selected;
}

module.exports = { EventSamples, removableSample };
