"""Read native art and write registration metadata. Never edits image pixels."""
import json,hashlib,math
from pathlib import Path
from collections import deque
import numpy as np
from PIL import Image

root=Path('src/assets/characters')
old=json.loads((root/'parts-v3.json').read_text())
extra=json.loads((root/'parts-v4-extra.json').read_text())
ids={k:[p['id'] for p in old['groups'][k]+extra['groups'][k]] for k in ['hair','top','bottom','hat','accessory']}
files={k:'winner-kit-v7-'+k+'.png' for k in ['hair-back','hair-front','tops-front','tops-back','bottoms','bottoms-back','shoes','hats','accessories']}
images={k:np.asarray(Image.open(root/f).convert('RGBA')) for k,f in files.items()}
out={'version':7,'canvas':[128,160],'policy':'Independent front/rear source drawings. Source pixels are never partitioned into depth planes by horizontal cuts or complementary masks. Registration uses one shared scale per source sheet.','atlases':{},'groups':{k:{} for k in ids},'footwear':[]}
for k,a in images.items():out['atlases']['kit-'+k]={'file':files[k],'size':[a.shape[1],a.shape[0]],'sourceSha256':hashlib.sha256((root/files[k]).read_bytes()).hexdigest()}

def rects(k,col):
 a=images[k]; h,w=a.shape[:2];cols=3 if k=='bottoms-back' else 5;x0=round(col*w/cols);x1=round((col+1)*w/cols)
 solid=a[:,x0:x1,3]>=200; count=solid.sum(1); ys=np.where(count>=3)[0]; groups=[]
 for y in ys:
  if not groups or y-groups[-1][-1]>2:groups.append([int(y)])
  else:groups[-1].append(int(y))
 bounds=[]
 for rows in groups:
  if len(rows)<4:continue
  y0,y1=rows[0],rows[-1]+1;yy,xx=np.where(solid[y0:y1]);
  if len(xx)<30:continue
  bounds.append([int(xx.min()+x0),int(y0),int(xx.max()-xx.min()+1),int(y1-y0)])
 return bounds

frames={k:[rects(k,c) for c in range(3 if k=='bottoms-back' else 5)] for k in files}
for k,cols in frames.items():print(k,[len(c) for c in cols])

def frame(k,i,row_offset=0):
 if k=='bottoms-back':return frames[k][i][0]
 row=i//5+row_offset
 if k=='accessories':return next(b for b in frames[k][i%5] if int((b[1]+b[3]/2)/(images[k].shape[0]/6))==row)
 return frames[k][i%5][row]
def center_ink(k,box):
 x,y,w,h=box;a=images[k];cx=int(x+w/2);ys=np.where((a[y:y+h,cx-2:cx+3,3]>=200).any(1))[0]
 if not len(ys):return [cx,y,y+h-1]
 return [cx,int(y+ys[0]),int(y+ys[-1])]
def piece(k,box,s,anchor,target,id):
 x,y,w,h=box
 return {'id':id,'atlas':'kit-'+k,'src':box,'dest':[round(target[0]-(anchor[0]-x)*s,6),round(target[1]-(anchor[1]-y)*s,6),round(w*s,6),round(h*s,6)],'toneRange':[.055,.86],'depthMode':'separate'}
