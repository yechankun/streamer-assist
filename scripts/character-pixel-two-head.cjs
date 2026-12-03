// Native 32 × 40 source artwork. Coordinates are authored on the pixel grid;
// depth pieces and hat-compatible hair are separate drawings, never crops.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {png,palette,rgba,skins}=require('./character-pixel-export.cjs');
const W=32,H=40;
const O=1,S=2,SD=3,SL=4,D=5,M=6,L=7,A=9,AL=10,C=11,CD=12,WH=13,E=14;
function tile(){const pixels=new Uint8Array(W*H);return {pixels,
 dot(x,y,c){if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=W||y<0||y>=H)throw Error('Invalid native pixel '+x+','+y);pixels[y*W+x]=c;},
 rect(x,y,w,h,c){for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++)this.dot(xx,yy,c);},
 line(x,y,xx,yy,c){let dx=Math.abs(xx-x),sx=x<xx?1:-1,dy=-Math.abs(yy-y),sy=y<yy?1:-1,e=dx+dy;for(;;){this.dot(x,y,c);if(x===xx&&y===yy)break;const a=2*e;if(a>=dy){e+=dy;x+=sx;}if(a<=dx){e+=dx;y+=sy;}}},
 shape(v,c,outline=O){const xs=v.map(p=>p[0]),ys=v.map(p=>p[1]);for(let y=Math.min(...ys);y<=Math.max(...ys);y++)for(let x=Math.min(...xs);x<=Math.max(...xs);x++){let inShape=false;for(let i=0,j=v.length-1;i<v.length;j=i++)if((v[i][1]>y+.5)!==(v[j][1]>y+.5)&&(x+.5<(v[j][0]-v[i][0])*(y+.5-v[i][1])/(v[j][1]-v[i][1])+v[i][0]))inShape=!inShape;if(inShape)this.dot(x,y,c);}if(outline!==null)for(let i=0;i<v.length;i++)this.line(...v[i],...v[(i+1)%v.length],outline);},
 };}
