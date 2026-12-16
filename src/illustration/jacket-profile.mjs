// Independent 2-view illustration for short, closed, symmetric jackets only.
// No proprietary material or model inference; no synthetic zipper, pocket or logos.
const fail = (why) => {
  throw new Error(why);
};
function profile(p) {
  const { width: w, height: h, data } = p;
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 128 ||
    h < 128 ||
    w * h > 8e6 ||
    data.length !== w * h * 4
  )
    fail('Некорректная маска куртки.');
  let x0 = w,
    x1 = -1,
    y0 = h,
    y1 = -1,
    n = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[(y * w + x) * 4 + 3] >= 150) {
        n++;
        x0 = Math.min(x, x0);
        x1 = Math.max(x, x1);
        y0 = Math.min(y, y0);
        y1 = Math.max(y, y1);
      }
  const H = y1 - y0 + 1,
    W = x1 - x0 + 1,
    mid = (x0 + x1) / 2;
  if (
    H < 100 ||
    W < 100 ||
    W / H < 0.7 ||
    W / H > 1.3 ||
    n > w * h * 0.95 ||
    n < W * H * 0.38
  )
    fail('Нужна короткая куртка целиком, на прозрачном фоне.');
  const row = (f) => {
    const y = Math.round(y0 + f * (H - 1)),
      at = (x) => (y * w + x) * 4;
    let a = x0,
      b = x1;
    while (a <= b && data[at(a) + 3] < 150) a++;
    while (b >= a && data[at(b) + 3] < 150) b--;
    let holes = 0;
    for (let x = Math.ceil(mid - W * 0.1); x <= Math.floor(mid + W * 0.1); x++)
      if (data[at(x) + 3] < 150) holes++;
    return {
      a,
      b,
      y,
      mid,
      holes: holes / (W * 0.2),
      left: (mid - a) / W,
      right: (b - mid) / W,
    };
  };
  return { row, w, H, W, data };
}
export function buildJacket(front, back, size = 640, attestation = {}) {
  if (
    attestation.kind !== 'closed-symmetric-short-nohood' ||
    attestation.sameItem !== true
  )
    fail(
      'Подтвердите, что это одна короткая застёгнутая симметричная куртка без капюшона.',
    );
  if (!Number.isInteger(size) || size < 200 || size > 960)
    fail('Неподдерживаемый размер.');
  if (
    front.width === back.width &&
    front.height === back.height &&
    front.data.every((x, i) => x === back.data[i])
  )
    fail('Два одинаковых снимка.');
  const a = profile(front),
    b = profile(back);
  if (Math.abs(Math.log(a.W / a.H / (b.W / b.H))) > 0.09)
    fail('Силуэты не совпадают.');
  const test = Array.from({ length: 100 }, (_, i) => (i + 6) / 112);
  let asym = 0,
    gap = 0,
    mismatch = 0,
    rich = 0.0;
  for (const f of test) {
    const u = a.row(f),
      v = b.row(f);
    if (Math.abs(u.left - u.right) > 0.09 || Math.abs(v.left - v.right) > 0.09)
      asym++;
    if (u.holes > 0.3 || v.holes > 0.3) gap++;
    if (
      Math.abs(u.left - v.right) > 0.075 ||
      Math.abs(u.right - v.left) > 0.075
    )
      mismatch++;
    for (let offset of [-0.35, -0.2, 0.2, 0.35]) {
      const k = 4 * (u.y * a.w + Math.round(u.mid + (u.b - u.a) * offset));
      const j = 4 * (v.y * b.w + Math.round(v.mid + (v.b - v.a) * offset));
      rich +=
        (Math.abs(a.data[k] - b.data[j]) +
          Math.abs(a.data[k + 1] - b.data[j + 1]) +
          Math.abs(a.data[k + 2] - b.data[j + 2])) /
        3;
    }
  }
  if (gap > 7)
    fail('У маски разрыв по центру. Расстёгнутый борт не поддерживается.');
  if (asym > 12) fail('Асимметричная форма куртки не поддерживается.');
  if (mismatch > 13 || rich < 1200 || rich > 28000)
    fail(
      'Пара слишком похожа на один вид или не совпадает. Оставьте настоящие фото.',
    );
  const W = (a.W + b.W) / 2,
    H = (a.H + b.H) / 2,
    scale = (size * 0.86) / Math.max(W, H),
    height = Math.round(H * scale);
  function frame(degrees, transparent = false) {
    if (!Number.isFinite(degrees)) fail('Некорректный угол.');
    const angle = ((degrees % 360) + 360) % 360,
      t = (angle * Math.PI) / 180,
      out = new Uint8ClampedArray(size * size * 4);
    if (!transparent) out.fill(255);
    for (let y = 0; y < height; y++) {
      const f = y / (height - 1),
        u = a.row(f),
        v = b.row(f);
      const radius = ((u.left + u.right + v.left + v.right) * W * scale) / 4;
      if (radius < 1) continue;
      // Collar has narrower actual mask; shape changes at shoulders and hem are taken from the two input rows.
      const deep = Math.min(
        radius * 0.84,
        W * scale * (f < 0.12 ? 0.073 : f > 0.91 ? 0.122 : 0.153),
      );
      const co = Math.cos(t),
        si = Math.sin(t),
        span = Math.hypot(radius * co, deep * si);
      const offset = Math.floor((size - height) / 2);
      for (
        let x = Math.max(0, Math.ceil(size / 2 - span));
        x < Math.min(size, Math.ceil(size / 2 + span));
        x++
      ) {
        const q = (x + 0.5 - size / 2) / span;
        if (Math.abs(q) > 1) continue;
        const near = Math.sqrt(1 - q * q),
          s = (radius * co * q - deep * si * near) / span,
          z = (deep * si * q + radius * co * near) / span;
        const p = z < 0 ? b : a,
          row = z < 0 ? v : u,
          flipped = z < 0 ? -s : s;
        const tx = Math.round(row.a + ((row.b - row.a) * (1 + flipped)) / 2),
          k = 4 * (row.y * p.w + tx);
        const anchor = angle === 0 || angle === 180;
        if (anchor && p.data[k + 3] < 150) continue;
        // Near profile use neutral edge samples, not front/back hardware stretched around the unseen side.
        const edge = s < 0 ? 0.12 : 0.88;
        const sideU = 4 * (u.y * a.w + Math.round(u.a + (u.b - u.a) * edge));
        const sideV =
          4 * (v.y * b.w + Math.round(v.a + (v.b - v.a) * (1 - edge)));
        const blend = anchor
          ? 1
          : Math.max(0, Math.min(1, (Math.abs(z) - 0.4) / 0.51));
        const dst = 4 * ((offset + y) * size + x),
          shade = anchor ? 1 : 0.87 + 0.13 * near;
        for (let c = 0; c < 3; c++) {
          const neutral =
            ((a.data[sideU + c] || 70) + (b.data[sideV + c] || 70)) * 0.5;
          out[dst + c] =
            (neutral * (1 - blend) + p.data[k + c] * blend) * shade;
          out[dst + 3] = 255;
        }
      }
    }
    return out;
  }
  return {
    frame,
    size,
    mode: 'illustration',
    approved: false,
    method: 'closed-jacket-v1',
  };
}
