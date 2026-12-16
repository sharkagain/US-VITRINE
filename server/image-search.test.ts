import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { createApp } from './app';
import { specificPhotoModel, withoutInternalArticle } from './photo-auto-match';
import { imageSearchInput } from './image-search';

it('accepts punctuation in Saby product names and does not treat shop identifiers as a model', () => {
  for (const name of [
    'JORDAN 4 "CACAO WOW"',
    'Футболка №NINE',
    "STONE ISLAND ''PATCH PROGRAM|CORROSION Свитшот",
  ]) {
    expect(
      imageSearchInput.safeParse({ name, color: 'Чёрный', automatic: true })
        .success,
    ).toBe(true);
  }
  for (const id of ['US-000392', 'X3408389', 'x123456789', '2000000000411']) {
    expect(specificPhotoModel('Футболка ' + id)).toBe(false);
    expect(withoutInternalArticle('Модель ' + id).trim()).toBe('Модель');
  }
  expect(specificPhotoModel('Cav Empt CES30CS18')).toBe(true);
  expect(withoutInternalArticle('Jordan x Nike FB2214-200')).toBe(
    'Jordan x Nike FB2214-200',
  );
  expect(
    imageSearchInput.safeParse({ name: 'https://example.com/a' }).success,
  ).toBe(false);
});
import {
  photoImportOrigins,
  registerImageSearch,
  selectPhotoSearchProvider,
} from './image-search';

const photo = (
  n: number,
  original = 'https://assets.example.com/coat.jpg',
) => ({
  title: 'На витрине',
  url: 'https://seller.example.com/item',
  thumbnail: { src: 'https://imgs.search.brave.com/token/images/' + n },
  properties: { url: original },
});
const payload = {
  name: 'Jacket',
  brand: 'Stone Island',
  sku: '7615V0029',
  color: 'Black',
};
const endpoint = '/api/admin/image-search';
function api(
  fetcher?: typeof fetch,
  key?: string,
  hosts?: string,
  automaticEnabled?: boolean,
) {
  const app = express();
  app.use(express.json());
  registerImageSearch(app, key, {
    fetcher,
    importOrigins: photoImportOrigins(hosts),
    automaticEnabled,
  });
  return request(app);
}

it('makes three strict, bounded requests only to Brave and returns grouped proxied thumbnails', async () => {
  const upstream = vi.fn<typeof fetch>().mockImplementation(async () =>
    Response.json({
      results: [...Array.from({ length: 7 }, (_, i) => photo(i)), photo(8)],
    }),
  );
  const res = await api(upstream, 'mock-key', 'assets.example.com')
    .post(endpoint)
    .send(payload)
    .expect(200);
  expect(upstream).toHaveBeenCalledTimes(3);
  const calls = upstream.mock.calls.map(([url, opts]) => {
    const target = new URL(String(url));
    expect(target.origin + target.pathname).toBe(
      'https://api.search.brave.com/res/v1/images/search',
    );
    expect(target.searchParams.get('safesearch')).toBe('strict');
    expect(target.searchParams.get('count')).toBe('9');
    expect(target.searchParams.get('country')).toBe('ALL');
    expect(target.searchParams.get('spellcheck')).toBe('false');
    expect(opts).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { 'X-Subscription-Token': 'mock-key' },
    });
    expect(opts?.signal).toBeInstanceOf(AbortSignal);
    return target.searchParams.get('q');
  });
  expect(calls).toEqual([
    'Stone Island Jacket Black 7615V0029 front view',
    'Stone Island Jacket Black 7615V0029 back rear view',
    'Stone Island Jacket Black 7615V0029 outer sleeve badge patch close up',
  ]);
  expect(res.body.partial).toBe(false);
  expect(
    res.body.groups.map((group: { role: string; results: unknown[] }) => [
      group.role,
      group.results.length,
    ]),
  ).toEqual([
    ['front', 4],
    ['back', 4],
    ['detail', 4],
  ]);
  expect(res.body.groups[0].results[0]).toMatchObject({
    sourceUrl: 'https://seller.example.com/item',
    previewUrl: 'https://imgs.search.brave.com/token/images/0',
    importUrl: 'https://assets.example.com/coat.jpg',
  });
  expect(res.text).not.toContain('mock-key');
});

