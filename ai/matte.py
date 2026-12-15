"""Bounded-resolution, non-generative alpha refinement. Foreground RGB is never synthesized."""
from collections import deque
import numpy as np
from PIL import Image, ImageOps

REFINE_EDGE = 768

def letterbox(image, edge=320):
    fit = ImageOps.contain(image, (edge, edge), Image.Resampling.LANCZOS)
    rgb = np.asarray(fit, dtype=np.uint8)
    corners = rgb[[0, 0, -1, -1], [0, -1, 0, -1]]
    color = tuple(int(v) for v in np.median(corners, axis=0))
    canvas = Image.new('RGB', (edge, edge), color)
    left, top = (edge-fit.width)//2, (edge-fit.height)//2
    canvas.paste(fit, (left, top))
    box = (left, top, left+fit.width, top+fit.height)
    fit.close()
    return canvas, box

def enclosed_repairs(alpha, rgb):
    """Repair small enclosed holes only when RGB differs from the observed outer background.
    Operates at <=320px. Openings connected to the outside and background-coloured holes stay open.
    """
    low = alpha < .25
    seen = np.zeros(low.shape, dtype=bool)
    h,w=low.shape
    border=np.concatenate([rgb[0],rgb[-1],rgb[:,0],rgb[:,-1]],axis=0).astype(np.float32)/255
    bg=np.median(border,axis=0)
    repaired=0
    max_hole=max(8,int(np.count_nonzero(alpha>.65)*.04))
    for y,x in zip(*np.where(low)):
        if seen[y,x]: continue
        queue=deque([(int(y),int(x))]);seen[y,x]=True;points=[];open_edge=False;rim=[]
        while queue:
            cy,cx=queue.popleft();points.append((cy,cx))
            if cy in (0,h-1) or cx in (0,w-1):open_edge=True
            for ny,nx in [(cy-1,cx),(cy+1,cx),(cy,cx-1),(cy,cx+1)]:
                if 0<=ny<h and 0<=nx<w:
                    if low[ny,nx] and not seen[ny,nx]:seen[ny,nx]=True;queue.append((ny,nx))
                    elif not low[ny,nx]:rim.append(float(alpha[ny,nx]))
        if open_edge or len(points)>max_hole or not rim or np.mean(rim)<.8:continue
        yy,xx=np.array(points).T
        color=np.mean(rgb[yy,xx].astype(np.float32)/255,axis=0)
        if np.linalg.norm(color-bg)<.16:continue
        alpha[yy,xx]=1.;repaired+=len(points)
    return alpha,repaired

def box_mean(value, radius):
    # Float64 integral avoids cancellation; float32 output at bounded guide resolution.
    padded=np.pad(value,((radius,radius),(radius,radius)),mode='edge')
    integral=np.pad(padded.cumsum(0,dtype=np.float64).cumsum(1,dtype=np.float64),((1,0),(1,0)))
    side=2*radius+1
    return ((integral[side:,side:]-integral[:-side,side:]-integral[side:,:-side]+integral[:-side,:-side])/(side*side)).astype(np.float32)

def refine(image, prediction, box, cleanup=.4):
    low,high=float(prediction.min()),float(prediction.max())
    warnings=[]
    if not np.isfinite(prediction).all() or high-low<1e-6:
        warnings.append('mask_uncertain')
        return Image.new('L',image.size,255),warnings
    p=np.clip((prediction-low)/(high-low),0,1)
    left,top,right,bottom=box
    p=p[top:bottom,left:right].copy()
    small=image.resize((right-left,bottom-top),Image.Resampling.LANCZOS)
    p,repaired=enclosed_repairs(p,np.asarray(small.convert('RGB')));small.close()
    coverage=float(np.mean(p>.5))
    if coverage<.02 or coverage>.98:warnings.append('mask_coverage')
    if repaired:warnings.append('interior_repaired')
    if np.mean((p>.1)&(p<.9))>.15:warnings.append('edges_uncertain')
    if coverage<.005:
        # Do not silently return an invisible product. Keep original, expose warning + manual tools.
        return Image.new('L',image.size,255),warnings
    guide=ImageOps.contain(image,(REFINE_EDGE,REFINE_EDGE),Image.Resampling.LANCZOS)
    gray=np.asarray(guide.convert('L'),dtype=np.float32)/255
    mask=Image.fromarray(np.uint8(p*255)).resize(guide.size,Image.Resampling.BICUBIC)
    soft=np.asarray(mask,dtype=np.float32)/255;mask.close();guide.close()
    radius=3
    mean_i=box_mean(gray,radius);mean_p=box_mean(soft,radius)
    variance=np.maximum(box_mean(gray*gray,radius)-mean_i*mean_i,0)
    covariance=box_mean(gray*soft,radius)-mean_i*mean_p
    a=covariance/(variance+.0025)
    b=mean_p-a*mean_i
    refined=np.clip(box_mean(a,radius)*gray+box_mean(b,radius),0,1)
    # Anchor reliable interior/exterior; refinement cannot erase a confident logo or fill the outside.
    refined=np.where(soft>.97,np.maximum(refined,soft),refined)
    refined=np.where(soft<.015,np.minimum(refined,soft),refined)
    # Gentle alpha-only dehalo, no erosion and no foreground recolouring.
    refined=np.power(refined,1.+float(cleanup)*.45)
    result=Image.fromarray(np.uint8(refined*255)).resize(image.size,Image.Resampling.LANCZOS)
    return result,warnings
