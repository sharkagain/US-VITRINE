import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { expect, it } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { createApp } from './app';
import { parseInternetSpins } from './internet-spin';

const host = 'https://supplier.example.com';
const record = {
  sku: '24CMOW001A',
  color: 'Чёрный',
  license: 'Разрешено поставщиком; договор 123',
  origin: host + '/product/24CMOW001A',
  frames: Array.from({ length: 12 }, (_, i) => ({
    angle: i * 30,
    url: host + '/spin/frame-' + i + '.jpg',
  })),
};

it('accepts a complete ordered licensed spin and rejects incomplete, duplicated or non-allowlisted series', () => {
  const valid = parseInternetSpins(JSON.stringify([record]), [host]);
  expect([...valid.values()][0].frames).toEqual(
    record.frames.map((f) => f.url),
  );
  for (const data of [
    [{ ...record, frames: record.frames.slice(0, 6) }],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({ ...f, angle: f.angle / 2 })),
      },
    ],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({ ...f, url: record.frames[0].url })),
      },
    ],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({
          ...f,
          url: f.url + '?token=private',
        })),
      },
    ],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({
          ...f,
          url: f.url.replace('.com', '.com.attacker.com'),
        })),
      },
    ],
    [{ ...record, license: '' }],
    [record, { ...record, color: 'черный' }],
  ])
    expect(parseInternetSpins(JSON.stringify(data), [host]).size).toBe(0);
});

it('loads one supplier index for a 400-product assortment', () => {
  const fullIndex = Array.from({ length: 400 }, (_, i) => ({
    ...record,
    sku: 'MODEL-' + String(i).padStart(4, '0'),
  }));
  expect(parseInternetSpins(JSON.stringify(fullIndex), [host]).size).toBe(400);
});

