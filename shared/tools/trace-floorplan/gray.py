import numpy as np
from PIL import Image
im=np.asarray(Image.open('../plans/P0_crop.png').convert('RGB')).astype(int)[:2630]
PX=29;H,W=im.shape[0]//PX,im.shape[1]//PX;im=im[:H*PX,:W*PX]
r,g,b=im[...,0],im[...,1],im[...,2]
gray=(abs(r-g)<14)&(abs(g-b)<14)&(r>110)&(r<200)
np.save('gray.npy',gray.reshape(H,PX,W,PX).sum(axis=(1,3)))
