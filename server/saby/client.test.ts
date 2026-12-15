// SYNTHETIC fixtures based on the owner's official parameter-table excerpts.
// These envelopes, array encoding and attributes are NOT verified live Saby responses.
import { it, expect, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SabyClient, type Http } from './client';
import {
  defaultConfig,
  diagnostic,
  hasMore,
  imageUrl,
  rows,
  SabyError,
} from './contracts';
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});
async function setup(http: Http) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'saby-client-'));
  dirs.push(dir);
  const file = path.join(dir, 'credentials.json');
  await writeFile(
    file,
    JSON.stringify({
      app_client_id: 'synthetic-id',
      app_secret: 'synthetic-secret',
      secret_key: 'synthetic-key',
    }),
    { mode: 0o600 },
  );
  return { client: new SabyClient(file, http, 0), file };
}
const json = (value: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers });
it('uses only service credentials, confirmed token field/header; refreshes once on 401', async () => {
  let auth = 0,
    api = 0;
  const { client } = await setup(async (url, options) => {
    expect(options.redirect).toBe('error');
    if (url === 'https://online.sbis.ru/oauth/service/') {
      auth++;
      expect(options.method).toBe('POST');
      expect(JSON.parse(String(options.body))).toEqual({
        app_client_id: 'synthetic-id',
        app_secret: 'synthetic-secret',
        secret_key: 'synthetic-key',
      });
      return json({ token: `synthetic-token-${auth}` });
    }
    api++;
    expect(new Headers(options.headers).get('X-SBISAccessToken')).toBe(
      `synthetic-token-${auth}`,
    );
    expect(new URL(url).pathname).toBe('/retail/point/list');
    return api === 1
      ? json({}, 401)
      : json({ salesPoints: [], outcome: { hasMore: false } });
  });
  await client.get(
    'points',
    { product: 'retail', page: 0, pageSize: 25 },
    defaultConfig(),
  );
  await client.get('points', {}, defaultConfig());
  expect(auth).toBe(2);
  expect(api).toBe(3);
  await client.authorize(true);
  expect(auth).toBe(3);
});
it('does not refresh on permission denial or leak response bodies; respects HTTP 429', async () => {
  let status = 403,
    auth = 0;
  const { client } = await setup(async (url) =>
    url.includes('oauth')
      ? (auth++, json({ token: 'synthetic-token' }))
      : json({ sensitive: 'secret business values' }, status, {
          'Retry-After': '120',
        }),
  );
  await expect(
    client.get('companies', {}, defaultConfig()),
  ).rejects.toMatchObject({ code: 'permission', message: 'СБИС: permission' });
  expect(auth).toBe(1);
  status = 429;
  await expect(
    client.get('companies', {}, defaultConfig()),
  ).rejects.toMatchObject({ code: 'rate_limit', retryAfterMs: 120000 });
});
it('requires explicit array encoding, bounded responses and owner-only credential file', async () => {
  const calls: string[] = [];
  const { client, file } = await setup(async (url) => {
    calls.push(url);
    return url.includes('oauth')
      ? json({ token: 'synthetic-token' })
      : json([]);
  });
  await expect(
    client.get(
      'catalogue',
      { nomenclatures: [1, 2] },
      { ...defaultConfig(), arrayEncoding: null },
    ),
  ).rejects.toMatchObject({ code: 'contract_array_encoding' });
  const c = { ...defaultConfig(), arrayEncoding: 'comma' as const };
  await client.get('balances', { nomenclatures: [1, 2], warehouses: [4] }, c);
  expect(new URL(calls.at(-1)!).searchParams.get('nomenclatures')).toBe(
    '[1,2]',
  );
  await chmod(file, 0o644);
  await expect(client.authorize()).rejects.toMatchObject({
    code: 'credentials_invalid',
  });
});
it('rejects unknown auth response field instead of guessing it', async () => {
  const { client } = await setup(async () =>
    json({ access_token: 'not-the-contract' }),
  );
  await expect(client.authorize()).rejects.toMatchObject({
    code: 'auth_contract',
  });
});
it('isolates unknown wrappers and renders diagnostics without commercial values or secret fields', () => {
  const c = defaultConfig(),
    body = {
      unknownEnvelope: [
        {
          id: 7,
          name: 'PRIVATE PRODUCT',
          attributes: [{ weird: 'PRIVATE BRAND' }],
        },
      ],
      token: 'PRIVATE TOKEN',
      outcome: { hasMore: false },
    };
  expect(() => rows(body, 'catalogue', c)).toThrow(SabyError);
  const d = diagnostic(body);
  expect(JSON.stringify(d.shape)).not.toMatch(/PRIVATE|unknownEnvelope|token/);
  const selector = Object.entries(d.selectors).find(
    ([, p]) => p.join('.') === 'unknownEnvelope',
  )!;
  c.arrayPaths.catalogue = d.selectors[selector[0]];
  expect(rows(body, 'catalogue', c)).toHaveLength(1);
  expect(hasMore(body, 'catalogue', c)).toBe(false);
  expect(() => hasMore({}, 'catalogue', c)).toThrow();
});
it('accepts only documented API-relative image paths', () => {
  expect(imageUrl('images/item.jpg')).toBe(
    'https://api.sbis.ru/retail/images/item.jpg',
  );
  for (const value of [
    'https://evil.test/image',
    '//evil.test/image',
    '../oauth',
    'x\\..\\y',
    '../../secret',
    '#bad',
  ])
    expect(() => imageUrl(value)).toThrow();
});

it('retries temporary 500 responses twice with backoff and preserves the same read-only request', async () => {
  let calls = 0;
  const { client } = await setup(async (url, options) => {
    if (url.includes('oauth')) return json({ token: 'synthetic-token' });
    calls++;
    expect(options.method).toBe('GET');
    return calls < 3
      ? json({}, 500)
      : json({ nomenclatures: [], outcome: { hasMore: false } });
  });
  const result = await client.get(
    'catalogue',
    { page: 0, pageSize: 25 },
    defaultConfig(),
  );
  expect(calls).toBe(3);
  expect(result).toHaveProperty('nomenclatures');
}, 15000);

it('paces production API requests at a minimum of 1500 ms', async () => {
  const { file } = await setup(async () => json({}));
  const times: number[] = [];
  const client = new SabyClient(file, async (url) => {
    if (url.includes('oauth')) return json({ token: 'synthetic-token' });
    times.push(Date.now());
    return json([]);
  });
  await client.get('points', {}, defaultConfig());
  await client.get('points', {}, defaultConfig());
  expect(times[1] - times[0]).toBeGreaterThanOrEqual(1500);
}, 10000);
