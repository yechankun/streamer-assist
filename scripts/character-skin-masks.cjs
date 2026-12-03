const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');

// Measure the three anatomical regions offline. Fabric can be warm/red too:
// skin requires both skin chroma and continuity with the neck/palm component.
function skinRuns(rgba,width,height,regions){
  const chosen=new Set();
  const candidate=(x,y,loose=false)=>{
    if(x<0||y<0||x>=width||y>=height)return false;
    const i=(y*width+x)*4,r=rgba[i],g=rgba[i+1],b=rgba[i+2],rg=r-g,gb=g-b;
    return rgba[i+3]>=128&&r>=(loose?95:115)&&rg>=(loose?15:25)&&gb>=(loose?8:16)&&r-b>=(loose?40:62)&&rg/gb>=1.05&&rg/gb<=3.1;
  };
  const regionCounts=[];
  for(const [rx,ry,rw,rh] of regions){
    const inside=(x,y)=>x>=rx&&x<rx+rw&&y>=ry&&y<ry+rh;
    const seen=new Set();let largest=[];
    for(let y=ry;y<ry+rh;y++)for(let x=rx;x<rx+rw;x++){
      const key=y*width+x;if(seen.has(key)||!candidate(x,y))continue;
      const component=[[x,y]];seen.add(key);
      for(let n=0;n<component.length;n++){
        const [cx,cy]=component[n];
        for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++){
          const nx=cx+ox,ny=cy+oy,k=ny*width+nx;
          if(!inside(nx,ny)||seen.has(k)||!candidate(nx,ny))continue;
          seen.add(k);component.push([nx,ny]);
        }
      }
      if(component.length>largest.length)largest=component;
    }
    if(largest.length<50)throw new Error('No continuous neck/palm skin component');
    const selected=new Set(largest.map(([x,y])=>y*width+x));
    // Include shaded boundary paint, but never jump over the cuff/collar ink.
    for(const [x,y] of largest)for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++){
      const nx=x+ox,ny=y+oy;if(inside(nx,ny)&&candidate(nx,ny,true))selected.add(ny*width+nx);
    }
    for(const key of selected)chosen.add(key);regionCounts.push(selected.size);
  }
  const runs=[];
  for(let y=0;y<height;y++){
    let x=0;
    while(x<width){if(!chosen.has(y*width+x)){x++;continue;}const start=x;while(x<width&&chosen.has(y*width+x))x++;runs.push([start,y,x-start,1]);}
  }
  // Merge equal spans on adjacent native rows; no smoothing or resampling.
  const merged=[],last=new Map();
  for(const [x,y,w] of runs){const key=x+':'+w,prior=last.get(key);if(prior&&prior[1]+prior[3]===y)prior[3]++;else {const rect=[x,y,w,1];merged.push(rect);last.set(key,rect);}}
  return {regions:merged,regionCounts,pixels:chosen.size};
}
module.exports={skinRuns};

if(require.main===module||(process.argv[1]&&path.resolve(process.argv[1])===__filename)){
 const {app,nativeImage}=require('electron');app.whenReady().then(()=>{try{
  const root=path.resolve(__dirname,'../src/assets/characters'),upper=require('../src/assets/characters/upper-bodies.json'),cache=new Map();
  const output={version:1,policy:'Native skin paint in the continuous neck and palm components only. Red fabric, collar trim, cuff stripes and ink are not skin.',atlases:{},tops:{}};
  for(const [id,part] of Object.entries(upper.tops)){
    const file=upper.atlases[part.atlas].file;
    if(!cache.has(file)){
      const image=nativeImage.createFromPath(path.join(root,file)),{width,height}=image.getSize(),bgra=image.toBitmap(),rgba=Buffer.alloc(bgra.length);
      for(let i=0;i<bgra.length;i+=4){const a=bgra[i+3];for(let k=0;k<3;k++)rgba[i+k]=a?Math.min(255,Math.round(bgra[i+2-k]*255/a)):0;rgba[i+3]=a;}
      cache.set(file,{rgba,width,height});output.atlases[part.atlas]={file,sourceSha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')};
    }
    const {rgba,width,height}=cache.get(file);output.tops[id]=skinRuns(rgba,width,height,part.skinRegions);
  }
  fs.writeFileSync(path.join(root,'upper-skin-masks.json'),JSON.stringify(output,null,2)+'\n');
  console.log(JSON.stringify(Object.fromEntries(Object.entries(output.tops).map(([id,p])=>[id,p.regionCounts]))));app.quit();
 }catch(error){console.error(error.message);app.exit(1);}});
}
