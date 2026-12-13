// Exercise the production renderer and the normal participation ingress without
// opening a real account, contacting a stream or moving a user's windows.
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn } = require("node:child_process");

async function main() {
  const root = path.resolve(__dirname, "..");
  const args = process.argv.slice(2);
  const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
  const name = option("--name", "current");
  if (!name || !/^[A-Za-z0-9-]+$/.test(name)) throw Error("Use letters, numbers and hyphens for the report name.");
  if (!["index", "output"].every(page => fs.existsSync(path.join(root, "dist", page + ".html"))))
    throw Error("Build the app before running this benchmark.");
  const output = path.join(root, "release", "broadcast-performance-" + name + ".json");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "streamer-broadcast-bench-"));
  const report = path.join(profile, "metrics.json");
  try {
    await new Promise((resolve, reject) => {
      const launch = [path.join(__dirname, "broadcast-benchmark-app.cjs"), "--hidden"];
      if (args.includes("--low-memory")) launch.push("--low-memory");
      if (args.includes("--small")) launch.push("--small");
      const child = spawn(require("electron"), launch, {
        windowsHide: true, cwd: root, stdio: "inherit",
        env: { ...process.env, STREAMER_BENCH_PROFILE: profile, STREAMER_BENCH_REPORT: report },
      });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, 150000);
      child.once("error", error => { clearTimeout(timer); reject(error); });
      child.once("exit", code => {
        clearTimeout(timer);
        if (timedOut) reject(Error("Benchmark timed out"));
        else if (code === 0 && fs.existsSync(report)) resolve();
        else reject(Error("Benchmark failed with code " + code));
      });
    });
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.copyFileSync(report, output);
  } finally {
    const resolved = fs.realpathSync(profile);
    if (!resolved.startsWith(fs.realpathSync(os.tmpdir()) + path.sep + "streamer-broadcast-bench-") ||
        fs.lstatSync(profile).isSymbolicLink()) throw Error("Unexpected benchmark directory");
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
