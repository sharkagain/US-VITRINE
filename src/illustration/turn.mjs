// US prototype. RGBA in, RGBA out. Orthographic, analytic elliptic cross-sections
// with depth testing. For a front/back flat lay with detached sleeve outlines only.
// No credentials, uploads or model inference. All results are illustrations.
function prepare({ data, width: w, height: h }) {
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 128 ||
    h < 128 ||
    w * h > 8000000 ||
    data.length !== w * h * 4
  )
    throw Error('Нужны два изображения RGBA от 128 px, не более 8 Мп каждое.');
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1,
    area = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 150) continue;
      area++;
      x0 = Math.min(x, x0);
      x1 = Math.max(x, x1);
      y0 = Math.min(y, y0);
      y1 = Math.max(y, y1);
    }
  const W = x1 - x0 + 1,
    H = y1 - y0 + 1;
  if (
    W < 100 ||
    H < 100 ||
    area > 0.95 * w * h ||
    area < 0.28 * W * H ||
    W / H < 0.65 ||
    W / H > 1.55
  )
    throw Error('Нужен свитшот с прозрачным фоном и рукавами вдоль корпуса.');
  const mid = (x0 + x1) / 2;
  function scan(f, back) {
    const y = y0 + Math.round((H - 1) * f);
    const intervals = [];
    let active = false;
    for (let x = x0; x <= x1; x++) {
      if (data[4 * (y * w + x) + 3] < 150) {
        active = false;
        continue;
      }
      const last = intervals.at(-1);
      if (!active && (!last || x - last[1] > 0.009 * W)) intervals.push([x, x]);
      else last[1] = x;
      active = true;
    }
    const parts = intervals
      .filter(([a, b]) => b - a > 0.008 * W)
      .map(([a, b]) => {
        let l = (a - mid - 0.5) / W,
          r = (b - mid + 0.5) / W;
        return back ? [-r, -l] : [l, r];
      })
      .sort((a, b) => a[0] - b[0]);
    return { parts, y };
  }
  return { scan, data, w, W, H, mid, area };
}
export class SleeveAlignmentError extends Error {}

