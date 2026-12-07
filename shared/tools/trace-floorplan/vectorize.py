"""Vectorize the walls and the facade outline of a traced floor straight from the plan image,
so the viewer can draw clean continuous walls. Adds `walls` and `outline` (floor-local world
meters) to the map JSON. The grid itself is left alone (it is used for routing).
usage: vectorize.py <rot.png> <x0> <y0> <x1> <y1> <map.json> [p0]"""
import sys, json, math, numpy as np
from PIL import Image
from collections import deque
src=sys.argv[1]; x0,y0,x1,y1=map(int,sys.argv[2:6]); mp=sys.argv[6]; is_p0=len(sys.argv)>7 and sys.argv[7]=='p0'
m=json.load(open(mp)); H=m['height']
N8=[(1,0),(1,1),(0,1),(-1,1),(-1,0),(-1,-1),(0,-1),(1,-1)]

def blobs(mask, min_px=2000):
    f=8; h,w=mask.shape[0]//f, mask.shape[1]//f
    mm=mask[:h*f,:w*f].reshape(h,f,w,f).mean(axis=(1,3))>0.5
    lab=np.zeros((h,w),int); out=[]; n=0
    for y in range(h):
        for x in range(w):
            if mm[y,x] and not lab[y,x]:
                n+=1; q=deque([(y,x)]); lab[y,x]=n; pts=[]
                while q:
                    a,b=q.popleft(); pts.append((a,b))
                    for dy,dx in N8:
                        v,u=a+dy,b+dx
                        if 0<=v<h and 0<=u<w and mm[v,u] and not lab[v,u]: lab[v,u]=n; q.append((v,u))
                if len(pts)*f*f>=min_px:
                    ys,xs=zip(*pts); out.append((len(pts)*f*f, np.mean(ys)*f+f/2, np.mean(xs)*f+f/2))
    return sorted(out, reverse=True)
def landmarks(img):
    r,g,b=img[...,0],img[...,1],img[...,2]
    lift=blobs((b>150)&(r<100)&(g>90)&(g<150))[0]
    st=blobs((g>180)&(r>140)&(r<205)&(b<140))[:2]
    top=min(st,key=lambda s:s[1])
    return np.array([lift[2],lift[1]]), np.array([top[2],top[1]])

full=np.asarray(Image.open(src).convert('RGB')).astype(int)
if is_p0: k=1.0
else:
    p0=np.asarray(Image.open('../plans/P0_rot.png').convert('RGB')).astype(int)
    L0,T0=landmarks(p0); Lf,Tf=landmarks(full)
    k=np.linalg.norm(Tf-Lf)/np.linalg.norm(T0-L0)
PX=29*k                 # plan px per 0.5 m cell
im=full[y0:y1,x0:x1]
r,g,b=im[...,0],im[...,1],im[...,2]
black=(r<100)&(g<100)&(b<100)
stair_col=(g>180)&(r>140)&(r<205)&(b<140)
# downsample to ~5 cm per pixel, keeping thin lines (block max)
f=max(1,int(round(PX/10)))   # PX px = 0.5 m -> PX/10 px = 5 cm
hh,ww=black.shape[0]//f, black.shape[1]//f
def down(mk): return mk[:hh*f,:ww*f].reshape(hh,f,ww,f).any(axis=(1,3))
B=down(black); S=down(stair_col)
mpp=0.5*f/PX            # meters per downsampled pixel
def shift(a,dy,dx):
    o=np.zeros_like(a); o[max(dy,0):hh+min(dy,0), max(dx,0):ww+min(dx,0)]=a[max(-dy,0):hh+min(-dy,0), max(-dx,0):ww+min(-dx,0)]; return o
def dil(a,r):
    o=a.copy()
    for dy in range(-r,r+1):
        for dx in range(-r,r+1):
            if dx*dx+dy*dy<=r*r: o|=shift(a,dy,dx)
    return o
def ero(a,r): return ~dil(~a,r)
# local world meters <-> downsampled px
def to_world(px,py): return (px*mpp, (H*0.5 - py*mpp))
def to_px(x,y): return (x/mpp, (H*0.5-y)/mpp)
# leave out stair hatching: stairwell fills, and the stair flights listed in the map
excl=dil(S, int(0.25/mpp))
for st in m.get('stairs',[]):
    (fx,fy),(tx,ty)=st['from'],st['to']; wdt=st['width']/2+0.3
    L=math.hypot(tx-fx,ty-fy); ux,uy=(tx-fx)/L,(ty-fy)/L
    ys,xs=np.mgrid[0:hh,0:ww]; wx=xs*mpp; wy=H*0.5-ys*mpp
    along=(wx-fx)*ux+(wy-fy)*uy; across=-(wx-fx)*uy+(wy-fy)*ux
    excl|=(along>-0.3)&(along<L+0.3)&(abs(across)<wdt)
