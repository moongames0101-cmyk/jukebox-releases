import cv2, numpy as np, onnxruntime as ort, sys, os
s=ort.InferenceSession('m/isnet-anime.onnx',providers=['CPUExecutionProvider']); n=s.get_inputs()[0].name
os.makedirs('a0',exist_ok=True)
import time; t=time.time()
ids=[int(x) for x in sys.argv[1].split(',')] if len(sys.argv)>1 else range(1,146)
for i in ids:
    im=cv2.imread(f'f/{i:03d}.png')[:,:,::-1]; h,w=im.shape[:2]
    # square with a plain edge so nothing is squeezed
    k=1024/w; r=cv2.resize(im,(1024,int(h*k)),interpolation=cv2.INTER_AREA); pad=np.zeros((1024,1024,3),np.uint8); pad[:]=np.median(im[:,:40],axis=(0,1)); y=(1024-r.shape[0])//2; pad[y:y+r.shape[0]]=r
    x=pad.astype(np.float32)/255; x=(x-np.array([.485,.456,.406],np.float32))/np.array([1,1,1],np.float32)
    o=s.run(None,{n:x.transpose(2,0,1)[None].astype(np.float32)})[0][0,0]; o=(o-o.min())/(o.max()-o.min())
    a=cv2.resize(o[y:y+r.shape[0]],(w,h),interpolation=cv2.INTER_CUBIC); cv2.imwrite(f'a0/{i:03d}.png',(np.clip(a,0,1)*255).astype(np.uint8))
print(time.time()-t)
