const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const api={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/ai-result.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:api});
const units=text=>[...new Intl.Segmenter('ko',{granularity:'grapheme'}).segment(text)].length;

test('AI pages retain tabs, trailing spaces, hard breaks and exact source offsets',()=>{
  const text='이름\t내용  \n짧은 줄\n긴 문장을 화면 폭에 맞춰 나눕니다.\n';
  const pages=api.paginateResult(text,8,2,units);let offset=0;
  for(const page of pages){assert.equal(page.start,offset);assert.equal(page.text,text.slice(offset,offset+page.text.length));offset+=page.text.length;}
  assert.equal(pages.map(row=>row.text).join(''),text);
});
test('a final line break does not produce an empty AI page',()=>{
  for(const end of ['\n','\r\n','\n\n   ']){
    const text='one\ntwo'+end,pages=api.paginateResult(text,20,2,units);
    assert.equal(pages.length,1);assert.equal(pages[0].text,text);
  }
});
test('AI wrapping keeps emoji and combining sequences whole at every page boundary',()=>{
  const text='👩🏽‍💻🇰🇷a\u0301'.repeat(7),pages=api.paginateResult(text,1,1,units);
  const boundaries=new Set([...new Intl.Segmenter('ko',{granularity:'grapheme'}).segment(text)].map(row=>row.index));boundaries.add(text.length);
  for(const page of pages){assert.ok(boundaries.has(page.start));assert.ok(boundaries.has(page.start+page.text.length));assert.equal(units(page.text),1);}
  assert.equal(pages.map(row=>row.text).join(''),text);
});

test('an AI reading anchor survives changing both width and row count',()=>{
  const text=Array.from({length:30},(_,i)=>'line '+i+' source passage\n').join('');
  const original=api.paginateResult(text,24,5,units),offset=original[2].start;
  for(const [width,rows]of [[10,2],[38,9],[24,5]]){
    const pages=api.paginateResult(text,width,rows,units),index=api.pageAtOffset(pages,offset),page=pages[index];
    assert.ok(page.start<=offset&&offset<page.start+page.text.length);
    assert.equal(page.text.slice(offset-page.start),text.slice(offset,page.start+page.text.length));
  }
});
