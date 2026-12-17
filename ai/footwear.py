"""One inference, then bounded refiner for an opaque, closed shoe on a mixed backdrop.
Uses a square inference guide only. No resampling or changing source colour.
"""
import numpy as np
from PIL import Image

def prepare_square(guide):
    import cv2
    cv2.setNumThreads(1)
    return Image.fromarray(cv2.resize(np.asarray(guide), (320,320),interpolation=cv2.INTER_AREA)),(0,0,320,320)

def closed_footwear(guide,prediction):
    import cv2
    def filled(mask):
        contours,_=cv2.findContours(mask.astype('uint8'),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
        canvas=np.zeros_like(mask,dtype='uint8')
        if contours:
            cv2.drawContours(canvas,[max(contours,key=cv2.contourArea)],-1,1,-1)
        return canvas>0
    if not np.isfinite(prediction).all() or np.ptp(prediction)<1e-6:
        return None
    h0,w0=guide.height,guide.width
    if min(h0,w0)<128 or max(h0,w0)/min(h0,w0)>2:
        return None
    p=cv2.resize((prediction-prediction.min())/np.ptp(prediction), (w0,h0))
    scale=min(400/max(h0,w0),1)
    w,h=round(w0*scale),round(h0*scale)
    img=cv2.resize(np.asarray(guide),(w,h),interpolation=cv2.INTER_AREA)
    score=cv2.resize(p,(w,h))
    core=score>.47
    shape=filled(core)
    area=int(shape.sum())
    if not .055<=area/(w*h)<=.80 or (core & ~shape).sum()>.04*area or (shape&~core).sum()>.17*area:
        return None
    bg=np.zeros((h,w),bool)
    bg[:,[0,-1]]=1
    bg[[0,-1],:]=1
    if (shape&bg).any():
        # A chromatic body with a neutral, highly reflective background.
        _,s,v=cv2.split(cv2.cvtColor(img,cv2.COLOR_RGB2HSV))
        yy,xx=np.ogrid[:h,:w]
        cent=((xx-w*.5)/(w*.47))**2+((yy-h*.5)/(h*.49))**2
        hard=(score>.82)&(s>70)&(cent<1)
        if hard.sum()<.1*area or ((v>196)&(s<=38)&shape).sum()<.04*area:
            return None
        light=(s<=38)&(v>=196)
        trimap=np.where((score>.45)&~light,3,2).astype('uint8')
        trimap[hard]=1
        trimap[bg|(score<.01)]=0
        cv2.setRNGSeed(130)
        cv2.grabCut(img,trimap,None,None,None,2,cv2.GC_INIT_WITH_MASK)
        obj=filled(trimap%2)
        if not .65 < obj.sum()/area < 1.17 or (hard&~obj).sum()>.01*hard.sum():
            return None
        # Reject objects running all the way up to the artificially seeded boundary.
        # Test the original support as well, not merely the blank seed row.
        if obj[:,[1,-2]].sum()+obj[[1,-2],:].sum()>.015*(w+h):
            return None
        shape=obj
    # Return softened but opaque contour, only smoothing one working-grid pixel.
    mask=cv2.GaussianBlur(np.uint8(shape)*255,(3,3),.55)
    return Image.fromarray(cv2.resize(mask,(w0,h0),interpolation=cv2.INTER_LINEAR))
