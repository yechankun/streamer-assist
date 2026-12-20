"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { aiStorageRoot } = require("../electron/ai-storage-root.cjs");
const { ComponentManager } = require("../electron/ai-components.cjs");

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sa-ai-msix-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = fs.realpathSync.native(tmp);
  const options = { windowsStore: true, appData: path.join(root, "Roaming"), localAppData: path.join(root, "Local") };
  const user = path.join(options.appData, "streamer-assist");
  const overlay = path.join(options.localAppData, "Packages", "Example.Assist_0123456789abc", "LocalCache", "Roaming", path.basename(user));
  for (const directory of [user, overlay]) fs.mkdirSync(path.join(directory, "ai", "adapters"), { recursive: true });
  return { user, overlay, options };
}

test("unpackaged, custom and non-redirected AI profiles keep their original root", t => {
  const { user, overlay, options } = fixture(t);
  assert.equal(aiStorageRoot(user, { ...options, windowsStore: false }), user);
  assert.equal(aiStorageRoot(overlay, options), overlay);
  assert.equal(aiStorageRoot(user, options), user);
  assert.deepEqual(fs.readdirSync(user), ["ai"]);
});

test("a package overlay shared with an existing Roaming profile resolves to the same file on disk", async t => {
  const { user, overlay, options } = fixture(t);
  const native = fs.realpathSync.native;
  // Reproduce a single Windows file with two names, while the two parent
  // directories remain distinct. Keep the directory and file checks real.
  t.mock.method(fs.realpathSync, "native", file => {
    if (path.dirname(file) !== user) return native(file);
    const target = path.join(overlay, path.basename(file));
    fs.linkSync(file, target);
    return native(target);
  });
  const root = aiStorageRoot(user, options);
  assert.equal(root, overlay);
  assert.deepEqual(fs.readdirSync(user), ["ai"]);
  const manager = new ComponentManager({ root });
  const cache = path.join(overlay, "ai", "adapters", "catalog-cache.json");
  fs.writeFileSync(cache, '{"ok":true}');
  assert.deepEqual(await manager._readJsonFile(cache, manager.adaptersRoot), { ok: true });
  await assert.rejects(manager._readJsonFile(cache, path.join(user, "ai", "adapters")), /escaped its managed directory/);
});

test("a foreign directory or a different file at the expected package location is refused", t => {
  const { user, overlay, options } = fixture(t);
  const native = fs.realpathSync.native;
  let destination;
  t.mock.method(fs.realpathSync, "native", file => {
    if (path.dirname(file) !== user) return native(file);
    const target = path.join(destination, path.basename(file));
    fs.mkdirSync(destination, { recursive: true });
    if (destination === overlay) fs.writeFileSync(target, "");
    else fs.linkSync(file, target);
    return native(target);
  });
  for (destination of [path.join(overlay, "..", "other"), path.join(overlay, "nested"), overlay]) {
    assert.throws(() => aiStorageRoot(user, options), /저장 폴더/);
    assert.deepEqual(fs.readdirSync(user), ["ai"]);
  }
});
