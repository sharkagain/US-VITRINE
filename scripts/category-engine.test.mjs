import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildCategoryModel } from '../src/illustration/category-engine.mjs';
import { syntheticHoodie } from '../src/illustration/fixtures/hoodie.mjs';
import { sampleTee } from '../src/illustration/fixtures/tee.mjs';

const fingerprint = (frame) => createHash('sha256').update(frame).digest('hex');

test('observed raised hoodie: distinct cyclic transparent views, rejected folded and shifted hood', () => {
  const front = syntheticHoodie(),
    back = syntheticHoodie(true);
  const model = buildCategoryModel('hoodie', front, back, 320);
  assert.equal(model.method, 'raised-hood-volume');
  const actual = Array.from({ length: 24 }, (_, i) =>
    model.frame(15 * i, true),
  );
  assert.equal(new Set(actual.map(fingerprint)).size, 24);
  assert.equal(actual[0][3], 0);
  assert.equal(fingerprint(actual[0]), fingerprint(model.frame(360, true)));
  assert.throws(() =>
    buildCategoryModel('hoodie', front, syntheticHoodie(true, 'folded'), 320),
  );
  assert.throws(() =>
    buildCategoryModel(
      'hoodie',
      front,
      syntheticHoodie(true, 'asymmetric'),
      320,
    ),
  );
});

test('dispatcher does not borrow another profile: tee cannot be shoe or hidden-hood', () => {
  const a = sampleTee(),
    b = sampleTee({ back: true });
  assert.equal(
    buildCategoryModel('tshirt', a, b, 320).method,
    'tshirt-estimated-volume',
  );
  assert.throws(() => buildCategoryModel('shoe', a, b, 320), /настоящая серия/);
  assert.throws(() => buildCategoryModel('hoodie', a, b, 320));
  assert.throws(() => buildCategoryModel('jacket', a, b, 320), /Подтвердите/);
});
