import cv2, numpy as np, sys, os, time
from pymatting import estimate_alpha_cf, estimate_foreground_ml
os.makedirs('cut',exist_ok=True)
import json
HEAD=json.load(open('head.json'))
LOW=lambda i: 540 if i<=40 else 520
def plate(im,m):
    # the background with her taken out: blurs of what's around her, finest first
    w=(m==0).astype(np.float32); acc=np.zeros_like(im); have=np.zeros_like(w)
    for s in (4,10,25,60,140):
        k=s; small=max(1,s//4); I=cv2.resize(im*w[...,None],None,fx=1/small,fy=1/small,interpolation=cv2.INTER_AREA); W=cv2.resize(w,None,fx=1/small,fy=1/small,interpolation=cv2.INTER_AREA)
        I=cv2.GaussianBlur(I,(0,0),s/small); W=cv2.GaussianBlur(W,(0,0),s/small)
        I=cv2.resize(I,(im.shape[1],im.shape[0])); W=cv2.resize(W,(im.shape[1],im.shape[0]))
        ok=(W>.08)&(have<.5); acc[ok]=(I/np.maximum(W,1e-4)[...,None])[ok]; have[ok]=1
    acc[w>0]=im[w>0]
    return cv2.GaussianBlur(acc,(0,0),2.5)
def run(i,save=True):
    im=cv2.imread(f'f/{i:03d}.png'); a0=cv2.imread(f'a0/{i:03d}.png',0).astype(np.float32)/255
    f=im.astype(np.float32); core=cv2.dilate((a0>.03).astype(np.uint8),np.ones((13,13),np.uint8)); B=plate(f,core)
    lab=cv2.cvtColor((im/255.).astype(np.float32),cv2.COLOR_BGR2LAB); lb=cv2.cvtColor((B/255).astype(np.float32),cv2.COLOR_BGR2LAB)
    d=np.sqrt((((lab-lb)*np.array([1,1.6,1.6],np.float32))**2).sum(2)); chroma=np.hypot(lab[...,1]-lb[...,1],lab[...,2]-lb[...,2])
    # The plain grey seen through gaps: patches of background colour the cut-out wasn't sure about
    hb=HEAD[i-1][5]; cx=(hb[0]+hb[2])/2; hw=hb[2]-hb[0]; mid=np.abs(np.arange(im.shape[1])[None,:]-cx)<.27*hw; low=np.arange(im.shape[0])[:,None]>LOW(i)
    mid=np.broadcast_to(mid&~(np.arange(im.shape[0])[:,None]>LOW(i)+70),a0.shape)
    near=((d<9)|((chroma<5.5)&(lab[...,0]>30)&(lab[...,0]<lb[...,0]+3)&low)|((chroma<8.5)&(lab[...,0]>62)&~mid&(lab[...,0]<lb[...,0]+4)&((lab[...,1]-lb[...,1])+(lab[...,2]-lb[...,2])<4))).astype(np.uint8)
    # gaps in her hair where the grey shows through, tinted lilac by the strands round it
    lilac=(lab[...,0]>60)&(lab[...,2]<-1.5)&(lab[...,2]>-10.5)&(lab[...,1]<11.5)&~(np.abs(np.arange(im.shape[1])[None,:]-cx)<.2*hw)&(np.abs(np.arange(im.shape[1])[None,:]-cx)<.8*hw)
    if i>=98:
        X=[98,105,110,115,120,125,130,135,140,145]; px=np.interp(i,X,[976,993,1010,1040,1055,1020,950,905,938,1011]); py=np.interp(i,X,[532,545,558,555,530,470,425,430,486,546])
        lilac&=np.hypot(np.arange(im.shape[1])[None,:]-px,np.arange(im.shape[0])[:,None]-py)>54
    top=(np.abs(np.arange(im.shape[1])[None,:]-(cx-.03*hw))<.17*hw)&(np.arange(im.shape[0])[:,None]>hb[1])&(np.arange(im.shape[0])[:,None]<hb[1]+.36*(hb[3]-hb[1]))
    near=(near.astype(bool)|lilac).astype(np.uint8)
    n,lbl,st,_=cv2.connectedComponentsWithStats(near,connectivity=4)
    warm=((lab[...,1]-lb[...,1]>2.5)&(lab[...,2]-lb[...,2]>-1)).ravel().astype(float); warm=np.bincount(lbl.ravel(),warm,n)/np.maximum(np.bincount(lbl.ravel(),minlength=n),1)
    mean=cv2.blur(a0,(3,3)); guard=np.bincount(lbl.ravel(),mid.ravel().astype(float),n); sums=np.bincount(lbl.ravel(),mean.ravel(),n)/np.maximum(np.bincount(lbl.ravel(),minlength=n),1)
    bgc=np.zeros(n,bool); 
    for c in range(1,n):
        if st[c,4]>=6 and not (warm[c]>.4 and st[c,4]<600) and (sums[c]<.955 or guard[c]<st[c,4]*.5): bgc[c]=True
    hole=bgc[lbl]
    sure_bg=(a0<.015)&(cv2.dilate((a0>.25).astype(np.uint8),np.ones((5,5),np.uint8))==0)|((cv2.erode(hole.astype(np.uint8),np.ones((2,2),np.uint8))>0)&~(warm[lbl]>.4))
    sure_fg=(a0>.9)&(d>26)&~hole&(cv2.dilate(hole.astype(np.uint8),np.ones((3,3),np.uint8))==0)
    sure_fg=cv2.erode(sure_fg.astype(np.uint8),np.ones((3,3),np.uint8))>0
    sure_fg|=(d>46)&(a0>.35)&(lab[...,0]<55)
    right=(np.arange(im.shape[1])[None,:]>cx+.55*hw)&(np.arange(im.shape[0])[:,None]>(330 if i>=100 else 0))&(np.arange(im.shape[0])[:,None]<(717 if i>=112 else 660)); sure_fg|=right&(d>34)&(lab[...,0]<56)
    curl=cv2.morphologyEx(((d>(13 if i>=48 else 24))&top).astype(np.uint8),cv2.MORPH_OPEN,np.ones((2,2),np.uint8))>0 # the little curl on top of her head
    sure_fg|=curl&(d>(16 if i>=48 else 28)); sure_bg&=~(top&(d>(9 if i>=48 else 18)))
    # deep inside her nothing is see-through
    inside=cv2.erode(((a0>.97)&~hole).astype(np.uint8),np.ones((9,9),np.uint8))>0
    tri=np.full(a0.shape,.5); tri[sure_bg]=0; tri[sure_fg|inside]=1
    ys,xs=np.where(tri>0); y0,y1,x0,x1=max(0,ys.min()-6),min(im.shape[0],ys.max()+7),max(0,xs.min()-6),min(im.shape[1],xs.max()+7)
    I=im[y0:y1,x0:x1,::-1]/255.; t=tri[y0:y1,x0:x1]
    a=estimate_alpha_cf(I,t,laplacian_kwargs={'epsilon':1e-5}); a=np.clip((a-.04)/.92,0,1)
    F=estimate_foreground_ml(I,a)
    out=np.zeros((*im.shape[:2],4),np.uint8); out[y0:y1,x0:x1,:3]=(np.clip(F[...,::-1],0,1)*255+.5).astype(np.uint8); out[y0:y1,x0:x1,3]=(a*255+.5).astype(np.uint8)
    if save: cv2.imwrite(f'cut/{i:03d}.png',out)
    return out,tri
if __name__=='__main__':
    t=time.time()
    for i in [int(x) for x in sys.argv[1].split(',')]:
        out,tri=run(i); print(i,round(time.time()-t,1),flush=True)
        cv2.imwrite(f'tri_{i}.png',(tri*255).astype(np.uint8))
