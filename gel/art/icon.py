# 2. The icon: see-through outside its frame, with the glow kept
import os,tempfile; ART=os.path.dirname(os.path.abspath(__file__)); TMP=os.path.join(tempfile.gettempdir(),'gel-icons'); os.makedirs(TMP,exist_ok=True)
import cv2, numpy as np
from PIL import Image
src=cv2.cvtColor(cv2.imread(ART+'/icon-source.png'),cv2.COLOR_BGR2RGB).astype(np.float32)/255
H,W=src.shape[:2]
brush=np.load(TMP+'/brush_mask.npy')
lum=src.max(2)
# the frame: along every direction from the middle, the outermost bright point
cx,cy=627,611
N=1440; r=np.zeros(N)
nb=cv2.GaussianBlur(np.where(brush>.02,0,lum),(0,0),1.0)
for i in range(N):
    a=2*np.pi*i/N; d=np.array([np.cos(a),np.sin(a)])
    R=np.arange(780,380,-.5); xs=cx+d[0]*R; ys=cy+d[1]*R
    ok=(xs>=0)&(xs<W-1)&(ys>=0)&(ys<H-1)
    v=np.zeros(len(R)); v[ok]=nb[ys[ok].astype(int),xs[ok].astype(int)]
    k=np.argmax(v>.5); r[i]=R[k] if v[k]>.5 else np.nan
# the frame is square with round corners: where the brush crosses it, or a stray, use its other side
idx=np.arange(N); mirror=r[(N//2-idx)%N]
med=np.array([np.nanmedian(np.take(r,range(i-9,i+10),mode='wrap')) for i in range(N)])
bad=np.isnan(r)|(np.abs(r-med)>4); r[bad]=med[bad]
ang=np.degrees(2*np.pi*idx/N)
near=(ang>325)|(ang<4)          # the brush's handle crosses the right side here
r[near]=np.array([(1174-cx)/np.cos(np.radians(a)) for a in ang[near]])
r=np.convolve(np.r_[r[-7:],r,r[:7]],np.ones(15)/15,'valid')
pts=np.stack([cx+np.cos(np.radians(ang))*(r-1),cy+np.sin(np.radians(ang))*(r-1)],1).astype(np.float32)
S=4; m=np.zeros((H*S,W*S),np.uint8); cv2.fillPoly(m,[(pts*S).astype(np.int32)],255,cv2.LINE_AA)
inside=cv2.resize(m,(W,H),interpolation=cv2.INTER_AREA).astype(np.float32)/255
solid=np.maximum(inside,brush)
a=np.maximum(solid,np.clip(lum*1.0,0,1))
# crop: the frame with a little of its glow, fading to nothing at the edge
x0,x1=627-580,627+580; y0,y1=611-580,611+580
yy,xx=np.mgrid[0:H,0:W]; edge=np.minimum.reduce([xx-x0,x1-1-xx,yy-y0,y1-1-yy]).astype(np.float32)
dist=cv2.distanceTransform((solid<.5).astype(np.uint8),cv2.DIST_L2,5); fade=np.clip(1-dist/30,0,1); fade=fade*fade*(3-2*fade)*np.clip(edge/6,0,1)
a=np.maximum(solid,a*fade)
rgb=np.where(solid[...,None]>.999,src,np.clip(src/np.maximum(lum,1e-3)[...,None],0,1)*(1-solid[...,None])+src*solid[...,None])
pm=np.dstack([rgb*a[...,None],a])[y0:y1,x0:x1]
np.save(TMP+'/icon_pm.npy',pm.astype(np.float32)); np.save(TMP+'/inside.npy',inside)
def size(pm,n,sharp=0):
    o=pm; 
    while o.shape[0]>n*2.2: o=cv2.resize(o,(o.shape[1]//2,o.shape[0]//2),interpolation=cv2.INTER_AREA)
    o=cv2.resize(o,(n,n),interpolation=cv2.INTER_AREA)
    if sharp: b=cv2.GaussianBlur(o,(0,0),.8); o=np.clip(o+sharp*(o-b),0,1); o[...,:3]=np.minimum(o[...,:3],o[...,3:])
    return o
if __name__=='__main__':
    print(pm.shape)
    rows=[]
    for bg in ((.12,.12,.13),(.93,.94,.96)):
        c=np.zeros((300,1000,3),np.float32)+np.array(bg,np.float32); x=10
        for n in (256,128,64,48,32,24,16):
            i=size(pm,n,.5 if n<=48 else 0); c[20:20+n,x:x+n]=i[...,:3]+c[20:20+n,x:x+n]*(1-i[...,3:]); x+=n+14
        x=690
        for n,z in ((32,4),(16,8)):
            i=size(pm,n,.5); t=i[...,:3]+np.array(bg)*(1-i[...,3:]); t=cv2.resize(t.astype(np.float32),(n*z,n*z),interpolation=cv2.INTER_NEAREST); c[20:20+n*z,x:x+n*z]=t; x+=n*z+14
        rows.append(c)
    Image.fromarray((np.clip(np.vstack(rows),0,1)*255).astype(np.uint8)).save(TMP+'/sizes.png')
