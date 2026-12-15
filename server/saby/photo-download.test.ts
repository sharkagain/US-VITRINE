import { it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { PhotoDownloader, isPublicAddress, photoUrl } from './photo-download';
const allowed = new Set(['photos.example.test', 'cdn.example.test']);
it('отклоняет IP literals, credentials, порты, чужие хосты и схемы URL', () => {
  for (const value of [
    'http://photos.example.test/a',
    'https://photos.example.test:8443/a',
    'https://user:pass@photos.example.test/a',
    'https://photos.example.test@127.0.0.1/a',
    'https://photos.example.test.evil.test/a',
    'file:///etc/passwd',
    'https://127.0.0.1/',
    'https://[::1]/',
  ])
    expect(() => photoUrl(value, allowed)).toThrow();
  expect(
    photoUrl('https://photos.example.test/image?id=1', allowed).hostname,
  ).toBe('photos.example.test');
});
it('отклоняет частные, link-local, mapped и зарезервированные адреса IPv4/IPv6', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.1.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
    '2001:db8::1',
    '2002:7f00:1::',
    '3fff::1',
  ])
    expect(isPublicAddress(ip)).toBe(false);
  expect(isPublicAddress('8.8.8.8')).toBe(true);
  expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
});
function fake(
  responses: {
    status: number;
    location?: string;
    length?: string;
    body?: Buffer;
    encoding?: string;
  }[],
) {
  const seen: { url: URL; options: Record<string, unknown> }[] = [];
  const transport: ConstructorParameters<typeof PhotoDownloader>[2] = (
    url,
    options,
    callback,
  ) => {
    seen.push({ url, options: options as Record<string, unknown> });
    const req = new EventEmitter() as EventEmitter & {
      setTimeout: () => void;
      end: () => void;
      destroy: () => void;
    };
    req.setTimeout = () => {};
    req.destroy = () => {};
    req.end = () =>
      queueMicrotask(() => {
        const entry = responses.shift()!;
        const response = new PassThrough() as unknown as IncomingMessage;
        Object.assign(response, {
          statusCode: entry.status,
          headers: {
            ...(entry.location ? { location: entry.location } : {}),
            ...(entry.length ? { 'content-length': entry.length } : {}),
            ...(entry.encoding ? { 'content-encoding': entry.encoding } : {}),
            etag: '"v1"',
          },
        });
        callback(response);
        if (!response.destroyed)
          (response as unknown as PassThrough).end(
            entry.body ?? Buffer.from('image bytes'),
          );
      });
    return req as never;
  };
  return { seen, transport };
}
it('DNS rebinding: проверяет все адреса и закрепляет public IP на TLS socket', async () => {
  const mock = fake([{ status: 200 }]);
  const client = new PhotoDownloader(
    allowed,
    async () => [{ address: '8.8.8.8', family: 4 }],
    mock.transport,
  );
  const result = await client.get('https://photos.example.test/a');
  expect(result.status).toBe(200);
  const options = mock.seen[0].options;
  expect(options.agent).toBe(false);
  expect(options.servername).toBe('photos.example.test');
  const pinned = await new Promise((resolve) =>
    (options.lookup as Function)(
      'ignored',
      { all: true },
      (_error: unknown, address: unknown) => resolve(address),
    ),
  );
  expect(pinned).toEqual([{ address: '8.8.8.8', family: 4 }]);
  const headers = options.headers as object;
  expect(Object.keys(headers)).not.toContain('X-SBISAccessToken');
  expect(Object.keys(headers)).not.toContain('Cookie');
  const privateClient = new PhotoDownloader(
    allowed,
    async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ],
    mock.transport,
  );
  await expect(
    privateClient.get('https://photos.example.test/a'),
  ).rejects.toThrow('DNS rejected');
});
it('повторно проверяет redirects и не делает запрос в private network', async () => {
  const mock = fake([
    { status: 302, location: 'https://cdn.example.test/next' },
  ]);
  const client = new PhotoDownloader(
    allowed,
    async (host) => [
      {
        address: host === 'cdn.example.test' ? '169.254.169.254' : '8.8.8.8',
        family: 4,
      },
    ],
    mock.transport,
  );
  await expect(client.get('https://photos.example.test/a')).rejects.toThrow(
    'DNS rejected',
  );
  expect(mock.seen).toHaveLength(1);
  const external = fake([{ status: 302, location: 'https://evil.example/a' }]);
  await expect(
    new PhotoDownloader(
      allowed,
      async () => [{ address: '8.8.8.8', family: 4 }],
      external.transport,
    ).get('https://photos.example.test/a'),
  ).rejects.toThrow('URL rejected');
});
it('ограничивает размер/кодирование/статус ответа и поддерживает условный HTTP 304', async () => {
  for (const entry of [
    { status: 200, length: String(17 * 1024 * 1024) },
    { status: 200, body: Buffer.alloc(16 * 1024 * 1024 + 1) },
    { status: 200, encoding: 'gzip' },
    { status: 200, length: '100', body: Buffer.from('short') },
    { status: 500 },
    { status: 304 },
  ]) {
    const mock = fake([entry]);
    await expect(
      new PhotoDownloader(
        allowed,
        async () => [{ address: '8.8.8.8', family: 4 }],
        mock.transport,
      ).get('https://photos.example.test/a'),
    ).rejects.toThrow();
  }
  const mock = fake([{ status: 304 }]);
  const result = await new PhotoDownloader(
    allowed,
    async () => [{ address: '8.8.8.8', family: 4 }],
    mock.transport,
  ).get('https://photos.example.test/a', { etag: '"v1"' });
  expect(result.status).toBe(304);
  expect(result.bytes.length).toBe(0);
});
it('отмена прекращает ожидание зависшего DNS, не открывая соединение', async () => {
  const controller = new AbortController();
  const client = new PhotoDownloader(allowed, () => new Promise(() => {}));
  const work = client.get('https://photos.example.test/a', {
    signal: controller.signal,
  });
  controller.abort();
  await expect(work).rejects.toThrow('DNS aborted');
});
it('передаёт токен только подтверждённому API origin и запрещает все authenticated redirects', async () => {
  const t = fake([{ status: 200 }]);
  const loader = new PhotoDownloader(
    new Set(['api.sbis.ru', 'photos.example.test']),
    async () => [{ address: '8.8.8.8', family: 4 }],
    t.transport,
  );
  await loader.get('https://api.sbis.ru/retail/images/a', {
    accessToken: 'synthetic-token',
  });
  expect(
    (t.seen[0].options.headers as Record<string, string>)['X-SBISAccessToken'],
  ).toBe('synthetic-token');
  await expect(
    loader.get('https://photos.example.test/a', {
      accessToken: 'synthetic-token',
    }),
  ).rejects.toThrow('origin');
  const r = fake([
    { status: 302, location: 'https://api.sbis.ru/retail/images/b' },
  ]);
  const redirected = new PhotoDownloader(
    new Set(['api.sbis.ru']),
    async () => [{ address: '8.8.8.8', family: 4 }],
    r.transport,
  );
  await expect(
    redirected.get('https://api.sbis.ru/retail/images/a', {
      accessToken: 'synthetic-token',
    }),
  ).rejects.toThrow('redirect');
  expect(r.seen).toHaveLength(1);
});
