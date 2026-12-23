import cv2, numpy as np, json
g=[None]+[cv2.imread(f'f/{i:03d}.png',0) for i in range(1,146)]
sift=cv2.SIFT_create(4000,contrastThreshold=0.01)
def feats(i,box):
    m=np.zeros_like(g[i]); x0,y0,x1,y1=[int(v) for v in box]; m[max(0,y0):y1,max(0,x0):x1]=255
    return sift.detectAndCompute(g[i],m)
def match(a,b,ba,bb,th=2.5):
    ka,da=feats(a,ba); kb,db=feats(b,bb)
    if da is None or db is None: return None
    ms=[m for m,n in cv2.BFMatcher().knnMatch(da,db,k=2) if m.distance<0.75*n.distance]
    if len(ms)<8: return None
    A,inl=cv2.estimateAffinePartial2D(np.float32([ka[m.queryIdx].pt for m in ms]),np.float32([kb[m.trainIdx].pt for m in ms]),ransacReprojThreshold=th,maxIters=5000,confidence=.999)
    return A,int(inl.sum()),len(ms)
# head box followed frame to frame
head=(560,0,760,160); S={}; box=np.array(head,float); out=[]
s=1.0
for i in range(1,145):
    pad=20; b2=box+np.array([-pad,-pad,pad,pad])
    r=match(i,i+1,box,b2)
    A,n,t=r
    k=np.hypot(A[0,0],A[1,0]); s*=k
    c=np.array([(box[0]+box[2])/2,(box[1]+box[3])/2]); hw=(box[2]-box[0])/2*k; hh=(box[3]-box[1])/2*k
    c2=A[:,:2]@c+A[:,2]; box=np.array([c2[0]-hw,c2[1]-hh,c2[0]+hw,c2[1]+hh])
    out.append((i+1,round(k,4),round(s,4),n,t,[int(v) for v in box]))
for o in out[::6]: print(o)
json.dump([[1,1.0,1.0,0,0,list(head)]]+out,open('head.json','w'))
