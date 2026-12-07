import numpy as np, json
from PIL import Image, ImageDraw
from collections import deque
wall=np.load('wall.npy'); inside=np.load('inside.npy')
route=np.load('route.npy'); stair=np.load('stair.npy'); lift=np.load('lift.npy')
H,W=wall.shape
N4=[(1,0),(-1,0),(0,1),(0,-1)]; N8=N4+[(1,1),(1,-1),(-1,1),(-1,-1)]
inb=lambda y,x:0<=y<H and 0<=x<W
def shift_any(m,nb):
    o=np.zeros_like(m)
    for dy,dx in nb:
        s=np.zeros_like(m)
        ys=slice(max(dy,0),H+min(dy,0)); yd=slice(max(-dy,0),H+min(-dy,0))
        xs=slice(max(dx,0),W+min(dx,0)); xd=slice(max(-dx,0),W+min(-dx,0))
        s[ys,xs]=m[yd,xd]; o|=s
    return o
outside=~inside
# trim the 1-cell margin left by the closing dilation
margin=inside&~wall&shift_any(outside,N8)
inside&=~margin; outside=~inside
facade=inside&shift_any(outside,N8)
w=wall&inside&~facade
w|=lift>0.3
# obstacles: seating stair block and the diagonal stair down to -1
w[35:56,34:57]=True
for t in np.linspace(0,1,200):
    cy=61.9+(41.2-61.9)*t; cx=48.7+(76.9-48.7)*t
    for y in range(int(cy-3),int(cy+4)):
        for x in range(int(cx-3),int(cx+4)):
            if (y-cy)**2+(x-cx)**2<=2.6**2: w[y,x]=True
free=inside&~facade&~w
np.save('free.npy',free); np.save('facade.npy',facade); np.save('w.npy',w)
def comps(mask,nb=N4):
    lab=np.zeros((H,W),int); n=0
    for y in range(H):
        for x in range(W):
            if mask[y,x] and not lab[y,x]:
                n+=1; q=deque([(y,x)]); lab[y,x]=n
                while q:
                    a,b=q.popleft()
                    for dy,dx in nb:
                        v,u=a+dy,b+dx
                        if inb(v,u) and mask[v,u] and not lab[v,u]: lab[v,u]=n; q.append((v,u))
    return lab,n
green=(route>0.25)&free
nong=free&~green
closed=nong&~shift_any(w|facade,N8)
lab,n=comps(closed)
sizes=np.bincount(lab.ravel())
for i in range(1,n+1):
    if sizes[i]<8: lab[lab==i]=0
# grow into all free cells
q=deque(zip(*np.nonzero(lab)))
while q:
    a,b=q.popleft()
    for dy,dx in N4:
        v,u=a+dy,b+dx
        if inb(v,u) and nong[v,u] and not lab[v,u]: lab[v,u]=lab[a,b]; q.append((v,u))
CORR=lab.max()+1
lab[green]=CORR
# leftover non-green cells (narrow bits) join the corridor
lab[free&(lab==0)]=CORR
np.save('lab.npy',lab)
vis=np.full((H,W,3),255,np.uint8); rng=np.random.default_rng(3)
cols=rng.integers(90,250,(lab.max()+1,3))
for i in np.unique(lab):
    if i: vis[lab==i]=cols[i]
vis[w]=(0,0,0); vis[facade]=(80,140,220)
img=Image.fromarray(vis).resize((W*8,H*8),Image.NEAREST); d=ImageDraw.Draw(img)
for i in np.unique(lab):
    if not i: continue
    ys,xs=np.nonzero(lab==i); d.text((xs.mean()*8,ys.mean()*8),f"{i}:{len(xs)}",fill=(0,0,0))
img.save('step3.png')