def skin_parts(k,box):
 a=images[k];x,y,w,h=box;rgb=a[:,:,:3].astype(float);r,g,b=[rgb[:,:,i] for i in range(3)]
 chroma=(r>=95)&(r-g>=25)&(g-b>=16)&(r-b>=62)&((r-g)/np.maximum(g-b,1)>=1.05)&((r-g)/np.maximum(g-b,1)<=3.1)&(a[:,:,3]>=128)
 boxes=[];pixels=set();samples=[]
 for name in ['neck','left','right']:
  if name=='neck':bounds=[int(x+w*.33),y,int(w*.34),int(h*.35)]
  elif name=='left':bounds=[x,int(y+h*.63),int(w*.26),int(h*.37)]
  else:bounds=[int(x+w*.74),int(y+h*.63),int(w*.26),int(h*.37)]
  rx,ry,rw,rh=bounds;seen=set();largest=[]
  for yy,xx in zip(*np.where(chroma[ry:ry+rh,rx:rx+rw])):
   p=(int(xx+rx),int(yy+ry))
   if p in seen:continue
   q=[p];seen.add(p)
   for cx,cy in q:
    for ox,oy in [(1,0),(-1,0),(0,1),(0,-1)]:
     nx,ny=cx+ox,cy+oy
     if rx<=nx<rx+rw and ry<=ny<ry+rh and chroma[ny,nx] and (nx,ny) not in seen:seen.add((nx,ny));q.append((nx,ny))
   if len(q)>len(largest):largest=q
  assert len(largest)>30,(box,name,len(largest))
  xx,yy=zip(*largest);boxes.append([min(xx),min(yy),max(xx)-min(xx)+1,max(yy)-min(yy)+1]);pixels.update(largest);samples.extend([rgb[py,px].tolist() for px,py in largest])
 runs=[]
 for yy in sorted(set(p[1] for p in pixels)):
  row=sorted(px for px,py in pixels if py==yy);start=prior=row[0]
  for xx in row[1:]:
   if xx!=prior+1:runs.append([start,yy,prior-start+1,1]);start=xx
   prior=xx
  runs.append([start,yy,prior-start+1,1])
 return boxes,runs,np.median(samples,axis=0).astype(int).tolist()

# Front and rear hair sheets are independently drawn. A few fringe designs
# share the same front style; only their rear ponytail/bun/braid differs.
front_for=[0,1,2,3,4,5,2,7,8,7,10,5,2,13,5]
fs=.27;bs=.60
for i,id in enumerate(ids['hair']):
 front=frame('hair-front',front_for[i]);cx,top,bottom=center_ink('hair-front',front)
 p=piece('hair-front',front,fs,[cx,bottom],[66,43],id)
 back=frame('hair-back',i);bx,by,_=center_ink('hair-back',back)
 crown_y=43-(bottom-top)*fs-({2:5,12:16}.get(i,0))
 p['rearSprite']=piece('hair-back',back,bs,[bx,by],[66,crown_y],id+'-rear')
 ear=frame('hair-back',i,3);ex,ey,ew,eh=ear
 p['skinSprite']=piece('hair-back',ear,.34,[ex+ew/2,ey+eh/2],[42,61],id+'-ear')
 earpaint=images['hair-back'][ey:ey+eh,ex:ex+ew];rr,gg,bb=[earpaint[:,:,c].astype(float) for c in range(3)];sel=(rr-gg>25)&(gg-bb>12)&(earpaint[:,:,3]>200)
 p['skinSprite']['skinBase']=np.median(earpaint[:,:,:3][sel],axis=0).astype(int).tolist()
 p['skinSprite']['skinPaintRegions']=[]
 for yy in range(eh):
  xs=np.where(sel[yy] & (earpaint[yy,:,0]>=95))[0]
  for xx in xs:p['skinSprite']['skinPaintRegions'].append([ex+int(xx),ey+yy,1,1])
 out['groups']['hair'][id]=p

ts=.30
for i,id in enumerate(ids['top']):
 box=frame('tops-front',i);regions,paint,base=skin_parts('tops-front',box);nx,ny,nw,nh=regions[0];anchor=[nx+nw/2,ny+nh-1]
 p=piece('tops-front',box,ts,anchor,[66,77],id);p.update(skinRegions=regions,skinPaintRegions=paint,skinBase=base,neck=anchor,collarAnchor=[66,79])
 back=frame('tops-back',i);cx,cy,_=center_ink('tops-back',back)
 p['rearSprite']=piece('tops-back',back,ts,[cx,cy],[66,74],id+'-rear')
 out['groups']['top'][id]=p

