/**
 * Approximate T-shirt turn from two transparent, ordered flat lays.
 * Not a classifier, photo capture or garment measurement. No external I/O.
 */
export class TShirtProfileError extends Error {
  constructor(message) {
    super(message + ' Оставьте настоящие ракурсы.');
    this.name = 'TShirtProfileError';
  }
}

const reject = (message) => {
  throw new TShirtProfileError(message);
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const median = (values) => {
  const x = [...values].sort((a, b) => a - b);
  return x[Math.floor(x.length / 2)];
};
const round = Math.round;
const nRows = 241;

function shape({ width: w, height: h, data } = {}) {
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 128 ||
    h < 128 ||
    w * h > 8e6 ||
    !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
    data.length !== w * h * 4
  )
    reject('Нужны два прозрачных изображения RGBA от 128 px.');
  const rows = new Array(h);
  let minX = w,
    maxX = -1,
    minY = h,
    maxY = -1,
    area = 0;
  for (let y = 0; y < h; y++) {
    let a = w,
      b = -1,
      count = 0;
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 145) continue;
      a = Math.min(a, x);
      b = Math.max(b, x);
      count++;
    }
    rows[y] = { a, b, count };
    if (!count) continue;
    minX = Math.min(minX, a);
    maxX = Math.max(maxX, b);
    minY = Math.min(minY, y);
    maxY = y;
    area += count;
  }
  const W = maxX - minX + 1,
    H = maxY - minY + 1;
  if (W < 92 || H < 104 || minX < 3 || minY < 3 || maxX > w - 4 || maxY > h - 4)
    reject('Силуэт пустой либо обрезан краями кадра.');
  if (
    W / H < 0.85 ||
    W / H > 1.65 ||
    area / (W * H) < 0.39 ||
    area / (W * H) > 0.9
  )
    reject('Силуэт не похож на расправленную футболку.');
  const at = (u) => rows[minY + round((H - 1) * u)];
  const low = Array.from({ length: 25 }, (_, i) => at(0.55 + i * 0.013));
  if (low.some((r) => !r.count || r.count / (r.b - r.a + 1) < 0.96))
    reject(
      'Низ футболки должен быть виден целиком, без крупных разрывов маски.',
    );
  const bodyW = median(low.map((r) => r.b - r.a + 1));
  const mid = median(low.map((r) => (r.a + r.b) / 2));
  if (
    bodyW / W < 0.51 ||
    bodyW / W > 0.79 ||
    low.some((r) => Math.abs(r.b - r.a + 1 - bodyW) > 0.14 * bodyW)
  )
    reject('Не подтверждены корпус и короткие рукава футболки.');
  const leftReach = mid - bodyW / 2 - minX,
    rightReach = maxX - (mid + bodyW / 2);
  if (
    Math.min(leftReach, rightReach) / W < 0.09 ||
    Math.min(leftReach, rightReach) / Math.max(leftReach, rightReach) < 0.63
  )
    reject('Оба коротких рукава должны быть видны.');
  const extendsSleeves = ({ a, b }) =>
    a < mid - bodyW * 0.53 && b > mid + bodyW * 0.53;
  const extended = [];
  for (let y = minY; y <= maxY; y++)
    if (extendsSleeves(rows[y])) extended.push(y);
  const underarm = (extended.at(-1) - minY) / (H - 1);
  if (
    !Number.isFinite(underarm) ||
    underarm < 0.18 ||
    underarm > 0.48 ||
    extended.length / H < 0.12
  )
    reject('Не найдена типичная линия под коротким рукавом.');
  function firstTop(x) {
    for (let y = minY; y < minY + H * 0.28; y++)
      if (data[(y * w + round(x)) * 4 + 3] >= 145) return (y - minY) / (H - 1);
    return 1;
  }
  const neckline = median(
    [-0.02, 0, 0.02].map((t) => firstTop(mid + bodyW * t)),
  );
  const shoulderLeft = median(
    [-0.42, -0.34, -0.26].map((t) => firstTop(mid + bodyW * t)),
  );
  const shoulderRight = median(
    [0.26, 0.34, 0.42].map((t) => firstTop(mid + bodyW * t)),
  );
  const shoulder = (shoulderLeft + shoulderRight) / 2;
  if (
    neckline - shoulder < 0.018 ||
    neckline > 0.21 ||
    shoulder > 0.13 ||
    Math.abs(shoulderLeft - shoulderRight) > 0.065 ||
    neckline > underarm - 0.055
  )
    reject(
      'Не видны два плеча и вырез горловины, либо они заметно перекошены.',
    );
  return {
    w,
    h,
    data,
    W,
    H,
    mid,
    minY,
    bodyW,
    area,
    at,
    shoulder,
    neckline,
    underarm,
  };
}

