// Private illustration only. Never supplies real spin360 or persistent product data.
// Two 4-channel views, front then unmirrored back, previously confirmed by seller.
const lim = (x, a, b) => Math.max(a, Math.min(x, b));
const ease = (t) => ((t = lim(t, 0, 1)), t * t * (3 - 2 * t));
const err = () => {
  throw Error(
    'Недостаточно данных о силуэтах рукавов и корпуса. Оставьте исходные фото.',
  );
};
function fit({ width: w, height: h, data }) {
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 128 ||
    h < 128 ||
    w * h > 8000000 ||
    data.length !== 4 * w * h
  )
    err();
  const N = w * h,
    bg = new Uint8Array(N),
    queue = new Uint32Array(N);
  let head = 0,
    n = 0,
    residual = 0;
  function flood(j) {
    if (bg[j]) return;
    const i = 4 * j,
      r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    if (data[i + 3] >= 150) {
      const m = Math.min(r, g, b);
      if (m < 238 || Math.max(r, g, b) - m > 18) return;
      residual++;
    }
    bg[j] = 1;
    queue[n++] = j;
  }
  for (let x = 0; x < w; x++) {
    flood(x);
    flood((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    flood(y * w);
    flood(y * w + w - 1);
  }
  while (head < n) {
    const j = queue[head++];
    if (j % w > 0) flood(j - 1);
    if (j % w < w - 1) flood(j + 1);
    if (j >= w) flood(j - w);
    if (j < N - w) flood(j + w);
  }
  const spans = [],
    hist = new Float64Array(32);
  let lo = h,
    hi = -1,
    X0 = w,
    X1 = -1,
    area = 0;
  for (let y = 0; y < h; y++) {
    const row = [];
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const j = y * w + x;
      if (x < w && !bg[j] && data[j * 4 + 3] >= 150) {
        if (start === -1) start = x;
        hist[
          Math.min(
            31,
            (data[4 * j] + 2 * data[4 * j + 1] + data[4 * j + 2]) >> 5,
          )
        ]++;
        area++;
      } else if (start !== -1) {
        if (x - start >= w * 0.006) {
          if (row.length && start - row.at(-1)[1] < w * 0.003)
            row.at(-1)[1] = x;
          else row.push([start, x]);
        }
        start = -1;
      }
    }
    spans.push(row);
    if (row.length && row.at(-1)[1] - row[0][0] > w * 0.065) {
      lo = Math.min(lo, y);
      hi = y;
      X0 = Math.min(X0, row[0][0]);
      X1 = Math.max(X1, row.at(-1)[1]);
    }
  }
  const W = X1 - X0,
    H = hi - lo + 1,
    mid = (X0 + X1) * 0.5;
  if (
    W < 100 ||
    H < 100 ||
    W / H < 0.72 ||
    W / H > 1.38 ||
    area < 0.36 * W * H ||
    area > 0.89 * W * H ||
    residual > N * 0.21
  )
    err();
  const norm = (x) => (x - mid) / W;
  const raw = spans
    .slice(lo, hi + 1)
    .map((row) => row.map(([l, r]) => [norm(l), norm(r)]));
  const split = [];
  for (let y = 0; y < H; y++) {
    const p = raw[y],
      f = y / (H - 1);
    if (
      p.length === 3 &&
      f > 0.38 &&
      f < 0.944 &&
      p[1][0] < -0.18 &&
      p[1][1] > 0.18 &&
      p[1][0] > -0.39 &&
      p[1][1] < 0.39 &&
      p[0][1] - p[0][0] > 0.065 &&
      p[2][1] - p[2][0] > 0.065
    )
      split.push(y);
  }
  if (split.length < 0.136 * H || split[0] > H * 0.745) err();
  const anchor = split.slice(0, Math.round(H * 0.032));
  const arm =
    anchor.map((y) => raw[y][1]).reduce((s, [l, r]) => s + (r - l) / 2, 0) /
    anchor.length;
  const left =
    anchor.map((y) => raw[y][1][0]).reduce((x, y) => x + y, 0) / anchor.length;
  const right = left + 2 * arm;
  const splitAt = split[0] / (H - 1);
  if (arm < 0.21 || arm > 0.355) err();
  let hem = H - 1;
  while (hem > 0 && !raw[hem].some(([l, r]) => l < -0.085 && r > 0.085)) hem--;
  if (hem < H * 0.86 || hem >= H - 1) err();
  function profile(f) {
    const y = lim(
      Math.round(
        f < 0.97 ? (f * hem) / 0.97 : hem + ((f - 0.97) * (H - 1 - hem)) / 0.03,
      ),
      0,
      H - 1,
    );
    const p = raw[y];
    if (!p?.length) return null;
    const l = p[0][0],
      r = p.at(-1)[1];
    if (f < 0.095) return { y: lo + y, parts: [null, [l, r], null] };
    if (f > 0.97) {
      if (p.length < 2) return null;
      return { y: lo + y, parts: [p[0], null, p.at(-1)] };
    }
    const a = lim(f / splitAt, 0, 1);
    const dl = left - 0.014 * (1 - a) + 0.022 * Math.sin(Math.PI * a);
    const dr = right + 0.014 * (1 - a) - 0.022 * Math.sin(Math.PI * a);
    let L = dl,
      R = dr,
      sl = dl,
      sr = dr;
    for (let k = 1; k < p.length; k++) {
      const u = p[k - 1][1],
        v = p[k][0];
      if (f > 0.44 && u < -0.14 && v < -0.12 && Math.abs(v - dl) < 0.062) {
        sl = u;
        L = v;
      }
      if (f > 0.44 && u > 0.12 && v > 0.14 && Math.abs(u - dr) < 0.062) {
        sr = v;
        R = u;
      }
    }
    if (f > 0.949 && p.length === 3 && p[1][0] < -0.085 && p[1][1] > 0.085) {
      L = p[1][0];
      R = p[1][1];
      sl = p[0][1];
      sr = p[2][0];
    }
    return {
      y: lo + y,
      parts: [
        sl - l > 0.002 ? [l, sl] : null,
        [Math.max(l, L), Math.min(r, R)],
        r - sr > 0.002 ? [sr, r] : null,
      ],
    };
  }
  return {
    data,
    w,
    W,
    H,
    mid,
    area,
    hist: hist.map((x) => x / area),
    profile,
    residual,
    coverage: split.length / H,
    splitAt,
  };
}
export function buildFittedSweatshirt(front, back, size = 640) {
  if (!Number.isInteger(size) || size < 200 || size > 1280) err();
  if (
    front.data.length === back.data.length &&
    front.data.every((x, i) => x === back.data[i])
  )
    err();
  const A = fit(front),
    B = fit(back);
  if (
    Math.abs(Math.log(A.H / A.W / (B.H / B.W))) > 0.1 ||
    Math.abs(A.splitAt - B.splitAt) > 0.105 ||
    A.hist.reduce((s, v, i) => s + Math.abs(v - B.hist[i]), 0) > 0.64
  )
    err();
  const ratio = 0.5 * (A.H / A.W + B.H / B.W),
    scale = (0.86 * size) / Math.max(1, ratio),
    height = Math.round(scale * ratio);
  const rows = [];
  let mismatch = 0;
  for (let y = 0; y < height; y++) {
    const f = y / (height - 1),
      a = A.profile(f),
      b = B.profile(f);
    if (!a || !b) {
      rows.push([]);
      mismatch++;
      continue;
    }
    const row = [];
    for (let j = 0; j < 3; j++) {
      const p = a.parts[j],
        q = b.parts[2 - j];
      if (!p || !q) {
        if (p || q) mismatch++;
        continue;
      }
      const [l, r] = p,
        [l2, r2] = [-q[1], -q[0]];
      if (Math.abs(l - l2) > 0.077 || Math.abs(r - r2) > 0.077) mismatch++;
      const x = (l + l2 + r + r2) / 4,
        rad = (r + r2 - l - l2) / 4;
      if (rad < 0.00075) continue;
      let t =
        j === 1
          ? Math.min(0.115, rad * 0.48) *
            (0.3 + 0.7 * ease(f / 0.095)) *
            (1 - 0.12 * ease((f - 0.91) / 0.06))
          : Math.min(rad * 0.97, 0.087);
      row.push({
        x,
        rad,
        t,
        front: [a.y, l, r],
        back: [b.y, q[0], q[1]],
        arm: j !== 1,
      });
    }
    rows.push(row);
  }
  if (mismatch > height * 0.125) err();
  const off = Math.floor((size - height) / 2);
  function frame(deg, transparent = false) {
    if (!Number.isFinite(deg)) err();
    const rad = ((((deg % 360) + 360) % 360) * Math.PI) / 180,
      C = Math.cos(rad),
      S = Math.sin(rad);
    const out = new Uint8ClampedArray(size * size * 4),
      depth = new Float32Array(size);
    if (!transparent) out.fill(255);
    for (let y = 0; y < height; y++) {
      depth.fill(-Infinity);
      for (const q of rows[y]) {
        const { x: mid, rad: r, t } = q;
        const W = Math.hypot(C * r, S * t),
          U = (C * r) / W,
          V = (S * t) / W;
        const left = Math.max(0, Math.floor(size / 2 + scale * (C * mid - W))),
          right = Math.min(
            size - 1,
            Math.ceil(size / 2 + scale * (C * mid + W)),
          );
        for (let x = left; x <= right; x++) {
          const s = ((x + 0.5 - size / 2) / scale - C * mid) / W;
          if (Math.abs(s) > 1) continue;
          const root = Math.sqrt(1 - s * s),
            X = U * s - V * root,
            Z = V * s + U * root;
          const z = -(mid + r * X) * S + t * Z * C;
          if (z <= depth[x]) continue;
          const a = q.front,
            b = q.back;
          // Reduce grazing-angle edge stretch and avoid the last matte pixel.
          const uv = X * (1 - 0.18 * (1 - X * X) * Math.abs(S));
          const xa = lim(
            Math.round(
              A.mid + A.W * (a[1] + (a[2] - a[1]) * (0.5 + 0.5 * uv)) - 0.5,
            ),
            0,
            A.w - 1,
          );
          const xb = lim(
            Math.round(
              B.mid + B.W * (b[1] + (b[2] - b[1]) * (0.5 - 0.5 * uv)) - 0.5,
            ),
            0,
            B.w - 1,
          );
          let ka = 4 * (a[0] * A.w + xa),
            kb = 4 * (b[0] * B.w + xb);
          if (Math.abs(uv) > 0.93) {
            const da = uv > 0 ? -4 : 4,
              db = -da;
            const na = Math.min(5, Math.round((a[2] - a[1]) * A.W * 0.045));
            const nb = Math.min(5, Math.round((b[2] - b[1]) * B.W * 0.045));
            for (
              let k = 0;
              k < na &&
              (A.data[ka + 3] < 230 ||
                Math.min(A.data[ka], A.data[ka + 1], A.data[ka + 2]) > 232);
              k++
            )
              ka += da;
            for (
              let k = 0;
              k < nb &&
              (B.data[kb + 3] < 230 ||
                Math.min(B.data[kb], B.data[kb + 1], B.data[kb + 2]) > 232);
              k++
            )
              kb += db;
          }
          const mix = ease(0.5 + Z * 2.7);
          const shade =
            (0.73 + 0.27 * root) *
            (0.99 - 0.046 * s + 0.035 * Math.sin((Math.PI * y) / height));
          const d = 4 * ((off + y) * size + x);
          for (let c = 0; c < 3; c++)
            out[d + c] =
              (A.data[ka + c] * mix + B.data[kb + c] * (1 - mix)) * shade;
          out[d + 3] = 255;
          depth[x] = z;
        }
      }
    }
    return out;
  }
  return {
    frame,
    mode: 'illustration',
    approved: false,
    method: 'fitted-sleeves-v1',
    size,
    split: [A.splitAt, B.splitAt],
    observed: [A.coverage, B.coverage],
    mismatch: mismatch / height,
    residual: [A.residual, B.residual],
  };
}
