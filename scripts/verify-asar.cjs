const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const asar = require("@electron/asar");
const { spawnSync } = require("node:child_process");
const { packageVersion } = require("./store-config.cjs");
const requiredFiles = [
  "/package.json", "/electron/main.cjs", "/electron/app-icon.cjs",
  "/electron/timeline-store.cjs", "/electron/timeline-history.cjs", "/electron/timeline-export.cjs",
  "/electron/chat-analysis.cjs", "/electron/ai-service.cjs", "/electron/ai-components.cjs",
  "/electron/ai-components-config.json", "/electron/ai-api.cjs", "/electron/ai-runtime.cjs",
  "/electron/ai-context.cjs", "/electron/ai-models.cjs", "/electron/ai-quota.cjs",
  "/electron/ai-usage.cjs", "/electron/broadcast-monitor.cjs", "/electron/record-store.cjs",
  "/electron/audience.cjs", "/electron/viewer-chat.cjs", "/electron/local-speech.cjs",
  "/electron/tts-worker.ps1", "/resources/appearance.json", "/resources/privacy.json", "/dist/index.html",
];
const nativeShortcutFiles = [
  '/electron/windows-shortcuts.cjs', '/node_modules/koffi/package.json',
  '/node_modules/koffi/index.cjs', '/node_modules/koffi/src/koffi/index.cjs',
  '/node_modules/koffi/src/koffi/src/static.cjs',
  '/node_modules/@koromix/koffi-win32-x64/index.js',
  '/node_modules/@koromix/koffi-win32-x64/package.json',
  '/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node',
];
const nativeShortcutBinary = 'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node';
async function verify(file, expected = {}) {
  // The packager's unpacked payload is also checked by CI. Extract the ASAR with native ZIP APIs.
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "streamer-msix-asar-"),
  );
  const target = path.join(temporary, "app.asar");
  try {
    const script =
      '$a=[IO.Compression.ZipFile]::OpenRead($env:MSIX_VERIFY_PACKAGE);try{$e=$a.Entries|Where-Object{[Uri]::UnescapeDataString($_.FullName.Replace("\\","/")) -eq "app/resources/app.asar"};[IO.Compression.ZipFileExtensions]::ExtractToFile($e,$env:MSIX_VERIFY_ASAR);' +
      'foreach($relative in @("node_modules/koffi/package.json","node_modules/@koromix/koffi-win32-x64/package.json","'+nativeShortcutBinary+'")){$e=$a.Entries|Where-Object{[Uri]::UnescapeDataString($_.FullName.Replace("\\","/")) -eq ("app/resources/app.asar.unpacked/"+$relative)};if($e){$out=Join-Path ($env:MSIX_VERIFY_ASAR+".unpacked") $relative;[void][IO.Directory]::CreateDirectory((Split-Path $out));[IO.Compression.ZipFileExtensions]::ExtractToFile($e,$out)}}}finally{$a.Dispose()}';
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Add-Type -AssemblyName System.IO.Compression.FileSystem;" + script,
      ],
      {
        env: {
          ...process.env,
          MSIX_VERIFY_PACKAGE: file,
          MSIX_VERIFY_ASAR: target,
        },
        stdio: "inherit",
        windowsHide: true,
      },
    );
    if (result.status !== 0) throw new Error("Cannot read packaged ASAR.");
    const files = asar.listPackage(target).map((p) => p.replaceAll("\\", "/"));
    for (const required of requiredFiles)
      if (!files.includes(required))
        throw new Error("Missing packaged app file: " + required);
    let app;
    try { app = JSON.parse(asar.extractFile(target, "package.json").toString("utf8")); }
    catch { throw new Error("Cannot read the packaged app version."); }
    const mappedVersion = packageVersion(app.version);
    if (expected.packageVersion && mappedVersion !== expected.packageVersion)
      throw new Error("Packaged app version does not match MSIX version.");
    if (expected.appVersion && app.version !== expected.appVersion)
      throw new Error("Packaged app version does not match the selected release source.");
    // Older immutable releases used Electron's globalShortcut. Validate the
    // native bridge only when that packaged app declares or uses it.
    if (app.dependencies?.koffi || files.includes('/electron/windows-shortcuts.cjs') || /require\s*\(['"]\.\/windows-shortcuts\.cjs['"]\)/.test(asar.extractFile(target,path.normalize('electron/main.cjs')).toString('utf8'))) {
      for(const file of nativeShortcutFiles)if(!files.includes(file))throw new Error('Missing packaged app file: '+file);
      const metadata=JSON.parse(asar.extractFile(target,path.normalize('node_modules/koffi/package.json')).toString('utf8'));
      if(!app.dependencies?.koffi || metadata.version!==app.dependencies.koffi || metadata.cnoke?.napi!==8)throw new Error('Packaged shortcut dependency does not match its stable Node-API prebuild.');
      if(!asar.statFile(target,path.normalize(nativeShortcutBinary)).unpacked)throw new Error('The Windows shortcut prebuild must be unpacked.');
      const nativeFile=path.join(target+'.unpacked',nativeShortcutBinary);
      if(!fs.existsSync(nativeFile))throw new Error('Missing Windows shortcut prebuild outside ASAR.');
      const bytes=fs.readFileSync(nativeFile),pe=bytes.length>=64?bytes.readUInt32LE(0x3c):-1;
      if(bytes.length<64 || bytes.readUInt16LE(0)!==0x5a4d || pe<0 || pe>bytes.length-6 || bytes.readUInt32LE(pe)!==0x4550 || bytes.readUInt16LE(pe+4)!==0x8664)throw new Error('Windows shortcut prebuild must be a Windows x64 binary.');
    }
    if (files.some(p => /^\/node_modules\/(react|react-dom|scheduler)(\/|$)/.test(p)))
      throw new Error("Renderer dependencies were bundled twice.");
    if (
      files.some((p) =>
        /(^|\/)(\.env(?:\.[^/]*)?|\.dev|tests|accounts\.enc|credentials\.enc|results\.enc|records\.enc|sessions\.json|channels\.json)(\/|$)/.test(
          p,
        ),
      )
    )
      throw new Error("Private data was embedded in ASAR.");
    if (files.some(p => /^\/ai\/(adapters|components|jobs)(\/|$)/.test(p) || /(^|\/)ai-connectors(\/|$)/.test(p) || /\.(exe|dll|tgz|tar\.gz|saip\.json)$/i.test(p)))
      throw new Error("Downloaded AI runtimes were embedded in ASAR.");
    console.log("PASS: packaged code, privacy document and profile exclusion.");
  } finally {
    if(!path.resolve(temporary).startsWith(path.resolve(os.tmpdir())+path.sep+'streamer-msix-asar-')||fs.lstatSync(temporary).isSymbolicLink())throw new Error('Unsafe ASAR validation cleanup.');
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}
if (require.main === module)
  verify(path.resolve(process.argv[2]), {packageVersion: process.argv[3], appVersion: process.argv[4]}).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { verify, requiredFiles, nativeShortcutFiles, nativeShortcutBinary };
