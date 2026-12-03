// Lossless native-pixel export. No resizing, antialiasing or image tracing.
const zlib=require('node:zlib');
const skins=[['#f8c69e','#dfa37f','#ffdeb3'],['#e6b083','#bf855f','#f7c79b'],['#ba8058','#905e47','#d99e70'],['#835847','#604036','#a57355'],['#f2b8a6','#ca8d80','#ffd6bb']];
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const mix=(a,b,t)=>rgb(a).map((v,i)=>Math.round(v*(1-t)+rgb(b)[i]*t));
function palette(tint,skin=0){return [[0,0,0],rgb('#191e31'),...skins[skin].map(rgb),mix(tint,'#24263c',.34),rgb(tint),mix(tint,'#fff0ca',.27),rgb('#b04c63'),rgb('#b99b61'),rgb('#efcc83'),rgb('#ede3c6'),rgb('#b9ae93'),rgb('#fff0d4'),rgb('#161a2d'),mix(skins[skin][0],'#eb997c',.60)];}
function rgba(grid,colors){const p=Buffer.alloc(grid.length*4);for(let i=0;i<grid.length;i++){const k=grid[i];if(k){if(!colors[k])throw Error('Undefined palette role');p.set(colors[k],i*4);p[i*4+3]=255;}}return p;}
function crc32(bytes){let crc=-1;for(const b of bytes){crc^=b;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^-1)>>>0;}
function png(w,h,pixels){if(pixels.length!==w*h*4)throw Error('PNG buffer dimensions');const chunk=(type,data)=>{const t=Buffer.from(type),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([t,data])));return Buffer.concat([size,t,data,crc]);};const head=Buffer.alloc(13);head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=6;const scan=Buffer.alloc(h*(w*4+1));for(let y=0;y<h;y++)pixels.copy(scan,y*(w*4+1)+1,y*w*4,(y+1)*w*4);return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',zlib.deflateSync(scan,{level:9})),chunk('IEND',Buffer.alloc(0))]);}
module.exports={skins,palette,rgba,png};
