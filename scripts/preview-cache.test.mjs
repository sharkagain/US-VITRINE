import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makePreviewCacheKey,
  PreviewFrameCache,
  previewCount,
} from '../src/illustration/preview-cache.mjs';

const identity = {
  brand: 'Stone Island',
  manufacturerCode: '7915605A3 V0029',
  manufacturerVerified: true,
  color: 'Tiger Camo',
  category: 'sweatshirt',
  algorithmVersion: 'v1-transparent-png-then-white',
};
const pair = [new Uint8Array([0, 1, 2]), new Uint8Array([3, 0, 4])];
const digest = (id = identity, ordered = pair, options) =>
  makePreviewCacheKey(id, ordered, options);
const key = (n) => n.toString(16).padStart(64, '0');

// 8x8 still WebP; add a valid unknown per-frame chunk to exercise cache
// distinctness without bundling an image library or network dependencies.
const sample = Buffer.from(
  'UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoIAAgAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=',
  'base64',
);
const result = (tag = 'SEED') => ({
  method: 'estimated-volume',
  frames: Array.from({ length: previewCount }, (_, index) => {
    const buffer = Buffer.concat([sample, Buffer.alloc(10)]);
    buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write(tag, sample.length);
    buffer.writeUInt32LE(2, sample.length + 4);
    buffer.writeUInt16LE(index, sample.length + 8);
    return new Blob([buffer], { type: 'image/webp' });
  }),
});

test('keys scope by trusted identity, ordered content, category and version', async () => {
  const first = await digest();
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, await digest({ ...identity, brand: ' stone  island ' }));
  assert.notEqual(first, await digest({ ...identity, brand: 'CP Company' }));
  assert.notEqual(first, await digest({ ...identity, color: 'blue' }));
  assert.notEqual(
    first,
    await digest({ ...identity, manufacturerCode: '7915612A3 V0029' }),
  );
  assert.notEqual(first, await digest({ ...identity, category: 'jacket' }));
  assert.notEqual(first, await digest({ ...identity, algorithmVersion: 'v2' }));
  assert.notEqual(first, await digest(identity, [pair[1], pair[0]]));
  assert.notEqual(
    first,
    await digest(identity, [pair[0], new Uint8Array([1, 2, 3])]),
  );
});

test('distinct originals invalidate a shared key even if derived PNGs match', async () => {
  const sources = [pair[0], new Uint8Array([5, 6, 7])];
  const a = await digest(identity, pair, { originals: sources });
  const b = await digest(identity, pair, { originals: pair });
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.notEqual(a, b);
  assert.notEqual(a, await digest());
  assert.equal(await digest(identity, pair, { originals: [] }), null);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => digest(identity, pair, { signal: controller.signal }),
    {
      name: 'AbortError',
    },
  );
});

test('unknown, unverified, store code, missing and duplicate pairs have no shared key', async () => {
  assert.equal(
    await digest({ ...identity, manufacturerVerified: false }),
    null,
  );
  assert.equal(
    await digest({ ...identity, manufacturerCode: 'US-000392' }),
    null,
  );
  assert.equal(await digest({ ...identity, color: '' }), null);
  assert.equal(await digest(identity, [pair[0], pair[0]]), null);
  assert.equal(await digest(identity, [new Blob(), pair[0]]), null);
});

test('coalesces by key, freezes results and respects TTL/max entries', async () => {
  let now = 0;
  let calls = 0;
  const produce = () => (++calls, result());
  const cache = new PreviewFrameCache({
    clock: () => now,
    ttlMs: 200,
    maxEntries: 1,
  });
  const [a, b] = await Promise.all([
    cache.getOrCreate(key(1), produce),
    cache.getOrCreate(key(1), produce),
  ]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(cache.get(key(1)), a);
  assert.equal(Object.isFrozen(a.frames), true);
  now = 200;
  assert.equal(cache.get(key(1)), undefined);
  await cache.getOrCreate(key(1), produce);
  await cache.getOrCreate(key(2), produce);
  assert.equal(cache.get(key(1)), undefined);
  assert.equal(calls, 3);
});

test('does not share null keys or entries that cannot fit byte budget', async () => {
  const cache = new PreviewFrameCache({ byteBudget: 1 });
  let calls = 0;
  const produce = () => (++calls, result());
  await cache.getOrCreate(key(1), produce);
  assert.equal(cache.get(key(1)), undefined);
  await cache.getOrCreate(null, produce);
  await cache.getOrCreate(null, produce);
  assert.equal(calls, 3);
});

test('cancellation of one subscriber never aborts another', async () => {
  const cache = new PreviewFrameCache();
  const controller = new AbortController();
  const first = cache.getOrCreate(
    key(1),
    (job) => {
      assert.equal(job.aborted, false);
      return result();
    },
    { signal: controller.signal },
  );
  const peer = cache.getOrCreate(key(1), () =>
    assert.fail('coalescing failed'),
  );
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal((await peer).frames.length, 24);
  assert.ok(cache.get(key(1)));
});

test('last cancellation prevents caching even if producer resolves late', async () => {
  const controller = new AbortController();
  const cache = new PreviewFrameCache({ maxInFlight: 1 });
  const job = Promise.withResolvers();
  let producerSignal;
  const canceled = cache.getOrCreate(
    key(1),
    (signal) => {
      producerSignal = signal;
      return job.promise;
    },
    { signal: controller.signal },
  );
  await Promise.resolve();
  controller.abort();
  await assert.rejects(canceled, { name: 'AbortError' });
  assert.equal(producerSignal.aborted, true);
  await assert.rejects(cache.getOrCreate(null, result), /Too many/);
  job.resolve(result());
  await new Promise(setImmediate);
  assert.equal(cache.get(key(1)), undefined);
  assert.ok(await cache.getOrCreate(key(1), () => result()));
});

test('rejects mislabeled, animated, incomplete and repeated frames, not a spin', async () => {
  const cache = new PreviewFrameCache();
  for (const [bad, rx] of [
    [{ method: 'real-spin', frames: result().frames }, /24 illustrative/],
    [
      { method: 'estimated-volume', frames: result().frames.slice(1) },
      /24 illustrative/,
    ],
    [
      {
        method: 'estimated-volume',
        frames: Array(24).fill(result().frames[0]),
      },
      /Repeated/,
    ],
    [{ method: 'estimated-volume', frames: result('ANIM').frames }, /Invalid/],
    [
      {
        method: 'estimated-volume',
        frames: Array(24).fill(
          new Blob([Buffer.alloc(64)], { type: 'image/webp' }),
        ),
      },
      /Invalid/,
    ],
  ]) {
    await assert.rejects(
      cache.getOrCreate(key(1), () => bad),
      rx,
    );
    assert.equal(cache.get(key(1)), undefined);
  }
});
