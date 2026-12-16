import { afterEach, expect, it, vi } from 'vitest';
import { downloadApprovedPhoto } from './admin-photo-import';

afterEach(() => vi.unstubAllGlobals());

it('проверяет формат потока и загружает без cookie и переходов', async () => {
  const request = vi.fn(
    async () =>
      new Response(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), {
        headers: { 'Content-Type': 'image/png' },
      }),
  );
  vi.stubGlobal('fetch', request);
  const file = await downloadApprovedPhoto('https://media.example.test/ok.png');
  expect(file.type).toBe('image/png');
  expect(request).toHaveBeenCalledWith(
    'https://media.example.test/ok.png',
    expect.objectContaining({
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }),
  );
  await expect(
    downloadApprovedPhoto('http://media.example.test/ok.png'),
  ).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
});

it('не доверяет Content-Type без подписи файла', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('<svg/>', { headers: { 'Content-Type': 'image/png' } }),
    ),
  );
  await expect(
    downloadApprovedPhoto('https://media.example.test/not.png'),
  ).rejects.toThrow('Откройте источник');
});

it('прерывает поток больше 8 МиБ без Content-Length', async () => {
  let chunks = 0;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunks++;
      controller.enqueue(new Uint8Array(1024 * 1024));
      if (chunks > 20) controller.close();
    },
    cancel,
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(stream, { headers: { 'Content-Type': 'image/png' } }),
    ),
  );
  await expect(
    downloadApprovedPhoto('https://media.example.test/large.png'),
  ).rejects.toThrow('Откройте источник');
  expect(chunks).toBeLessThan(12);
  expect(cancel).toHaveBeenCalled();
});
