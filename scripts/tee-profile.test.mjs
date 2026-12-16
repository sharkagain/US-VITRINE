import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  buildTShirt,
  TShirtProfileError,
} from '../src/illustration/tee-profile.mjs';

import { sampleTee } from '../src/illustration/fixtures/tee.mjs';

const hash = (channel) => createHash('sha256').update(channel).digest('hex');
test('T-shirt orbit: 24 unique transparent frames; different front and back; exact wrap', () => {
  const model = buildTShirt(sampleTee(), sampleTee({ back: true }), 360);
  assert.equal(model.method, 'tshirt-estimated-volume');
  assert.ok(model.landmarks.front.neckline > model.landmarks.back.neckline);
  assert.ok(model.landmarks.front.underarm < 0.48);
  const hashes = new Set(),
    widths = [];
  for (let i = 0; i < 24; i++) {
    const frame = model.frame(i * 15);
    hashes.add(hash(frame));
    assert.equal(frame.length, 360 * 360 * 4);
    assert.equal(frame[3], 0, 'transparent beyond cutout');
    let area = 0,
      minX = 360,
      maxX = -1;
    for (let j = 3; j < frame.length; j += 4)
      if (frame[j] > 144) {
        area++;
        const x = ((j - 3) / 4) % 360;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
    assert.ok(
      area > 900 && area < 72000,
      'view retains garment and significant transparency',
    );
    widths.push(maxX - minX + 1);
  }
  assert.equal(hashes.size, 24);
  assert.equal(hash(model.frame(360)), hash(model.frame(0)));
  assert.equal(hash(model.frame(-15)), hash(model.frame(345)));
  assert.ok(
    Math.max(...widths.map((w, i) => Math.abs(w - widths[(i + 1) % 24]))) < 100,
    'neighboring views do not jump wildly',
  );
});
test('Safe fallbacks: frame cutoff, opaque background, long sleeves and duplicate or wrong item', () => {
  const a = sampleTee(),
    b = sampleTee({ back: true });
  for (const [front, back, expected] of [
    [sampleTee({ cutoff: true }), b, /обрезан/],
    [a, sampleTee({ opaque: true }), /обрезан/],
    [sampleTee({ long: true }), b, /коротк|разрывов маски/],
    [a, a, /одинаковых/],
    [a, sampleTee({ back: true, wrongColor: true }), /различаются/],
  ])
    assert.throws(
      () => buildTShirt(front, back),
      (error) =>
        error instanceof TShirtProfileError && expected.test(error.message),
    );
  assert.throws(
    () => buildTShirt(a, { ...b, data: b.data.subarray(8) }),
    TShirtProfileError,
  );
});
