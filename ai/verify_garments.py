"""Offline integration check. Run with the pinned weights and repository photos."""
import os
from pathlib import Path
from io import BytesIO
from PIL import Image
import numpy as np
import service

def check(name, points):
    source = (Path('public/images') / name).read_bytes()
    with Image.open(BytesIO(source)) as im:
        size = im.size
    for cleanup in (.2, .4):
        output, warnings = service.process(source, 'transparent', cleanup, True)
        verify(name, points, size, output, warnings, cleanup)


def verify(name, points, size, output, warnings, cleanup):
    with Image.open(BytesIO(output)) as image:
        if image.size != size or 'A' not in image.getbands():
            raise AssertionError(name + ': invalid alpha or dimensions')
        alpha = np.asarray(image.getchannel('A'))
    samples = []
    errors = []
    for x, y, keep in points:
        mean = float(alpha[y-3:y+4, x-3:x+4].mean()) / 255
        samples.append(round(mean,3))
        if (keep and mean < .85) or (not keep and mean > .12):
            errors.append(f'{name} {x},{y}: keep={keep}, alpha={mean:.3f}')
    if 'mask_review_required' in warnings:
        raise AssertionError(name + ': rejected mask')
    print(name, cleanup, 'alpha at reference points', samples, 'warnings', warnings, flush=True)
    if errors:
        raise AssertionError(', '.join(errors))
    if os.environ.get('MASK_CHECK_DIR'):
        (Path(os.environ['MASK_CHECK_DIR']) / f'{name}-{cleanup}.webp').write_bytes(output)

if __name__ == '__main__':
    service.session = service.load_model()
    # Real cuff, torso and open background on each side, in source pixels.
    check('shirt.jpg', [(130,705,False),(564,730,False),(64,684,True),
                        (347,454,True),(624,671,True),(367,858,False)])
    check('jacket.jpg',[(119,677,False),(563,669,False),(63,667,True),
                        (339,286,True),(637,654,True),(376,735,False)])
    check('coat.jpg',[(87,609,False),(424,459,False),(40,588,True),
                      (273,433,True),(482,570,True),(352,856,False)])
