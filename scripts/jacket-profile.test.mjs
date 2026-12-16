import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildJacket } from '../src/illustration/jacket-profile.mjs';
const known = { sameItem: true, kind: 'closed-symmetric-short-nohood' };
const p = (back = false, mode = '') => {
  const width = 300,
    height = 300,
    data = new Uint8ClampedArray(width * height * 4);
  for (let y = 36; y <= 264; y++) {
    const half = y < 55 ? 42 : y < 91 ? 92 : y < 216 ? 102 : 90;
    for (
      let x = 150 - half;
      x <= 150 + half + (mode === 'asymmetric' && y > 95 ? 52 : 0);
      x++
    ) {
      if (mode === 'open' && y > 90 && Math.abs(x - 150) < 17) continue;
      const i = (y * width + x) * 4;
      data[i] = 77 + (back ? 12 : 0);
      data[i + 1] = 81 + (back ? 12 : 0);
      data[i + 2] = 92 + (back ? 12 : 0);
      data[i + 3] = 255;
      if (!back && Math.abs(x - 150) <= 4) {
        data[i] = 255;
        data[i + 1] = 20;
        data[i + 2] = 20;
      }
    }
  }
  return { width, height, data };
};
const hash = (x) => createHash('sha256').update(Buffer.from(x)).digest('hex');
test('24 different cyclic frames; side never paints stripe from front center', () => {
  const m = buildJacket(p(), p(true), 300, known);
  assert.equal(
    new Set(Array.from({ length: 24 }, (_, i) => hash(m.frame(i * 15)))).size,
    24,
  );
  assert.equal(hash(m.frame(360)), hash(m.frame(0)));
  assert.equal(m.approved, false);
  const saturated = (f) => {
    let n = 0;
    for (let i = 0; i < f.length; i += 4) if (f[i] > 235 && f[i + 1] < 35) n++;
    return n;
  };
  assert(saturated(m.frame(0)) > 0);
  assert.equal(saturated(m.frame(90)), 0);
  assert.equal(saturated(m.frame(180)), 0);
  assert.equal(saturated(m.frame(270)), 0);
});
test('refuses open, asymmetric, duplicate, hood/type not attested', () => {
  assert.throws(
    () => buildJacket(p(false, 'open'), p(true), 300, known),
    /разрыв/,
  );
  assert.throws(
    () => buildJacket(p(false, 'asymmetric'), p(true), 300, known),
    /асимметр|Асимметр|Силуэты|короткая/,
  );
  assert.throws(() => buildJacket(p(), p(), 300, known), /одинаковых/);
  assert.throws(
    () => buildJacket(p(), p(true), 300, { kind: 'hood' }),
    /Подтвердите/,
  );
});
