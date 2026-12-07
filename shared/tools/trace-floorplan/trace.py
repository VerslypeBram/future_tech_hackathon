"""Trace one Penta evacuation plan (upright, rendered at 6000 px wide) into a map grid,
aligned to the P.0 grid via the lift and the top stairwell.
usage: trace.py <rot.png> <x0> <y0> <x1> <y1> <floor> <name> <out.json>"""
import sys, json, numpy as np
from PIL import Image
from collections import deque
src, x0, y0, x1, y1, floor, name, outp = sys.argv[1], *map(int, sys.argv[2:6]), int(sys.argv[6]), sys.argv[7], sys.argv[8]
full = np.asarray(Image.open(src).convert('RGB')).astype(int)
N4=[(1,0),(-1,0),(0,1),(0,-1)]; N8=N4+[(1,1),(1,-1),(-1,1),(-1,-1)]

def blobs(mask, min_px=2000):
    """connected components on a downsampled mask -> list of (size, cy, cx) in full px"""
    f=8; h,w=mask.shape[0]//f, mask.shape[1]//f
    m=mask[:h*f,:w*f].reshape(h,f,w,f).mean(axis=(1,3))>0.5
    lab=np.zeros((h,w),int); out=[]; n=0
    for y in range(h):
        for x in range(w):
            if m[y,x] and not lab[y,x]:
                n+=1; q=deque([(y,x)]); lab[y,x]=n; pts=[]
                while q:
                    a,b=q.popleft(); pts.append((a,b))
                    for dy,dx in N8:
                        v,u=a+dy,b+dx
                        if 0<=v<h and 0<=u<w and m[v,u] and not lab[v,u]: lab[v,u]=n; q.append((v,u))
                if len(pts)*f*f>=min_px:
                    ys,xs=zip(*pts); out.append((len(pts)*f*f, np.mean(ys)*f+f/2, np.mean(xs)*f+f/2))
    return sorted(out, reverse=True)

def landmarks(img):
    r,g,b=img[...,0],img[...,1],img[...,2]
    lift=blobs((b>150)&(r<100)&(g>90)&(g<150))[0]
    st=blobs((g>180)&(r>140)&(r<205)&(b<140))[:2]
    top=min(st,key=lambda s:s[1])
    return np.array([lift[2],lift[1]]), np.array([top[2],top[1]])