function texture(a) {
  const hist = new Float64Array(64);
  let count = 0;
  for (let k = 0; k < a.data.length; k += 16) {
    if (a.data[k + 3] < 145) continue;
    const i =
      (a.data[k] >> 6) * 16 + (a.data[k + 1] >> 6) * 4 + (a.data[k + 2] >> 6);
    hist[i]++;
    count++;
  }
  return hist.map((v) => v / count);
}

function sample(s, x, y) {
  return 4 * (clamp(round(y), 0, s.h - 1) * s.w + clamp(round(x), 0, s.w - 1));
}

function repeated(a, b) {
  let sum = 0,
    mir = 0,
    count = 0;
  for (let y = 0; y < 50; y++)
    for (let x = 0; x < 48; x++) {
      const t = (x + 0.5) / 48,
        z = (y + 0.5) / 50;
      const ar = a.at(z),
        br = b.at(z);
      if (!ar.count || !br.count) continue;
      const j = sample(a, ar.a + (ar.b - ar.a) * t, a.minY + z * (a.H - 1));
      const k = sample(b, br.a + (br.b - br.a) * t, b.minY + z * (b.H - 1));
      const m = sample(
        b,
        br.a + (br.b - br.a) * (1 - t),
        b.minY + z * (b.H - 1),
      );
      for (let c = 0; c < 4; c++) {
        sum += Math.abs(a.data[j + c] - b.data[k + c]);
        mir += Math.abs(a.data[j + c] - b.data[m + c]);
      }
      count++;
    }
  return Math.min(sum, mir) / (4 * count) < 2;
}

