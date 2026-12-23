# 3. The version for 16 to 24 pixels: the same frame, bigger letters
import os,tempfile; ART=os.path.dirname(os.path.abspath(__file__)); TMP=os.path.join(tempfile.gettempdir(),'gel-icons'); os.makedirs(TMP,exist_ok=True)
import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from icon import *
g=src[...,1]; mk=np.zeros((H,W),np.uint8); reg=(slice(415,830),slice(262,962))
mk[reg]=(g[reg]>.36)*255
b2=np.zeros((H,W),np.uint8); b2[reg]=((src[...,2][reg]>.62)&(src[...,1][reg]>.12))*255
mk=cv2.morphologyEx(mk,cv2.MORPH_OPEN,np.ones((5,5),np.uint8))
n,lab,st,_=cv2.connectedComponentsWithStats(mk)
keep=np.zeros_like(mk); order=sorted(range(1,n),key=lambda i:-st[i][4])
for i in order[:6]: print(st[i])
for i in order[:3]: keep[lab==i]=255
b2=cv2.morphologyEx(b2,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); n2,l2=cv2.connectedComponents(b2)
seed=cv2.erode(keep,np.ones((9,9),np.uint8)); ids=[i for i in np.unique(l2[seed>0]) if i]
grown=np.isin(l2,ids).astype(np.uint8)*255
# only near the letters: never out along something that touches them
grown=cv2.bitwise_and(grown,cv2.dilate(keep,np.ones((61,61),np.uint8))); keep=cv2.bitwise_or(keep,grown)
keep=cv2.morphologyEx(keep,cv2.MORPH_CLOSE,np.ones((7,7),np.uint8))
let=cv2.GaussianBlur(keep,(0,0),1.2).astype(np.float32)/255
np.save(TMP+'/letters.npy',let)
def simple(zoom=1.36,dim=.30):
    # the frame as it is, what's inside dimmed, no brush, the letters bigger in the middle
    d=cv2.distanceTransform((inside>.5).astype(np.uint8),cv2.DIST_L2,5)
    rim=np.clip(1-(d-14)/70,0,1)                      # keep the frame and its inner glow
    base=cv2.GaussianBlur(src,(0,0),14)*dim*(1-rim[...,None])+src*rim[...,None]
    base=np.where(brush[...,None]>.02,cv2.GaussianBlur(src,(0,0),14)*dim,base)
    ys,xs=np.where(keep>0); lx,ly=(xs.min()+xs.max())/2,(ys.min()+ys.max())/2
    M=np.array([[zoom,0,cx-zoom*lx],[0,zoom,cy-zoom*ly]],np.float32)
    L=cv2.warpAffine(let,M,(W,H),flags=cv2.INTER_LINEAR); C=cv2.warpAffine(src,M,(W,H),flags=cv2.INTER_LINEAR)
    C=np.clip(C*1.12+.06,0,1)
    sh=cv2.GaussianBlur(L,(0,0),22)
    o=base*(1-.75*sh[...,None]); o=C*L[...,None]+o*(1-L[...,None])
    al=np.maximum(np.maximum(inside,np.clip(lum,0,1)*fade*(brush<.02)),0)
    rgb=np.where(inside[...,None]>.999,o,np.clip(src/np.maximum(lum,1e-3)[...,None],0,1)*(1-inside[...,None])+o*inside[...,None])
    return np.dstack([rgb*al[...,None],al]).astype(np.float32)[y0:y1,x0:x1]
sm=simple(); np.save(TMP+'/icon_small.npy',sm)
if __name__=='__main__':
    rows=[]
    for bg in ((.12,.12,.13),(.93,.94,.96)):
        c=np.zeros((290,1130,3),np.float32)+np.array(bg,np.float32); x=10
        def put(P,n,z,sharp):
            global x
            i=size(P,n,sharp); t=(i[...,:3]+np.array(bg)*(1-i[...,3:])).astype(np.float32)
            if z>1: t=cv2.resize(t,(n*z,n*z),interpolation=cv2.INTER_NEAREST)
            c[10:10+n*z,x:x+n*z]=t; x+=n*z+12
        put(pm,256,1,0); put(sm,256,1,0)
        for n in (32,24,20,16): put(sm,n,1,.5)
        put(sm,24,6,.5); put(sm,16,8,.5); put(pm,24,6,.5)
        rows.append(c)
    Image.fromarray((np.clip(np.vstack(rows),0,1)*255).astype(np.uint8)).save(TMP+'/sizes2.png')
