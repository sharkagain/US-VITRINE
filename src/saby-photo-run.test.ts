import { expect, test, vi } from 'vitest';
import {
  continueSabyPhotoRun,
  type SabyPhotoRun,
  type SabyRunEntry,
  type RetryPhotoStep,
} from './saby-photo-run';

const original = [
  '/uploads/001.webp',
  '/uploads/101.webp',
  '/uploads/201.webp',
];
const centered = ['/uploads/abc-a5.webp', original[1], '/uploads/def-a5.webp'];

const makeRun = (count: number): SabyPhotoRun => ({
  id: 'run',
  createdAt: '2027-01-01',
  status: 'running',
  entries: Array.from({ length: count }, (_, i) => ({
    id: 'id' + i,
    name: 'Пальто',
    sku: 'US-' + i,
    version: 5,
    status: 'pending',
    previousImages: original,
  })),
});
const ready = (images: string[], failed = 0, warnings: string[] = []) => ({
  images,
  failed,
  status: 'ready' as const,
  warnings,
});
const advance = (
  run: SabyPhotoRun,
  id: string,
  status: SabyRunEntry['status'],
) => ({
  run: {
    ...run,
    entries: run.entries.map((item) =>
      item.id === id ? { ...item, status } : item,
    ),
  },
});
const finish = (run: SabyPhotoRun) =>
  Promise.resolve({ run: { ...run, status: 'finished' as const } });

test('preserves gallery slots, retries only a limited step, and records conflict without stopping the run', async () => {
  const signal = new AbortController().signal;
  const order: string[] = [];
  let active = 0;
  let max = 0;
  const stage = vi
    .fn()
    .mockRejectedValueOnce(
      Object.assign(new Error('wait'), { status: 429, retryAfterMs: 2000 }),
    )
    .mockResolvedValue(centered);
  const prepare = vi.fn(
    async (
      _original: readonly string[],
      _signal: AbortSignal,
      retry: RetryPhotoStep,
    ) => {
      max = Math.max(max, ++active);
      try {
        return ready(await retry(stage));
      } finally {
        active--;
      }
    },
  );
  const result = await continueSabyPhotoRun(
    makeRun(3),
    {
      prepare,
      apply: async (run, item, images) => {
        expect(item.version).toBe(5);
        expect(images).toEqual(centered);
        order.push(item.id);
        return advance(
          run,
          item.id,
          item.id === 'id1' ? 'conflict' : 'applied',
        );
      },
      skip: async () => {
        throw new Error('not expected');
      },
      finish,
      delay: async (ms) => {
        expect(ms).toBe(2000);
      },
    },
    signal,
    () => {},
  );
  expect(order).toEqual(['id0', 'id1', 'id2']);
  expect(prepare).toHaveBeenCalledTimes(3);
  expect(stage).toHaveBeenCalledTimes(4);
  expect(max).toBe(1);
  expect(result.outcome).toBe('finished');
  expect(result.run.entries.map((entry) => entry.status)).toEqual([
    'applied',
    'conflict',
    'applied',
  ]);
});

test('exhausted rate limit leaves the current row pending and subsequent run can resume', async () => {
  const signal = new AbortController().signal;
  const stage = vi
    .fn()
    .mockRejectedValue(Object.assign(new Error('wait'), { status: 429 }));
  const skip = vi.fn();
  const apply = vi.fn();
  const paused = await continueSabyPhotoRun(
    makeRun(2),
    {
      prepare: async (_images, _signal, retry) => retry(stage),
      apply,
      skip,
      finish,
      delay: async () => {},
    },
    signal,
    () => {},
  );
  expect(stage).toHaveBeenCalledTimes(3);
  expect(paused.outcome).toBe('rate_limit');
  expect(paused.run.entries.map(({ status }) => status)).toEqual([
    'pending',
    'pending',
  ]);
  expect(skip).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
  const resumed = await continueSabyPhotoRun(
    paused.run,
    {
      prepare: async () => ready(centered),
      apply: async (run, item) => advance(run, item.id, 'applied'),
      skip,
      finish,
    },
    signal,
    () => {},
  );
  expect(resumed.run.entries.map(({ status }) => status)).toEqual([
    'applied',
    'applied',
  ]);
});

test('does not swap existing files for an invalid gallery and does not apply after user pauses', async () => {
  const controller = new AbortController();
  const apply = vi.fn();
  const skipped: string[] = [];
  let attempt = 0;
  const result = await continueSabyPhotoRun(
    makeRun(3),
    {
      prepare: async () => {
        if (++attempt === 1)
          return ready(['/uploads/not-a-centered-photo.webp']);
        controller.abort();
        return ready(centered);
      },
      apply,
      skip: async (run, item, reason) => {
        skipped.push(reason);
        return advance(run, item.id, 'skipped');
      },
      finish,
    },
    controller.signal,
    () => {},
  );
  expect(result.outcome).toBe('paused');
  expect(skipped).toEqual(['unsafe_result']);
  expect(apply).not.toHaveBeenCalled();
  expect(result.run.entries.map(({ status }) => status)).toEqual([
    'skipped',
    'pending',
    'pending',
  ]);
});

test('server-rejected photo ancestry is skipped without interrupting the rest', async () => {
  const result = await continueSabyPhotoRun(
    makeRun(2),
    {
      prepare: async () => ready(centered),
      apply: async (run, item) => {
        if (item.id === 'id0')
          throw Object.assign(new Error('Invalid ancestry'), { status: 400 });
        return advance(run, item.id, 'applied');
      },
      skip: async (run, item, reason) => {
        expect(reason).toBe('unsafe_result');
        return advance(run, item.id, 'skipped');
      },
      finish,
    },
    new AbortController().signal,
    () => {},
  );
  expect(result.outcome).toBe('finished');
  expect(result.run.entries.map(({ status }) => status)).toEqual([
    'skipped',
    'applied',
  ]);
});
