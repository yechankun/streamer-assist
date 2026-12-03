const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');

const luma=p=>.2126*p[0]+.7152*p[1]+.0722*p[2];
const distance=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;

// Find single-source-pixel color contamination without blurring, resampling,
// changing alpha, or inventing colors. Dark linework and skin are protected.
function findCorrections(rgba,width,height,part){
  const [sx,sy,sw,sh]=part.src,patches=[];
  const pixel=(x,y)=>{const i=(y*width+x)*4;return [rgba[i],rgba[i+1],rgba[i+2],rgba[i+3],x,y];};
  const skin=(x,y,c)=>part.skinRegions?.some(([rx,ry,rw,rh])=>x>=rx&&x<rx+rw&&y>=ry&&y<ry+rh&&c[0]-c[2]>.265*255);
  for(let y=Math.max(sy+1,1);y<Math.min(sy+sh-1,height-1);y++)for(let x=Math.max(sx+1,1);x<Math.min(sx+sw-1,width-1);x++){
    const center=pixel(x,y),bright=luma(center);if(center[3]<128||bright<90||skin(x,y,center))continue;
    const neighbors=[];
    for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++)if(ox||oy){const c=pixel(x+ox,y+oy);if(c[3]>=248&&!skin(x+ox,y+oy,c))neighbors.push(c);}
    // Bright matte can also remain on a partially covered outline pixel.
    // Only neutralize it when solid neighboring ink dominates, with no
    // matching light fabric/metal paint nearby. Preserve its source alpha.
    if(center[3]<248){
      const ink=neighbors.filter(c=>luma(c)<90);
      if(ink.length>=2&&ink.length>=neighbors.length*.75&&!neighbors.some(c=>distance(c,center)<=3*24**2)){
        const donor=ink.reduce((best,c)=>distance(c,center)<distance(best,center)?c:best,ink[0]);
        if(bright-luma(donor)>44&&distance(center,donor)>3*48**2)patches.push([x,y,donor[4],donor[5]]);
      }
      continue;
    }
    if(neighbors.length<6)continue;
    const support=neighbors.filter(c=>distance(c,center)<=3*22**2).length;if(support>=3)continue;
    let choice=null,rank=-Infinity;
    const dark=neighbors.filter(c=>luma(c)<90).length;
    for(const anchor of neighbors){
      const group=neighbors.filter(c=>distance(c,anchor)<=3*22**2),size=group.length,delta=distance(center,anchor),level=luma(anchor);
      const isolated=support<=1&&size>=5&&delta>3*48**2;
      const paleRim=support<=2&&size>=3&&dark>=2&&level>=90&&bright-level>44&&delta>3*48**2;
      if(!isolated&&!paleRim)continue;
      const score=size*1000-delta/1000;if(score>rank){rank=score;choice=group.reduce((best,c)=>group.reduce((s,n)=>s+distance(c,n),0)<group.reduce((s,n)=>s+distance(best,n),0)?c:best,group[0]);}
    }
    if(choice)patches.push([x,y,choice[4],choice[5]]);
  }
  return patches;
}
module.exports={findCorrections};

if(require.main===module || (process.argv[1] && path.resolve(process.argv[1])===__filename)){
  const {app,nativeImage}=require('electron');
  app.whenReady().then(()=>{try{
    const root=path.resolve(__dirname,'../src/assets/characters'),kit=require('../src/assets/characters/layered-parts-v7.json'),atlases=kit.atlases;
    const parts=[],visit=part=>{if(part.retired)return;parts.push(part);if(part.rearSprite)visit(part.rearSprite);if(part.skinSprite)visit({...part.skinSprite,skinRegions:[part.skinSprite.src]});};
    for(const group of Object.values(kit.groups))for(const part of Object.values(group))visit(part);for(const part of kit.footwear)visit(part);
    const cache=new Map(),seen=new Map(),output={version:3,created:'2026-10-24',policy:'Native single-pixel outliers and unsupported pale/chromatic matte next to solid ink; alpha, dark ink, supported highlights and skin-ID paint are retained. Each replacement copies an existing adjacent source pixel color.',atlases:{},parts:{}};
    for(const part of parts){
      const file=atlases[part.atlas].file;
      if(!cache.has(file)){
        const image=nativeImage.createFromPath(path.join(root,file)),{width,height}=image.getSize(),bgra=image.toBitmap(),rgba=Buffer.alloc(bgra.length);
        for(let i=0;i<bgra.length;i+=4){const a=bgra[i+3];rgba[i]=a?Math.min(255,Math.round(bgra[i+2]*255/a)):0;rgba[i+1]=a?Math.min(255,Math.round(bgra[i+1]*255/a)):0;rgba[i+2]=a?Math.min(255,Math.round(bgra[i]*255/a)):0;rgba[i+3]=a;}
        cache.set(file,{rgba,width,height});output.atlases[part.atlas]={file,sourceSha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),patches:[]};
      }
      const {rgba,width,height}=cache.get(file),patches=findCorrections(rgba,width,height,part);
      if(patches.length>part.src[2]*part.src[3]*.025)throw new Error('Too many corrections: '+part.id);
      if(!seen.has(part.atlas))seen.set(part.atlas,new Set());for(const patch of patches){const key=patch[0]+','+patch[1];if(!seen.get(part.atlas).has(key)){seen.get(part.atlas).add(key);output.atlases[part.atlas].patches.push(patch);}}output.parts[part.id]={atlas:part.atlas,src:part.src,count:patches.length};
    }
    const target=path.join(root,'pixel-cleanup.json');fs.writeFileSync(target,JSON.stringify(output,null,2)+'\n');
    console.log(JSON.stringify({parts:Object.keys(output.parts).length,pixels:Object.values(output.parts).reduce((sum,p)=>sum+p.count,0),counts:Object.fromEntries(Object.entries(output.parts).map(([id,p])=>[id,p.count]))}));app.quit();
  }catch(error){console.error(error.message);app.exit(1);}});
}
