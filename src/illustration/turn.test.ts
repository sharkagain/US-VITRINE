import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { buildSweatshirt } from './turn.mjs';

function swatch(back: boolean, tight = false) {
  const width = 300;
  const height = 300;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 33; y < 267; y++)
    for (let x = 33; x < 267; x++) {
      if (!tight && y > 91 && ((x > 69 && x < 98) || (x > 202 && x < 231)))
        continue;
      const i = 4 * (y * width + x);
      data[i] = (back ? 159 : 38) + (x % 60);
      data[i + 1] = 67 + (y % 60);
      data[i + 2] = back ? 49 : 148;
      data[i + 3] = 255;
    }
  return { data, width, height };
}
const digest = (data: Uint8ClampedArray) =>
  createHash('sha256').update(Buffer.from(data)).digest('hex');

test('illustration has 24 different periodic frames and cannot be pre-approved', () => {
  const model = buildSweatshirt(swatch(false), swatch(true), 320);
  expect(model.approved).toBe(false);
  expect(model.mode).toBe('illustration');
  expect(digest(model.frame(360))).toBe(digest(model.frame(0)));
  expect(digest(model.frame(-15))).toBe(digest(model.frame(345)));
  expect(
    new Set(Array.from({ length: 24 }, (_, i) => digest(model.frame(i * 15))))
      .size,
  ).toBe(24);
});

test('rejects duplicate inputs and a pair without separated sleeves', () => {
  const front = swatch(false);
  expect(() => buildSweatshirt(front, front)).toThrow(/одинаковых/);
  expect(() =>
    buildSweatshirt(swatch(false, true), swatch(true, true)),
  ).toThrow(/отделить оба рукава/);
});
