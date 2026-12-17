import sharp from 'sharp';
import { expect, it } from 'vitest';
import { missingPaleSubject } from './pale-cutout';
import { checkedMask } from './cutout';

const subject =
  'M15 54L51 28L70 20Q100 36 130 20L148 28L185 54L166 84L145 75V174H55V75L34 84Z';
const graphic = '<ellipse cx="100" cy="93" rx="20" ry="25" fill="#582533"/>';
const image = (body: string) =>
  sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">' +
        body +
        '</svg>',
    ),
  )
    .webp({ lossless: true })
    .toBuffer();

it('marks a mask which removed light fabric around a print but not a full mask', async () => {
  const shape = '<path d="' + subject + '" fill="#e2e2e2"/>';
  const original = await image(
    '<rect width="200" height="200" fill="#fcfcfc"/>' + shape + graphic,
  );
  const clipped = await image(graphic);
  const full = await image(shape + graphic);
  expect(await missingPaleSubject(original, clipped)).toBe(true);
  expect(await missingPaleSubject(original, full)).toBe(false);
  const warnings: string[] = [];
  expect(await checkedMask(clipped, warnings, original)).toEqual(clipped);
  expect(warnings).toContain('mask_review_required');
});

it('does not label a full light garment on a dark background', async () => {
  const shape = '<path d="' + subject + '" fill="#e2e2e2"/>';
  const original = await image(
    '<rect width="200" height="200" fill="#141414"/>' + shape + graphic,
  );
  expect(await missingPaleSubject(original, await image(shape + graphic))).toBe(
    false,
  );
});
