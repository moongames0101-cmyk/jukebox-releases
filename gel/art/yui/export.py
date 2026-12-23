# The finished frames: cropped, saved as see-through WebP in a folder for each animation, plus frames.js
import numpy as np,cv2,os,json,base64,shutil
from PIL import Image
OUT='/home/claude/jukebox-releases/gel/src/companion'; N=145; S=.8; H=1130; FLOOR=1100; CX=568; CELL=24
part=lambda i:'stand' if i<=8 else 'sit' if i<=55 else 'smile' if i<=77 else 'idle' if i<=91 else 'wave' if i<=139 else 'wink'
shutil.rmtree(OUT+'/frames',ignore_errors=True); head=np.load('head.npy'); Q={}; bb=[]
for i in range(1,N+1):
    q=np.load(f'n/{i:03d}.npy'); q[FLOOR+3:]=0; ys,xs=np.where(q[...,3]>10); bb.append((xs.min(),ys.min(),xs.max()+1,ys.max()+1)); Q[i]=q
bb=np.array(bb); x0=int(bb[:,0].min()-26); x1=int(bb[:,2].max()+26); y0=int(bb[:,1].min()-14); print('all of her',x0,y0,x1,bb[:,3].max())
VW=int(x1-x0); VH=int(FLOOR+3-y0); cols=-(-VW//CELL); rows=-(-VH//CELL); F=[]; tot=0; cnt={}
for i in range(1,N+1):
    a,b,c,d=[int(v) for v in bb[i-1]]; a=max(0,a-3); b=max(0,b-3); c+=3; d=min(H,d+3); q=Q[i][b:d,a:c]
    w,h=round((c-a)*S),round((d-b)*S); r=cv2.resize(q,(w,h),interpolation=cv2.INTER_AREA).astype(np.float32); al=r[...,3:]; rgb=np.where(al>0,r[...,:3]*255/np.maximum(al,1),0).clip(0,255)
    p=part(i); cnt[p]=cnt.get(p,0)+1; f=f'{p}/{cnt[p]:02d}.webp'; os.makedirs(f'{OUT}/frames/{p}',exist_ok=True)
    Image.fromarray(np.dstack([rgb[...,::-1],al]).round().astype(np.uint8),'RGBA').save(f'{OUT}/frames/{f}','WEBP',quality=88,alpha_quality=92,method=6); tot+=os.path.getsize(f'{OUT}/frames/{f}')
    m=np.zeros((rows*CELL,cols*CELL),np.float32); s=Q[i][y0:y0+VH,x0:x0+VW,3]; m[:s.shape[0],:s.shape[1]]=s; g=(m.reshape(rows,CELL,cols,CELL).mean((1,3))>70).ravel(); bits=np.packbits(g,bitorder='little')
    F.append(dict(file=f,x=int(a-x0),y=int(b-y0),w=int(c-a),h=int(d-b),hx=int(round(head[i-1][0]-x0)),hy=int(round(head[i-1][1]+28-y0)),mask=base64.b64encode(bits.tobytes()).decode()))
V=dict(w=VW,h=VH,cx=int(CX-x0),floor=int(FLOOR-y0),sit=670,body=476,head=96,cell=CELL)
with open(OUT+'/frames.js','w') as o:
    o.write("// Yui's pictures, in order along the film they come from (see actor.js). Made by a script, not by hand.\n// VIEW: the whole picture (w, h), where the middle of her and the floor are, how tall she is sitting (sit), how wide\n// without wings and tail (body). Each frame: its file, where it goes, the middle of her face, and a rough outline of\n// her (one bit for each cell of the picture) so clicks beside her go through.\n(function (root) {\n  'use strict';\n")
    o.write(f"  const VIEW = {json.dumps(V)};\n  const FRAMES = [\n"+''.join('    '+json.dumps(f,separators=(',',':'))+',\n' for f in F)+"  ];\n")
    o.write("  const out = { FRAMES, VIEW };\n  (root.Gel = root.Gel || {}).yui = Object.assign(root.Gel.yui || {}, out);\n  if (typeof module !== 'undefined' && module.exports) module.exports = out;\n})(typeof self !== 'undefined' ? self : globalThis);\n")
print(V,cnt,'MB',tot/1e6,'js',os.path.getsize(OUT+'/frames.js'))
