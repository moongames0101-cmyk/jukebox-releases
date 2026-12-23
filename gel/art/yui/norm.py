import cv2, numpy as np, json, os
from scipy.ndimage import gaussian_filter1d
N=145; r=json.load(open('reg.json')); k=np.array(r['k']); h=json.load(open('head.json'))
CX=632; FLOOR=680
fl=[]
for i in range(1,61):
    a=cv2.imread(f'cut/{i:03d}.png',-1)[...,3]; ys,xs=np.where(a>128); fl.append(ys.max()*k[i-1])
fl=np.array(fl); t=np.zeros((N,2))
for i in range(1,N+1):
    if str(i) in r['T']: t[i-1]=r['T'][str(i)][:2]
e=np.array([(1-k[i-1])*CX for i in range(1,61)]); f=FLOOR-fl
for i in range(1,61):
    w=np.clip((i-50)/8,0,1); m=t[i-1] if i>50 else np.array([0,0]); t[i-1]=[e[i-1]*(1-w)+m[0]*w, f[i-1]*(1-w)+m[1]*w]
t=gaussian_filter1d(t,1.6,axis=0,mode='nearest')
np.save('t.npy',t)
W,H,OX,OY=1120,1130,-70,420
head=np.array([[(x[5][0]+x[5][2])/2*k[i]+t[i][0]+OX,(x[5][1]+x[5][3])/2*k[i]+t[i][1]+OY] for i,x in enumerate(h)]); head=gaussian_filter1d(head,1.2,axis=0,mode='nearest')
np.save('head.npy',head)
def mend(c,i):
    # pinholes in her clothes and boots (eyelets, a glint on the belt) are filled with what the film shows there
    f=cv2.imread(f'f/{i:03d}.png').astype(np.float32)/255; L=cv2.cvtColor(f,cv2.COLOR_BGR2LAB)[...,0]
    n,l,st,ce=cv2.connectedComponentsWithStats((c[...,3]<.6).astype(np.uint8),connectivity=4); fill=np.zeros(n,bool)
    for j in range(1,n):
        if st[j,4]>260: continue
        x=ce[j][0]*k[i-1]+t[i-1][0]+OX; y=ce[j][1]*k[i-1]+t[i-1][1]+OY; m=l==j
        clothes=(i>=48 and ((960<y<1078 and (330<x<452 or 690<x<800)) or (800<y<962 and 440<x<655))) or i<48 and st[j,4]<30
        if L[m].mean()<50 or (clothes and st[j,4]<140): fill[j]=True
    m=cv2.dilate(fill[l].astype(np.uint8),np.ones((3,3),np.uint8))>0; c[m,:3]=f[m]; c[m,3]=1
    return c
def tailarc(low,q,i,bot):
    # at the very end the film cuts off the lowest bit of her tail: join its two ends again
    a=q[...,3]; ys=[int(bot-17),int(bot-34)]; c=[]
    for y in ys:
        xs=np.where(a[y,735:1000]>.5)[0]+735
        if len(xs)==0: return low
        run=xs[xs>xs.max()-12]; c.append(run.mean())
    p2=np.array([c[0],ys[0]],float); d=np.array([c[0]-c[1],ys[0]-ys[1]],float); d/=np.hypot(*d)
    p0=np.array([664,951.]); gap=p2[0]-p0[0]; p1=p0+np.array([.34*gap,np.interp(i,[138,139,140,142],[7,11,14,16])+.10*gap]); p3=p2+d*(.30*gap)
    T=np.linspace(0,1,80)[:,None]; B=(1-T)**3*p0+3*(1-T)**2*T*p1+3*(1-T)*T**2*p3+T**3*p2
    S=4; x0,y0=640,920; box=np.zeros((160*S,300*S),np.uint8); box2=box.copy(); pts=((B-[x0,y0])*S*16).round().astype(np.int32)
    cv2.polylines(box,[pts],False,255,int(6.4*S),cv2.LINE_AA,4); cv2.polylines(box2,[pts-np.int32([0,1.2*S*16])],False,255,int(2.0*S),cv2.LINE_AA,4)
    m=cv2.resize(box,(300,160),interpolation=cv2.INTER_AREA).astype(np.float32)[...,None]/255; g=cv2.resize(box2,(300,160),interpolation=cv2.INTER_AREA).astype(np.float32)[...,None]/255
    col=np.float32([48,40,46])/255*(1-.5*g)+np.float32([88,78,86])/255*.5*g
    r=low[y0:y0+160,x0:x0+300].copy(); layer=np.concatenate([col*m,m],2); r2=layer*(1-r[...,3:])+r # behind her boot and leg
    low=low.copy(); low[y0:y0+160,x0:x0+300]=r2; return low
