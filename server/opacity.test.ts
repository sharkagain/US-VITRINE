import { expect, test } from 'vitest';
import sharp from 'sharp';
import { checkedMask } from './cutout';
import { broadTranslucency } from './opacity';

function sample(level: number, broad: boolean) {
  const size = 320,
    data = Buffer.alloc(size * size * 4);
  for (let y = 45; y < 265; y++)
    for (let x = 45; x < 265; x++) {
      const edge = x < 50 || x >= 260 || y < 50 || y >= 260;
      const alpha = edge
        ? 120
        : broad && x < 165 && y >= 60 && y < 250
          ? 110
          : 255;
      data.set([level, level, level, alpha], 4 * (y * size + x));
    }
  return data;
}

test('flags broad translucent panels but never hides white or dark items because of colour', async () => {
  for (const level of [0, 30, 182, 242, 255]) {
    expect(broadTranslucency(sample(level, false), 320, 320)).toBe(false);
    const bytes = await sharp(sample(level, true), {
      raw: { width: 320, height: 320, channels: 4 },
    })
      .webp({ lossless: true })
      .toBuffer();
    const warnings: string[] = [];
    expect(await checkedMask(bytes, warnings, true)).toBe(bytes);
    expect(warnings).toContain('mask_review_required');
  }
});

test('thin soft strokes and antialiasing are not evidence of panel loss', () => {
  const data = sample(230, false);
  for (let y = 55; y < 250; y++)
    for (let x = 55; x < 250; x++)
      if (x % 7 < 5) data[4 * (y * 320 + x) + 3] = 125;
  expect(broadTranslucency(data, 320, 320)).toBe(false);
});

test('editor rechecks bad cached centered mask, other callers retain their existing policy', async () => {
  const bytes = await sharp(sample(170, true), {
    raw: { width: 320, height: 320, channels: 4 },
  })
    .resize(1200)
    .webp({ lossless: true })
    .toBuffer();
  const { inspectCutout } = await import('./cutout');
  expect(await inspectCutout(bytes, true)).toMatchObject({
    changed: false,
    review: true,
  });
  expect(await inspectCutout(bytes)).toMatchObject({
    changed: false,
    review: false,
  });
});
