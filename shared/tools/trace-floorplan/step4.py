import numpy as np, json, sys
from collections import deque
w=np.load('w.npy'); facade=np.load('facade.npy'); free=np.load('free.npy'); inside=np.load('inside.npy')
lab=np.load('lab.npy'); stair=np.load('stair.npy'); route=np.load('route.npy')
H,W=w.shape
N4=[(1,0),(-1,0),(0,1),(0,-1)]; N8=N4+[(1,1),(1,-1),(-1,1),(-1,-1)]
inb=lambda y,x:0<=y<H and 0<=x<W
CORR=lab.max()
def line(p,q,r=0.6):
    for t in np.linspace(0,1,300):
        x=p[0]+(q[0]-p[0])*t; y=p[1]+(q[1]-p[1])*t
        for yy in range(int(y-1),int(y+2)):
            for xx in range(int(x-1),int(x+2)):
                if (yy+.5-y)**2+(xx+.5-x)**2<=r*r+.25: yield yy,xx
# glass partition between the top-right room and the lobby (thin, missed by detection)
extra=[((79,26.6),(92.5,26.3)),((92,26.3),(104,25.3)),((104,25.3),(111,21.5))]
for p,q in extra:
    for y,x in line(p,q):
        if free[y,x]: free[y,x]=False; w[y,x]=True; lab[y,x]=0
# re-split labels after the extra wall: relabel the component of each label
def comps(mask):
    out=np.zeros((H,W),int); n=0
    for y in range(H):
        for x in range(W):
            if mask[y,x] and not out[y,x]:
                n+=1; q=deque([(y,x)]); out[y,x]=n
                while q:
                    a,b=q.popleft()
                    for dy,dx in N4:
                        v,u=a+dy,b+dx
                        if inb(v,u) and mask[v,u] and not out[v,u]: out[v,u]=n; q.append((v,u))
    return out,n
newlab=np.zeros_like(lab); k=0
for L in np.unique(lab):
    if L==0: continue
    if L==CORR: continue
    c,n=comps(lab==L)
    for i in range(1,n+1):
        m=c==i
        if m.sum()<6: lab[m]=CORR; continue
        k+=1; newlab[m]=k
CORRK=k+1; newlab[lab==CORR]=CORRK; lab=newlab
# classify
cells=np.ones((H,W),int)
cells[facade]=3; cells[free]=0
inner=(free|w)&~facade
exits={'left':[(9,y) for y in range(44,49)],'top':[(x,y) for x in range(65,69) for y in range(4,9)],'bottom':[(x,y) for x in range(34,39) for y in range(81,88)]}
exit_rep=[]
for nm,pts in exits.items():
    got=[(x,y) for x,y in pts if facade[y,x]]
    for x,y in got:
        cells[y,x]=4
        for yy in range(y-2,y+3):
            for xx in range(x-2,x+3):
                if inb(yy,xx) and inner[yy,xx] and cells[yy,xx]==1:
                    cells[yy,xx]=0; lab[yy,xx]=CORRK
    exit_rep.append(list(got[len(got)//2]))
# doors: narrow cells where two different spaces meet
near=np.zeros_like(free)
for dy,dx in N8:
    near|=np.roll(np.roll(w|facade,dy,0),dx,1)
info={}
for L in np.unique(lab):
    if L==0: continue
    ys,xs=np.nonzero(lab==L); info[L]=dict(n=len(xs),cx=xs.mean(),cy=ys.mean(),stair=stair[ys,xs].mean())
big_open={CORRK}
# atrium = the non-corridor spaces next to the seating stair block (x 34..56, y 35..55)
atrium=[L for L in info if L!=CORRK and info[L]['n']>150 and 25<info[L]['cx']<70 and 28<info[L]['cy']<62]
lobby=[L for L in info if L!=CORRK and L not in atrium and 70<info[L]['cx']<100 and 26<info[L]['cy']<45 and info[L]['n']>100]
open_ids=set(big_open)|set(atrium)|set(lobby)
for y in range(H):
    for x in range(W):
        L=lab[y,x]
        if not L or not near[y,x]: continue
        for dy,dx in N4:
            v,u=y+dy,x+dx
            if inb(v,u) and lab[v,u] and lab[v,u]!=L and not (L in open_ids and lab[v,u] in open_ids):
                if L not in open_ids: cells[y,x]=2
# rooms
rooms=[]
def cl(L): ys,xs=np.nonzero(lab==L); return [[int(x),int(y)] for y,x in zip(ys,xs)]
rooms.append(dict(id='corridor',name='Gang',cells=cl(CORRK)))
at=[];[at.extend(cl(L)) for L in atrium]
rooms.append(dict(id='atrium',name='Atrium / Marktplaats',cells=at))
lb=[];[lb.extend(cl(L)) for L in lobby]
if lb: rooms.append(dict(id='lobby',name='Onthaal',cells=lb))
rest=sorted([L for L in info if L not in open_ids], key=lambda L:(round(info[L]['cy']/30),info[L]['cx']))
nl=ns=nt=0
for L in rest:
    i=info[L]
    if i['stair']>0.25: nt+=1; rooms.append(dict(id=f'stair{nt}',name=f'Trappenhal {nt}',cells=cl(L))); continue
    if i['n']>=150: nl+=1; rooms.append(dict(id=f'room{nl}',name=f'Lokaal {nl}',cells=cl(L)))
    else: ns+=1; rooms.append(dict(id=f'space{ns}',name=f'Ruimte {ns}',cells=cl(L)))
# docks: corridor cells near chosen spots
def nearest_corr(x,y):
    ys,xs=np.nonzero((lab==CORRK)&(cells==0)); d=(xs-x)**2+(ys-y)**2; i=d.argmin(); return int(xs[i]),int(ys[i])
docks=[]
for k,(x,y) in enumerate([(14,35),(45,30),(72,52)],1):
    cx,cy=nearest_corr(x,y); docks.append(dict(id=f'dock{k}',x=(cx+.5)*.5,y=(cy+.5)*.5,z=2.2))
m=dict(name='Penta P.0',floor=0,width=W,height=H,cellSize=0.5,cells=[int(v) for v in cells.ravel()],rooms=rooms,exits=exit_rep,docks=docks)
json.dump(m,open(sys.argv[1],'w'),separators=(',',':'))
print('rooms',[(r['id'],r['name'],len(r['cells'])) for r in rooms]); print('exits',exit_rep,'docks',docks)
for y in range(0,H,1):
    print(''.join('.#DWE'[v] for v in cells[y]))