it('rejects spoofed thumbnail/source URLs and does not allow browser import by suffix or nondefault port', async () => {
  const upstream = vi.fn<typeof fetch>().mockImplementation(async () =>
    Response.json({
      results: [
        {
          ...photo(0),
          thumbnail: {
            src: 'https://imgs.search.brave.com.evil.example.com/0',
          },
        },
        { ...photo(1), url: 'https://2130706433/hidden' },
        { ...photo(2), url: 'http://seller.example.com/item' },
        {
          ...photo(3),
          url: 'https://seller.example.com@evil.example.com/item',
        },
        photo(4, 'https://cdn.assets.example.com/coat.jpg'),
        photo(4, 'https://assets.example.com/different.jpg'),
        photo(5, 'https://assets.example.com:8111/coat.jpg'),
        photo(6, 'https://assets.example.com.evil.example.com/coat.jpg'),
        photo(7, 'https://assets.example.com/coat.jpg'),
      ],
    }),
  );
  const r = await api(upstream, 'fake', 'assets.example.com')
    .post(endpoint)
    .send(payload)
    .expect(200);
  const results = r.body.groups[0].results;
  expect(
    results.map((item: { previewUrl: string }) =>
      item.previewUrl.split('/').pop(),
    ),
  ).toEqual(['4', '5', '6', '7']);
  expect(results[0]).not.toHaveProperty('importUrl');
  expect(results[1]).not.toHaveProperty('importUrl');
  expect(results[2]).not.toHaveProperty('importUrl');
  expect(results[3].importUrl).toBe('https://assets.example.com/coat.jpg');
});

it('skips internal SKU, uses C.P. detail, and returns partial results without upstream diagnostics', async () => {
  const upstream = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const q = new URL(String(url)).searchParams.get('q')!;
    if (q.includes('back rear'))
      return new Response('key=SECRET INTERNAL QUOTA DETAILS', { status: 429 });
    return Response.json({ results: [] });
  });
  const result = await api(upstream, 'fake')
    .post(endpoint)
    .send({
      name: 'Jacket US‑000391 / #1: 2024?',
      brand: 'C.P. Company',
      sku: 'US-000392',
    })
    .expect(200);
  expect(result.body.partial).toBe(true);
  expect(result.body.groups[2].label).toBe('Линза C.P. Company');
  expect(upstream.mock.calls.map(([u]) => String(u)).join(' ')).not.toMatch(
    /00039[12]/,
  );
  expect(result.text).not.toContain('SECRET');
});

it('has no external effect without key or valid product terms, caps provider body size and calls per IP', async () => {
  const upstream = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => new Response('a'.repeat(270 * 1024)));
  await api(upstream).post(endpoint).send(payload).expect(503);
  const client = api(upstream, 'fake');
  await client
    .post(endpoint)
    .send({ name: 'https://bad.example.com' })
    .expect(400);
  expect(upstream).not.toHaveBeenCalled();
  for (let i = 0; i < 5; i++)
    await client.post(endpoint).send(payload).expect(503);
  await client.post(endpoint).send(payload).expect(429);
  expect(upstream).toHaveBeenCalledTimes(15);
});

it('compiles only eight exact HTTPS DNS origins, never IP, wildcard or local entries', () => {
  expect(
    photoImportOrigins(
      [
        'https://bad.com',
        'localhost',
        'nested.local',
        '192.0.2.1',
        '[::1]',
        '*.example.com',
        'user@assets.com',
        ' assets.example.com ',
        ...Array.from({ length: 10 }, (_, i) => 'cdn' + i + '.example.com'),
      ].join(','),
    ),
  ).toEqual([
    'https://assets.example.com',
    ...Array.from({ length: 7 }, (_, i) => 'https://cdn' + i + '.example.com'),
  ]);
});