it('matches only exact SKU/color behind Telegram staff/CSRF; manifests have no public payload or key', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'spin-catalog-'));
  await writeFile(
    path.join(dataDir, 'authorized-spins.json'),
    JSON.stringify([record]),
  );
  const config = {
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    photoImportHosts: 'supplier.example.com',
    photoSpinImport: true,
    allowDemo: false,
    production: false,
  };
  const enabled = createApp(config);
  const disabled = createApp({ ...config, photoSpinImport: false });
  try {
    const direct = request(enabled.app);
    const endpoint = '/api/admin/internet-spin';
    await direct
      .post(endpoint)
      .send({ sku: record.sku, color: record.color })
      .expect(401);
    const auth = await direct
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    await direct
      .post(endpoint)
      .set('Authorization', 'Bearer ' + auth.body.sessionToken)
      .send({ sku: record.sku, color: record.color })
      .expect(403);
    const search = (sku: string, color: string) =>
      direct
        .post(endpoint)
        .set('Authorization', 'Bearer ' + auth.body.sessionToken)
        .set('X-CSRF-Token', auth.body.csrfToken)
        .send({ sku, color });
    expect((await search('24CMOW001', 'Чёрный')).body).toEqual({
      state: 'not-found',
    });
    expect((await search(record.sku, 'Чёрно-белый')).body).toEqual({
      state: 'not-found',
    });
    const found = await search(record.sku.toLowerCase(), ' черный ').expect(
      200,
    );
    expect(found.body).toEqual({
      state: 'ready',
      origin: host,
      frames: record.frames.map((f) => f.url),
    });
    expect(found.text).not.toContain('договор');
    const csp = found.headers['content-security-policy'] as string;
    expect(csp).toMatch(/connect-src [^;]*supplier\.example\.com/);
    const guest = await direct.get('/api/catalog').expect(200);
    expect(guest.text).not.toContain('supplier');
    const client = request(disabled.app);
    const off = await client
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    const response = await client
      .post(endpoint)
      .set('Authorization', 'Bearer ' + off.body.sessionToken)
      .set('X-CSRF-Token', off.body.csrfToken)
      .send({ sku: record.sku, color: record.color })
      .expect(200);
    expect(response.body).toEqual({ state: 'disabled' });
  } finally {
    enabled.store.close();
    disabled.store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

it('isolates malformed records, rejects internal identifiers and ambiguous releases, and honours separate import switches', () => {
  const product = {
    ...record,
    brand: 'C.P. Company',
    photos: { front: host + '/front.jpg', back: host + '/back.jpg' },
  };
  const parse = (data: unknown[]) =>
    parseInternetSpins(JSON.stringify(data), [host]);
  expect(
    parse([product, { ...product, sku: 'OTHER23', license: '' }]).size,
  ).toBe(1);
  expect(
    parse([product, { ...product, brand: 'c.p. company', license: '' }]).size,
  ).toBe(0);
  expect(parse([product, { ...product, brand: 'Other' }]).size).toBe(2);
  expect(parse([product, { ...product, color: 'Синий' }]).size).toBe(2);
  for (const sku of ['X3408389', '2000000000411', 'US-000392'])
    expect(parse([{ ...product, sku }]).size).toBe(0);
  expect(
    parse([{ ...product, photos: { front: 'https://unknown.example.com/a' } }])
      .size,
  ).toBe(0);
  expect(
    parse([{ ...product, photos: { front: host + '/f', back: host + '/f' } }])
      .size,
  ).toBe(0);
  const read = (spins: boolean, photos: boolean) =>
    [
      ...parseInternetSpins(JSON.stringify([product]), [host], {
        spins,
        photos,
      }).values(),
    ][0];
  expect(read(false, false)).toBeUndefined();
  expect(read(true, false)?.photos).toBeUndefined();
  expect(read(false, true)).toMatchObject({
    frames: [],
    photos: [{ role: 'front' }, { role: 'back' }],
  });
  expect(read(true, true).frames).toHaveLength(12);
  expect(parseInternetSpins('invalid', [host]).size).toBe(0);
});

it('an approved variant works without a search key and never crosses a brand, season or colour', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'supplier-index-'));
  const model = {
    ...record,
    brand: 'Cav Empt',
    sku: 'CES30CS18',
    color: 'Navy',
    photos: {
      front: host + '/a.jpg',
      back: host + '/b.jpg',
      detail: host + '/c.jpg',
    },
  };
  await writeFile(
    path.join(dataDir, 'authorized-spins.json'),
    JSON.stringify([model]),
  );
  const service = createApp({
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    photoImportHosts: 'supplier.example.com',
    photoAutoImport: true,
    photoSpinImport: true,
    allowDemo: false,
    production: false,
  });
  try {
    const client = request.agent(service.app);
    const auth = await client
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    const variant = { brand: 'CAV EMPT', sku: 'ces30cs18', color: 'navy' };
    const lookup = (fields: object) =>
      client
        .post('/api/admin/internet-spin')
        .set('X-CSRF-Token', auth.body.csrfToken)
        .send({ ...variant, ...fields });
    const result = await lookup({}).expect(200);
    expect(result.body).toMatchObject({
      state: 'ready',
      photos: [{ role: 'front' }, { role: 'back' }, { role: 'detail' }],
    });
    expect(result.body.frames).toHaveLength(12);
    expect(result.text).not.toContain('договор');
    for (const fields of [
      { brand: 'Other' },
      { color: 'Blue' },
      { sku: 'CES29CS18' },
      { brand: undefined },
    ])
      expect((await lookup(fields).expect(200)).body).toEqual({
        state: 'not-found',
      });
    await lookup({ sku: 'X3408389' }).expect(400);
    const card = {
      name: 'Тест',
      brand: 'Cav Empt',
      category: 'Одежда',
      price: 1000,
      hasSizes: true,
      stock: { L: 1 },
      images: [],
      published: false,
      isDemo: false,
    };
    const token = auth.body.csrfToken;
    const saved = await client
      .post('/api/admin/products')
      .set('X-CSRF-Token', token)
      .send({ ...card, manufacturerSku: model.sku })
      .expect(201);
    const id = saved.body.id;
    expect(service.store.get(id)).not.toHaveProperty('manufacturerSku');
    expect(
      (await client.get('/api/admin/products')).body.manufacturerSkus[id],
    ).toBe(model.sku);
    const update = (version: number, manufacturerSku: string | null) =>
      client
        .put('/api/admin/products/' + id)
        .set('X-CSRF-Token', token)
        .send({ ...card, manufacturerSku, version });
    await update(1, 'X3408389').expect(400);
    await update(3, null).expect(409);
    expect(
      (await client.get('/api/admin/products')).body.manufacturerSkus[id],
    ).toBe(model.sku);
    await update(1, null).expect(200);
    expect(
      (await client.get('/api/admin/products')).body.manufacturerSkus[id],
    ).toBeUndefined();
  } finally {
    service.store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

const shoe = {
  ...record,
  brand: 'Example Sport',
  presentation: 'pair',
  licensed: true,
  evidence: 'real-ordered',
};
it('requires explicit rights and real photography; refuses ambiguous shoes', () => {
  for (const data of [
    [{ ...shoe, licensed: false }],
    [{ ...shoe, evidence: 'illustration' }],
    [{ ...shoe, presentation: 'unknown' }],
    [shoe, { ...shoe, brand: 'example  sport' }],
  ]) {
    expect(parseInternetSpins(JSON.stringify(data), [host]).size).toBe(0);
  }
});
it('matches only exact footwear and returns ordered angles without contractual details', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'shoe-'));
  await writeFile(
    path.join(dataDir, 'authorized-spins.json'),
    JSON.stringify([{ ...shoe, aliases: ['An Exact Model'] }]),
  );
  const app = createApp({
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    photoImportHosts: 'supplier.example.com',
    photoSpinImport: true,
    allowDemo: false,
    production: false,
  });
  try {
    const client = request(app.app);
    const auth = await client
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    const post = (body: object) =>
      client
        .post('/api/admin/internet-spin')
        .set('Authorization', 'Bearer ' + auth.body.sessionToken)
        .set('X-CSRF-Token', auth.body.csrfToken)
        .send(body);
    const { sku, color, brand, presentation } = shoe;
    const q = { sku, color, brand, presentation };
    for (const body of [
      { sku, color },
      { ...q, brand: 'Other' },
      { ...q, color: 'Синий' },
      { ...q, presentation: 'left-shoe' },
      { ...q, sku: sku + '0' },
    ]) {
      expect((await post(body)).body).toEqual({ state: 'not-found' });
    }
    await post({ ...q, licensed: true }).expect(400);
    const res = await post({ ...q, brand: 'example  sport' }).expect(200);
    expect(res.body).toEqual({
      state: 'ready',
      origin: host,
      frames: shoe.frames.map((f) => f.url),
      shoe: {
        identity: {
          brand,
          manufacturerStyle: sku,
          manufacturerColor: color,
          presentation,
        },
        licensed: true,
        evidence: 'real-ordered',
        angles: shoe.frames.map((f) => f.angle),
        label: 'Фото модели',
      },
    });
    const alias = { brand, color, presentation, name: ' an Exact   Model ' };
    expect((await post(alias).expect(200)).body).toEqual(res.body);
    expect(
      (await post({ ...alias, name: 'An Exact' }).expect(200)).body,
    ).toEqual({ state: 'not-found' });
    await post({ ...alias, sku }).expect(400);
    expect(res.text).not.toContain('договор');
  } finally {
    app.store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

it('rejects shared supplier aliases even when one matching SKU has invalid angles', () => {
  const aliases = ['An Exact Model'];
  const first = { ...shoe, aliases };
  const second = {
    ...shoe,
    sku: 'ALIAS002',
    aliases,
    frames: shoe.frames.map((f) => ({ ...f, angle: f.angle / 2 })),
  };
  expect(parseInternetSpins(JSON.stringify([first]), [host]).size).toBe(2);
  expect(parseInternetSpins(JSON.stringify([first, second]), [host]).size).toBe(
    1,
  );
});
