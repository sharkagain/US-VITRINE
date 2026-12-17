import sharp from 'sharp';

const inputOptions = { limitInputPixels: 10_240_000 };
const side = 1200;
const room = 984;

export type PhotoBounds = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/** Read the actual mask rather than finding edges from the foreground colours.
 * An uncertain or clipped mask must not be used to frame a commercial photo. */
export async function detectForeground(
  mask: Buffer,
): Promise<PhotoBounds | undefined> {
  const img = sharp(mask, inputOptions);
  const meta = await img.metadata();
  if (!meta.hasAlpha || !meta.width || !meta.height) return;
  const { width, height } = meta;
  const alpha = await img.extractChannel('alpha').raw().toBuffer();
  let x0 = width,
    x1 = -1,
    y0 = height,
    y1 = -1,
    strong = 0;
  let touches = false;

  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (alpha[i] < 108) continue;
      strong++;
      if (
        (x === 0 || y === 0 || x === width - 1 || y === height - 1) &&
        alpha[i] >= 180
      )
        touches = true;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (
    touches ||
    x1 < x0 ||
    y1 < y0 ||
    strong < Math.max(32, width * height * 0.006)
  )
    return;
  // Keep the soft transition around actual foreground features.
  const pad = Math.max(3, Math.round(Math.max(width, height) * 0.012));
  const left = Math.max(0, x0 - pad);
  const top = Math.max(0, y0 - pad);
  return {
    left,
    top,
    width: Math.min(width, x1 + pad + 1) - left,
    height: Math.min(height, y1 + pad + 1) - top,
  };
}

export function targetHeights(
  bounds: ReadonlyArray<PhotoBounds | undefined>,
  matchPair = true,
) {
  const fit = (b: PhotoBounds) =>
    Math.min(room, Math.floor((room * b.height) / b.width));
  const heights = bounds.map((b) => b && fit(b));
  const front = bounds[0],
    back = bounds[1];
  if (matchPair && front && back) {
    const ratio = (front.width * back.height) / (front.height * back.width);
    // Don't couple a differently framed close-up to a full-product image.
    if (ratio >= 0.62 && ratio <= 1.62)
      heights[0] = heights[1] = Math.min(fit(front), fit(back));
  }
  return heights;
}

export async function renderCentered(
  mask: Buffer,
  bounds: PhotoBounds,
  height: number,
) {
  // Pass the resized RGBA pixels directly to the compositor instead of
  // encoding and decoding an intermediate lossless WebP.
  const cut = await sharp(mask, inputOptions)
    .extract(bounds)
    .resize({ height, kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return sharp({
    create: { width: side, height: side, channels: 4, background: '#00000000' },
  })
    .composite([
      {
        input: cut.data,
        raw: { width: cut.info.width, height: cut.info.height, channels: 4 },
        left: Math.floor((side - cut.info.width) / 2),
        top: Math.floor((side - cut.info.height) / 2),
      },
    ])
    .webp({ quality: 92, alphaQuality: 100, effort: 3, smartSubsample: true })
    .toBuffer();
}
