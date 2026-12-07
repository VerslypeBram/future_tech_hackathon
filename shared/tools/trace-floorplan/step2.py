import numpy as np
from PIL import Image
from collections import deque
cnt=np.load('cnt.npy'); route=np.load('route.npy'); stair=np.load('stair.npy'); lift=np.load('lift.npy')
H,W=cnt.shape
import os
wall = cnt>=int(os.environ.get('T','40'))
N4=[(1,0),(-1,0),(0,1),(0,-1)]; N8=N4+[(1,1),(1,-1),(-1,1),(-1,-1)]
def inb(y,x): return 0<=y<H and 0<=x<W
# drop isolated specks (detector circles, text)
for _ in range(2):
    nw=wall.copy()
    for y in range(H):
        for x in range(W):
            if wall[y,x] and sum(1 for dy,dx in N8 if inb(y+dy,x+dx) and wall[y+dy,x+dx])<=1: nw[y,x]=False
    wall=nw
def flood(start_mask, passable, nbrs=N4):
    seen=np.zeros_like(passable); q=deque()
    for y,x in zip(*np.nonzero(start_mask&passable)): seen[y,x]=True; q.append((y,x))
    while q:
        y,x=q.popleft()
        for dy,dx in nbrs:
            v,u=y+dy,x+dx
            if inb(v,u) and passable[v,u] and not seen[v,u]: seen[v,u]=True; q.append((v,u))
    return seen
border=np.zeros_like(wall); border[0,:]=border[-1,:]=border[:,0]=border[:,-1]=True
# close facade with a 1-cell dilation for the outside flood only
dil=wall.copy()
for dy,dx in N8: dil|=np.roll(np.roll(wall,dy,0),dx,1)
outside=flood(border,~dil)
inside=~outside
# keep largest 8-connected inside component
lab=np.zeros((H,W),int); n=0; sizes={}
for y in range(H):
    for x in range(W):
        if inside[y,x] and not lab[y,x]:
            n+=1; m=flood(np.eye(1,H*W,y*W+x,dtype=bool).reshape(H,W),inside&(lab==0),N8); lab[m]=n; sizes[n]=m.sum()
big=max(sizes,key=sizes.get); inside=lab==big
np.save('inside.npy',inside); np.save('wall.npy',wall)
vis=np.full((H,W,3),255,np.uint8); vis[~inside]=(230,200,200); vis[wall&inside]=(0,0,0)
Image.fromarray(vis).resize((W*8,H*8),Image.NEAREST).save('step2.png')
print('inside cells',inside.sum(), 'area m2', inside.sum()*0.25)
