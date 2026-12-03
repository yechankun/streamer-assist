const { DatabaseSync } = require('node:sqlite');
const { createHmac, createHash, randomBytes } = require('node:crypto');
const cleanup = new FinalizationRegistry(db => { try { db.close(); } catch {} });
const different = (left, right) => left && right && !left.equals(right) ? 1 : 0;

// Exact event-time transitions need the observations between late messages,
// not just the last twenty distinct names. Names are HMACs scoped to an actor;
// plaintext names stay in the existing encrypted profile/original records.
class NameHistory {
  constructor({ db, key = randomBytes(32), file = '', through, seed, onWrite = () => {} } = {}) {
    this.owned = !db; this.key = key; this.onWrite = onWrite; this.ordinal = 0;
    this.db = db || new DatabaseSync(file);
    if (this.owned) {
      this.db.exec(file ? 'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA cache_size=-512;' : 'PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-512;');
      cleanup.register(this, this.db, this);
    }
    this.db.exec('CREATE TABLE IF NOT EXISTS name_observations(actor TEXT,at REAL,ordinal REAL,name BLOB,PRIMARY KEY(actor,at,ordinal)) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS name_history_meta(key TEXT PRIMARY KEY,value BLOB);');
    const fingerprint = createHash('sha256').update(key).digest(), previous = this.db.prepare("SELECT value FROM name_history_meta WHERE key='salt'").get();
    if (!previous || !Buffer.from(previous.value).equals(fingerprint)) {
      this.db.exec('DELETE FROM name_observations');
      this.db.prepare("INSERT OR REPLACE INTO name_history_meta VALUES('salt',?)").run(fingerprint);
    }
    this.find = this.db.prepare('SELECT name FROM name_observations WHERE actor=? AND at=? AND ordinal=?');
    this.before = this.db.prepare('SELECT name FROM name_observations WHERE actor=? AND (at,ordinal)<(?,?) ORDER BY at DESC,ordinal DESC LIMIT 1');
    this.after = this.db.prepare('SELECT name FROM name_observations WHERE actor=? AND (at,ordinal)>(?,?) ORDER BY at,ordinal LIMIT 1');
    this.put = this.db.prepare('INSERT OR REPLACE INTO name_observations VALUES(?,?,?,?)');
    if (Number.isFinite(through)) this.db.prepare('DELETE FROM name_observations WHERE ordinal>?').run(through);
    if (Array.isArray(seed)) for (const [actor, at, ordinal, value] of seed) { this.put.run(actor, at, ordinal, Buffer.from(value, 'base64')); this.ordinal=Math.max(this.ordinal,Math.floor(ordinal)); }
  }
  begin() {
    this.onWrite();
    if (this.owned && !this.transaction) { this.db.exec('BEGIN IMMEDIATE'); this.transaction = true; }
  }
  observe(actor, name, at, sequence) {
    if (typeof name !== 'string' || !name || !Number.isFinite(at)) return 0;
    const ordinal = Number.isFinite(sequence) ? sequence : ++this.ordinal + 0.5;
    this.ordinal = Math.max(this.ordinal, Math.floor(ordinal));
    const value = createHmac('sha256', this.key).update(actor + '\0' + name).digest();
    const old = this.find.get(actor, at, ordinal)?.name;
    if (old && Buffer.from(old).equals(value)) return 0;
    const before = this.before.get(actor, at, ordinal)?.name, after = this.after.get(actor, at, ordinal)?.name;
    const left = before && Buffer.from(before), right = after && Buffer.from(after);
    const removed = old ? different(left, Buffer.from(old)) + different(Buffer.from(old), right) : different(left, right);
    const added = different(left, value) + different(value, right);
    this.begin(); this.put.run(actor, at, ordinal, value);
    return added - removed;
  }
  clear() { this.begin(); this.db.exec('DELETE FROM name_observations'); }
  commit() { if (this.owned && this.transaction) { this.db.exec('COMMIT'); this.transaction = false; } }
  snapshot() {
    return this.db.prepare('SELECT actor,at,ordinal,name FROM name_observations ORDER BY actor,at,ordinal').all()
      .map(row => [row.actor, row.at, row.ordinal, Buffer.from(row.name).toString('base64')]);
  }
  close() {
    if (!this.owned || this.closed) return;
    cleanup.unregister(this); if (this.transaction) this.db.exec('ROLLBACK');
    this.db.close(); this.closed = true;
  }
}
module.exports = { NameHistory };
