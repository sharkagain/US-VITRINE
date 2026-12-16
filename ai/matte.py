"""Bounded-resolution, non-generative alpha refinement. Foreground RGB is never synthesized."""
from collections import deque
import numpy as np
from PIL import Image, ImageOps

REFINE_EDGE = 768
# Match the 3200px normalized uploads sent by both the app and Saby.
MAX_INPUT_EDGE = 3200
MAX_INPUT_PIXELS = 10_240_000

def supports_normalized_size(width, height):
    return (0 < width <= MAX_INPUT_EDGE and 0 < height <= MAX_INPUT_EDGE
            and width * height <= MAX_INPUT_PIXELS)

NEIGHBORS = ((-1,-1), (-1,0), (-1,1), (0,-1), (0,1), (1,-1), (1,0), (1,1))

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

def background_reference(rgb):
    """Only trust a coherent backdrop; mixed borders are not grounds for growth."""
    h, w, _ = rgb.shape
    # Sampling the central 80% of each edge avoids overweighting corner artifacts.
    hy, wx = max(1, h // 10), max(1, w // 10)
    sides = (rgb[0, wx:-wx], rgb[-1, wx:-wx],
             rgb[hy:-hy, 0], rgb[hy:-hy, -1])
    border = np.concatenate(sides)
    if min(map(len, sides)) < 3:
        return None
    bg = np.median(border, axis=0).astype(np.int16)
    deviation = np.max(np.abs(border.astype(np.int16) - bg), axis=-1)
    spread = float(np.quantile(deviation, .90))
    side_spread = max(float(np.max(np.abs(np.median(side, axis=0) - bg))) for side in sides)
    if spread > 18 or side_spread > 18:
        return None
    return bg, spread

def grew_near(mask, iterations):
    near = mask.copy()
    for _ in range(iterations):
        prev = near.copy()
        near[1:] |= prev[:-1]
        near[:-1] |= prev[1:]
        near[:, 1:] |= prev[:, :-1]
        near[:, :-1] |= prev[:, 1:]
    return near

def edge_details(alpha, rgb):
    """Keep local evidence for a strap or badge without claiming unknown pixels."""
    base = alpha.copy()
    floor = np.zeros_like(base)
    reference = background_reference(rgb)
    core = base >= .72
    area = int(core.sum())
    if reference is None or area < 24:
        # Without a coherent backdrop, do not add alpha outside the model.
        return base, floor, 0
    bg, spread = reference
    contrast = np.max(np.abs(rgb.astype(np.int16) - bg), axis=-1)
    solid_color = contrast >= max(23, spread + 15)
    very_near = grew_near(core, 2)
    eligible = solid_color & (base < .72)
    eligible &= (base >= .26) | (very_near & (base >= .16))
    # Geodesic reach: do not jump over background to paint an unrelated fleck.
    connected = core.copy()
    for _ in range(5):
        connected |= grew_near(connected, 1) & eligible
    supported = connected & ~core
    ys, xs = np.nonzero(supported)
    budget = min(512, int(area * .035))
    if len(ys) > budget:
        evidence = base[ys, xs] + np.minimum(contrast[ys, xs], 80) / 400
        indices = np.argsort(-evidence, kind='stable')[:budget]
        ys, xs = ys[indices], xs[indices]
    if len(ys):
        floor[ys, xs] = np.clip(.54 + base[ys, xs] * .46, .60, .85)
        base[ys, xs] = np.maximum(base[ys, xs], floor[ys, xs])
    # Suppress only barely predicted backdrop pixels. Do not penalize a pale
    # textile when the model gives it useful confidence.
    background_like = contrast <= max(7, spread + 4)
    weak = np.clip((.43 - alpha[background_like]) / .23, 0, 1)
    base[background_like] *= 1. - .78 * weak
    return base, floor, len(ys)

def exterior_low(mask):
    """Eight-connected flood from the complete border on the bounded grid."""
    reached = np.zeros_like(mask)
    reached[[0, -1]] = mask[[0, -1]]
    reached[:, [0, -1]] = mask[:, [0, -1]]
    for _ in range(192):
        following = reached.copy()
        following[1:] |= reached[:-1]
        following[:-1] |= reached[1:]
        following[:, 1:] |= reached[:, :-1]
        following[:, :-1] |= reached[:, 1:]
        following[1:, 1:] |= reached[:-1, :-1]
        following[1:, :-1] |= reached[:-1, 1:]
        following[:-1, 1:] |= reached[1:, :-1]
        following[:-1, :-1] |= reached[1:, 1:]
        following &= mask
        if np.array_equal(following, reached):
            return reached
        reached = following
    # A long/narrow unresolved route is ambiguous, not a closed patch.
    return None

def enclosed_repairs(alpha, rgb):
    """Repair small enclosed holes only when RGB differs from the observed outer background.
    Operates at <=320px. Openings connected to the outside and background-coloured holes stay open.
    """
    low = alpha < .25
    reference = background_reference(rgb)
    outside = exterior_low(low) if reference is not None else None
    if outside is None:
        return alpha, 0
    enclosed = low & ~outside
    seen = np.zeros(low.shape, dtype=bool)
    h,w=low.shape
    bg, spread = reference
    repaired=0
    core_area = int(np.count_nonzero(alpha > .65))
    max_hole = max(8, int(core_area * .04))
    budget = min(1536, max_hole)
    for y,x in zip(*np.where(enclosed)):
        if seen[y,x]: continue
        queue=deque([(int(y),int(x))]);seen[y,x]=True;points=[];rim=[]
        while queue:
            cy,cx=queue.popleft();points.append((cy,cx))
            for ny,nx in ((cy+dy,cx+dx) for dy,dx in NEIGHBORS):
                if 0<=ny<h and 0<=nx<w:
                    if enclosed[ny,nx] and not seen[ny,nx]:seen[ny,nx]=True;queue.append((ny,nx))
                    elif not low[ny,nx]:rim.append(float(alpha[ny,nx]))
        if repaired + len(points) > budget or not rim or np.mean(rim)<.8:continue
        yy,xx=np.array(points).T
        # A patch can be patterned, but a real hole normally agrees with
        # the backdrop. Reject mixed components instead of painting them all.
        contrast = np.max(np.abs(rgb[yy,xx].astype(np.int16) - bg), axis=-1)
        if np.mean(contrast >= max(28, spread + 18)) < .88:continue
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
        warnings.extend(('mask_uncertain', 'mask_review_required'))
        return Image.new('L',image.size,255),warnings
    p=np.clip((prediction-low)/(high-low),0,1)
    left,top,right,bottom=box
    p=p[top:bottom,left:right].copy()
    coverage = float(np.mean(p > .5))
    if coverage < .02 or coverage > .98:
        warnings.extend(('mask_coverage', 'mask_review_required'))
    if coverage < .005:
        return Image.new('L', image.size, 255), warnings
    if np.mean((p > .1) & (p < .9)) > .15:
        warnings.append('edges_uncertain')
    small=image.resize((right-left,bottom-top),Image.Resampling.LANCZOS)
    rgb = np.asarray(small.convert('RGB'))
    p,repaired=enclosed_repairs(p,rgb)
    p,detail_floor,details=edge_details(p,rgb)
    small.close()
    del rgb
    if repaired:
        warnings.append('interior_repaired')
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
    # Cleanup acts on weak spill, not opaque fabric or supported detail.
    strength = float(cleanup) * .55
    refined *= 1. - strength * (1. - refined) ** 2
    if details:
        floor_img = Image.fromarray(np.uint8(detail_floor * 255)).resize(
            (soft.shape[1], soft.shape[0]), Image.Resampling.BILINEAR)
        minimum = np.asarray(floor_img, dtype=np.float32) / 255
        # Keep a localized core rather than enlarging low-confidence bounds.
        np.maximum(refined, np.where(minimum >= .40, minimum, 0), out=refined)
        floor_img.close()
    result=Image.fromarray(np.uint8(refined*255)).resize(image.size,Image.Resampling.LANCZOS)
    return result,warnings