export function buildTShirt(front, back, size = 640) {
  if (!Number.isInteger(size) || size < 200 || size > 1280)
    reject('Недопустимый размер кадра.');
  const a = shape(front),
    b = shape(back);
  if (repeated(a, b)) reject('Похоже, выбраны два одинаковых ракурса.');
  const ha = texture(a),
    hb = texture(b);
  if (
    Math.abs(a.underarm - b.underarm) > 0.1 ||
    Math.abs(a.shoulder - b.shoulder) > 0.065 ||
    Math.abs(a.bodyW / a.W - b.bodyW / b.W) > 0.11 ||
    Math.abs(Math.log(a.W / a.H / (b.W / b.H))) > 0.2 ||
    ha.reduce((sum, p, i) => sum + Math.sqrt(p * hb[i]), 0) < 0.75
  )
    reject('Перед и спинка слишком различаются, чтобы надёжно совместить.');
  const mean = (u, v) => (u + v) / 2;
  const alignShoulders = Math.min(a.shoulder, b.shoulder) > 0.003;
  const canonical = [
    0,
    ...(alignShoulders ? [mean(a.shoulder, b.shoulder)] : []),
    mean(a.neckline, b.neckline),
    mean(a.underarm, b.underarm),
    1,
  ];
  function mapY(s, t) {
    const source = [
      0,
      ...(alignShoulders ? [s.shoulder] : []),
      s.neckline,
      s.underarm,
      1,
    ];
    let i = 0;
    while (i < canonical.length - 2 && t > canonical[i + 1]) i++;
    const u = (t - canonical[i]) / (canonical[i + 1] - canonical[i]);
    return source[i] + u * (source[i + 1] - source[i]);
  }
  // Normalize both views about the body centre, not the extrema of sleeve tips.
  const relAspect = mean(a.W / a.H, b.W / b.H);
  const outH = round((size * 0.87) / Math.max(1, relAspect));
  const outW = outH * relAspect;
  const torso = mean(a.bodyW / a.W, b.bodyW / b.W);
  function rasterRow(t) {
    const af = mapY(a, t),
      bf = mapY(b, t),
      ar = a.at(af),
      br = b.at(bf);
    if (!ar.count || !br.count)
      reject('Маска содержит пропавший горизонтальный участок.');
    return {
      af,
      bf,
      ar,
      br,
      left: mean((ar.a - a.mid) / a.W, (b.mid - br.b) / b.W),
      right: mean((ar.b - a.mid) / a.W, (b.mid - br.a) / b.W),
    };
  }
  const rough = Array.from({ length: nRows }, (_, i) =>
    rasterRow(i / (nRows - 1)),
  );
  function smooth(i, side) {
    const values = [-2, -1, 0, 1, 2].map(
      (d) => rough[clamp(i + d, 0, nRows - 1)][side],
    );
    return 0.25 * values[1] + 0.5 * median(values) + 0.25 * values[3];
  }
  const rows = rough.map((row, i) => ({
    ...row,
    left: smooth(i, 'left'),
    right: smooth(i, 'right'),
  }));
  rows.forEach(({ left, right }, i) => {
    if (i > nRows * 0.06 && right - left < 0.16)
      reject('В вырезе маски недостаточно надёжных данных.');
  });

  function frame(degrees) {
    if (!Number.isFinite(degrees)) reject('Недопустимый угол.');
    const θ = ((((degrees % 360) + 360) % 360) * Math.PI) / 180,
      c = Math.cos(θ),
      s = Math.sin(θ);
    const pixels = new Uint8ClampedArray(size * size * 4),
      startY = Math.floor((size - outH) / 2);
    for (let i = 0; i < outH; i++) {
      const row = rows[round((i / (outH - 1)) * (nRows - 1))];
      const { left, right, af, bf, ar, br } = row;
      const rx = ((right - left) * outW) / 2,
        z = torso * outW * 0.115;
      const plane = size / 2 + (((left + right) * outW) / 2) * c;
      const xcoef = rx * c,
        zcoef = z * s,
        width = Math.hypot(xcoef, zcoef);
      const phase = Math.atan2(zcoef, xcoef);
      for (
        let x = Math.max(0, Math.ceil(plane - width));
        x < Math.min(size, plane + width);
        x++
      ) {
        const u = (x + 0.5 - plane) / width;
        if (Math.abs(u) > 1) continue;
        const t = phase + Math.acos(u),
          useFront = Math.sin(t) >= 0;
        const xratio = (1 + Math.cos(t)) / 2;
        const model = useFront ? a : b;
        const src = useFront
          ? sample(a, ar.a + xratio * (ar.b - ar.a), a.minY + af * (a.H - 1))
          : sample(b, br.b - xratio * (br.b - br.a), b.minY + bf * (b.H - 1));
        const alpha = model.data[src + 3];
        if (alpha < 1) continue;
        const at = ((startY + i) * size + x) * 4;
        const light = 1 - 0.12 * Math.abs(s) * (1 - Math.abs(Math.sin(t)));
        for (let k = 0; k < 3; k++)
          pixels[at + k] = round(model.data[src + k] * light);
        pixels[at + 3] = alpha;
      }
    }
    return pixels;
  }
  return {
    frame,
    method: 'tshirt-estimated-volume',
    landmarks: {
      front: {
        shoulder: a.shoulder,
        neckline: a.neckline,
        underarm: a.underarm,
        hem: 1,
      },
      back: {
        shoulder: b.shoulder,
        neckline: b.neckline,
        underarm: b.underarm,
        hem: 1,
      },
    },
  };
}
