# Makes every icon file and the loading screen's pictures from icon-source.png:
#   python3 brush.py && python3 small.py && python3 build.py      (needs numpy, opencv-python-headless, Pillow)
import os,tempfile; ART=os.path.dirname(os.path.abspath(__file__)); TMP=os.path.join(tempfile.gettempdir(),'gel-icons'); os.makedirs(TMP,exist_ok=True)
import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from layers import *
import struct, io, os
small=np.load(TMP+'/icon_small.npy'); G=ART+'/../'
def pic(n): return unpre(size(small if n<32 else pm, n, .5 if n<=48 else 0))
def png(im): b=io.BytesIO(); im.save(b,'PNG',compress_level=9); return b.getvalue()
sizes=[16,20,24,32,40,48,64,128,256]; data=[png(pic(n)) for n in sizes]
out=struct.pack('<HHH',0,1,len(sizes)); off=6+16*len(sizes)
for n,d in zip(sizes,data): out+=struct.pack('<BBBBHHII',n%256,n%256,0,0,1,32,len(d),off); off+=len(d)
open(G+'build/icon.ico','wb').write(out+b''.join(data))
open(G+'build/icon.png','wb').write(png(pic(512)))
for n,s in ((16,''),(20,'@1.25x'),(24,'@1.5x'),(32,'@2x')): open(G+f'build/tray{s}.png','wb').write(png(pic(n)))
open(G+'src/icon.png','wb').write(png(pic(192)))
open(G+'src/icon-bar.png','wb').write(png(pic(80)))
for n in (16,48,128): open(G+f'src/youtube/extension/icons/{n}.png','wb').write(png(pic(n)))
os.makedirs(G+'src/splash',exist_ok=True)
N=900
unpre(size(nob,N)).save(G+'src/splash/art.webp',quality=90,method=6)
b=size(br,N); ys,xs=np.where(b[...,3]>.004); bx=(xs.min()-2,ys.min()-2,xs.max()+3,ys.max()+3)
unpre(b[bx[1]:bx[3],bx[0]:bx[2]]).save(G+'src/splash/brush.webp',quality=92,method=6)
print('brush box in a',N,'picture:',bx,'paint tip:',((790-x0)*N/1160,(1012-y0)*N/1160))
c=np.zeros((580,1180,3),np.float32)+np.array([.047,.039,.10],np.float32)
for x,p in ((0,nob),(590,small)):
    i=size(p,580); c[:,x:x+580]=i[...,:3]+c[:,x:x+580]*(1-i[...,3:])
Image.fromarray((np.clip(c,0,1)*255).astype(np.uint8)).save(TMP+'/layers.png')