def warp(i):
    c=cv2.imread(f'cut/{i:03d}.png',-1).astype(np.float32)/255; 
    c=mend(c,i)
    a=c[...,3]; g=cv2.GaussianBlur(a,(0,0),.7); a=np.minimum(np.clip((g-.12)/.8,0,1),1); c[...,3]=a; c[...,:3]*=a[...,None]
    M=np.float32([[k[i-1],0,t[i-1][0]+OX],[0,k[i-1],t[i-1][1]+OY]])
    q=cv2.warpAffine(c,M,(W,H),flags=cv2.INTER_AREA if k[i-1]<.8 else cv2.INTER_CUBIC if k[i-1]>1 else cv2.INTER_LINEAR)
    return np.clip(q,0,1),t[i-1][1]+OY,720*k[i-1]+t[i-1][1]+OY

sift=cv2.SIFT_create(3000,contrastThreshold=.01)
def tidy(q,i):
    """Floor shadow out, stray specks out."""
    a=q[...,3]; rgb=q[...,:3]/np.maximum(a,1e-3)[...,None]; lab=cv2.cvtColor(np.clip(rgb,0,1).astype(np.float32),cv2.COLOR_BGR2LAB)
    y=np.arange(H)[:,None]
    if i>=34:
        g=((lab[...,0]>np.where(np.arange(W)[None,:]>796,54,34))&(np.hypot(lab[...,1],lab[...,2]-1)<7.5)&(y>1035)&(a>.02)).astype(np.uint8)
        g=cv2.morphologyEx(g,cv2.MORPH_OPEN,np.ones((2,2),np.uint8)); 
        out=cv2.dilate((a<.05).astype(np.uint8),np.ones((5,5),np.uint8))>0; ng,lg,sg,_=cv2.connectedComponentsWithStats(g,connectivity=8); ok=np.zeros(ng,bool); ok[np.unique(lg[out])]=True; ok[0]=False; ok&=sg[:,4]>25; g=ok[lg].astype(np.uint8); m=1-np.clip(cv2.GaussianBlur(cv2.dilate(g,np.ones((4,4),np.uint8)).astype(np.float32),(0,0),.8),0,1)
        # only the see-through fringe of what's left goes with it
        q=q*m[...,None]
    n,l,st,_=cv2.connectedComponentsWithStats((q[...,3]>.12).astype(np.uint8),connectivity=8)
    big=np.argmax(st[1:,4])+1; keep=np.zeros(n,bool); keep[0]=True
    for c in range(1,n):
        nearhead=np.hypot(st[c,0]+st[c,2]/2-head[i-1][0],st[c,1]+st[c,3]/2-(head[i-1][1]-130))<110
        keep[c]=c==big or st[c,4]>220 or (nearhead and st[c,4]>25)
    drop=(~keep[l]).astype(np.uint8); q=q*(1-cv2.dilate(drop,np.ones((3,3),np.uint8)))[...,None]
    return q
def feat(q,i):
    im=((q[...,:3]+.8*(1-q[...,3:]))*255).astype(np.uint8); m=np.zeros((H,W),np.uint8); x,y=head[i-1]; m[int(y-150):int(y+110),int(x-130):int(x+130)]=255
    return sift.detectAndCompute(cv2.cvtColor(im,cv2.COLOR_BGR2GRAY),m)
def headmove(q0,i0,q1,i1):
    ka,da=feat(q0,i0); kb,db=feat(q1,i1); ms=[a for a,b in cv2.BFMatcher().knnMatch(da,db,k=2) if a.distance<.75*b.distance]
    A,inl=cv2.estimateAffinePartial2D(np.float32([ka[a.queryIdx].pt for a in ms]),np.float32([kb[a.trainIdx].pt for a in ms]),ransacReprojThreshold=2.5,confidence=.999); return A,int(inl.sum())
if __name__=='__main__':
    os.makedirs('n',exist_ok=True); low=tip=None; lowi=tipi=0; log=[]
    for i in range(1,N+1):
        raw=cv2.imread(f'cut/{i:03d}.png',-1)[...,3]; cutb=(raw[-3:]>120).sum(); cutt=(raw[:3]>120).sum()
        q,top,bot=warp(i); q=tidy(q,i); y=np.arange(H,dtype=np.float32)[:,None,None]
        if i>85 and cutb==0: low,lowi=q.copy(),i; low[:,812:]=0; low[1018:1048,803:]=0
        if i>60 and cutt==0: tip,tipi=q.copy(),i
        if i>60 and cutb>0:
            L2=tailarc(low,q,i,bot) if i>=138 else low
            w=np.clip((bot-6-y)/8,0,1); q=q*w+L2*(1-w)
        if i>60 and cutt>0:
            A,n=headmove(tip,tipi,q,i); p=cv2.warpAffine(tip,A.astype(np.float32),(W,H),flags=cv2.INTER_CUBIC).clip(0,1)
            w=np.clip((y-top-5)/9,0,1); q=np.where(y<OY+140,q*w+p*(1-w),q); log.append((i,n,round(float(np.degrees(np.arctan2(A[1,0],A[0,0]))),2),round(float(np.hypot(A[0,0],A[1,0])),3)))
        np.save(f'n/{i:03d}.npy',(np.clip(q,0,1)*255+.5).astype(np.uint8)); BOT=bot
        if i in (128,132,136,140,143,145): print(i,'crop line',round(bot))
    print('low donor',lowi,'tip donor',tipi,log[::8])
