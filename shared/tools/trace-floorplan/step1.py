import numpy as np
from PIL import Image
import sys
im = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(int)[:2630]
PX = 29  # pixels per 0.5 m cell (door leaf ~58 px = 1 m)
H, W = im.shape[0]//PX, im.shape[1]//PX
im = im[:H*PX, :W*PX]
r,g,b = im[...,0], im[...,1], im[...,2]
black = (r<100)&(g<100)&(b<100)
cnt = black.reshape(H,PX,W,PX).sum(axis=(1,3))
np.save('cnt.npy', cnt)
# colour fractions
def frac(m): return m.reshape(H,PX,W,PX).mean(axis=(1,3))
route = frac((abs(r-0xb5)<25)&(abs(g-0xdc)<25)&(abs(b-0xb0)<30))
stair = frac((g>180)&(r>140)&(r<205)&(b<140))
lift  = frac((b>150)&(r<100))
np.save('route.npy',route); np.save('stair.npy',stair); np.save('lift.npy',lift)
print(H,W)
# debug picture
vis = np.full((H,W,3),255,np.uint8)
vis[route>0.3]=(180,220,176); vis[stair>0.3]=(180,214,107); vis[lift>0.3]=(40,100,200)
vis[cnt>=40]=(0,0,0)
Image.fromarray(vis).resize((W*8,H*8),Image.NEAREST).save('step1.png')
