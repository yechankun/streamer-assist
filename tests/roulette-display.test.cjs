const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const api={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/roulette-display.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:api});
test('roulette probabilities distinguish excluded, tiny positive and near-certain weights using the same formatter',()=>{
  for(const [weight,total,label] of [[0,100,'0%'],[1,1e9+1,'<0.1%'],[1e9,1e9+1,'>99.9%'],[1,1000,'0.1%'],[3,10,'30%'],[1,3,'33.3%'],[10,10,'100%'],[0,0,'—'],[NaN,1,'—'],[1,Infinity,'—'],[-1,1,'—'],[2,1,'—']])assert.equal(api.rouletteChance(weight,total),label);
});
test('every roulette palette colour has a label foreground with at least 4.5 to 1 contrast',()=>{
  const luminance=hex=>[1,3,5].map(offset=>{const value=parseInt(hex.slice(offset,offset+2),16)/255;return value<=.04045?value/12.92:((value+.055)/1.055)**2.4;}).reduce((sum,value,i)=>sum+value*[.2126,.7152,.0722][i],0);
  assert.equal(api.wheelColors.length,12);for(const background of api.wheelColors){const a=luminance(background),b=luminance(api.wheelTextColor(background));assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,background);}
});
