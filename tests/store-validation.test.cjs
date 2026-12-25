const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {createStorePackage} = require('./fixtures/store-package.cjs');
const project = path.resolve(__dirname, '..');
function run(script, root, args = []) {
  return spawnSync('pwsh', ['-NoProfile','-File',path.join(root,'scripts',script),...args], {
    cwd:root, encoding:'utf8', windowsHide:true,
    env:{...process.env, PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH,
      GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',MSSTORE_PRODUCT_ID:'9PKRWHZ2CWBG',
      MSIX_IDENTITY_NAME:'Test.Identity',MSIX_PUBLISHER:'CN=Test',MSSTORE_TENANT_ID:'fixture',
      MSSTORE_CLIENT_ID:'fixture',MSSTORE_CLIENT_SECRET:'fixture'},
  });
}
async function fixture(options, fn) {
  const base=path.join(project,'.dev');fs.mkdirSync(base,{recursive:true});
  const root=fs.mkdtempSync(path.join(base,'store-validation-'));
  try {
    fs.mkdirSync(path.join(root,'scripts'));
    for (const file of ['verify-msix.ps1','verify-asar.cjs','store-config.cjs','prepare-store-submission.ps1','upload-store-package.ps1','store-draft-backup.ps1','store-response-report.ps1','store-update-state.ps1','store-upload-assets.ps1']) fs.copyFileSync(path.join(project,'scripts',file),path.join(root,'scripts',file));
    const metadata=await createStorePackage(root,options);
    await fn(root,metadata);
  } finally {
    assert.ok(root.startsWith(base+path.sep+'store-validation-'));assert.equal(fs.lstatSync(root).isSymbolicLink(),false);
    fs.rmSync(root,{recursive:true,force:true});
  }
}
function text(result) { return result.stdout+result.stderr; }
test('MSIX static validation reads actual ASAR version, OAuth resource, identity and architecture', async t => {
  for (const [name,options,error] of [
    ['matching package',{},null],
    ['MakeAppx URI-encoded scoped module and executable names',{encodeZipNames:true},null],
    ['immutable JavaScript release control',{nativeShortcuts:false},null],
    ['Google-free preview control',{googleConfigured:false,oauth:{youtubeClientId:'',youtubeClientSecret:'',twitchClientId:''}},null],
    ['older ASAR',{appVersion:'0.4.12'},'Packaged app version does not match MSIX version'],
    ['empty Google resource',{oauth:{youtubeClientId:'',youtubeClientSecret:'',twitchClientId:''}},'Packaged Google configuration does not match package metadata'],
    ['wrong manifest version',{manifestVersion:'1.3.0.0'},'MSIX identity/version do not match package metadata'],
    ['development identity',{identityName:'StreamerAssist.Development'},'MSIX identity/version do not match package metadata'],
    ['x86 control',{architecture:'x86'},'Invalid Store package version or architecture'],
    ['missing packaged module',{missingFile:'electron/viewer-chat.cjs'},'Missing packaged app file: /electron/viewer-chat.cjs'],
    ['missing shortcut bridge',{missingFile:'electron/windows-shortcuts.cjs'},'Missing packaged app file: /electron/windows-shortcuts.cjs'],
    ['x86 shortcut prebuild',{nativeMachine:0x14c},'Windows shortcut prebuild must be a Windows x64 binary'],
    ['wrong shortcut dependency version',{nativeVersion:'3.3.0'},'Packaged shortcut dependency does not match its stable Node-API prebuild'],
    ['packed shortcut binary',{nativePacked:true},'The Windows shortcut prebuild must be unpacked'],
    ['missing external shortcut binary',{missingNativePayload:true},'Missing Windows shortcut prebuild outside ASAR'],
    ['missing sound recogniser module',{missingFile:'electron/studio/sounds.cjs'},'Missing packaged app file: /electron/studio/sounds.cjs'],
    ['missing external sound library',{missingSoundPayload:true},'Missing sound recogniser outside ASAR: onnxruntime.dll'],
    ['x86 sound library',{soundMachine:0x14c},'The sound recogniser must be a Windows x64 binary'],
    ['wrong sound recogniser version',{soundVersion:'1.0.0'},'Packaged sound recogniser does not match its declared version'],
    ['another library beside the sound recogniser',{extraLibrary:'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/DirectML.dll'},'Downloaded AI runtimes were embedded in ASAR'],
    ['the same library somewhere else',{extraLibrary:'electron/onnxruntime.dll'},'Downloaded AI runtimes were embedded in ASAR'],
    ['an AI program',{extraLibrary:'electron/claude.exe'},'Downloaded AI runtimes were embedded in ASAR'],
  ]) await t.test(name,()=>fixture(options,async(root,metadata)=>{
    const result=run('verify-msix.ps1',root,['-PackagePath',path.join(root,'release',metadata.file)]);
    if (!error) { assert.equal(result.status,0,text(result));assert.match(text(result),/PASS: packaged code/); }
    else { assert.notEqual(result.status,0);assert.ok(text(result).includes(error),text(result)); }
  }));
});
test('both Store entry points reject mismatched files and stale source builds before authentication', async t => {
  for (const [name,options,error] of [
    ['wrong actual version',{manifestVersion:'1.3.0.0'},'MSIX identity/version do not match package metadata'],
    ['wrong actual identity',{identityName:'StreamerAssist.Development'},'MSIX identity/version do not match package metadata'],
    ['old verified build',{version:'0.4.0',expectedVersion:'0.4.13'},'ASAR privacy/content check failed'],
  ]) await t.test(name,()=>fixture(options,async(root)=>{
    // Even authentication is prohibited. A bad package must stop before any Store request.
    fs.writeFileSync(path.join(root,'scripts/blocked-network.ps1'),String.raw`
$script:calls = 0
function Invoke-RestMethod { $script:calls++; throw 'NETWORK CALL PROHIBITED' }
try { & (Join-Path $PSScriptRoot $args[0]) -UpdatePublished; throw 'Package was accepted' }
catch {
  Write-Output ('REJECTED: ' + $_.Exception.Message)
  if ($script:calls -ne 0 -or !$_.Exception.Message.Contains($args[1])) { exit 1 }
}
`);
    // upload-store-package has no UpdatePublished switch; use a separate wrapper invocation.
    for (const script of ['prepare-store-submission.ps1','upload-store-package.ps1']) {
      const wrapper=fs.readFileSync(path.join(root,'scripts/blocked-network.ps1'),'utf8').replace(' -UpdatePublished','');
      fs.writeFileSync(path.join(root,'scripts/blocked-network-run.ps1'),wrapper);
      const result=run('blocked-network-run.ps1',root,[script,error]);
      assert.equal(result.status,0,text(result));assert.ok(text(result).includes('REJECTED:'),text(result));
      if (name==='old verified build') assert.match(text(result),/selected release source/);
    }
  }));
});
