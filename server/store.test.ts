import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { Store } from './database';
import { mountStoreRoutes, readStoreSettings } from './store';
import type { Product } from '../shared/types';

const paths: string[] = [];
afterEach(() => {
  for (const dir of paths.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function setup(priceLocked?: (id: string) => boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'vitrina-store-'));
  paths.push(dir);
  const store = new Store(dir);
  const app = express();
  app.use(express.json());
  mountStoreRoutes(
    app,
    store,
    { publicUrl: 'https://example.test' },
    (req, res, next) => {
      if (req.get('x-test-owner') === 'true') next();
      else res.sendStatus(403);
    },
    priceLocked,
  );
  const seed = (id: string, extra: Partial<Product> = {}) =>
    store.write(
      {
        brand: 'US?',
        name: 'Свитшот',
        category: 'Свитшоты',
        price: 24990,
        hasSizes: true,
        sizes: ['L'],
        stock: { L: 1 },
        published: true,
        isDemo: false,
        images: ['/fixture.webp'],
        ...extra,
      },
      id,
    );
  return { app, store, seed };
}

it('keeps defaults and other settings, requires owner, and refuses stale writes', async () => {
  const { app, store } = setup();
  store.setSetting('manager', 'usmanagerus');
  expect(readStoreSettings(store).address).toBe('Проспект Революции, 38');
  await request(app).get('/api/admin/store').expect(403);
  const save = (version: number) =>
    request(app)
      .put('/api/admin/store')
      .set('x-test-owner', 'true')
      .send({ value: { hours: '12:00–20:00' }, version });
  await save(0).expect(200);
  await save(0).expect(409);
  expect(readStoreSettings(store).hours).toBe('12:00–20:00');
  expect(store.setting('manager')).toBe('usmanagerus');
  store.db.close();
});

it('keeps private collections and unpublished products out of public requests', async () => {
  const { app, store, seed } = setup();
  seed('available');
  seed('draft', { published: false });
  const save = (data: object) =>
    request(app)
      .post('/api/admin/store/collections')
      .set('x-test-owner', 'true')
      .send(data);
  const input = {
    title: 'Образ целиком',
    productIds: ['draft', 'available', 'available'],
    coverProductId: 'draft',
    published: false,
    version: 0,
  };
  const created = (await save(input).expect(200)).body.collection;
  await request(app)
    .get('/api/collections/' + created.id)
    .expect(404);
  await save({ ...created, published: true }).expect(200);
  const current = (
    await request(app)
      .get('/api/collections/' + created.id)
      .expect(200)
  ).body.collection;
  expect(current.products.map((p: Product) => p.id)).toEqual(['available']);
  expect(current).not.toHaveProperty('coverProductId');
  await save({ ...created, published: false }).expect(409);
  store.db.close();
});

it('replays a lost create response without duplicating a collection', async () => {
  const { app, store, seed } = setup();
  seed('available');
  const data = {
    title: 'Поступление',
    productIds: ['available'],
    published: true,
    version: 0,
    createKey: randomUUID(),
  };
  const save = (next: object) =>
    request(app)
      .post('/api/admin/store/collections')
      .set('x-test-owner', 'true')
      .send(next);
  const created = (await save(data).expect(200)).body.collection;
  expect((await save(data).expect(200)).body.collection).toEqual(created);
  await save({ ...data, title: 'Другой образ' }).expect(409);
  expect(
    (
      await request(app)
        .get('/api/admin/store')
        .set('x-test-owner', 'true')
        .expect(200)
    ).body.collections,
  ).toHaveLength(1);
  store.db.close();
});

it('features one available product, updates the actual prices and hides ineligible or cleared sales', async () => {
  const { app, store, seed } = setup();
  const url = '/api/admin/store/sale';
  const save = (body: object) =>
    request(app).put(url).set('x-test-owner', 'true').send(body);
  const local = seed('local');
  const draft = seed('draft', { published: false });
  const imageLess = seed('image-less', { images: [] });
  const demo = seed('demo', { isDemo: true });
  const body = {
    productId: local.id,
    productVersion: local.version,
    version: 0,
    oldPrice: 25000,
    price: 20000,
  };
  try {
    await request(app).get(url).expect(403);
    await request(app).put(url).send(body).expect(403);
    const state = (
      await request(app).get(url).set('x-test-owner', 'true').expect(200)
    ).body;
    expect(state.products.map((p: Product) => p.id)).toEqual([local.id]);
    for (const ineligible of [draft, imageLess, demo])
      await save({
        ...body,
        productId: ineligible.id,
        productVersion: ineligible.version,
      }).expect(400);
    await save({ ...body, oldPrice: 20000 }).expect(400);
    await save({ ...body, price: 19999.5 }).expect(400);
    await save({ ...body, productVersion: local.version + 1 }).expect(409);
    expect(readStoreSettings(store).saleProductId).toBeUndefined();
    await save(body).expect(200);
    expect(readStoreSettings(store).saleProductId).toBe(local.id);
    expect(store.get(local.id)).toMatchObject({
      price: 20000,
      oldPrice: 25000,
      stock: local.stock,
      images: local.images,
      published: true,
    });
    await save(body).expect(409);
    const next = store.get(local.id)!;
    store.write({ ...next, stock: { L: 0 } }, local.id, next.version);
    expect(readStoreSettings(store).saleProductId).toBeUndefined();
    await request(app)
      .put('/api/admin/store/sale')
      .set('x-test-owner', 'true')
      .send({ productId: null, version: 1 })
      .expect(200);
    expect(store.get(local.id)?.price).toBe(20000);
  } finally {
    store.db.close();
  }
});

it('does not override Saby pricing but can feature an existing Saby discount', async () => {
  const { app, store, seed } = setup((id) => id === 'saby');
  const p = seed('saby', { images: ['/front.webp', '/back.webp'] });
  const save = (extra: object) =>
    request(app)
      .put('/api/admin/store/sale')
      .set('x-test-owner', 'true')
      .send({
        productId: p.id,
        productVersion: p.version,
        version: 0,
        ...extra,
      });
  try {
    await save({ price: 10000, oldPrice: 12500 }).expect(409);
    expect(readStoreSettings(store).saleProductId).toBeUndefined();
    expect(store.get(p.id)?.price).toBe(p.price);
    await save({ oldPrice: 30000, image: '/foreign.webp' }).expect(400);
    await save({ price: p.price, oldPrice: 30000, image: '/back.webp' }).expect(
      200,
    );
    expect(readStoreSettings(store)).toMatchObject({
      saleProductId: p.id,
      saleImage: '/back.webp',
    });
    expect(store.get(p.id)).toMatchObject({
      price: p.price,
      oldPrice: 30000,
      images: p.images,
      published: true,
    });
    const updated = store.get(p.id)!;
    store.write({ ...updated, images: ['/front.webp'] }, p.id, updated.version);
    expect(readStoreSettings(store)).toMatchObject({ saleProductId: p.id });
    expect(readStoreSettings(store).saleImage).toBeUndefined();
    await request(app)
      .put('/api/admin/store/sale')
      .set('x-test-owner', 'true')
      .send({ productId: null, version: 1 })
      .expect(200);
    expect(readStoreSettings(store).saleProductId).toBeUndefined();
    expect(store.get(p.id)).toMatchObject({
      price: p.price,
      oldPrice: 30000,
      published: true,
    });
  } finally {
    store.db.close();
  }
});
