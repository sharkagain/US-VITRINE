import sharp from 'sharp';
import { expect, test } from 'vitest';
import { photoCleanupLut } from '../shared/photo';
import { editAlpha } from './photo-edits';

test('cleanup is gentler for edges but still attenuates weak spill', () => {
  const clean = photoCleanupLut(1);
  expect([...photoCleanupLut(0)]).toEqual(
    Array.from({ length: 256 }, (_, i) => i),
  );
  expect(clean[0]).toBe(0);
  expect(clean[255]).toBe(255);
  expect(clean[185]).toBeGreaterThan(174);
  expect(clean[63]).toBeLessThan(47);
});

test('apply uses the preview cleanup curve and a restore brush cannot fill source alpha holes', async () => {
  const w = 36;
  const h = 36;
  const rgba = Buffer.alloc(w * h * 4);
  const mask = Buffer.alloc(w * h * 4);
  const intermediate = 185;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      rgba.set(
        [50, 80, 120, x >= 15 && x <= 20 && y >= 15 && y <= 20 ? 0 : 255],
        i,
      );
      mask.set([50, 80, 120, intermediate], i);
    }
  }
  const opts = { raw: { width: w, height: h, channels: 4 as const } };
  const original = await sharp(rgba, opts).png().toBuffer();
  const segmented = await sharp(mask, opts).png().toBuffer();
  const edited = await editAlpha(original, segmented, 1, [
    { mode: 'restore', radius: 0.15, points: [[0.5, 0.5]] },
  ]);
  const alpha = await sharp(edited).extractChannel('alpha').raw().toBuffer();
  expect(alpha[8 * w + 8]).toBe(photoCleanupLut(1)[intermediate]);
  expect(alpha[18 * w + 18]).toBe(0);
  expect(alpha[18 * w + 22]).toBe(255);
  expect(await sharp(original).metadata()).toMatchObject({
    format: 'png',
    hasAlpha: true,
  });
});
