# 4. For the loading screen: the picture without its brush (what's behind filled in), and the brush
import os,tempfile; ART=os.path.dirname(os.path.abspath(__file__)); TMP=os.path.join(tempfile.gettempdir(),'gel-icons'); os.makedirs(TMP,exist_ok=True)
import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from icon import *
u8=(src*255).astype(np.uint8)
hole=(cv2.dilate(brush,np.ones((9,9)))>.02).astype(np.uint8)
# fill what's behind the brush: coarse first, so it stays soft and plausible
def fill(img,hole):
    q=cv2.resize(img,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA); h=(cv2.resize(hole*255,(q.shape[1],q.shape[0]),interpolation=cv2.INTER_AREA)>8).astype(np.uint8)
    f=cv2.inpaint(q,h,12,cv2.INPAINT_TELEA); f2=cv2.GaussianBlur(f,(0,0),2.2); f=np.where(h[...,None]>0,f2,f)
    f=cv2.resize(f,(img.shape[1],img.shape[0]),interpolation=cv2.INTER_CUBIC)
    a=cv2.GaussianBlur(hole.astype(np.float32),(0,0),2)[...,None]; a=np.maximum(a,hole[...,None])
    return (img*(1-a)+f*a)/255.
nb=fill(u8,hole).astype(np.float32)
# the frame's right side passes behind the handle: carry its bright line on
X0=1140
A=src[362:388,X0:1254].mean(0); B=src[582:612,X0:1254].mean(0)
ramp=np.clip((np.arange(X0,1254)-X0-6)/20,0,1)[:,None]      # into the fill on its inner side
for y in range(385,585):
    t=np.clip((y-385)/200,0,1); t=t*t*(3-2*t); row=A*(1-t)+B*t
    k=hole[y,X0:1254][:,None]*ramp
    k=np.maximum(k,cv2.GaussianBlur(hole[y,X0:1254].astype(np.float32).reshape(1,-1),(0,0),2).reshape(-1,1)*ramp)
    nb[y,X0:1254]=nb[y,X0:1254]*(1-k)+row*k
nl=nb.max(2)
a=np.maximum(inside,np.clip(nl,0,1)*fade)
rgb=np.where(inside[...,None]>.999,nb,np.clip(nb/np.maximum(nl,1e-3)[...,None],0,1)*(1-inside[...,None])+nb*inside[...,None])
nob=np.dstack([rgb*a[...,None],a])[y0:y1,x0:x1].astype(np.float32); np.save(TMP+'/nobrush_pm.npy',nob)
br=np.dstack([src*brush[...,None],brush])[y0:y1,x0:x1].astype(np.float32); np.save(TMP+'/brush_pm.npy',br)
def unpre(p): 
    al=p[...,3:]; c=np.where(al>1e-4,p[...,:3]/np.maximum(al,1e-4),0); return Image.fromarray((np.clip(np.dstack([c,al]),0,1)*255+.5).astype(np.uint8),'RGBA')
if __name__=='__main__':
    c=np.zeros((580,1180,3),np.float32)+np.array([.047,.039,.10],np.float32)
    for x,p in ((0,nob),(590,None)):
        i=size(p,580) if p is not None else None
        if i is None:
            b=size(br,580); i0=size(nob,580); i=b+i0*(1-b[...,3:])
        c[:,x:x+580]=i[...,:3]+c[:,x:x+580]*(1-i[...,3:])
    Image.fromarray((np.clip(c,0,1)*255).astype(np.uint8)).save(TMP+'/layers.png')
