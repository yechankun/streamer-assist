const { test } = require('node:test');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/speech-voices.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exportsObject = {};
vm.runInNewContext(source, { exports: exportsObject });
const { sortVoices } = exportsObject;

test('automatic browser fallback prefers local Korean over default English and never chooses the online Korean voice',async()=>{
  const synth=new EventTarget();synth.getVoices=()=>[
    {voiceURI:'online-ko',lang:'ko-KR',localService:false,default:true},
    {voiceURI:'local-en',lang:'en-US',localService:true,default:true},
    {voiceURI:'local-ko',lang:'ko-KR',localService:true},
  ];
  const api={};vm.runInNewContext(source,{exports:api,window:{speechSynthesis:synth},setTimeout,clearTimeout});
  const choice=await api.automaticBrowserVoice();assert.equal(choice.voice,'local-ko');assert.equal(choice.local,true);
});

test('automatic fallback waits for a late local voice but returns no choice when only online voices are available',async()=>{
  const synth=new EventTarget();let voices=[{voiceURI:'online-ko',lang:'ko-KR',localService:false}];synth.getVoices=()=>voices;
  const api={};vm.runInNewContext(source,{exports:api,window:{speechSynthesis:synth},setTimeout,clearTimeout});
  const pending=api.automaticBrowserVoice();setTimeout(()=>{voices.push({voiceURI:'late-local',lang:'ko-KR',localService:true});synth.dispatchEvent(new Event('voiceschanged'));},5);
  assert.equal((await pending).voice,'late-local');voices=voices.filter(voice=>!voice.localService);
  const offlineOnly={};vm.runInNewContext(source,{exports:offlineOnly,window:{speechSynthesis:synth},setTimeout:fn=>{queueMicrotask(fn);return 0;},clearTimeout:()=>{}});
  assert.equal(await offlineOnly.automaticBrowserVoice(),null);
});
const native = { backend: 'native', voice: 'Microsoft Heami Desktop', name: 'Microsoft Heami Desktop', lang: 'ko-KR', local: true };
const browser = { backend: 'browser', voice: 'Microsoft Heami - Korean (Korean)', name: 'Microsoft Heami - Korean (Korean)', lang: 'ko-KR', local: true };

test('one installed Microsoft voice appears once across Windows and browser providers, independent of enumeration order', () => {
  for (const rows of [[native, browser], [browser, native, browser]]) {
    const voices = sortVoices(rows);
    assert.equal(voices.length, 1); assert.equal(voices[0].backend, 'browser');
  }
});
test('merging voices preserves an existing explicit native or browser selection', () => {
  for (const selected of [native, browser]) {
    const voices = sortVoices([native, browser], selected);
    assert.equal(voices.length, 1); assert.equal(voices[0], selected);
  }
});
test('different languages, providers, local/online services and quality variants remain distinct', () => {
  const rows = [native, browser,
    { ...browser, voice: 'online', local: false },
    { ...native, lang: 'en-US' },
    { ...native, name: 'Microsoft Heami Online (Natural)', voice: 'natural' },
    { ...browser, name: 'Different provider Heami', voice: 'other-provider' },
    { backend: 'browser', name: 'Yuna', voice: 'apple.compact.yuna', lang: 'ko-KR', local: true },
    { backend: 'browser', name: 'Yuna', voice: 'apple.premium.yuna', lang: 'ko-KR', local: true },
  ];
  assert.equal(sortVoices(rows).length, 7);
});

test('voice previews use a Japanese example for Japanese voices and preserve Korean and English examples', () => {
  assert.match(exportsObject.speechPreviewText('ja-JP'), /こんにちは/);
  assert.match(exportsObject.speechPreviewText('ja_JP'), /こんにちは/);
  assert.match(exportsObject.speechPreviewText('ko-KR'), /안녕하세요/);
  assert.match(exportsObject.speechPreviewText(), /안녕하세요/);
  assert.match(exportsObject.speechPreviewText('en-US'), /^Hello/);
});

test('a saved browser voice may arrive after other voices without failing or dropping its online consent check', async () => {
  const synth = new EventTarget();
  let voices = [{ voiceURI: 'other', lang: 'en-US', localService: true }];
  synth.getVoices = () => voices;
  const api = {};
  vm.runInNewContext(source, { exports: api, window: { speechSynthesis: synth }, setTimeout, clearTimeout });
  const selected = { backend: 'browser', voice: 'late-ko', lang: 'ko-KR', local: true };
  const pending = api.findBrowserVoice(selected);
  setTimeout(() => { synth.dispatchEvent(new Event('voiceschanged')); }, 5);
  setTimeout(() => { voices = [...voices, { voiceURI: 'late-ko', lang: 'ko-KR', localService: true }]; synth.dispatchEvent(new Event('voiceschanged')); }, 15);
  assert.equal((await pending).voiceURI, selected.voice);
  voices = [{ voiceURI: 'late-ko', lang: 'ko-KR', localService: false }];
  await assert.rejects(api.findBrowserVoice(selected), /온라인/);
});
