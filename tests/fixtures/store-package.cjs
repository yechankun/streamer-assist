// Synthetic ZIP/MSIX + real ASAR, with no executable code or account credentials.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const asar = require('@electron/asar');
const {manifest, packageVersion} = require('../../scripts/store-config.cjs');
const {requiredFiles,nativeShortcutFiles,nativeShortcutBinary,soundFiles,soundBinaries} = require('../../scripts/verify-asar.cjs');
async function createStorePackage(root, options = {}) {
  const version = options.version || '0.4.13';
  const metadata = {
    storeReady: options.googleConfigured !== false, developmentIdentity: false, googleConfigured: options.googleConfigured !== false,
    appVersion: version,
    productId: '9PKRWHZ2CWBG', identityName: 'Test.Identity', publisher: 'CN=Test',
    displayName: 'Test App', publisherDisplayName: 'Test Publisher',
    file: options.file || `Streamer-Assist-${version}-x64.msix`, packageVersion: packageVersion(version),
  };
  fs.mkdirSync(path.join(root, 'release'), {recursive:true});
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({version:options.expectedVersion || version}));
  fs.writeFileSync(path.join(root, 'release/store-package.json'), JSON.stringify(metadata));
  const stage = fs.mkdtempSync(path.join(root, 'package-fixture-'));
  const source = path.join(stage, 'source'), payload = path.join(stage, 'payload');
  const put = (base, file, bytes) => { const target=path.join(base,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes); };
  try {
    for (const file of [...requiredFiles,...(options.nativeShortcuts===false?[]:[...nativeShortcutFiles,...soundFiles])]) put(source, file.slice(1), '{}');
    put(source, 'package.json', JSON.stringify({version:options.appVersion || version,...(options.nativeShortcuts===false?{}:{dependencies:{koffi:'3.4.0','onnxruntime-node':'1.23.2'}})}));
    if(options.nativeShortcuts!==false){
      put(source,'node_modules/koffi/package.json',JSON.stringify({version:options.nativeVersion||'3.4.0',cnoke:{napi:8}}));
      const pe=machine=>{const bytes=Buffer.alloc(256);bytes.write('MZ');bytes.writeUInt32LE(128,0x3c);bytes.write('PE',128);bytes.writeUInt16LE(machine||0x8664,132);return bytes;};
      put(source,nativeShortcutBinary,pe(options.nativeMachine));
      put(source,'node_modules/onnxruntime-node/package.json',JSON.stringify({version:options.soundVersion||'1.23.2'}));
      for(const file of soundBinaries)put(source,file,pe(options.soundMachine));
      if(options.extraLibrary)put(source,options.extraLibrary,pe());
    }
    if (options.missingFile) fs.unlinkSync(path.join(source, options.missingFile));
    // matchBase avoids platform-specific directory separators in ASAR globs.
    await asar.createPackageWithOptions(source, path.join(stage, 'app.asar'),{unpack:options.nativePacked?undefined:'*.{node,dll}'});
    put(payload, 'app/resources/app.asar', fs.readFileSync(path.join(stage, 'app.asar')));
    if(fs.existsSync(path.join(stage,'app.asar.unpacked')))fs.cpSync(path.join(stage,'app.asar.unpacked'),path.join(payload,'app/resources/app.asar.unpacked'),{recursive:true});
    if(options.missingNativePayload)fs.unlinkSync(path.join(payload,'app/resources/app.asar.unpacked',nativeShortcutBinary));
    if(options.missingSoundPayload)fs.unlinkSync(path.join(payload,'app/resources/app.asar.unpacked',soundBinaries[0]));
    put(payload, 'AppxManifest.xml', manifest({...metadata, identityName:options.identityName || metadata.identityName}, version).replace(`Version="${metadata.packageVersion}"`, `Version="${options.manifestVersion || metadata.packageVersion}"`).replace('ProcessorArchitecture="x64"', `ProcessorArchitecture="${options.architecture || 'x64'}"`));
    put(payload, 'app/resources/oauth-client.json', JSON.stringify(options.oauth || {youtubeClientId:'fixture-id',youtubeClientSecret:'fixture-secret',twitchClientId:''}));
    for (const file of ['AppxBlockMap.xml','[Content_Types].xml','app/Streamer Assist.exe','app/resources/app-icon.png','assets/StoreLogo.png','assets/Square44x44Logo.png','assets/Square150x150Logo.png','assets/Wide310x150Logo.png','app/locales/ko.pak','app/locales/en-US.pak']) put(payload, file, 'synthetic fixture');
    const output = path.join(root, 'release', metadata.file);
    fs.rmSync(output, {force:true});
    const encode=options.encodeZipNames?'; $zip=[IO.Compression.ZipFile]::Open($env:STORE_FIXTURE_OUTPUT,[IO.Compression.ZipArchiveMode]::Update);try{foreach($entry in @($zip.Entries|Where-Object{$_.FullName.Contains("@") -or $_.FullName.Contains(" ")})){$next=$zip.CreateEntry($entry.FullName.Replace("@","%40").Replace(" ","%20"));$input=$entry.Open();$output=$next.Open();try{$input.CopyTo($output)}finally{$input.Dispose();$output.Dispose()};$entry.Delete()}}finally{$zip.Dispose()}':'';
    const result = spawnSync('powershell.exe',['-NoProfile','-Command', 'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:STORE_FIXTURE_PAYLOAD,$env:STORE_FIXTURE_OUTPUT)'+encode], {
      env:{...process.env,STORE_FIXTURE_PAYLOAD:payload,STORE_FIXTURE_OUTPUT:output},windowsHide:true,encoding:'utf8',
    });
    if (result.status !== 0) throw new Error('Cannot create synthetic package: '+result.stderr);
    return metadata;
  } finally {
    const resolved=path.resolve(stage);
    if (!resolved.startsWith(path.resolve(root)+path.sep+'package-fixture-') || fs.lstatSync(resolved).isSymbolicLink()) throw new Error('Unsafe fixture cleanup.');
    fs.rmSync(resolved,{recursive:true,force:true});
  }
}
if (require.main === module) createStorePackage(process.argv[2],{version:process.argv[3],file:process.argv[4]}).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports = {createStorePackage};
