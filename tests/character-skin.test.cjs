const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {skinRuns}=require('../scripts/character-skin-masks.cjs');
const selected=(regions,x,y)=>regions.some(([rx,ry,w,h])=>x>=rx&&x<rx+w&&y>=ry&&y<ry+h);

test('red collar/cuff fabric is not skin even when its red-minus-blue matches skin',()=>{
 const width=32,height=20,rgba=new Uint8ClampedArray(width*height*4),paint=(x,y,c)=>rgba.set(c,(y*width+x)*4);
 for(let y=1;y<16;y++)for(let x=2;x<13;x++)paint(x,y,[230,160,120,253]);
 for(let y=1;y<16;y++)for(let x=15;x<23;x++)paint(x,y,[200,120,110,253]);
 for(let y=1;y<16;y++)paint(13,y,[29,27,37,253]);
 paint(1,8,[110,78,58,200]);
 for(let y=2;y<7;y++)for(let x=26;x<31;x++)paint(x,y,[155,110,80,253]);
 const result=skinRuns(rgba,width,height,[[0,0,width,height]]);
 assert.equal(selected(result.regions,6,8),true,'main palm/neck paint is selected');
 assert.equal(selected(result.regions,1,8),true,'continuous shaded boundary skin is retained');
 assert.equal(selected(result.regions,13,8),false,'cuff/collar ink is retained');
 assert.equal(selected(result.regions,18,8),false,'red fabric stays on the clothing plane');
 assert.equal(selected(result.regions,28,4),false,'a detached warm fabric fragment is not skin');
});

test('all 15 source-specific skin masks match the exact artwork and contain only anatomical paint',()=>{
 const root=path.join(__dirname,'../src/assets/characters'),kit=require('../src/assets/characters/layered-parts-v7.json');
 assert.equal(Object.keys(kit.groups.top).length,15);
 for(const atlas of Object.values(kit.atlases))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,atlas.file))).digest('hex'),atlas.sourceSha256);
 for(const [id,part] of Object.entries(kit.groups.top)){
  const counts=[0,0,0];
  for(const [x,y,w,h] of part.skinPaintRegions){
   assert.ok([x,y,w,h].every(Number.isInteger)&&w>0&&h>0);
   const index=part.skinRegions.findIndex(([rx,ry,rw,rh])=>x>=rx&&y>=ry&&x+w<=rx+rw&&y+h<=ry+rh);
   assert.ok(index>=0,id+': no skin is selected outside the measured neck/hands');counts[index]+=w*h;
  }
  assert.ok(counts.every(n=>n>30),id+': the complete neck and both palms remain');
 }
 for(const hair of Object.values(kit.groups.hair)){assert.ok(hair.skinSprite.skinPaintRegions.length>30);assert.equal(hair.skinSprite.skinBase.length,3);assert.notDeepEqual(hair.skinSprite.src,hair.src,'ear skin is designated separately from hair');}
});
