import { expect, test } from 'vitest';
import {
  buildPreviewModel,
  probablyRepeatedView,
  textureOverlap,
} from './preview-model.mjs';

function shape(
  size: number,
  back: boolean,
  otherColor = false,
  matteResidue = false,
) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x / size,
        fy = y / size;
      const i = 4 * (y * size + x);
      const sleeves =
        fy > 0.225 && ((fx > 0.14 && fx < 0.225) || (fx > 0.775 && fx < 0.86));
      const center = fx > 0.31 && fx < 0.69 && fy < 0.865;
      const edge = 0.14 + Math.max(0, 0.225 - fy) * 0.95;
      const upper = fy < 0.56 && fx > edge && fx < 1 - edge;
      if (fy > 0.12 && fy < 0.9 && (sleeves || center || upper)) {
        const alternating =
          ((Math.floor((fy + fx * (back ? -0.28 : 0.25)) * 14) % 2) + 2) % 2;
        data.set(
          otherColor
            ? [44, 99, 197, 255]
            : alternating
              ? [178, 160, 140, 255]
              : [46, 42, 31, 255],
          i,
        );
      } else if (matteResidue && fy > 0.57 && fx > 0.1 && fx < 0.9) {
        data.set([249, 249, 248, 253], i);
      }
    }
  }
  return { data, width: size, height: size };
}

test('grossly mismatched colors fail; identical or rescaled inputs are recognized', () => {
  const front = shape(320, false);
  const back = shape(320, true);
  expect(textureOverlap(front, back)).toBeGreaterThan(0.9);
  expect(textureOverlap(front, shape(320, true, true))).toBeLessThan(0.7);
  expect(probablyRepeatedView(front, shape(480, false))).toBe(true);
  expect(probablyRepeatedView(front, back)).toBe(false);
  expect(() => buildPreviewModel(front, shape(320, true, true))).toThrow(
    /слишком различаются/,
  );
  expect(() => buildPreviewModel(front, front)).toThrow(/одинаковых/);
});

test('fitted-sleeve model recovers a white matte spill without pretending it is a real spin', () => {
  const result = buildPreviewModel(
    shape(320, false),
    shape(320, true, false, true),
    320,
  );
  expect(result.method).toBe('estimated-volume');
  expect(result.approved).toBe(false);
  expect(result.frame(360)).toEqual(result.frame(0));
  expect(result.frame(-15)).toEqual(result.frame(345));
});
