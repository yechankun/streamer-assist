const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {findCorrections}=require('../scripts/character-raster-cleanup.cjs');
function fixture(){const width=9,height=9,pixels=new Uint8ClampedArray(width*height*4);for(let i=0;i<pixels.length;i+=4)pixels.set([135,116,101,253],i);return {width,height,pixels,part:{src:[0,0,width,height]}};}
const put=(f,x,y,color)=>f.pixels.set(color,(y*f.width+x)*4);
test('isolated foreign paint is replaced by an existing adjacent garment pixel',()=>{const f=fixture();put(f,4,4,[245,240,230,253]);const patches=findCorrections(f.pixels,f.width,f.height,f.part),patch=patches.find(([x,y])=>x===4&&y===4);assert.ok(patch);assert.ok(Math.max(Math.abs(patch[2]-4),Math.abs(patch[3]-4))===1);assert.deepEqual([...f.pixels.slice((4*f.width+4)*4,(4*f.width+4)*4+4)],[245,240,230,253],'analysis never edits source pixels');});
test('supported pale details, thin dark ink, translucent edges and skin-ID paint are retained',()=>{for(const mode of ['highlight','ink','alpha','skin']){const f=fixture();if(mode==='highlight'){for(const [x,y] of [[4,4],[5,4],[4,5],[5,5]])put(f,x,y,[244,232,213,253]);}if(mode==='ink')put(f,4,4,[29,27,37,253]);if(mode==='alpha')put(f,4,4,[255,255,255,100]);if(mode==='skin'){put(f,4,4,[245,190,140,253]);f.part.skinRegions=[[3,3,3,3]];}assert.equal(findCorrections(f.pixels,f.width,f.height,f.part).some(([x,y])=>x===4&&y===4),false,mode);}});
test('partially covered pale matte beside solid ink is corrected without altering a supported light material',()=>{
  const f=fixture();for(let i=0;i<f.pixels.length;i+=4)f.pixels.set([29,27,37,253],i);put(f,4,4,[240,220,230,192]);
  assert.ok(findCorrections(f.pixels,f.width,f.height,f.part).some(([x,y])=>x===4&&y===4));
  for(const [x,y] of [[3,4],[4,3],[5,4]])put(f,x,y,[240,220,230,253]);
  assert.equal(findCorrections(f.pixels,f.width,f.height,f.part).some(([x,y])=>x===4&&y===4),false,'pale fur and gold highlights keep their supported paint');
});
test('all saved corrections match the unchanged source artwork and remain inside their source part frames',()=>{
 const root=path.join(__dirname,'../src/assets/characters'),data=require('../src/assets/characters/pixel-cleanup.json');
 for(const atlas of Object.values(data.atlases)){
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,atlas.file))).digest('hex'),atlas.sourceSha256,'regenerate corrections when source artwork changes');
  const frames=Object.values(data.parts).filter(part=>data.atlases[part.atlas]===atlas).map(part=>part.src);
  for(const [x,y,dx,dy] of atlas.patches){assert.ok([x,y,dx,dy].every(Number.isInteger));assert.equal(Math.max(Math.abs(dx-x),Math.abs(dy-y)),1);assert.ok(frames.some(([sx,sy,sw,sh])=>[x,dx].every(v=>v>=sx&&v<sx+sw)&&[y,dy].every(v=>v>=sy&&v<sy+sh)));}
 }
 assert.equal(Object.keys(data.parts).length,154);
 for(const id of require('../src/assets/characters/retired-parts.json').accessory)assert.equal(data.parts[id],undefined,'retired parts are excluded from correction data');
});
