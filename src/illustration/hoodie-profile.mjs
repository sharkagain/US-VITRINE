import { buildFittedSweatshirt } from './sleeve-aligned.mjs';

function describeHood(photo) {
  const { width: w, height: h, data } = photo;
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 128 ||
    h < 128 ||
    w * h > 8_000_000 ||
    data.length !== 4 * w * h
  )
    throw Error('Фото худи не подходит.');
  let left = w,
    right = -1,
    top = h,
    bottom = -1;
  const rows = Array.from({ length: h }, (_, y) => {
    let a = w,
      b = -1,
      n = 0;
    for (let x = 0; x < w; x++) {
      if (data[4 * (y * w + x) + 3] < 150) continue;
      a = Math.min(a, x);
      b = x;
      n++;
    }
    if (n >= w * 0.025) {
      left = Math.min(left, a);
      right = Math.max(right, b);
      top = Math.min(top, y);
      bottom = y;
    }
    return { a, b, n };
  });
  const W = right - left + 1,
    H = bottom - top + 1;
  if (
    W < 100 ||
    H < 100 ||
    left < 2 ||
    top < 2 ||
    right >= w - 2 ||
    bottom >= h - 2
  )
    throw Error('Худи должно целиком помещаться в кадр.');
  const row = (f) => rows[top + Math.round(f * (H - 1))],
    at = row(0.1);
  const span = (at.b - at.a + 1) / W;
  const center = ((at.b + at.a) / 2 - left) / W;
  let shoulderAt;
  for (let f = 0.12; f <= 0.32; f += 0.01) {
    const s = row(f);
    if ((s.b - s.a + 1) / W > 0.69) {
      shoulderAt = f;
      break;
    }
  }
  const shoulders = row(0.28);
  if (
    span < 0.22 ||
    span > 0.55 ||
    Math.abs(center - 0.5) > 0.09 ||
    at.n < 0.78 * (at.b - at.a + 1) ||
    (shoulders.b - shoulders.a + 1) / W < 0.7 ||
    shoulderAt === undefined
  )
    throw Error(
      'На обоих фото нужен поднятый капюшон и видимые плечи. Исходные фото сохранены.',
    );
  return { span, center, shoulderAt };
}

export function buildRaisedHoodie(front, back, size = 640) {
  const a = describeHood(front),
    b = describeHood(back);
  if (
    Math.abs(a.span - b.span) > 0.08 ||
    Math.abs(a.center + b.center - 1) > 0.09 ||
    Math.abs(a.shoulderAt - b.shoulderAt) > 0.048
  )
    throw Error('Капюшон или плечи не совпадают на двух фото.');
  const neck = Math.max(0.18, (a.shoulderAt + b.shoulderAt) / 2 + 0.035);
  const model = buildFittedSweatshirt(front, back, size, {
    profile: {
      depth: ({ f, j, rad, t }) =>
        j === 1 && f < neck
          ? Math.max(
              t,
              Math.min(0.11, rad * 0.86) * Math.sin((Math.PI * f) / neck),
            )
          : t,
    },
    // Align hoodie landmarks relative to the hood; never use sweatshirt neck rules.
    alignment: false,
  });
  return { ...model, method: 'raised-hood-volume' };
}