# atrium voids (upper floors): their open stairs are not walls
cs_px=PX/f
for rm in m['rooms']:
    if not rm.get('void'): continue
    vm=np.zeros((hh,ww),bool)
    for cx,cy in rm['cells']:
        gy=H-1-cy   # back to image rows
        vm[int(gy*cs_px):int((gy+1)*cs_px)+1, int(cx*cs_px):int((cx+1)*cs_px)+1]=True
    excl|=dil(vm,int(0.9/mpp))
# extra hand-picked boxes [x0, y0, x1, y1] in floor meters (stair/seat hatching)
for bx in json.loads(sys.argv[8]) if len(sys.argv)>8 else []:
    ys,xs=np.mgrid[0:hh,0:ww]; wx=xs*mpp; wy=H*0.5-ys*mpp
    excl|=(wx>=bx[0])&(wx<=bx[2])&(wy>=bx[1])&(wy<=bx[3])
B&=~excl
# drop small specks (text, detector circles): components smaller than ~0.6 m across
def components(mask):
    lab=np.zeros(mask.shape,np.int32); n=0; boxes=[]
    for y,x in zip(*np.nonzero(mask)):
        if lab[y,x]: continue
        n+=1; q=deque([(y,x)]); lab[y,x]=n; ys=[y]; xs=[x]
        while q:
            a,c=q.popleft()
            for dy,dx in N8:
                v,u=a+dy,c+dx
                if 0<=v<hh and 0<=u<ww and mask[v,u] and not lab[v,u]: lab[v,u]=n; q.append((v,u)); ys.append(v); xs.append(u)
        boxes.append((n,max(ys)-min(ys),max(xs)-min(xs)))
    return lab,boxes
# close dashed glass walls and double lines, keep door gaps (~0.9 m)
Bc=dil(B, max(1,int(round(0.22/mpp))))
lab,boxes=components(Bc)
small=[n for n,h_,w_ in boxes if max(h_,w_)*mpp<0.8]
if small: Bc&=~np.isin(lab,small)
# building footprint: fill from the border over non-wall, with gaps up to ~2 m closed (exits)
Bf=dil(Bc,int(1.0/mpp))
seen=np.zeros_like(Bf); q=deque()
for y in range(hh):
    for x in (0,ww-1):
        if not Bf[y,x] and not seen[y,x]: seen[y,x]=True; q.append((y,x))
for x in range(ww):
    for y in (0,hh-1):
        if not Bf[y,x] and not seen[y,x]: seen[y,x]=True; q.append((y,x))
while q:
    a,c=q.popleft()
    for dy,dx in ((1,0),(-1,0),(0,1),(0,-1)):
        v,u=a+dy,c+dx
        if 0<=v<hh and 0<=u<ww and not Bf[v,u] and not seen[v,u]: seen[v,u]=True; q.append((v,u))
inside=~seen
inside=ero(inside,int(1.0/mpp))   # undo the closing dilation
lab2,boxes2=components(inside)
big=max(boxes2,key=lambda t:(np.sum(lab2==t[0])))[0] if boxes2 else 0
sizes=np.bincount(lab2.ravel()); sizes[0]=0; inside=lab2==sizes.argmax()
# ---- outline: boundary following on the footprint, then Douglas-Peucker
def dp(pts,eps):
    if len(pts)<3: return pts
    a,b=np.array(pts[0]),np.array(pts[-1]); d=b-a; L=np.hypot(*d) or 1e-9
    P=np.array(pts); dist=np.abs(d[1]*P[:,0]-d[0]*P[:,1]+b[0]*a[1]-b[1]*a[0])/L
    i=int(dist.argmax())
    if dist[i]<=eps: return [pts[0],pts[-1]]
    return dp(pts[:i+1],eps)[:-1]+dp(pts[i:],eps)
ys,xs=np.nonzero(inside); sy,sx=ys[0],xs[0]
# Moore neighbour tracing
dirs=[(0,1),(1,1),(1,0),(1,-1),(0,-1),(-1,-1),(-1,0),(-1,1)]  # (dy,dx) clockwise starting east
def ins(y,x): return 0<=y<hh and 0<=x<ww and inside[y,x]
contour=[(sx,sy)]; cy,cx=sy,sx; d=6
for _ in range(400000):
    for i in range(8):
        nd=(d+6+i)%8; dy,dx=dirs[nd]
        if ins(cy+dy,cx+dx): cy,cx=cy+dy,cx+dx; d=nd; break
    if (cy,cx)==(sy,sx): break
    contour.append((cx,cy))
