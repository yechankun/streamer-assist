"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const storageError = () => new Error("AI 저장 폴더의 실제 위치를 확인하지 못했습니다.");

// When a desktop installation also owns the Roaming directory, MSIX can
// resolve the directory to Roaming but its files to the package overlay.
// Only accept the exact mirror of this profile, never an arbitrary redirect.
function packageProfile(userData, localAppData, file, name) {
  if (!localAppData || !path.isAbsolute(localAppData)) throw storageError();
  const packages = path.join(localAppData, "Packages");
  const family = path.relative(packages, file).split(path.sep)[0];
  if (!/^[a-z0-9.-]+_[a-z0-9]{13}$/i.test(family)) throw storageError();
  const profile = path.join(packages, family, "LocalCache", "Roaming", path.basename(userData));
  if (path.relative(path.join(profile, name), file)) throw storageError();
  return profile;
}

function aiStorageRoot(userData, { windowsStore = process.windowsStore, appData = process.env.APPDATA, localAppData = process.env.LOCALAPPDATA } = {}) {
  if (!windowsStore || !appData || path.relative(appData, path.dirname(userData))) return userData;
  const directory = fs.lstatSync(userData);
  if (!directory.isDirectory() || directory.isSymbolicLink()) throw storageError();
  // Use a newly created, empty file rather than trusting an existing cache or
  // a path from settings. The open handle identifies the same file on disk.
  const name = ".ai-location-" + randomUUID();
  const probe = path.join(userData, name);
  const fd = fs.openSync(probe, "wx", 0o600);
  try {
    const actual = fs.realpathSync.native(probe);
    if (!path.relative(probe, actual)) return userData;
    const profile = packageProfile(userData, localAppData, actual, name);
    const handle = fs.fstatSync(fd, { bigint: true });
    const target = fs.lstatSync(actual, { bigint: true });
    if (!target.isFile() || target.isSymbolicLink() || handle.ino !== target.ino || handle.dev !== target.dev ||
        path.relative(profile, fs.realpathSync.native(profile))) throw storageError();
    return profile;
  } finally {
    try { fs.closeSync(fd); } finally { fs.unlinkSync(probe); }
  }
}

module.exports = { aiStorageRoot };
