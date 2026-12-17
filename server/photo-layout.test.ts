import { expect, test } from 'vitest';
import sharp from 'sharp';
import { renderCentered } from './photo-layout';

test('centers a raw RGBA crop without flattening transparent and soft edges', async () => {
  const subject = Buffer.from(
    '<svg width="200" height="160"><rect x="110" y="12" width="56" height="68" rx="8" fill="#204b3a"/><rect x="128" y="80" width="20" height="8" fill="#204b3a" opacity=".5"/></svg>',
  );
  const mask = await sharp(subject).webp({ lossless: true }).toBuffer();
  const result = await renderCentered(
    mask,
    { left: 100, top: 0, width: 76, height: 100 },
    800,
  );
  const { data, info } = await sharp(result)
    .extractChannel('alpha')
    .raw()
    .toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([1200, 1200]);
  expect(data[0]).toBe(0);
  expect(data[600 * 1200 + 600]).toBe(255);
  expect(data[865 * 1200 + 600]).toBeGreaterThan(110);
  expect(data[865 * 1200 + 600]).toBeLessThan(145);
});