# P.0 landmarks in P.0 crop px (crop box 2150,430)
p0=np.asarray(Image.open('../plans/P0_rot.png').convert('RGB')).astype(int)
L0,T0=landmarks(p0); L0=L0-[2150,430]; T0=T0-[2150,430]
Lf,Tf=landmarks(full)
k=np.linalg.norm(Tf-Lf)/np.linalg.norm(T0-L0)   # floor px per P.0 px
PX=29*k
print(f'scale k={k:.4f}, cell px={PX:.2f}, lift P0 {L0}, lift floor {Lf}')
im=full[y0:y1, x0:x1]
H,W=int(im.shape[0]//PX), int(im.shape[1]//PX)
def cellsum(mask):
    out=np.zeros((H,W))
    ys=(np.arange(H+1)*PX).astype(int); xs=(np.arange(W+1)*PX).astype(int)
    cs=mask.cumsum(0).cumsum(1); cs=np.pad(cs,((1,0),(1,0)))
    for j in range(H):
        for i in range(W):
            out[j,i]=cs[ys[j+1],xs[i+1]]-cs[ys[j],xs[i+1]]-cs[ys[j+1],xs[i]]+cs[ys[j],xs[i]]
    return out/(PX*PX)
r,g,b=im[...,0],im[...,1],im[...,2]
blackf=cellsum((r<100)&(g<100)&(b<100))
route=cellsum((abs(r-0xb5)<25)&(abs(g-0xdc)<25)&(abs(b-0xb0)<30))
stair=cellsum((g>180)&(r>140)&(r<205)&(b<140))
lift=cellsum((b>150)&(r<100))
gray=cellsum((abs(r-g)<14)&(abs(g-b)<14)&(r>110)&(r<200))*PX*PX
wall=blackf*841>=15
inb=lambda y,x:0<=y<H and 0<=x<W
def sh(m,nb):
    o=np.zeros_like(m)
    for dy,dx in nb:
        s=np.zeros_like(m)
        s[max(dy,0):H+min(dy,0), max(dx,0):W+min(dx,0)]=m[max(-dy,0):H+min(-dy,0), max(-dx,0):W+min(-dx,0)]
        o|=s
    return o
for _ in range(2):
    cnt=sum(np.roll(np.roll(wall,dy,0),dx,1).astype(int) for dy,dx in N8)
    wall&=cnt>1
def flood(seed, passable, nb=N4):
    seen=np.zeros((H,W),bool); q=deque()
    for y,x in zip(*np.nonzero(seed&passable)): seen[y,x]=True; q.append((y,x))
    while q:
        a,c=q.popleft()
        for dy,dx in nb:
            v,u=a+dy,c+dx
            if inb(v,u) and passable[v,u] and not seen[v,u]: seen[v,u]=True; q.append((v,u))
    return seen
def comps(mask, nb=N4):
    lab=np.zeros((H,W),int); n=0
    for y in range(H):
        for x in range(W):
            if mask[y,x] and not lab[y,x]:
                n+=1; m=flood(np.eye(1,H*W,y*W+x,dtype=bool).reshape(H,W), mask&(lab==0), nb); lab[m]=n
    return lab,n
border=np.zeros((H,W),bool); border[0,:]=border[-1,:]=border[:,0]=border[:,-1]=True
outside=flood(border,~sh(wall,N8))
lab,n=comps(~outside,N8); sizes=np.bincount(lab.ravel()); sizes[0]=0
inside=lab==sizes.argmax()
margin=inside&~wall&sh(~inside,N8); inside&=~margin
facade=inside&sh(~inside,N8)
w=(wall&inside&~facade)|(lift>0.3)
free=inside&~facade&~w
green=(route>0.25)&free; nong=free&~green
closed=nong&~sh(w|facade,N8)
lab,n=comps(closed); sz=np.bincount(lab.ravel())
for i in range(1,n+1):
    if sz[i]<8: lab[lab==i]=0
q=deque(zip(*np.nonzero(lab)))
while q:
    a,c=q.popleft()
    for dy,dx in N4:
        v,u=a+dy,c+dx
        if inb(v,u) and nong[v,u] and not lab[v,u]: lab[v,u]=lab[a,c]; q.append((v,u))
CORR=lab.max()+1; lab[green]=CORR; lab[free&(lab==0)]=CORR
# relabel into connected pieces
new=np.zeros_like(lab); k2=0
for L in np.unique(lab):
    if L in (0,CORR): continue
    c,m=comps(lab==L)
    for i in range(1,m+1):
        mm=c==i
        if mm.sum()<6: new[mm]=-1; continue
        k2+=1; new[mm]=k2
CORRK=k2+1; new[(lab==CORR)|(new==-1)]=CORRK; lab=new
cells=np.ones((H,W),int); cells[facade]=3; cells[free]=0
info={}
touch_f=sh(facade,N8)
for L in np.unique(lab):
    if L==0: continue
    ys,xs=np.nonzero(lab==L)
    info[L]=dict(n=len(xs),cx=xs.mean(),cy=ys.mean(),stair=stair[ys,xs].mean(),facade=(touch_f&(lab==L)).any())
# atrium void: large space that doesn't touch the facade (upper floors only)
atrium=[L for L in info if L!=CORRK and floor>0 and info[L]['n']>250 and not info[L]['facade']]
open_ids={CORRK,*atrium}
near=sh(w|facade,N8)
for y in range(H):
    for x in range(W):
        L=lab[y,x]
        if not L or not near[y,x] or L in open_ids: continue
        for dy,dx in N4:
            v,u=y+dy,x+dx
            if inb(v,u) and lab[v,u] and lab[v,u]!=L: cells[y,x]=2
def cl(L): ys,xs=np.nonzero(lab==L); return [[int(x),int(y)] for y,x in zip(ys,xs)]
rooms=[dict(id='corridor',name='Gang',cells=cl(CORRK))]
for ai,L in enumerate(atrium): rooms.append(dict(id='atrium' if ai==0 else f'atrium{ai+1}',name='Atrium',void=True,cells=cl(L)))
rest=sorted([L for L in info if L not in open_ids], key=lambda L:(round(info[L]['cy']/30),info[L]['cx']))
nl=ns=nt=0
for L in rest:
    i=info[L]
    if i['stair']>0.25: nt+=1; rooms.append(dict(id=f'stair{nt}',name=f'Trappenhal {nt}',cells=cl(L))); continue
    if i['n']>=150: nl+=1; rooms.append(dict(id=f'room{nl}',name=f'Lokaal {floor}.{nl:02d}',cells=cl(L)))
    else: ns+=1; rooms.append(dict(id=f'space{ns}',name=f'Ruimte {floor}.{ns:02d}',cells=cl(L)))
# doors so every room can be reached from the corridor
g3=sum(np.roll(np.roll(gray,dy,0),dx,1) for dy in (-1,0,1) for dx in (-1,0,1))
room_of={}
for ri,rm in enumerate(rooms):
    for x,y in rm['cells']: room_of[(y,x)]=ri
for it in range(60):
    seen=flood(lab==CORRK, np.isin(cells,(0,2,4)))
    todo=[rm for rm in rooms if rm['cells'] and not rm.get('void') and not any(seen[y,x] for x,y in rm['cells'])]
    if not todo: break
    best=None
    for x,y in todo[0]['cells']:
        for dy,dx in N4:
            for Ln in (1,2,3):
                run=[(y+dy*kk,x+dx*kk) for kk in range(1,Ln+1)]; end=(y+dy*(Ln+1),x+dx*(Ln+1))
                if not all(inb(*p) and cells[p]==1 for p in run): break
                if inb(*end) and seen[end] and cells[end] in (0,2):
                    sc=sum(g3[p] for p in run)/Ln-30*(Ln-1)
                    if best is None or sc>best[0]: best=(sc,run,(dy,dx))
                    break
    if best is None: print('no door for',todo[0]['id']); todo[0]['cells_unreached']=True; rooms.remove(todo[0]); rooms.append(todo[0]); continue
    _,run,(dy,dx)=best
    for a,c in run:
        for v,u in ((a,c),(a+dx,c+dy)):
            if inb(v,u) and cells[v,u]==1: cells[v,u]=2
for rm in rooms: rm.pop('cells_unreached',None)
# alignment: offset of this grid in P.0 image-cell units
c0=np.array([x0,y0])
o=((c0-Lf)/k+L0)/29
H0=90
# flip rows so north is up
cells=cells[::-1]
for rm in rooms: rm['cells']=[[x,H-1-y] for x,y in rm['cells']]
m=dict(name=name,floor=floor,width=W,height=H,cellSize=0.5,
       originX=round(float(o[0])*0.5,3), originY=round(float(H0-o[1]-H)*0.5,3),
       cells=[int(v) for v in cells.ravel()],rooms=rooms,exits=[],docks=[])
json.dump(m,open(outp,'w'),separators=(',',':'))
print(name,W,H,'origin',m['originX'],m['originY'],'rooms',[(r['id'],len(r['cells'])) for r in rooms])
for y in range(0,H,2): print(''.join('.#DWE'[v] for v in cells[y]))
