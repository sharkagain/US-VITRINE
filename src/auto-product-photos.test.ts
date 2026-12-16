import { afterEach, expect, it, vi } from 'vitest';
import {
  prepareExistingProductPhotos,
  PhotoPreparationRateLimited,
} from './auto-product-photos';
afterEach(() => vi.unstubAllGlobals());

it('не перезаписывает готовые фото и не угадывает пару при обработке существующих', async () => {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(url);
      const input = JSON.parse(String(init?.body));
      if (url.endsWith('process')) {
        expect(input.image).toBe('/uploads/abc.webp');
        return Response.json({ url: '/uploads/abc-a3.webp' });
      }
      expect(input.matchPair).toBe(false);
      return Response.json({
        results: [
          { image: '/uploads/abc-a3.webp', url: '/uploads/abc-a5.webp' },
        ],
      });
    }),
  );
  const existing = [
    '/uploads/555-a5.webp',
    '/uploads/abc.webp',
    '/uploads/556-a3.webp',
  ];
  const result = await prepareExistingProductPhotos(existing);
  expect(result).toMatchObject({
    images: [existing[0], '/uploads/abc-a5.webp', existing[2]],
    added: 0,
    processed: 1,
    status: 'ready',
  });
  expect(result.photoAngles).toBeUndefined();
  expect(calls).toHaveLength(2);
});

it('сохраняет 429 с Retry-After для контроллера пачки', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { error: 'Много обработок' },
        { status: 429, headers: { 'Retry-After': '60' } },
      ),
    ),
  );
  const processing = prepareExistingProductPhotos(['/uploads/abc.webp']);
  await expect(processing).rejects.toBeInstanceOf(PhotoPreparationRateLimited);
  await expect(processing).rejects.toMatchObject({
    status: 429,
    retryAfterMs: 60000,
    partial: { images: ['/uploads/abc.webp'] },
  });
});
