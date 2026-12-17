import sharp from 'sharp';

const limits = { limitInputPixels: 10_240_000 };
const order = (x: number, y: number) => x - y;
const span = (r: number, g: number, b: number) =>
  Math.max(r, g, b) - Math.min(r, g, b);

// Detect a small predicted print surrounded by a much larger plausible
// pale garment against a coherent near-white studio background. Never infer
// a missing silhouette or remove light pixels just because they are light.
export async function missingPaleSubject(original: Buffer, candidate: Buffer) {
  const [a, b] = await Promise.all([
    sharp(original, limits).metadata(),
    sharp(candidate, limits).metadata(),
  ]);
  if (
    !a.width ||
    !a.height ||
    a.width !== b.width ||
    a.height !== b.height ||
    !b.hasAlpha
  )
    return false;
  const scale = Math.min(1, 192 / Math.max(a.width, a.height));
  const w = Math.round(a.width * scale),
    h = Math.round(a.height * scale);
  if (Math.min(w, h) < 70) return false;
  const raw = (input: Buffer) =>
    sharp(input, limits)
      .resize(w, h, { fit: 'fill' })
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer();
  const [rgb, mask] = await Promise.all([raw(original), raw(candidate)]);
  const n = w * h,
    border = [[], [], [], []] as number[][];
  let strong = 0;
  for (let k = 0; k < n; k++) {
    const x = k % w,
      y = Math.floor(k / w),
      at = k * 4;
    if (mask[at + 3] >= 165) strong++;
    if (y < 3) border[0].push(at);
    if (y >= h - 3) border[1].push(at);
    if (x < 3) border[2].push(at);
    if (x >= w - 3) border[3].push(at);
  }
  if (strong < 32 || strong > n * 0.26) return false;
  const indices = border.flat();
  const [r, g, b0] = [0, 1, 2].map((c) => {
    const values = indices.map((i) => rgb[i + c]).sort(order);
    return values[Math.floor(values.length / 2)];
  });
  const dist = (at: number) =>
    Math.max(
      Math.abs(rgb[at] - r),
      Math.abs(rgb[at + 1] - g),
      Math.abs(rgb[at + 2] - b0),
    );
  if (
    Math.min(r, g, b0) < 238 ||
    span(r, g, b0) > 10 ||
    border.some(
      (edge) =>
        edge.filter((i) => rgb[i + 3] >= 245 && dist(i) <= 9).length <
        0.9 * edge.length,
    )
  )
    return false;
  const support = new Uint8Array(n),
    pale = new Uint8Array(n),
    bridge = new Uint8Array(n);
  const seeds: number[] = [];
  for (let k = 0; k < n; k++) {
    const at = k * 4,
      x = k % w,
      y = Math.floor(k / w);
    if (rgb[at + 3] < 245 || dist(at) < 14) continue;
    support[k] = 1;
    if (
      Math.min(rgb[at], rgb[at + 1], rgb[at + 2]) >= 171 &&
      span(rgb[at], rgb[at + 1], rgb[at + 2]) <= 23
    )
      pale[k] = 1;
    if (mask[at + 3] >= 165) seeds.push(k);
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
      for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++)
        bridge[yy * w + xx] = 1;
  }
  const queue = new Int32Array(n);
  for (let i = 0; i < seeds.length; i++) {
    const seed = seeds[i];
    if (!bridge[seed]) continue;
    let tail = 1,
      area = 0,
      light = 0,
      lostLight = 0,
      kept = 0;
    let l = w,
      right = 0,
      top = h,
      bottom = 0;
    queue[0] = seed;
    bridge[seed] = 0;
    for (let head = 0; head < tail; head++) {
      const k = queue[head],
        x = k % w,
        y = Math.floor(k / w);
      if (support[k]) {
        area++;
        const present = mask[k * 4 + 3] >= 165;
        if (present) kept++;
        if (pale[k]) {
          light++;
          if (!present) lostLight++;
        }
        l = Math.min(l, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      for (const q of [
        x > 0 ? k - 1 : -1,
        x + 1 < w ? k + 1 : -1,
        y > 0 ? k - w : -1,
        y + 1 < h ? k + w : -1,
      ]) {
        if (q < 0 || !bridge[q]) continue;
        bridge[q] = 0;
        queue[tail++] = q;
      }
    }
    if (
      area >= Math.max(180, n * 0.1) &&
      right - l + 1 >= w * 0.31 &&
      bottom - top + 1 >= h * 0.27 &&
      Math.min(l, w - 1 - right, top, h - 1 - bottom) >= 1 &&
      light >= area * 0.52 &&
      lostLight >= area * 0.4 &&
      kept >= strong * 0.76 &&
      kept <= area * 0.42
    )
      return true;
  }
  return false;
}