export function buildSweatshirt(front, back, size = 640) {
  if (!Number.isInteger(size) || size < 200 || size > 1280)
    throw Error('Размер кадра вне диапазона');
  const a = prepare(front),
    b = prepare(back);
  if (
    a.w === b.w &&
    a.data.length === b.data.length &&
    a.data.every((v, i) => v === b.data[i])
  )
    throw Error('Выбраны два одинаковых снимка. Нужны перед и спинка.');
  if (
    Math.abs(Math.log(a.W / a.H / (b.W / b.H))) > 0.095 ||
    Math.abs(a.area / (a.W * a.H) - b.area / (b.W * b.H)) > 0.09
  )
    throw Error('Силуэты слишком разные. Оставьте настоящие ракурсы.');
  const scale = (size * 0.86) / Math.max(1, (a.H / a.W + b.H / b.W) / 2);
  const height = Math.round((scale * (a.H / a.W + b.H / b.W)) / 2);
  const layers = [];
  let triples = 0,
    mismatch = 0,
    first = -1,
    core = 0.29;
  for (let y = 0; y < height; y++) {
    const f = y / (height - 1),
      A = a.scan(f, false),
      B = b.scan(f, true);
    const p = A.parts,
      q = B.parts;
    if (
      p.length === 3 &&
      q.length === 3 &&
      f > 0.18 &&
      f < 0.85 &&
      p[1][0] < -0.125 &&
      p[1][1] > 0.125 &&
      q[1][0] < -0.125 &&
      q[1][1] > 0.125
    ) {
      triples++;
      if (first === -1) {
        first = f;
        core = (p[1][1] - p[1][0] + q[1][1] - q[1][0]) / 4;
      }
    }
    if (
      p.length !== q.length ||
      p.length > 3 ||
      p.some(
        ([l, r], n) =>
          q[n] &&
          (Math.abs(l - q[n][0]) > 0.065 || Math.abs(r - q[n][1]) > 0.065),
      )
    )
      mismatch++;
    layers.push({ A, B, f });
  }

  if (triples < height * 0.3 || mismatch > height * 0.12 || first > 0.55)
    throw new SleeveAlignmentError(
      'Не удалось отделить оба рукава или совместить фотографии. Оставьте галерею.',
    );
  function split(parts, f) {
    if (
      parts.length === 2 &&
      f < 0.8 &&
      parts[0][0] < -0.34 &&
      parts[1][1] > 0.34
    ) {
      const [left, right] = parts;
      if (left[1] - left[0] > 0.46)
        return [[left[0], -core - 0.007], [-core, left[1]], right];
      if (right[1] - right[0] > 0.46)
        return [left, [right[0], core], [core + 0.007, right[1]]];
    }
    if (parts.length !== 1 || f >= first + 0.026) return parts;
    const [l, r] = parts[0],
      lim = core + 0.022 * Math.sin((Math.PI * f) / first);
    if (l >= -lim || r <= lim) return parts;
    const overlap = Math.min(0.025, Math.max(0, first - f) * 0.34);
    return [
      [l, -lim + overlap],
      [-lim, lim],
      [lim - overlap, r],
    ];
  }
  const rows = layers.map(({ A, B, f }) => {
    const p = split(A.parts, f),
      q = split(B.parts, f);
    if (!p.length || !q.length) return [];
    const ps = p.length === q.length ? p : p.length > q.length ? p : q;
    return ps.map(([l, r], j) => {
      const [u, v] = p.length === q.length ? q[j] : [l, r];
      const mid = (l + r + u + v) / 4,
        radius = (r - l + v - u) / 4,
        arm = Math.abs(mid) > 0.21;
      const seam = f < 0.035 ? Math.sqrt(0.2 + (0.8 * f) / 0.035) : 1;
      const thickness = arm
        ? Math.min(radius * 0.92, 0.082)
        : Math.min(0.121, radius * 0.43) * seam;
      const ripple =
        1 + 0.016 * Math.sin(52 * f + mid * 24) + 0.013 * Math.sin(97 * f - 3);
      return {
        mid,
        radius,
        thick: thickness * ripple,
        arm,
        front: [A.y, l, r],
        back: [B.y, -v, -u],
      };
    });
  });
  const imageOffset = Math.floor((size - height) / 2);
  function frame(deg, transparent = false) {
    if (!Number.isFinite(deg)) throw Error('Укажите угол в градусах');
    const rad = (deg * Math.PI) / 180,
      C = Math.cos(rad),
      S = Math.sin(rad);
    const out = new Uint8ClampedArray(size * size * 4);
    if (!transparent) out.fill(255);
    const depth = new Float32Array(size);
    for (let y = 0; y < height; y++) {
      depth.fill(-Infinity);
      for (const row of rows[y]) {
        const { mid, radius: r, thick: t } = row;
        const W = Math.hypot(C * r, S * t),
          A = (C * r) / W,
          B = (S * t) / W;
        const left = Math.max(0, Math.floor(size / 2 + scale * (C * mid - W)));
        const right = Math.min(
          size - 1,
          Math.ceil(size / 2 + scale * (C * mid + W)),
        );
        for (let x = left; x <= right; x++) {
          const s = ((x + 0.5 - size / 2) / scale - C * mid) / W;
          if (Math.abs(s) > 1) continue;
          const root = Math.sqrt(1 - s * s),
            X = A * s - B * root,
            Z = B * s + A * root;
          const z = -(mid + r * X) * S + t * Z * C;
          if (z <= depth[x]) continue;
          const isBack = Z < 0,
            tex = isBack ? b : a;
          const [ty, lo, hi] = isBack ? row.back : row.front;
          const tx = Math.max(
            0,
            Math.min(
              tex.w - 1,
              Math.round(
                tex.mid +
                  tex.W * (lo + (hi - lo) * (0.5 + 0.5 * (isBack ? -X : X))),
              ),
            ),
          );
          let k = 4 * (ty * tex.w + tx);
          if (tex.data[k + 3] < 100) {
            const dir = tx > tex.mid + (tex.W * (lo + hi)) / 2 ? -4 : 4;
            let it = 0;
            while (it++ < Math.ceil(0.012 * tex.W) && tex.data[k + 3] < 100)
              k += dir;
            if (
              k < 4 * ty * tex.w ||
              k >= 4 * (ty + 1) * tex.w ||
              tex.data[k + 3] < 100
            )
              continue;
          }
          depth[x] = z;
          const edge = 0.71 + 0.29 * root;
          const light =
            edge * (1 - 0.092 * s + 0.055 * Math.sin((y / height) * Math.PI));
          const d = 4 * ((imageOffset + y) * size + x);
          for (let c = 0; c < 3; c++) out[d + c] = tex.data[k + c] * light;
          out[d + 3] = 255;
        }
      }
    }
    return out;
  }
  return {
    frame,
    size,
    sections: rows.length,
    paired: triples / height,
    mode: 'illustration',
    approved: false,
  };
}
