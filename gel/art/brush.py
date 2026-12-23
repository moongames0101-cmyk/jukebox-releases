# 1. Cuts the brush out of icon-source.png along its bright rim
import os,tempfile; ART=os.path.dirname(os.path.abspath(__file__)); TMP=os.path.join(tempfile.gettempdir(),'gel-icons'); os.makedirs(TMP,exist_ok=True)
import cv2, numpy as np
src=cv2.imread(ART+'/icon-source.png').astype(np.float32)/255
H,W=src.shape[:2]
left=[(1170,397),(1155,401),(1142,415),(1127,435),(1110,463),(1090,498),(1070,533),(1050,570),(1035,598),(1022,623),(1011,638),(1013,650),(1006,661),(991,674),(988,687),(993,697),(959,762),(954,775),(956,787),(945,796),(915,820),(890,850),(874,884),(864,916),(851,944),(834,961),(808,980),(780,996)]
bottom=[(772,1006),(778,1018),(797,1027),(830,1033),(856,1037),(895,1034),(931,1024),(971,999),(1001,969),(1023,934),(1039,897),(1046,856),(1042,822),(1041,808),(1037,800)]
right=[(1072,734),(1083,732),(1093,708),(1091,697),(1106,687),(1111,676),(1110,664),(1117,658),(1142,605),(1166,546),(1181,486),(1187,446),(1187,420),(1181,403)]
poly=np.array(left+bottom+right,np.float32)
def smooth(P,n=12):
    P=np.array(P); N=len(P); out=[]
    for i in range(N):
        a,b,c,d=P[i-1],P[i],P[(i+1)%N],P[(i+2)%N]
        # corners (the collars, where the rim turns sharply) stay sharp
        for t in np.linspace(0,1,n,endpoint=False):
            cr=0.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t**3)
            out.append(0.55*cr+0.45*(b+(c-b)*t))
    return np.array(out,np.float32)
S=4
m=np.zeros((H*S,W*S),np.uint8)
cv2.fillPoly(m,[(smooth(poly)*S).astype(np.int32)],255,cv2.LINE_AA)
m=cv2.resize(m,(W,H),interpolation=cv2.INTER_AREA).astype(np.float32)/255
m=cv2.GaussianBlur(m,(0,0),1.1)
np.save(TMP+'/brush_mask.npy',m)
# look at it on grey and on white
x0,y0,x1,y1=740,380,1254,1060
for name,bg in (('grey',.45),('white',1.)):
    o=src*m[...,None]+bg*(1-m[...,None]); cv2.imwrite(f'{TMP}/brush_{name}.png',(o[y0:y1,x0:x1]*255).astype(np.uint8))
a=cv2.imread(TMP+'/brush_grey.png'); b=cv2.imread(TMP+'/brush_white.png')
cv2.imwrite(TMP+'/brush_look.png',np.hstack([a,b]))