loop=contour
far=max(range(len(loop)),key=lambda i:(loop[i][0]-loop[0][0])**2+(loop[i][1]-loop[0][1])**2)
eps=0.35/mpp
poly=dp(loop[:far+1],eps)[:-1]+dp(loop[far:]+[loop[0]],eps)[:-1]
outline=[to_world(x,y) for x,y in poly]
# make it counter-clockwise in world coords
area=sum(outline[i][0]*outline[(i+1)%len(outline)][1]-outline[(i+1)%len(outline)][0]*outline[i][1] for i in range(len(outline)))
if area<0: outline=outline[::-1]
# ---- walls: skeleton of the closed wall mask inside the building, away from the facade
facade_band=inside&~ero(inside,int(0.45/mpp))
W=Bc&inside&~facade_band
def thin(img):
    img=img.copy().astype(np.uint8)
    while True:
        changed=False
        for step in (0,1):
            P=[shift(img,-dy,-dx) for dy,dx in ((-1,0),(-1,1),(0,1),(1,1),(1,0),(1,-1),(0,-1),(-1,-1))]
            Bn=sum(p.astype(int) for p in P)
            A=sum(((P[i]==0)&(P[(i+1)%8]==1)).astype(int) for i in range(8))
            if step==0: c=(P[0]*P[2]*P[4]==0)&(P[2]*P[4]*P[6]==0)
            else: c=(P[0]*P[2]*P[6]==0)&(P[0]*P[4]*P[6]==0)
            rm=(img==1)&(Bn>=2)&(Bn<=6)&(A==1)&c
            if rm.any(): img[rm]=0; changed=True
        if not changed: return img.astype(bool)
sk=thin(W)
# trace skeleton into chains
def nb(y,x): return [(y+dy,x+dx) for dy,dx in N8 if 0<=y+dy<hh and 0<=x+dx<ww and sk[y+dy,x+dx]]
deg={}
for y,x in zip(*np.nonzero(sk)): deg[(y,x)]=len(nb(y,x))
used=set(); chains=[]
def ek(a,b): return (a,b) if a<b else (b,a)
def walk(s,n1):
    ch=[s,n1]; used.add(ek(s,n1)); prev,cur=s,n1
    while deg[cur]==2:
        nx=[p for p in nb(*cur) if p!=prev and ek(cur,p) not in used]
        if not nx: break
        used.add(ek(cur,nx[0])); ch.append(nx[0]); prev,cur=cur,nx[0]
    chains.append(ch)
for p,dg in deg.items():
    if dg!=2:
        for n1 in nb(*p):
            if ek(p,n1) not in used: walk(p,n1)
for p in deg:
    for n1 in nb(*p):
        if ek(p,n1) not in used: walk(p,n1)
segs=[]
for ch in chains:
    pts=[(x,y) for y,x in ch]
    s=dp(pts,0.12/mpp)
    for a,b2 in zip(s,s[1:]): segs.append([list(to_world(*a)),list(to_world(*b2))])
# ---- clean up: snap endpoints, merge collinear, drop stubs
def L(s): return math.hypot(s[1][0]-s[0][0],s[1][1]-s[0][1])
SNAP=0.35
def cluster_endpoints(segs):
    pts=[(i,j) for i in range(len(segs)) for j in (0,1)]
    parent=list(range(len(pts)))
    def find(a):
        while parent[a]!=a: parent[a]=parent[parent[a]]; a=parent[a]
        return a
    P=np.array([segs[i][j] for i,j in pts])
    for a in range(len(pts)):
        d=np.hypot(*(P-P[a]).T)
        for bb in np.nonzero(d<SNAP)[0]:
            if bb>a: parent[find(bb)]=find(a)
    groups={}
    for a in range(len(pts)): groups.setdefault(find(a),[]).append(a)
    for g in groups.values():
        c=P[g].mean(axis=0)
        for a in g: i,j=pts[a]; segs[i][j]=[float(c[0]),float(c[1])]
    return [s for s in segs if L(s)>1e-6]
segs=cluster_endpoints(segs)
def proj(p,s):
    a,b2=np.array(s[0]),np.array(s[1]); d=b2-a; t=np.clip(np.dot(np.array(p)-a,d)/np.dot(d,d),0,1); q=a+t*d
    return q, np.hypot(*(np.array(p)-q)), t
# T-junctions: pull loose endpoints onto a nearby segment
def degree(segs):
    dd={}
    for s in segs:
        for p in s: dd[tuple(np.round(p,4))]=dd.get(tuple(np.round(p,4)),0)+1
    return dd
for it in range(2):
    dd=degree(segs)
    for i,s in enumerate(segs):
        for j in (0,1):
            if dd[tuple(np.round(s[j],4))]!=1: continue
            best=None
            for k2,o in enumerate(segs):
                if k2==i: continue
                q,dist,t=proj(s[j],o)
                if dist<0.45 and (best is None or dist<best[0]): best=(dist,q)
            if best: s[j]=[float(best[1][0]),float(best[1][1])]
