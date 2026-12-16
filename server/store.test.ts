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
function setup() {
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
