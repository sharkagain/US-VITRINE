"""Bounded-resolution, non-generative alpha refinement. Foreground RGB is never synthesized."""
from collections import deque
import logging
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
    # Still connected to the outside after a long, curved seam. Continue only
    # at the frontier instead of abandoning every opening in the photograph.
    frontier = reached & grew_near(mask & ~reached, 2)
    queue = deque(zip(*np.nonzero(frontier)))
    h, w = mask.shape
    while queue:
        y, x = queue.popleft()
        for dy, dx in NEIGHBORS:
            yy, xx = y + dy, x + dx
            if (0 <= yy < h and 0 <= xx < w and mask[yy, xx]
                    and not reached[yy, xx]):
                reached[yy, xx] = True
                queue.append((yy, xx))
    return reached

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

def clear_open_backdrop(alpha, rgb):
    """Clear a coherent light backdrop in long, open gaps, not white cloth.

    The gap needs a path to the exterior, two darker foreground boundaries
    and a widening opening. Internal prints and ambiguous components stay.
    """
    h, w = alpha.shape
    intact = int(np.count_nonzero(alpha >= .65))
    if min(h, w) < 70 or intact < h*w*.10:
        return alpha, 0
    values = rgb.astype(np.int16)
    light = values.min(axis=-1)
    chroma = values.max(axis=-1) - light
    outer = values[(alpha <= .06) & (light >= 213) & (chroma <= 12)]
    if len(outer) < h*w*.06:
        return alpha, 0
    reference = np.median(outer, axis=0)
    if np.quantile(np.max(np.abs(outer - reference), axis=1), .80) > 22:
        return alpha, 0
    near = (light >= max(204, reference.min()-33)) & (chroma <= 13)
    near &= np.max(np.abs(values-reference),axis=-1) <= 35
    # A print may touch the outside at a shoulder. A sleeve opening needs
    # a path DOWN from the gap. Track a gently curving path and stop at
    # stitching, cuffs or a drawstring. Use this at the model grid only.
    passable = near | (alpha <= .06)
    shadow = (light >= 170) & (chroma <= 10) & (alpha < .65)
    passable |= shadow
    outside = np.zeros_like(near)
    outside[-1] = passable[-1]
    for y in range(h - 2, -1, -1):
        reach = outside[y+1].copy()
        reach[1:] |= outside[y+1, :-1]
        reach[:-1] |= outside[y+1, 1:]
        outside[y] = reach & passable[y]
    eligible = near & outside
    dark_edge = (alpha >= .67) & (light <= reference.min()-38)
    hits = np.zeros_like(eligible)
    for y in range(int(h*.37), h):
        row = np.r_[False, eligible[y], False]
        points = np.flatnonzero(row[:-1] != row[1:])
        for left, right in zip(points[::2], points[1::2]):
            if (left < 3 or right > w-3 or not 2 <= right-left <= w*.20
                or not dark_edge[y, left-3:left].any()
                or not dark_edge[y, right:right+3].any()):
                continue
            hits[y,left:right] = True
    seen = np.zeros_like(hits)
    cleared = np.zeros_like(hits)
    openings = []
    for y,x in zip(*np.where(hits)):
        if seen[y,x]:
            continue
        queue=deque([(int(y),int(x))]); seen[y,x]=True; group=[]
        while queue:
            cy,cx=queue.popleft(); group.append((cy,cx))
            for dy,dx in NEIGHBORS:
                ny,nx=cy+dy,cx+dx
                if 0<=ny<h and 0<=nx<w and hits[ny,nx] and not seen[ny,nx]:
                    seen[ny,nx]=True; queue.append((ny,nx))
        gy,gx=np.array(group).T
        top,bottom=int(gy.min()),int(gy.max())
        depth=bottom-top+1
        if depth < h*.12 or bottom < h*.64:
            continue
        widths=np.bincount(gy-top,minlength=depth)
        k=max(2,depth//3)
        if np.mean(widths[-k:]) < np.mean(widths[:k])*1.22:
            continue
        if np.mean(light[gy,gx] >= reference.min()-16) < .68:
            continue
        # Require a long, thin opening at its upper end. A wide white
        # shoulder stripe or a straight light cuff is not an opening.
        if np.mean(widths[:k]) > w*.10:
            continue
        cleared[gy,gx]=True
        openings.append((float(np.median(gx)), bottom))
    paired = False
    if len(openings) >= 2:
        left, right = min(openings), max(openings)
        paired = (left[0] < w*.42 and right[0] > w*.58
                  and right[0]-left[0] >= w*.24 and abs(left[1]-right[1]) < h*.18)
        if paired:
            # Remove the white bridge only directly below a continuous,
            # contrasting hem. Follow each opening down to the outside too.
            for x in range(w):
                gap = np.flatnonzero(cleared[:,x])
                if len(gap):
                    start = int(gap[-1])+1
                elif left[0] < x < right[0]:
                    fabric = np.flatnonzero(dark_edge[:,x])
                    if not len(fabric) or fabric[-1] < h*.67:
                        continue
                    start = int(fabric[-1])+1
                    if start < min(left[1],right[1])-h*.09:
                        continue
                else:
                    continue
                tail = eligible[start:,x] | (shadow[start:,x] & outside[start:,x])
                # Never jump across fabric to a second white feature.
                cleared[start:,x] |= np.logical_and.accumulate(tail)
    count=int(np.count_nonzero(cleared & (alpha > .15)))
    if not 3 <= count <= intact*(.18 if paired else .075):
        return alpha, 0
    result=alpha.copy()
    result[cleared]=0
    return result,count

def trim_gap_haze(alpha, gray, neutral=None):
    """Refine thin, slanted openings that disappear on the model grid."""
    h, w = gray.shape
    if min(h, w) < 70 or np.mean((gray > .94) & (alpha < .04)) < .05:
        return 0
    edge = (gray < .62) & (alpha > .75)
    white = gray > .93
    if neutral is not None:
        white &= neutral
    # Trace the outside through narrow bends. A seam or a cord breaks it.
    passage = (gray > .78) | (alpha < .04)
    reach = passage[-1].copy()
    remove = np.zeros_like(white)
    channels = [[], []]
    for y in range(h - 2, int(.35*h), -1):
        next_row = reach.copy()
        next_row[1:] |= reach[:-1]
        next_row[:-1] |= reach[1:]
        reach = next_row & passage[y]
        reach[1:] |= reach[:-1] & passage[y,1:]
        reach[:-1] |= reach[1:] & passage[y,:-1]
        if not np.any(reach & white[y]):
            continue
        indices = np.flatnonzero(edge[y])
        widths = np.diff(indices)
        for i in np.flatnonzero((widths >= 3) & (widths < .085*w)):
            l, r = indices[i]+1, indices[i+1]
            clear = reach[l:r] & white[y,l:r]
            remove[y,l:r] = clear & (alpha[y,l:r] <= .58)
            center = (l + r) / (2*w)
            if not (.07 < center < .37 or .63 < center < .93):
                continue
            if clear.sum() >= max(2, (r-l)*.44):
                channels[int(center > .5)].append((y,l,r))
    # A confident model pixel needs stronger evidence: an open, curved
    # corridor, a second sleeve and a colour match to the studio exterior.
    # A straight light stripe cannot qualify even if it runs to a cuff.
    paths = []
    for side in channels:
        # Keep distinct runs apart (e.g. striped cuffs next to a sleeve).
        tracks = []
        for y,l,r in side:
            match = next((t for t in reversed(tracks)
                          if 0 < t[-1][0]-y <= max(3,h*.02)
                          and abs(t[-1][1]+t[-1][2]-l-r) <= w*.055), None)
            if match is None:
                match = []
                tracks.append(match)
            match.append((y,l,r))
        paths.append(max(tracks,key=len,default=[]))
    if logging.getLogger(__name__).isEnabledFor(logging.DEBUG):
        logging.getLogger(__name__).debug('sleeve channels %s, tracks %s',
            list(map(len,channels)), [(len(p),p[0],p[-1]) for p in paths if p])
    if min(map(len, paths)) >= h*.07:
        for rows in paths:
            if len(rows) < h*.135 or rows[0][0] < h*.62:
                continue
            centers = np.array([(l+r)/2 for y,l,r in rows])
            if np.ptp(centers) < w*.026:
                continue
            for y,l,r in rows:
                remove[y,l:r] |= white[y,l:r] & (gray[y,l:r] > .96)
    count = int(np.count_nonzero(remove & (alpha > .015)))
    if count > .045 * np.count_nonzero(alpha > .65):
        return 0
    alpha[remove] = 0.
    return count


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
    p,cleared=clear_open_backdrop(p,rgb)
    detail_floor[p==0]=0
    small.close()
    del rgb
    if repaired:
        warnings.append('interior_repaired')
    if cleared:
        warnings.append('open_backdrop_cleared')
    guide=ImageOps.contain(image,(REFINE_EDGE,REFINE_EDGE),Image.Resampling.LANCZOS)
    gray=np.asarray(guide.convert('L'),dtype=np.float32)/255
    mask=Image.fromarray(np.uint8(p*255)).resize(guide.size,Image.Resampling.BICUBIC)
    guide_rgb = np.asarray(guide.convert('RGB'))
    neutral = np.ptp(guide_rgb,axis=-1) <= 14
    del guide_rgb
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
    if trim_gap_haze(refined, gray, neutral):
        warnings.append('sleeve_haze_cleared')
    result=Image.fromarray(np.uint8(refined*255)).resize(image.size,Image.Resampling.LANCZOS)
    return result,warnings