for i,id in enumerate(ids['bottom']):
 box=frame('bottoms',i);x,y,w,h=box;out['groups']['bottom'][id]=piece('bottoms',box,.18,[x+w/2,y],[66,105],id)
 if i in [4,8,13]:
  back=frame('bottoms-back',[4,8,13].index(i));bx,by,bw,bh=back
  out['groups']['bottom'][id]['rearSprite']=piece('bottoms-back',back,.08,[bx+bw/2,by+bh],[66,147],id+'-rear')
for i,id in enumerate(['cream-boots','navy-sneakers','brown-boots','dark-loafers','teal-sneakers']):
 box=frame('shoes',i);x,y,w,h=box;out['footwear'].append(piece('shoes',box,.16,[x+w/2,y+h],[65,155],id))

for i,id in enumerate(ids['hat']):
 box=frame('hats',i);cx,cy,low=center_ink('hats',box);p=piece('hats',box,.40,[cx,low],[66,32],id)
 back=frame('hats',i,3);x,y,w,h=back
 # Far flaps and hanging tails own their full source components.
 target=[98,43] if id=='earflap' else [93,34] if id=='nightcap' else [66,31]
 p['rearSprite']=piece('hats',back,.40,[x+w/2,y+h/2],target,id+'-rear')
 p['hairCutoff']=-4 if id in ['visor','headband'] else 20
 if p['hairCutoff']!=-4:
  x,y,w,h=box;dx,dy,dw,dh=p['dest'];curve=[]
  for world_x in range(0,129,4):
   source_x=round(x+(world_x-dx)/.40)
   if x<=source_x<x+w:
    ys=np.where(images['hats'][y:y+h,source_x,3]>128)[0]
    value=dy+float(ys[-1]+1)*.40 if len(ys) else None
   else:value=None
   curve.append([world_x,value])
  # Continue the brim's occlusion smoothly beyond its painted side edges.
  # Exposing the top of a wide ponytail outside a narrow cap creates clipped
  # floating spikes. This is wear occlusion only: both original depth sprites
  # remain independent, complete drawings.
  known=[point for point in curve if point[1] is not None]
  for point in curve:
   if point[1] is None:
    edge=min(known,key=lambda other:abs(other[0]-point[0]))
    point[1]=edge[1]+min(12,abs(edge[0]-point[0])*.18)
   point[1]=round(point[1],4)
  p['hairline']=curve
 out['groups']['hat'][id]=p

active=['scarf','headphones','glasses','bow','bandana','lanyard','crystal-necklace','rectangle-glasses','lavender-scarf','gold-glasses','camera','star-necklace','tie']
widths=[36,34,34,16,32,18,18,32,36,34,24,18,16]
def eyes_in(box):
 x,y,w,h=box;a=images['accessories'];solid=a[y:y+h,x:x+w,3]>128;clear=~solid;seen=set();holes=[]
 for yy,xx in zip(*np.where(clear)):
  if (xx,yy) in seen:continue
  q=[(int(xx),int(yy))];seen.add((int(xx),int(yy)));edge=False
  for cx,cy in q:
   edge|=cx==0 or cy==0 or cx==w-1 or cy==h-1
   for ox,oy in [(1,0),(-1,0),(0,1),(0,-1)]:
    nx,ny=cx+ox,cy+oy
    if 0<=nx<w and 0<=ny<h and clear[ny,nx] and (nx,ny) not in seen:seen.add((nx,ny));q.append((nx,ny))
  if not edge and len(q)>20:holes.append(q)
 holes=sorted(holes,key=len,reverse=True)[:2];assert len(holes)==2,('lens holes',box)
 return sorted([[float(np.mean([p[0] for p in q])),float(np.mean([p[1] for p in q]))] for q in holes])
