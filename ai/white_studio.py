"""Conservative matte for a clean, flat white sweep with a closed silhouette."""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

WHITE_STUDIO_METHOD = 'white_studio_v1'


def white_studio_mask(image):
    h, w = image.height, image.width
    if min(h, w) < 64 or max(h, w) > 768:
        return None
    rgb = np.asarray(image)
    dy, dx = max(3, h // 40), max(3, w // 40)
    area = h * w
    border = np.concatenate([
        rgb[:dy].reshape(-1, 3), rgb[-dy:].reshape(-1, 3),
        rgb[dy:-dy, :dx].reshape(-1, 3), rgb[dy:-dy, -dx:].reshape(-1, 3),
    ])
    ref = np.median(border, axis=0).astype(np.int16)
    if ref.min() < 225 or np.ptp(ref) > 12:
        return None
    bg_spread = np.quantile(np.max(np.abs(border - ref), axis=1), .98)
    if bg_spread > 15:
        return None
    delta = np.max(ref - rgb, axis=2)
    chroma = np.ptp(rgb, axis=2)
    hard = (delta > 55) | (chroma > 32)
    if hard.sum() < .025 * area:
        return None
    barrier = (delta > max(bg_spread + 10, 25)) | (chroma > 24)
    if not barrier.any():
        return None
    binary = Image.fromarray(np.uint8(barrier) * 255)
    closed = binary.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
    b = np.asarray(closed)
    if b[:dy].any() or b[-dy:].any() or b[:, :dx].any() or b[:, -dx:].any():
        return None
    # Select one closed component, then fill only holes cut off from the frame.
    ys, xs = np.nonzero(hard & (b == 255))
    if not len(xs):
        return None
    distances = (ys - ys.mean()) ** 2 + (xs - xs.mean()) ** 2
    k = int(distances.argmin())
    ImageDraw.floodfill(closed, (int(xs[k]), int(ys[k])), 127)
    component = Image.fromarray(np.uint8(np.asarray(closed) == 127) * 255).copy()
    ImageDraw.floodfill(component, (0, 0), 127)
    shape = np.asarray(component) != 127
    count = int(shape.sum())
    if not .065 * area < count < .72 * area or (hard & ~shape).sum() > .02 * count:
        return None
    # Do not fill a sizable white opening (e.g. gaps in straps) or decide
    # whether an exactly backdrop-coloured region is part of the item.
    same_colour = (delta <= 8) & (np.max(rgb - ref, axis=2) <= 8)
    if (shape & same_colour).sum() > .005 * count:
        return None
    # A salient shape with very pale or unsupported perimeter must go through
    # the usual model, not get automatically eroded on the white route.
    mask = Image.fromarray(np.uint8(shape) * 255)
    edge = shape & (np.asarray(mask.filter(ImageFilter.MinFilter(3))) == 0)
    if not edge.any() or (delta[edge] > 24).mean() < .85:
        return None
    return mask.filter(ImageFilter.GaussianBlur(.55))
