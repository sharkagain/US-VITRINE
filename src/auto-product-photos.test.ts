import { afterEach, expect, it, vi } from 'vitest';
import {
  prepareExistingProductPhotos,
  prepareAutoProductPhotos,
  PhotoPreparationRateLimited,
} from './auto-product-photos';
afterEach(() => vi.unstubAllGlobals());

it('пакет СБИС принимает очистку просвета и блокирует неизвестные предупреждения', async () => {
  const clean = '/uploads/aaa-a3.webp';
  const centered = '/uploads/aaa-a5.webp';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (url.endsWith('process')) {
        const first = body.image === '/uploads/aaa.webp';
        return Response.json({
          url: first ? clean : '/uploads/bbb-a3.webp',
          warnings: first ? ['open_backdrop_cleared'] : ['unknown_warning'],
        });
      }
      expect(body.images).toEqual([clean]);
      return Response.json({ results: [{ image: clean, url: centered }] });
    }),
  );
  const input = ['/uploads/aaa.webp', '/uploads/bbb.webp'];
  const result = await prepareExistingProductPhotos(input, {
    strictWarnings: true,
  });
  expect(result.images).toEqual([centered, input[1]]);
  expect(result.failed).toBe(1);
});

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

it.each([
  { name: 'Stone Island тестовый свитшот 6215611E4', same: true, pass: true },
  { name: 'Stone Island тестовый свитшот 6215611E4', same: false, pass: false },
  { name: 'Stone Island тестовый свитшот US-000392', same: true, pass: false },
])(
  'automatic preview requires model-code and same product page: $pass ($same)',
  async ({ name, same, pass }) => {
    let index = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/image-search'))
          return Response.json({
            automatic: {
              state: 'ready',
              partial: true,
              candidates: ['front', 'back'].map((role, i) => ({
                role,
                title: 'Stone Island 6215611E4 grey ' + role,
                importUrl: 'https://approved.test/view-' + i + '.webp',
                sourceUrl:
                  'https://approved.test/products/' + (same ? 'one' : i),
              })),
            },
          });
        if (url.startsWith('https://approved.test/')) {
          const file = Buffer.from('RIFF0000WEBP0', 'ascii');
          file[12] = Number(url.endsWith('1.webp'));
          return new Response(file, {
            headers: { 'Content-Type': 'image/webp' },
          });
        }
        if (url.endsWith('/images'))
          return Response.json({ url: '/uploads/' + ++index + '.webp' });
        const input = JSON.parse(String(init?.body));
        if (url.endsWith('/process'))
          return Response.json({
            url: input.image.replace('.webp', '-a3.webp'),
            warnings: [],
          });
        if (url.endsWith('/center-series'))
          return Response.json({
            results: input.images.map((image: string) => ({
              image,
              url: image.replace('-a3.webp', '-a5.webp'),
            })),
          });
        throw new Error('Unexpected mocked endpoint');
      }),
    );
    const r = await prepareAutoProductPhotos({ name, color: 'Серый' });
    expect(r.images).toEqual(['/uploads/1-a5.webp', '/uploads/2-a5.webp']);
    expect(r.photoAngles).toBe(true);
    if (pass) expect(r.previewPair).toEqual(r.images);
    else expect(r.previewPair).toBeUndefined();
  },
);
