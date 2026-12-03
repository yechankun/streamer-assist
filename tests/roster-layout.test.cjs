const {test}=require('node:test'),assert=require('node:assert/strict');
const {fittingNames,rosterWindow,previousNameStart,rosterPageRows}=require('../src/roster-layout.mjs');

test('a fitting whole roster uses the full panel while overflowing, incomplete and backward pages retain control space',()=>{
 const widths=Array(27).fill(350),full=rosterPageRows(widths,1190,490,28,27,0,36);assert.equal(full,9);assert.equal(fittingNames(widths,1190,full),27);
 assert.equal(rosterPageRows([...widths,350],1190,490,28,28,0,36),8);assert.equal(rosterPageRows(widths.slice(0,24),1190,490,28,27,0,36),8);assert.equal(rosterPageRows(widths.slice(0,3),1190,490,28,27,24,36),8);
});

test('a viewport can fit more than one transport batch without imposing a 120-name page',()=>{
 const layout=rosterWindow(1200,700,18),widths=Array(121).fill(72);
 assert.ok(layout.capacity>120);assert.equal(fittingNames(widths,1200,layout.rows),121);
 const small=rosterWindow(800,300,48);assert.ok(fittingNames(widths,800,small.rows)<121);
});
test('the geometry bound covers every fitting name, including zero-width labels and large displays',()=>{
 for(const width of [24,320,800,1240,3840,7680])for(const height of [36,300,700,2160,4320])for(const font of [18,28,48,72]){
  const layout=rosterWindow(width,height,font),minimum=Math.min(width,Math.ceil(layout.badge+18));
  const widths=Array(layout.capacity+1).fill(minimum);
  assert.equal(fittingNames(widths,width,layout.rows),layout.capacity);
 }
});
test('backward pages use the largest fitting suffix in forward name order',()=>{
 for(const widths of [[70,70,70,70,70],[150,30,90,70,160,20,60],[400,15,20,200,80,90],Array(600).fill(36)]){
  const clamped=widths.map(width=>Math.min(300,width));
  for(const rows of [1,2,5]){
   const start=previousNameStart(clamped,300,rows);
   assert.equal(fittingNames(clamped.slice(start),300,rows),clamped.length-start);
   if(start>0)assert.ok(fittingNames(clamped.slice(start-1),300,rows)<clamped.length-start+1);
  }
 }
 assert.equal(previousNameStart([],300,2),0);
});
