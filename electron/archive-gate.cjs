// An export may span several worker requests. Keep destructive operations out
// of that entire view, while allowing independent exports to read together.
class ArchiveGate {
  constructor() { this.queue = []; this.readers = 0; this.writing = false; }
  read(operation) { return this.run(false, operation); }
  write(operation) { return this.run(true, operation); }
  run(write, operation) {
    return new Promise((resolve, reject) => { this.queue.push({ write, operation, resolve, reject }); this.pump(); });
  }
  start(item) {
    if (item.write) this.writing = true; else this.readers++;
    const finish = (success, value) => {
      if (item.write) this.writing = false; else this.readers--;
      this.pump();
      success ? item.resolve(value) : item.reject(value);
    };
    void Promise.resolve().then(item.operation).then(value => finish(true, value), error => finish(false, error));
  }
  pump() {
    if (this.writing) return;
    if (this.queue[0]?.write) { if (!this.readers) this.start(this.queue.shift()); return; }
    while (this.queue.length && !this.queue[0].write) this.start(this.queue.shift());
  }
}
module.exports = { ArchiveGate };
