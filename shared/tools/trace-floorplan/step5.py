import numpy as np, json, sys
from collections import deque
m=json.load(open(sys.argv[1])); W,H=m['width'],m['height']
cells=np.array(m['cells']).reshape(H,W); gray=np.load('gray.npy')
room_of=np.full((H,W),-1)
for i,r in enumerate(m['rooms']):
    for x,y in r['cells']: room_of[y,x]=i
N4=[(1,0),(-1,0),(0,1),(0,-1)]
inb=lambda y,x:0<=y<H and 0<=x<W
def reach():
    seen=np.zeros((H,W),bool); q=deque()
    for x,y in m['exits']: seen[y,x]=True; q.append((y,x))
    while q:
        a,b=q.popleft()
        for dy,dx in N4:
            v,u=a+dy,b+dx
            if inb(v,u) and not seen[v,u] and cells[v,u] in (0,2,4): seen[v,u]=True; q.append((v,u))
    return seen
g3=sum(np.roll(np.roll(gray,dy,0),dx,1) for dy in (-1,0,1) for dx in (-1,0,1))
for it in range(40):
    seen=reach()
    todo=[i for i,r in enumerate(m['rooms']) if r['cells'] and not any(seen[y,x] for x,y in r['cells'])]
    if not todo: break
    i=todo[0]; best=None
    for x,y in m['rooms'][i]['cells']:
        for dy,dx in N4:
            # wall run of length 1..3 from this room cell to a reachable free cell
            for L in (1,2,3):
                run=[(y+dy*k,x+dx*k) for k in range(1,L+1)]
                end=(y+dy*(L+1),x+dx*(L+1))
                if not all(inb(*p) and cells[p]==1 for p in run): break
                if inb(*end) and seen[end] and cells[end] in (0,2):
                    score=sum(g3[p] for p in run)/L - 30*(L-1)
                    if best is None or score>best[0]: best=(score,run,(dy,dx))
                    break
    if best is None: print('no door for',m['rooms'][i]['id']); m['rooms'][i]['cells']=m['rooms'][i]['cells']; break
    score,run,(dy,dx)=best
    # 1 m wide: also the neighbour along the wall
    py,px=dx,dy
    for (a,b) in run:
        for (v,u) in ((a,b),(a+py,b+px)):
            if inb(v,u) and cells[v,u]==1: cells[v,u]=2
    print('door for',m['rooms'][i]['id'],'at',run,'score',int(score))
m['cells']=[int(v) for v in cells.ravel()]
json.dump(m,open(sys.argv[1],'w'),separators=(',',':'))