it('protects search in the app with staff and CSRF, and configures only exact CSP hosts', async () => {
  const dataDir = await mkdtemp(
    path.join(os.tmpdir(), 'vitrina-image-search-'),
  );
  const config = {
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    allowDemo: false,
    production: false,
  };
  const enabled = createApp({
    ...config,
    braveImageSearchKey: 'test-only',
    photoImportHosts: 'assets.example.com,*.elsewhere.com,127.0.0.1',
  });
  const disabled = createApp(config);
  try {
    const direct = request(enabled.app);
    await direct.post(endpoint).send(payload).expect(401);
    const auth = await direct
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    await direct
      .post(endpoint)
      .set('Authorization', 'Bearer ' + auth.body.sessionToken)
      .send(payload)
      .expect(403);
    const outsider = await direct
      .post('/api/auth/telegram')
      .send({ initData: testInitData(7000) })
      .expect(200);
    await direct
      .post(endpoint)
      .set('Authorization', 'Bearer ' + outsider.body.sessionToken)
      .set('X-CSRF-Token', outsider.body.csrfToken)
      .send(payload)
      .expect(403);
    const csp = (await direct.get('/api/health')).headers[
      'content-security-policy'
    ] as string;
    expect(csp).toMatch(
      /connect-src 'self' https:\/\/assets\.example\.com(?:;|$)/,
    );
    expect(csp).toMatch(
      /img-src 'self' data: blob: https:\/\/imgs\.search\.brave\.com;/,
    );
    expect(csp).not.toContain('elsewhere');
    const off = request(disabled.app);
    const offAuth = await off
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    await off
      .post(endpoint)
      .set('Authorization', 'Bearer ' + offAuth.body.sessionToken)
      .set('X-CSRF-Token', offAuth.body.csrfToken)
      .send(payload)
      .expect(503);
    expect(
      (await off.get('/api/health')).headers['content-security-policy'],
    ).not.toContain('search.brave.com');
  } finally {
    enabled.store.close();
    disabled.store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

const autoName = 'Stone Island Ghost Raso Gommato';
const autoRequest = { name: autoName, color: 'Чёрный', automatic: true };
function hit(n: number, title: string, url?: string) {
  return {
    ...photo(n, url ?? 'https://assets.example.com/coat-' + n + '.jpg'),
    title,
  };
}
function roleResults(
  respond: (role: 'front' | 'back' | 'detail') => unknown[],
) {
  return vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const q = new URL(String(url)).searchParams.get('q') ?? '';
    return Response.json({
      results: respond(
        q.endsWith('front view')
          ? 'front'
          : q.endsWith('back rear view')
            ? 'back'
            : 'detail',
      ),
    });
  });
}

it('skips all provider calls for disabled automatic mode, missing color or vague model', async () => {
  const upstream = roleResults(() => []);
  const enabled = api(upstream, 'mock', 'assets.example.com', true);
  const off = await api(upstream, 'mock', 'assets.example.com')
    .post(endpoint)
    .send(autoRequest)
    .expect(200);
  expect(off.body.automatic).toMatchObject({
    state: 'disabled',
    candidates: [],
  });
  const noHosts = await api(upstream, 'mock', undefined, true)
    .post(endpoint)
    .send(autoRequest)
    .expect(200);
  expect(noHosts.body.automatic.state).toBe('disabled');
  const noColor = await enabled
    .post(endpoint)
    .send({ name: autoName, automatic: true })
    .expect(200);
  expect(noColor.body.automatic.state).toBe('needs-color');
  const vague = await enabled
    .post(endpoint)
    .send({ name: 'Stone Island Jacket', color: 'Black', automatic: true })
    .expect(200);
  expect(vague.body.automatic).toMatchObject({
    state: 'no-confident-match',
    reason: 'model-too-vague',
    candidates: [],
  });
  expect(upstream).not.toHaveBeenCalled();
});

it('uses only exact licensed title, color and role hits in front-back-detail order', async () => {
  const upstream = roleResults((role) => {
    if (role === 'front')
      return [
        hit(0, autoName + ' White Front View'),
        hit(1, autoName + ' Black and White Front View'),
        hit(2, 'Stone Island Raso Black Front View'),
        hit(
          3,
          autoName + ' Black Front View',
          'https://unlicensed.example.com/front.jpg',
        ),
        hit(4, autoName + ' Black Front View'),
      ];
    if (role === 'back')
      return [
        hit(
          5,
          autoName + ' Black Rear View',
          'https://assets.example.com/coat-4.jpg?size=1600',
        ),
        hit(6, autoName + ' Black Rear View'),
      ];
    return [
      hit(7, autoName + ' Black Front View'),
      hit(9, autoName + ' Black Zipper Detail'),
      hit(10, autoName + ' Black Inner Sleeve Badge'),
      hit(8, autoName + ' Black Outer Sleeve Badge Patch'),
    ];
  });
  const result = await api(upstream, 'mock', 'assets.example.com', true)
    .post(endpoint)
    .send(autoRequest)
    .expect(200);
  expect(result.body.groups[0].results).toHaveLength(4);
  expect(result.body.automatic).toMatchObject({
    state: 'ready',
    partial: false,
    candidates: [
      {
        role: 'front',
        importUrl: 'https://assets.example.com/coat-4.jpg',
        sourceUrl: 'https://seller.example.com/item',
      },
      { role: 'back', importUrl: 'https://assets.example.com/coat-6.jpg' },
      { role: 'detail', importUrl: 'https://assets.example.com/coat-8.jpg' },
    ],
  });
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(
    upstream.mock.calls.every(
      ([url]) => new URL(String(url)).hostname === 'api.search.brave.com',
    ),
  ).toBe(true);
});

it('returns only confirmed roles or no automatic candidates if front cannot be confirmed', async () => {
  const upstream = roleResults((role) =>
    role === 'front'
      ? [hit(1, autoName + ' Black Front View')]
      : role === 'back'
        ? [hit(2, autoName + ' Black')]
        : [],
  );
  const result = await api(upstream, 'mock', 'assets.example.com', true)
    .post(endpoint)
    .send(autoRequest)
    .expect(200);
  expect(result.body.automatic).toMatchObject({
    state: 'ready',
    partial: true,
    reason: 'some-roles-unconfirmed',
    candidates: [{ role: 'front' }],
  });
  const noFront = roleResults((role) =>
    role === 'back' ? [hit(2, autoName + ' Black Back View')] : [],
  );
  const failure = await api(noFront, 'mock', 'assets.example.com', true)
    .post(endpoint)
    .send(autoRequest)
    .expect(200);
  expect(failure.body.automatic).toMatchObject({
    state: 'no-confident-match',
    reason: 'front-not-confirmed',
    candidates: [],
  });
});

it('does not equate exact colors with a different shade or tokens containing part of the model name', async () => {
  const upstream = roleResults((role) =>
    role === 'front'
      ? [
          hit(1, autoName + ' Dark Gray Front View'),
          hit(2, autoName + '2 Gray Front View'),
          hit(3, autoName + ' Blackened Front View'),
        ]
      : [],
  );
  const result = await api(upstream, 'mock', 'assets.example.com', true)
    .post(endpoint)
    .send({ ...autoRequest, color: 'серый' })
    .expect(200);
  expect(result.body.automatic.candidates).toEqual([]);
});

it('does not confuse view keywords in the model name with the actual role, including C.P. Company Goggle', async () => {
  const name = 'C.P. Company Chrome R Goggle Jacket';
  const upstream = roleResults((role) => {
    if (role === 'front') return [hit(1, name + ' Black Front View')];
    if (role === 'detail')
      return [
        hit(2, name + ' Black Zipper Detail'),
        hit(3, name + ' Black Goggle Lens Close Up'),
      ];
    return [];
  });
  const result = await api(upstream, 'mock', 'assets.example.com', true)
    .post(endpoint)
    .send({ name, color: 'Black', automatic: true })
    .expect(200);
  expect(result.body.automatic).toMatchObject({
    state: 'ready',
    partial: true,
    candidates: [
      { role: 'front', importUrl: 'https://assets.example.com/coat-1.jpg' },
      { role: 'detail', importUrl: 'https://assets.example.com/coat-3.jpg' },
    ],
  });
});

it('selects Serper automatically when it is the only key, honors explicit choice, and never swaps credentials', () => {
  expect(selectPhotoSearchProvider({ serperApiKey: ' s ' })).toEqual({
    provider: 'serper',
    key: 's',
  });
  expect(
    selectPhotoSearchProvider({ braveImageSearchKey: 'b', serperApiKey: 's' }),
  ).toEqual({ provider: 'brave', key: 'b' });
  expect(
    selectPhotoSearchProvider({
      photoSearchProvider: 'serper',
      braveImageSearchKey: 'b',
      serperApiKey: 's',
    }),
  ).toEqual({ provider: 'serper', key: 's' });
  expect(
    selectPhotoSearchProvider({
      photoSearchProvider: 'serper',
      braveImageSearchKey: 'b',
    }),
  ).toBeUndefined();
  expect(
    selectPhotoSearchProvider({
      photoSearchProvider: 'typo',
      serperApiKey: 's',
    }),
  ).toBeUndefined();
});

it('runs the authenticated Serper request with bounded thumbnails and unchanged automatic photo matching', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'vitrina-serper-'));
  const model = 'Stone Island Ghost Raso Gommato';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url, opts) => {
      expect(String(url)).toBe('https://google.serper.dev/images');
      expect(opts).toMatchObject({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-API-KEY': 'synthetic-only',
        },
      });
      expect(new Headers(opts?.headers).get('X-Subscription-Token')).toBeNull();
      expect(opts?.signal).toBeInstanceOf(AbortSignal);
      const { q, num } = JSON.parse(String(opts?.body));
      expect(num).toBe(9);
      expect(q).not.toContain('US-000001');
      const role = q.endsWith('front view')
        ? 'front'
        : q.endsWith('back rear view')
          ? 'back'
          : 'detail';
      const title =
        model +
        ' Black ' +
        (role === 'detail' ? 'Outer Sleeve Badge Patch' : role + ' view');
      return Response.json({
        images: [
          {
            title,
            link: 'https://supplier.example.com/catalogue',
            imageUrl: 'https://supplier.example.com/' + role + '.jpg',
            thumbnailUrl: 'https://encrypted-tbn2.gstatic.com/images?q=' + role,
          },
          {
            title,
            link: 'https://supplier.example.com/spoof',
            imageUrl: 'https://supplier.example.com/spoof.jpg',
            thumbnailUrl:
              'https://encrypted-tbn0.gstatic.com.evil.example.com/images?q=' +
              role,
          },
          {
            title,
            link: 'https://supplier.example.com/unlicensed',
            imageUrl: 'https://unlicensed.example.com/not-authorized.jpg',
            thumbnailUrl: 'https://encrypted-tbn3.gstatic.com/images?q=' + role,
          },
          {
            title,
            link: 'https://127.0.0.1/admin',
            imageUrl: 'https://supplier.example.com/local.jpg',
            thumbnailUrl: 'https://encrypted-tbn0.gstatic.com/images?q=' + role,
          },
        ],
      });
    });
  vi.stubGlobal('fetch', fetcher);
  const target = createApp({
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    serperApiKey: 'synthetic-only',
    photoImportHosts: 'supplier.example.com',
    photoAutoImport: true,
    allowDemo: false,
    production: false,
  });
  try {
    const client = request(target.app);
    const auth = await client
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    const result = await client
      .post(endpoint)
      .set('Authorization', 'Bearer ' + auth.body.sessionToken)
      .set('X-CSRF-Token', auth.body.csrfToken)
      .send({ name: model, sku: 'US-000001', color: 'Black', automatic: true })
      .expect(200);
    expect(fetcher).toHaveBeenCalledTimes(3);
    const csp = result.headers['content-security-policy'] as string;
    expect(csp).toMatch(/img-src [^;]*https:\/\/encrypted-tbn2\.gstatic\.com/);
    expect(csp).not.toMatch(/img-src [^;]*https:\/\/imgs\.search\.brave\.com/);
    expect(csp).not.toMatch(/connect-src [^;]*gstatic\.com/);
    expect(result.text).not.toContain('synthetic-only');
    expect(result.body.groups[0].results).toHaveLength(2);
    expect(result.body.groups[0].results[1]).not.toHaveProperty('importUrl');
    expect(result.body.automatic).toMatchObject({
      state: 'ready',
      partial: false,
      candidates: ['front', 'back', 'detail'].map((role) => ({
        role,
        importUrl: 'https://supplier.example.com/' + role + '.jpg',
      })),
    });
  } finally {
    vi.unstubAllGlobals();
    target.store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

it('Serper bounded-response failures do not hit any arbitrary URL or automatically change providers', async () => {
  const mockFetch = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => new Response('a'.repeat(270 * 1024)));
  const app = express();
  app.use(express.json());
  registerImageSearch(app, 'only-serper', {
    provider: 'serper',
    fetcher: mockFetch,
  });
  const result = await request(app).post(endpoint).send(payload).expect(503);
  expect(mockFetch).toHaveBeenCalledTimes(3);
  expect(
    mockFetch.mock.calls.every(
      ([url]) => String(url) === 'https://google.serper.dev/images',
    ),
  ).toBe(true);
  expect(result.text).not.toContain('only-serper');
});