function createKit(){
 const layers={},groups={hair:[],top:[],bottom:[],footwear:[],hat:[],accessory:[]};
 const draw=(id,paint)=>{const c=tile();paint(c);layers[id]=Array.from(c.pixels);return id;};
 const item=(g,id,label,tint,planes,extra={})=>groups[g].push({id,label,defaultTint:tint,back:[],front:[],...planes,...extra});
 draw('body',c=>{
  c.shape([[14,20],[18,20],[18,22],[21,23],[23,26],[24,29],[24,31],[22,32],[21,30],[20,28],[20,32],[21,35],[21,37],[18,37],[17,33],[16,33],[15,37],[12,37],[12,35],[13,32],[12,28],[11,30],[10,32],[8,31],[8,29],[10,25],[12,23],[14,22]],S);
  c.rect(15,21,3,1,SD);c.dot(9,30,SL);c.dot(23,30,SL);c.line(13,33,13,35,SL);c.dot(20,35,SD);
 });
 draw('face',c=>{
  c.shape([[12,7],[20,7],[23,10],[23,14],[24,14],[25,16],[24,18],[23,18],[22,20],[19,22],[13,22],[10,20],[9,18],[8,18],[7,16],[8,14],[9,14],[9,11]],S);
  c.line(10,19,13,21,SD);c.line(20,21,22,19,SD);c.dot(8,16,SD);c.dot(24,16,SD);c.rect(12,15,2,2,E);c.rect(20,15,2,2,E);c.dot(10,18,15);c.dot(23,18,15);c.dot(15,19,8);c.dot(16,19,8);c.rect(13,10,5,1,SL);
 });
 draw('hands',c=>{for(const x of [7,22]){c.rect(x,29,4,2,O);c.rect(x+1,29,2,2,S);c.rect(x+1,31,2,1,O);c.dot(x+1,29,SL);}});
 const rear={
  swept:[[10,9],[12,6],[19,6],[23,9],[24,14],[23,20],[21,21],[20,18],[12,18],[11,21],[8,20],[8,14]],
  bob:[[10,7],[20,7],[23,11],[24,20],[23,23],[19,24],[12,24],[8,22],[7,19],[8,12]],
  ponytail:[[10,8],[19,7],[23,10],[24,16],[27,18],[27,23],[25,27],[23,28],[24,24],[23,20],[21,19],[11,20],[9,18],[8,12]],
  crop:[[11,8],[19,7],[22,10],[24,14],[23,19],[21,20],[20,18],[11,18],[10,20],[8,17],[8,12]],
  waves:[[11,8],[19,7],[23,11],[24,18],[26,23],[25,27],[22,29],[19,27],[12,27],[9,29],[6,27],[5,24],[7,19],[8,12]],
  twins:[[10,9],[20,9],[23,13],[27,17],[26,22],[28,25],[26,28],[23,27],[22,23],[23,20],[21,18],[11,18],[9,20],[10,23],[9,27],[6,28],[4,25],[6,22],[5,17],[8,13]],
 };
 const front={
  swept:[[8,14],[7,11],[9,8],[8,6],[11,6],[12,4],[15,4],[16,2],[19,5],[22,5],[24,9],[25,11],[23,14],[21,12],[20,9],[18,11],[15,13],[14,11],[11,14],[10,12],[10,16]],
  bob:[[8,17],[7,11],[9,7],[12,4],[19,4],[22,6],[24,10],[24,18],[22,20],[22,13],[19,13],[18,11],[16,13],[15,11],[13,13],[12,11],[10,13],[10,20],[8,20]],
  ponytail:[[8,14],[8,9],[11,6],[15,4],[20,5],[23,9],[24,13],[22,16],[21,12],[18,9],[16,12],[13,14],[13,12],[10,15],[10,19],[9,19]],
  crop:[[8,15],[7,11],[9,9],[8,7],[11,6],[12,4],[16,5],[18,3],[20,6],[23,7],[23,10],[25,12],[23,15],[21,12],[19,13],[18,11],[16,13],[14,11],[12,13],[10,12],[10,17]],
  waves:[[8,16],[7,12],[9,8],[12,5],[18,4],[22,7],[24,12],[24,18],[23,21],[25,24],[23,27],[21,25],[22,22],[22,18],[22,11],[17,9],[15,12],[12,14],[10,14],[10,20],[9,23],[10,25],[8,27],[6,24],[8,21],[7,18]],
  twins:[[8,15],[8,9],[11,5],[15,4],[20,5],[23,9],[24,15],[22,18],[22,13],[19,13],[18,11],[16,13],[15,11],[13,13],[12,11],[10,14],[10,18],[8,18]],
 };
 const tails={
  swept:[[[8,18],[11,17],[11,20],[9,21]],[[21,17],[24,18],[23,21],[21,20]]],
  bob:[[[8,17],[11,17],[12,22],[9,24],[7,22]],[[21,17],[24,17],[25,21],[23,24],[20,23]]],
  ponytail:[[[23,18],[26,18],[27,22],[25,27],[23,28],[24,24]]],
  crop:[[[8,17],[11,17],[10,20]],[[21,17],[24,17],[23,20]]],
  waves:[[[8,17],[11,18],[11,25],[9,29],[6,27],[5,24],[7,20]],[[21,18],[24,17],[24,20],[26,23],[25,27],[22,29],[20,26]]],
  twins:[[[7,18],[10,18],[9,21],[10,24],[9,27],[6,28],[4,25],[6,22]],[[22,18],[25,18],[26,22],[28,25],[26,28],[23,27],[22,24],[23,21]]],
 };
 const capFringe={
  swept:[[9,11],[21,10],[23,13],[22,15],[20,12],[18,11],[15,14],[14,12],[11,14],[10,16]],
  bob:[[9,11],[23,11],[23,17],[22,19],[22,14],[19,14],[18,12],[16,14],[15,12],[13,14],[12,12],[10,14],[10,19],[9,17]],
  ponytail:[[9,11],[21,11],[23,14],[23,16],[22,13],[18,11],[15,14],[13,14],[12,13],[10,16],[9,19]],
  crop:[[9,11],[21,10],[23,13],[22,15],[20,13],[18,14],[16,12],[14,14],[12,13],[10,15]],
  waves:[[9,11],[20,10],[23,13],[23,19],[24,23],[23,26],[21,24],[22,22],[22,18],[22,12],[17,11],[14,14],[11,14],[10,19],[9,22],[10,25],[8,26],[7,24],[8,21],[7,18]],
  twins:[[9,11],[23,11],[23,16],[22,18],[22,14],[19,14],[18,12],[16,14],[15,12],[13,14],[12,12],[10,14],[10,18],[9,18]],
 };
 const hairLabels=['옆가르마','단발','포니테일','짧은 머리','긴 머리','양갈래'];
 Object.keys(front).forEach((id,i)=>{
  const back=draw(id+'-rear',c=>{c.shape(rear[id],D);if(['waves','twins'].includes(id)){c.dot(7,23,M);c.dot(24,23,M);}if(id==='ponytail')c.line(25,20,25,24,M);});
  const fore=draw(id+'-front',c=>{c.shape(front[id],M);c.line(12,7,15,6,L);c.line(18,7,21,9,D);if(id==='waves'){c.dot(9,22,L);c.dot(22,22,L);}});
  const wornBack=draw(id+'-worn-rear',c=>{for(const p of tails[id])c.shape(p,D);if(id==='ponytail')c.line(25,20,25,24,M);});
  const wornFront=draw(id+'-worn-front',c=>{c.shape(capFringe[id],M);c.dot(13,12,L);c.dot(18,12,L);});
  item('hair',id,hairLabels[i],id==='crop'?'ink':'walnut',{back:[back],front:[fore]},{coveredBack:[wornBack],coveredFront:[wornFront]});
 });
 const upper=[[14,22],[18,22],[18,23],[21,23],[23,26],[24,29],[22,30],[21,28],[21,31],[12,31],[12,28],[11,30],[8,29],[10,25],[12,23],[14,23]];
 const top=(c,col=M)=>{c.shape(upper,col);c.line(11,25,10,27,L);c.line(21,25,22,28,D);c.line(13,27,13,29,L);c.line(20,27,20,29,D);};
 const collar=draw('collar-rear',c=>{c.shape([[13,22],[14,21],[18,21],[20,23],[19,25],[13,25]],D);});
 const hood=draw('hood-rear',c=>{c.shape([[13,21],[14,20],[18,20],[20,22],[21,24],[19,26],[12,26],[11,24]],D);c.line(14,21,18,21,L);});
 item('top','zip','지퍼 재킷','sage',{back:[collar],front:[draw('zip-front',c=>{top(c);c.line(14,23,16,25,D);c.line(16,25,18,23,D);c.line(16,25,16,30,C);c.dot(13,28,D);c.dot(19,28,D);})]});
 item('top','cardigan','카디건','coral',{front:[draw('cardigan-front',c=>{top(c);c.rect(15,24,3,6,C);c.dot(15,24,CD);c.line(14,25,14,29,D);c.line(18,25,18,29,D);c.dot(19,26,AL);c.dot(19,29,AL);})]});
 item('top','knit','라운드 니트','oat',{front:[draw('knit-front',c=>{top(c);c.line(14,23,15,24,CD);c.line(15,24,17,24,CD);c.dot(18,23,CD);c.line(14,26,14,28,L);c.line(16,26,16,28,L);c.line(18,26,18,28,L);c.line(13,30,20,30,D);})]});
 item('top','denim','데님 재킷','denim',{back:[collar],front:[draw('denim-front',c=>{top(c);c.rect(15,24,3,6,C);c.line(14,23,14,25,L);c.line(18,23,18,25,L);c.rect(12,26,2,2,D);c.dot(13,26,AL);c.rect(19,26,2,2,D);c.dot(19,26,AL);})]});
 item('top','stripe','줄무늬 티','sage',{front:[draw('stripe-front',c=>{top(c,C);c.line(14,23,18,23,CD);for(const y of [26,29]){c.line(12,y,20,y,M);c.dot(10,y,M);c.dot(22,y,M);}c.line(20,27,20,28,CD);})]});
 item('top','hoodie','후드티','plum',{back:[hood],front:[draw('hoodie-front',c=>{top(c);c.shape([[13,23],[15,25],[18,25],[20,23],[19,26],[16,27],[13,26]],L,D);c.dot(14,26,C);c.dot(18,26,C);c.line(14,29,18,29,D);})]},{blockedAccessories:['headphones','bowtie']});
 const trousers=c=>{c.shape([[12,30],[21,30],[21,35],[20,36],[18,36],[17,33],[16,33],[15,36],[12,36]],M);c.line(13,31,20,31,D);c.dot(14,33,L);c.dot(19,35,D);};
 item('bottom','trousers','일자 바지','ink',{front:[draw('trousers-front',c=>{trousers(c);})]});
 item('bottom','cargo','카고 바지','sage',{front:[draw('cargo-front',c=>{trousers(c);c.rect(12,33,2,2,D);c.dot(12,33,L);c.rect(19,33,2,2,D);c.dot(19,33,L);})]});
 item('bottom','shorts','반바지','caramel',{front:[draw('shorts-front',c=>{c.shape([[12,30],[21,30],[21,33],[18,34],[17,32],[16,32],[15,34],[12,33]],M);c.line(13,31,20,31,D);c.dot(13,33,L);c.dot(19,33,L);})]});
 const leggings=draw('leggings-rear',c=>{c.shape([[12,30],[21,30],[20,36],[18,36],[17,32],[16,32],[15,36],[12,36]],D);c.dot(13,35,M);c.dot(19,35,M);});
 item('bottom','skirt','치마와 레깅스','ink',{back:[leggings],front:[draw('skirt-front',c=>{c.shape([[13,30],[20,30],[22,33],[21,34],[11,34],[11,33]],M);c.line(13,31,20,31,D);c.dot(14,33,L);c.dot(18,33,D);})]});
 const shoes=(c,col)=>{c.shape([[12,35],[15,35],[15,38],[10,38],[10,37]],col);c.shape([[18,35],[21,35],[23,37],[23,38],[18,38]],col);};
 item('footwear','sneakers','스니커즈','oat',{front:[draw('sneakers-front',c=>{shoes(c,C);c.line(11,37,14,37,WH);c.line(19,37,22,37,WH);c.dot(14,36,CD);c.dot(19,36,CD);})]});
 item('footwear','boots','부츠','chestnut',{front:[draw('boots-front',c=>{shoes(c,M);c.rect(13,34,2,2,M);c.rect(18,34,2,2,M);c.dot(13,36,L);c.dot(20,36,L);})]});
 item('footwear','loafers','로퍼','ink',{front:[draw('loafers-front',c=>{shoes(c,D);c.line(12,36,14,36,L);c.line(19,36,21,36,L);})]});
 item('footwear','teal-shoes','운동화','teal',{front:[draw('teal-shoes-front',c=>{shoes(c,M);c.line(11,37,14,37,C);c.line(19,37,22,37,C);c.dot(13,36,WH);c.dot(20,36,WH);})]});
 item('hat','beanie','비니','ochre',{front:[draw('beanie-front',c=>{c.shape([[8,11],[8,8],[10,5],[13,3],[19,3],[23,6],[24,10],[23,13],[20,11],[12,11],[9,13]],M);c.line(12,6,13,5,L);c.line(16,5,16,8,D);c.line(20,6,21,8,D);c.shape([[8,10],[12,9],[20,9],[24,11],[23,13],[19,11],[12,11],[8,13]],M);c.dot(15,10,C);c.dot(16,10,C);})]},{coversHair:true});
 const capRear=draw('cap-band-rear',c=>{c.shape([[8,12],[11,11],[22,11],[24,13],[22,16],[21,14],[11,14],[9,16]],D);});
 item('hat','cap','야구모자','sage',{back:[capRear],front:[draw('cap-front',c=>{c.shape([[8,11],[9,7],[13,4],[19,4],[23,7],[24,11],[22,13],[10,13]],M);c.line(16,5,16,8,D);c.dot(12,7,L);c.rect(15,7,3,2,C);c.shape([[9,11],[13,10],[20,10],[25,12],[24,14],[19,12],[12,12],[8,14],[7,13]],M);c.line(11,11,20,11,L);})]},{coversHair:true});
 item('hat','beret','베레모','denim',{front:[draw('beret-front',c=>{c.shape([[7,11],[9,7],[14,4],[20,4],[24,7],[25,10],[22,12],[18,12],[11,14],[8,13]],M);c.line(11,8,16,6,L);c.line(12,13,21,11,D);c.dot(17,3,O);})]},{coversHair:true});
 const flap=draw('earflap-far-rear',c=>{c.shape([[23,12],[25,13],[26,18],[25,21],[23,20]],C);c.line(24,14,25,18,CD);c.dot(25,22,D);});
 item('hat','earflap','귀덮개 모자','denim',{back:[flap],front:[draw('earflap-front',c=>{c.shape([[7,13],[8,8],[11,5],[15,3],[20,4],[23,7],[24,11],[22,12],[12,12],[11,17],[10,21],[7,22],[6,19]],M);c.line(11,7,14,5,L);c.shape([[9,10],[12,8],[20,8],[23,10],[23,12],[19,11],[12,12],[11,15],[10,20],[8,21],[7,19],[8,15]],C);c.line(12,10,17,9,WH);c.dot(8,22,D);})]},{coversHair:true});
 const temples=draw('glasses-temples-rear',c=>{c.line(8,16,11,16,D);c.line(22,16,25,16,D);});
 const glasses=(id,round)=>draw(id,c=>{for(const x of [10,18]){const pts=round?[[x+1,14],[x+4,14],[x+5,15],[x+5,17],[x+4,18],[x+1,18],[x,17],[x,15]]:[[x,14],[x+5,14],[x+5,18],[x,18]];for(let i=0;i<pts.length;i++)c.line(...pts[i],...pts[(i+1)%pts.length],D);}c.line(15,15,18,15,D);});
 item('accessory','round-glasses','둥근 안경','caramel',{back:[temples],front:[glasses('round-glasses-front',true)]});
 item('accessory','square-glasses','사각 안경','ink',{back:[temples],front:[glasses('square-glasses-front',false)]});
 const scarfBack=draw('scarf-rear',c=>{c.shape([[13,21],[15,20],[18,20],[20,22],[19,24],[13,24]],D);});
 item('accessory','scarf','머플러','teal',{back:[scarfBack],front:[draw('scarf-front',c=>{c.shape([[12,22],[15,23],[18,23],[20,22],[20,24],[17,25],[13,24]],M);c.dot(14,23,L);c.shape([[14,25],[17,25],[16,29],[13,28]],M);c.dot(14,26,L);c.dot(13,29,D);c.dot(15,29,D);})]});
 const band=draw('headphones-band-rear',c=>{c.line(12,22,13,25,D);c.line(13,25,17,26,D);c.line(17,26,21,22,D);});
 item('accessory','headphones','헤드셋','ink',{back:[band],front:[draw('headphones-front',c=>{c.shape([[11,24],[13,24],[14,26],[13,28],[11,27]],D);c.dot(12,25,L);c.shape([[19,24],[21,24],[22,26],[21,28],[19,27]],D);c.dot(20,25,L);})]});
 item('accessory','bowtie','나비넥타이','coral',{front:[draw('bowtie-front',c=>{c.shape([[13,22],[16,23],[19,22],[19,25],[16,24],[13,25]],M);c.dot(16,23,D);c.dot(14,23,L);c.dot(18,23,L);})]});
 const chain=draw('pendant-rear',c=>{c.dot(14,22,A);c.dot(18,22,A);});
 item('accessory','pendant','목걸이','caramel',{back:[chain],front:[draw('pendant-front',c=>{c.line(14,23,16,26,A);c.line(18,23,16,26,A);c.shape([[16,26],[17,27],[16,28],[15,27]],L,D);})]});
 return {version:8,style:'retro-2d-two-head',width:W,height:H,anchors:{eyes:[[12,15],[20,15]],neck:[16,22],wrists:[[9,30],[23,30]],waist:[16,30],ankles:[[13,35],[20,35]]},layers,groups};
}
function exportKit(root=path.resolve(__dirname,'../src/assets/characters/modular-v8')){
 fs.mkdirSync(root,{recursive:true});const source=createKit(),tints=require('../src/assets/characters/color-palettes.json').colors,frames={},cols=16,rows=64,page=Buffer.alloc(cols*W*rows*H*4);let count=0;
 const add=(id,color,skin,key)=>{const x=count%cols*W,y=Math.floor(count/cols)*H;if(y+H>rows*H)throw Error('Atlas overflow');const pixels=rgba(source.layers[id],palette(color,skin));for(let yy=0;yy<H;yy++)pixels.copy(page,((y+yy)*cols*W+x)*4,yy*W*4,(yy+1)*W*4);frames[id]??={};frames[id][key]={page:0,src:[x,y,W,H]};count++;};
 for(const id of ['body','face','hands'])for(let skin=0;skin<5;skin++)add(id,'#76605a',skin,'skin-'+skin);
 for(const id of Object.keys(source.layers))if(!['body','face','hands'].includes(id))for(const [key,color] of Object.entries(tints))add(id,color,0,key);
 const file='two-head-sprites.png',height=Math.ceil(count/cols)*H,data=png(cols*W,height,page.subarray(0,cols*W*height*4));fs.writeFileSync(path.join(root,file),data);
 const atlases=[{file,width:cols*W,height,sha256:crypto.createHash('sha256').update(data).digest('hex')}];
 const kit={...source,layers:undefined,atlases,frames,skinPalette:skins};fs.writeFileSync(path.join(root,'kit.json'),JSON.stringify(kit,null,2)+'\n');
 fs.writeFileSync(path.join(root,'pixels.json'),JSON.stringify({...source,layers:Object.fromEntries(Object.entries(source.layers).map(([id,p])=>[id,Array.from({length:H},(_,y)=>p.slice(y*W,(y+1)*W).map(k=>k.toString(16)).join(''))]))},null,2)+'\n');
 console.log(JSON.stringify({style:source.style,designs:Object.values(source.groups).reduce((n,g)=>n+g.length,0),layers:Object.keys(source.layers).length,frames:count,bytes:data.length}));return kit;
}
module.exports={createKit,exportKit};if(require.main===module)exportKit();
