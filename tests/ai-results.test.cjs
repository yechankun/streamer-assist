const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const {createElement}=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const api={};
const file=require.resolve('../src/ai-result.tsx');
vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  fileName:file, compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:api,require});
const render=text=>renderToStaticMarkup(createElement(api.AiResultBody,{text}));

test('Korean AI reports render as one document with headings, emphasis and aligned tables',()=>{
  const result=render(require('./fixtures/ai-report.cjs'));
  assert.match(result,/<h2>1\. 전체 방송 반응 요약<\/h2>/);
  assert.match(result,/<strong>시청자가 직접 다음 행동을 정하는 순간<\/strong>에/);
  assert.equal((result.match(/<table>/g)||[]).length,2);
  assert.match(result,/<th scope="col" style="text-align:right">채팅 수<\/th>/);
  assert.match(result,/<td style="text-align:right">82건<\/td>/);
  assert.match(result,/<blockquote>/);assert.match(result,/<ol/);assert.match(result,/<ul>/);
  assert.match(result,/<code>!주제<\/code>/);
  assert.doesNotMatch(result,/##|\*\*|\|---|ai-result-footer/);
});

test('unformatted results preserve exact whitespace, hard breaks, long URLs and graphemes',()=>{
  for(const text of [
    '이름\t내용  \n짧은 줄\n긴 문장을 화면 폭에 맞춰 나눕니다.\n',
    'one\r\ntwo\n\n   ', '참고 URL  \nhttps://example.invalid/'+'ab-CD_12'.repeat(24)+'\n끝\t자료  \n',
    '👩🏽‍💻🇰🇷a\u0301'.repeat(1000),
  ])assert.equal(render(text),'<pre class="ai-plain">'+text+'</pre>');
});

test('model output cannot create active HTML, links or remote media',()=>{
  const result=render([
    '## 요약','', '<script>alert(1)</script>', '',
    '!['+'대체 텍스트](https://example.invalid/image.png) [클릭](javascript:alert(1))',
    '', '<iframe src="https://example.invalid"></iframe>', '',
    '~~~html','<img src=x onerror=alert(2)>','~~~',
  ].join('\n'));
  assert.match(result,/&lt;script&gt;/);assert.match(result,/대체 텍스트/);
  assert.match(result,/<pre><code>&lt;img/);
  assert.doesNotMatch(result,/<(?:a|script|iframe|img|embed|video|object|svg)\b/i);
});

test('a partial streamed answer can grow into a complete table without dropping the last row',()=>{
  const first='### 시간대별 반응\n\n| 시각 | 채팅 수 |';
  assert.match(render(first),/채팅 수/);
  const full=first+'\n|---|---:|\n'+Array.from({length:300},(_,i)=>'| '+i+'분 | '+(i+1)+'건 |').join('\n');
  const rendered=render(full);
  assert.equal((rendered.match(/<tr>/g)||[]).length,301);
  assert.match(rendered,/300건<\/td>/);
});
