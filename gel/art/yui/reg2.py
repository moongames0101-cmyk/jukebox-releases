import cv2, numpy as np, json
from scipy.ndimage import gaussian_filter1d
N=145; REF=78
h=json.load(open('head.json')); s=np.array([x[2] for x in h]); s=np.exp(gaussian_filter1d(np.log(s),1.5,mode='nearest')); k=s[REF-1]/s
g=[None]+[cv2.imread(f'f/{i:03d}.png',0) for i in range(1,N+1)]
sift=cv2.SIFT_create(6000,contrastThreshold=0.008)
def warp(i): return cv2.warpAffine(g[i],np.float32([[k[i-1],0,0],[0,k[i-1],0]]),(1280,900),flags=cv2.INTER_AREA if k[i-1]<1 else cv2.INTER_CUBIC,borderValue=255)
R=warp(REF); m=np.zeros_like(R); m[430:690,480:830]=255; ka,da=sift.detectAndCompute(R,m)
T={}
for i in range(44,N+1):
    W=warp(i); lim=int(720*k[i-1])-4; mm=np.zeros_like(W); mm[300:lim,380:960]=255
    kb,db=sift.detectAndCompute(W,mm)
    ms=[a for a,b in cv2.BFMatcher().knnMatch(da,db,k=2) if a.distance<0.78*b.distance]
    d=np.array([np.array(ka[a.queryIdx].pt)-np.array(kb[a.trainIdx].pt) for a in ms])
    best=max(range(len(d)),key=lambda j:(np.hypot(*(d-d[j]).T)<2.5).sum()); inl=np.hypot(*(d-d[best]).T)<2.5
    T[i]=(*np.median(d[inl],0),int(inl.sum()),len(ms))
for i in list(range(44,64,2))+list(range(64,146,6)): print(i,round(k[i-1],3),[round(float(v),1) for v in T[i]])
json.dump({'k':k.tolist(),'T':{i:[float(v) for v in T[i]] for i in T}},open('reg.json','w'))
# where her feet touch the floor and where her head is, in the early frames
for i in range(1,56,3):
    a=cv2.imread(f'cut/{i:03d}.png',-1)[...,3]; ys,xs=np.where(a>128); y=ys.max(); b=xs[ys>y-25]; hb=h[i-1][5]; kk=k[i-1]
    print(i,'k',round(kk,3),'floor',round(y*kk,1),'feet x',round(np.median(b)*kk,1),round(b.min()*kk,1),round(b.max()*kk,1),'head',round((hb[0]+hb[2])/2*kk,1),round((hb[1]+hb[3])/2*kk,1))