it('separates missing key, auto-import switch, and approved domains without making provider calls', async () => {
  const fetcher = vi.fn<typeof fetch>();
  const cases = [
    {
      client: api(fetcher, undefined, 'assets.example.com', true),
      reason: 'not-configured',
    },
    {
      client: api(fetcher, 'test-key', 'assets.example.com', false),
      reason: 'auto-import-off',
    },
    {
      client: api(fetcher, 'test-key', undefined, true),
      reason: 'no-approved-hosts',
    },
  ];
  for (const { client, reason } of cases) {
    const response = await client.post(endpoint).send(autoRequest).expect(200);
    expect(response.body.automatic).toMatchObject({
      state: 'disabled',
      reason,
      candidates: [],
    });
    expect(response.text).not.toContain('test-key');
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it('returns only exact, query-stripped product page references on explicit click without approved import hosts', async () => {
  const upstream = roleResults((role) =>
    role === 'front'
      ? [
          {
            ...hit(1, autoName + ' White Front View'),
            url: 'https://vendor.example.com/wrong-color',
          },
          {
            ...hit(2, autoName + ' Black Front View'),
            url: 'https://vendor.example.com/exact?key=private#i',
            thumbnail: undefined,
          },
        ]
      : [],
  );
  const client = api(upstream, 'test-key', undefined, false);
  const response = await client
    .post(endpoint)
    .send({ name: autoName, color: 'Black', references: true })
    .expect(200);
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(response.body).toEqual({
    groups: [],
    partial: false,
    references: [
      {
        role: 'front',
        sourceUrl: 'https://vendor.example.com/exact',
        title: autoName + ' Black Front View',
      },
    ],
  });
  expect(response.text).not.toMatch(/importUrl|previewUrl|test-key|private/);
});