for i,id in enumerate(active):
 box=frame('accessories',i);x,y,w,h=box;s=widths[i]/w;cx,cy,_=center_ink('accessories',box)
 anchor=[x+w/2,y+h/2] if id in ['glasses','rectangle-glasses','gold-glasses','bow'] else [x+w/2,y]
 target=[73,53] if id in ['glasses','rectangle-glasses','gold-glasses'] else [66,79] if id=='bow' else [66,83] if id=='headphones' else [66,71] if id in ['scarf','lavender-scarf','bandana'] else [66,75]
 p=piece('accessories',box,s,anchor,target,id)
 back=frame('accessories',i,3);bx,by,bw,bh=back
 p['rearSprite']=piece('accessories',back,s,[bx+bw/2,by+bh/2],[73,53] if 'glasses' in id else [66,74],id+'-rear')
 if 'glasses' in id:p['faceAccessory']=True;p['sourceEyes']=eyes_in(box)
 p['attachment']='face' if 'glasses' in id else 'collar'
 out['groups']['accessory'][id]=p
for id in ['satchel','round-pouch']:out['groups']['accessory'][id]={'id':id,'atlas':'kit-accessories','src':[0,0,1,1],'dest':[0,0,1,1],'toneRange':[.05,.8],'retired':True,'depthMode':'separate'}

# Select whole connected sprites and reject neighboring-cell debris. This is
# source-frame hygiene, never a division into foreground/background planes.
coverage_cache={}
def coverage(part):
 if part.get('retired'):return
 k=part['atlas'][4:];box=part['src'];key=(k,*box)
 if key not in coverage_cache:
  x,y,w,h=box;alpha=images[k][y:y+h,x:x+w,3];solid=alpha>=200;seen=set();components=[]
  for yy,xx in zip(*np.where(solid)):
   p=(int(xx),int(yy))
   if p in seen:continue
   q=[p];seen.add(p)
   for cx,cy in q:
    for ox,oy in [(1,0),(-1,0),(0,1),(0,-1)]:
     nx,ny=cx+ox,cy+oy
     if 0<=nx<w and 0<=ny<h and solid[ny,nx] and (nx,ny) not in seen:seen.add((nx,ny));q.append((nx,ny))
   components.append(q)
  largest=max(map(len,components));keep=np.zeros((h,w),dtype=bool)
  for component in components:
   if len(component)<max(25,largest*(.035 if 'hair' in k else .015)):continue
   for xx,yy in component:keep[yy,xx]=True
  grown=keep.copy()
  for oy,ox in [(1,0),(-1,0),(0,1),(0,-1)]:grown|=np.roll(np.roll(keep,oy,0),ox,1)
  grown&=alpha>=128;runs=[]
  for yy in range(h):
   row=np.where(grown[yy])[0]
   if not len(row):continue
   start=prior=int(row[0])
   for xx in row[1:]:
    xx=int(xx)
    if xx!=prior+1:runs.append([start+x,yy+y,prior-start+1,1]);start=xx
    prior=xx
   runs.append([start+x,yy+y,prior-start+1,1])
  merged=[];last={}
  for rx,ry,rw,rh in runs:
   old=last.get((rx,rw))
   if old and old[1]+old[3]==ry:old[3]+=1
   else:old=[rx,ry,rw,rh];merged.append(old);last[(rx,rw)]=old
  path=' '.join(f'M{rx},{ry}h{rw}v{rh}h{-rw}z' for rx,ry,rw,rh in merged)
  coverage_cache[key]=(path,int(((alpha>=128) & ~grown).sum()))
 path,part['excludedDebrisPixels']=coverage_cache[key]
 if part['excludedDebrisPixels']:part['sourceCoverage']=path
 for child in ['rearSprite','skinSprite']:
  if part.get(child):coverage(part[child])
for group in out['groups'].values():
 for part in group.values():coverage(part)
for part in out['footwear']:coverage(part)

(root/'layered-parts-v7.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Saved',sum(len(v) for v in out['groups'].values()),'parts plus',len(out['footwear']),'shoes')
