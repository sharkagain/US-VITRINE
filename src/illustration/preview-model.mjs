import { buildSweatshirt, SleeveAlignmentError } from './turn.mjs';
import { buildFittedSweatshirt } from './sleeve-aligned.mjs';

// This can reject grossly mismatched pairs, but cannot prove they are the same item.
function histogram(photo) {
  const bins = new Float64Array(512);
  let count = 0;
  const data = photo.data;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2],
      a = data[i + 3];
    if (
      a < 150 ||
      (Math.min(r, g, b) >= 242 && Math.max(r, g, b) - Math.min(r, g, b) <= 16)
    )
      continue;
    bins[(r >> 5) * 64 + (g >> 5) * 8 + (b >> 5)]++;
    count++;
  }
  return count ? bins.map((n) => n / count) : bins;
}
export function textureOverlap(a, b) {
  const h = histogram(a);
  const k = histogram(b);
  return h.reduce((sum, p, i) => sum + Math.sqrt(p * k[i]), 0);
}

// A small central luminance fingerprint also catches near-identical resizes.
function appearance(photo) {
  const values = [];
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 16; x++) {
      let sum = 0;
      for (let by = 0; by < 4; by++) {
        for (let bx = 0; bx < 4; bx++) {
          const px = Math.floor(
            photo.width * (0.26 + 0.48 * ((x + (bx + 0.5) / 4) / 16)),
          );
          const py = Math.floor(
            photo.height * (0.14 + 0.7 * ((y + (by + 0.5) / 4) / 20)),
          );
          const idx = 4 * (py * photo.width + px);
          const [r, g, b, alpha] = photo.data.subarray(idx, idx + 4);
          sum += (((r + 2 * g + b) / 4) * alpha) / 255 + (255 - alpha);
        }
      }
      values.push(sum / 16);
    }
  }
  return values;
}

export function probablyRepeatedView(front, back) {
  const a = appearance(front),
    b = appearance(back);
  let direct = 0,
    mirror = 0;
  for (let i = 0; i < a.length; i++) {
    direct += Math.abs(a[i] - b[i]);
    mirror += Math.abs(a[i] - b[Math.floor(i / 16) * 16 + 15 - (i % 16)]);
  }
  return Math.min(direct, mirror) / a.length < 4;
}

export function buildPreviewModel(front, back, size = 640) {
  if (textureOverlap(front, back) < 0.7)
    throw Error(
      'Исходные фото слишком различаются, чтобы надёжно совместить их. Оставьте настоящие ракурсы.',
    );
  try {
    return {
      ...buildSweatshirt(front, back, size),
      method: 'separated-sleeves',
    };
  } catch (error) {
    if (!(error instanceof SleeveAlignmentError)) throw error;
    if (probablyRepeatedView(front, back))
      throw Error(
        'Фото слишком похожи на один ракурс. Оставьте настоящие фото.',
      );
    return {
      ...buildFittedSweatshirt(front, back, size),
      method: 'estimated-volume',
    };
  }
}