# loose ends close to the facade: run them on to the facade
def ray_hit(p,dirv,poly,maxd):
    best=None
    for i in range(len(poly)):
        a=np.array(poly[i]); b2=np.array(poly[(i+1)%len(poly)]); e=b2-a
        M=np.array([[dirv[0],-e[0]],[dirv[1],-e[1]]])
        if abs(np.linalg.det(M))<1e-9: continue
        t,u=np.linalg.solve(M,a-np.array(p))
        if 0<=u<=1 and 0<t<=maxd and (best is None or t<best): best=t
    return best
dd=degree(segs)
for s in segs:
    for j in (0,1):
        if dd[tuple(np.round(s[j],4))]!=1: continue
        p=np.array(s[j]); o=np.array(s[1-j]); v=p-o; n=np.linalg.norm(v)
        if n<1e-6: continue
        t=ray_hit(p,v/n,outline,1.2)
        if t is not None: q=p+v/n*t; s[j]=[float(q[0]),float(q[1])]
# merge collinear chains through degree-2 joints
def merge(segs):
    changed=True
    while changed:
        changed=False; dd={}
        for i,s in enumerate(segs):
            for j in (0,1): dd.setdefault(tuple(np.round(s[j],4)),[]).append((i,j))
        for p,lst in dd.items():
            if len(lst)!=2: continue
            (i,a),(k2,bq)=lst
            if i==k2: continue
            s1,s2=segs[i],segs[k2]
            o1=s1[1-a]; o2=s2[1-bq]
            v1=np.array(p)-np.array(o1); v2=np.array(o2)-np.array(p)
            if np.linalg.norm(v1)<1e-9 or np.linalg.norm(v2)<1e-9: continue
            cos=np.dot(v1,v2)/np.linalg.norm(v1)/np.linalg.norm(v2)
            if cos>0.985:
                segs[i]=[o1,o2]; segs.pop(k2); changed=True; break
    return segs
segs=merge(segs)
# drop stubs: loose short pieces under 1 m, and isolated pieces under 1.5 m
for it in range(3):
    dd=degree(segs)
    keep=[]
    for s in segs:
        d0=dd[tuple(np.round(s[0],4))]; d1=dd[tuple(np.round(s[1],4))]
        if d0==1 and d1==1 and L(s)<1.5: continue
        if (d0==1 or d1==1) and L(s)<0.6: continue
        keep.append(s)
    segs=merge(keep)
# drop the inner facade line (it is drawn as the glass band): segments running along the outline
def dist_poly(p):
    best=1e9
    for i in range(len(outline)):
        a=np.array(outline[i]); b2=np.array(outline[(i+1)%len(outline)]); d=b2-a
        t=np.clip(np.dot(np.array(p)-a,d)/max(np.dot(d,d),1e-9),0,1); best=min(best,np.hypot(*(np.array(p)-a-t*d)))
    return best
def along_facade(s):
    pts=[np.array(s[0])+(np.array(s[1])-np.array(s[0]))*t for t in np.linspace(0,1,7)]
    return sum(dist_poly(p)<1.0 for p in pts)>=6
segs=[s for s in segs if not along_facade(s)]
# drop small separate clusters (detector circles, text, symbols): total length under 2.5 m
par={}
def fd(a):
    while par.setdefault(a,a)!=a: a=par[a]
    return a
for s_ in segs: par[fd(tuple(np.round(s_[0],3)))]=fd(tuple(np.round(s_[1],3)))
tot={}
for s_ in segs: r_=fd(tuple(np.round(s_[0],3))); tot[r_]=tot.get(r_,0)+L(s_)
segs=[s_ for s_ in segs if tot[fd(tuple(np.round(s_[0],3)))]>=2.5]
m['walls']=[[round(a[0],3),round(a[1],3),round(b2[0],3),round(b2[1],3)] for a,b2 in segs]
m['outline']=[[round(x,3),round(y,3)] for x,y in outline]
json.dump(m,open(mp,'w'),separators=(',',':'))
print(f'{mp}: {len(segs)} wall segments, outline {len(outline)} pts, mpp={mpp:.3f}')
# debug picture
img=Image.new('RGB',(ww,hh),'white'); from PIL import ImageDraw; dr=ImageDraw.Draw(img)
dr.polygon([to_px(*p) for p in outline],outline=(60,120,220))
for a,b2 in segs: dr.line([to_px(*a),to_px(*b2)],fill=(0,0,0),width=2)
import os; img.save(os.path.basename(mp).replace('.json','.debug.png'))
