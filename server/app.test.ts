import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { createApp, type Config } from './app';
import { demoProducts } from '../src/catalog';
import { makeBackup } from '../scripts/backup';
import { restoreBackup } from '../scripts/restore';
import { verifyInitData } from './auth';
import { Store } from './database';
import { DatabaseSync } from 'node:sqlite';
import { mkdir } from 'node:fs/promises';
import { NO_SIZE } from '../shared/types';

const token = 'test-only-bot-token-not-a-real-credential';
export function signInitData(
  id = 1001,
  date = Math.floor(Date.now() / 1000),
  bot = token,
) {
  const p = new URLSearchParams({
    auth_date: String(date),
    query_id: 'test-query',
    user: JSON.stringify({ id, first_name: 'Тестовый сотрудник' }),
  });
  const check = [...p.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(bot).digest();
  p.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vitrina-api-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const config: Config = {
    dataDir: path.join(directory, 'data'),
    botToken: token,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'test_manager',
    allowDemo: true,
    production: false,
    seed: demoProducts,
  };
  const value = createApp(config);
  cleanups.push(() => value.store.close());
  const agent = request.agent(value.app);
  const auth = await agent
    .post('/api/auth/telegram')
    .send({ initData: signInitData() })
    .expect(200);
  const csrf = auth.body.csrfToken as string;
  return { ...value, agent, csrf, config, directory };
}
async function upload(
  agent: ReturnType<typeof request.agent>,
  csrf: string,
  color = 'white',
) {
  const buffer = await sharp({
    create: { width: 64, height: 64, channels: 3, background: color },
  })
    .jpeg()
    .toBuffer();
  return agent
    .post('/api/admin/images')
    .set('X-CSRF-Token', csrf)
    .attach('image', buffer, 'photo.jpg')
    .expect(201);
}
const input = (image: string) => ({
  name: 'Тестовая куртка',
  brand: 'Без бренда',
  category: 'Одежда',
  price: 9900,
  oldPrice: 12900,
  hasSizes: true,
  images: [image],
  stock: { M: 2, L: 0 },
  published: true,
  isDemo: false,
});

describe('Telegram и права доступа', () => {
  it('US WINTER: staff/CSRF, глобальная настройка по умолчанию и сохранение после restart', async () => {
    const { app, agent, csrf, store, config } = await setup();
    const initial = store.list().map((p) => ({
      id: p.id,
      sku: p.sku,
      price: p.price,
      stock: p.stock,
      images: p.images,
    }));
    expect(
      (await request(app).get('/api/catalog')).body.settings.winterSnow,
    ).toBe(true);
    await request(app)
      .put('/api/admin/appearance')
      .send({ winterSnow: false })
      .expect(401);
    await agent
      .put('/api/admin/appearance')
      .send({ winterSnow: false })
      .expect(403);
    await agent
      .put('/api/admin/appearance')
      .set('X-CSRF-Token', csrf)
      .send({ winterSnow: 'false' })
      .expect(400);
    await agent
      .put('/api/admin/appearance')
      .set('X-CSRF-Token', csrf)
      .send({ winterSnow: false })
      .expect(200);
    expect(
      (await request(app).get('/api/catalog')).body.settings.winterSnow,
    ).toBe(false);
    expect((await agent.get('/api/admin/products')).body.winterSnow).toBe(
      false,
    );
    store.close();
    const restarted = createApp(config);
    cleanups.push(() => restarted.store.close());
    expect(
      (await request(restarted.app).get('/api/catalog')).body.settings
        .winterSnow,
    ).toBe(false);
    expect(
      restarted.store.list().map((p) => ({
        id: p.id,
        sku: p.sku,
        price: p.price,
        stock: p.stock,
        images: p.images,
      })),
    ).toEqual(initial);
    expect(restarted.store.db.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 3,
    });
  });

  it('отклоняет подмену подписи, устаревшие и будущие данные, повторяющиеся поля', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(verifyInitData(signInitData(), token).id).toBe(1001);
    for (const raw of [
      signInitData().replace('1001', '1002'),
      signInitData(1001, now - 301),
      signInitData(1001, now + 31),
      signInitData() + '&auth_date=' + now,
    ])
      expect(() => verifyInitData(raw, token)).toThrow();
  });
  it('защищает все операции от гостя, постороннего Telegram ID, CSRF и чужого Origin', async () => {
    const { app, agent, csrf } = await setup();
    for (const url of [
      '/api/admin/products',
      '/api/admin/images',
      '/api/admin/settings',
      '/api/admin/tags/brands',
    ])
      await request(app).post(url).send({}).expect(401);
    await request(app).get('/api/admin/products').expect(401);
    const outsider = request.agent(app);
    const auth = await outsider
      .post('/api/auth/telegram')
      .send({ initData: signInitData(2002) })
      .expect(200);
    await outsider.get('/api/admin/products').expect(403);
    await outsider
      .post('/api/admin/products')
      .set('X-CSRF-Token', auth.body.csrfToken)
      .send({})
      .expect(403);
    await agent.post('/api/admin/products').send({}).expect(403);
    await agent
      .post('/api/admin/products')
      .set('X-CSRF-Token', 'z'.repeat(64))
      .send({})
      .expect(403);
    await agent
      .put('/api/admin/settings')
      .set('X-CSRF-Token', csrf)
      .set('Origin', 'https://evil.example')
      .send({ manager: 'evil_manager' })
      .expect(403);
    await request(app)
      .post('/api/auth/telegram')
      .send({ initData: 'user=1001' })
      .expect(401);
  });
  it('поддерживает ограниченную сессию для WebView без cookie и logout', async () => {
    const { app } = await setup();
    const auth = await request(app)
      .post('/api/auth/telegram')
      .send({ initData: signInitData() })
      .expect(200);
    const bearer = auth.body.sessionToken;
    await request(app)
      .get('/api/admin/products')
      .set('Authorization', `Bearer ${bearer}`)
      .expect(200);
    await request(app)
      .post('/api/logout')
      .set('Authorization', `Bearer ${bearer}`)
      .set('X-CSRF-Token', auth.body.csrfToken)
      .expect(200);
    await request(app)
      .get('/api/admin/products')
      .set('Authorization', `Bearer ${bearer}`)
      .expect(401);
  });
});
describe('Ассортимент, фотографии и оформление', () => {
  it('создаёт, редактирует, скрывает, публикует и удаляет реальный товар', async () => {
    const { agent, csrf, app } = await setup();
    const photo = await upload(agent, csrf);
    const p = (
      await agent
        .post('/api/admin/products')
        .set('X-CSRF-Token', csrf)
        .send(input(photo.body.url))
        .expect(201)
    ).body;
    expect(p.sku).toMatch(/^US-\d{6,}$/);
    expect(p.sizes).toEqual(['M', 'L']);
    expect(p.availability).toBe('available');
    const catalog = await request(app).get('/api/catalog').expect(200);
    expect(catalog.body.products).toHaveLength(1);
    expect(catalog.body.products[0].isDemo).toBe(false);
    const changed = await agent
      .put(`/api/admin/products/${p.id}`)
      .set('X-CSRF-Token', csrf)
      .send({
        ...input(photo.body.url),
        price: 8900,
        published: false,
        version: p.version,
      })
      .expect(200);
    expect((await request(app).get('/api/catalog')).body.products).toHaveLength(
      0,
    );
    await agent
      .put(`/api/admin/products/${p.id}`)
      .set('X-CSRF-Token', csrf)
      .send({ ...input(photo.body.url), version: p.version })
      .expect(409);
    const published = await agent
      .put(`/api/admin/products/${p.id}`)
      .set('X-CSRF-Token', csrf)
      .send({ ...input(photo.body.url), version: changed.body.version })
      .expect(200);
    await agent
      .delete(`/api/admin/products/${p.id}`)
      .set('X-CSRF-Token', csrf)
      .send({ version: published.body.version })
      .expect(200);
    expect((await request(app).get('/api/catalog')).body.products).toHaveLength(
      0,
    );
  });
  it('оптимизирует фотографии и отвергает поддельные файлы и неподтверждённые ссылки', async () => {
    const { agent, csrf, config } = await setup();
    await agent
      .post('/api/admin/images')
      .set('X-CSRF-Token', csrf)
      .attach('image', Buffer.from('<svg onload="alert(1)"></svg>'), 'bad.jpg')
      .expect(400);
    const avif = await sharp({
      create: { width: 20, height: 30, channels: 3, background: 'white' },
    })
      .avif()
      .toBuffer();
    await agent
      .post('/api/admin/images')
      .set('X-CSRF-Token', csrf)
      .attach('image', avif, 'photo.avif')
      .expect(201);
    const image = await upload(agent, csrf);
    expect(image.body.url).toMatch(/^\/uploads\/[a-f0-9-]+\.webp$/);
    const meta = await sharp(
      await readFile(path.join(config.dataDir, image.body.url.slice(1))),
    ).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(64);
    expect(meta.exif).toBeUndefined();
    await agent
      .post('/api/admin/products')
      .set('X-CSRF-Token', csrf)
      .send(input('/uploads/not-present.webp'))
      .expect(400);
    await agent
      .post('/api/admin/products')
      .set('X-CSRF-Token', csrf)
      .send(input('/images/coat.jpg'))
      .expect(400);
    await agent
      .post('/api/admin/products')
      .set('X-CSRF-Token', csrf)
      .send({ ...input(image.body.url), price: -1 })
      .expect(400);
    await agent
      .post('/api/admin/products')
      .set('X-CSRF-Token', csrf)
      .send({ ...input(image.body.url), stock: { M: -1 } })
      .expect(400);
  });
  it('проверяет цены и остатки, не резервирует товар и формирует полный текст', async () => {
    const { agent, csrf, app, store } = await setup();
    const photo = await upload(agent, csrf);
    const p = (
      await agent
        .post('/api/admin/products')
        .set('X-CSRF-Token', csrf)
        .send(input(photo.body.url))
    ).body;
    const quote = await request(app)
      .post('/api/cart/quote')
      .send({
        items: [{ id: p.id, size: 'M', quantity: 2, expectedPrice: 9900 }],
      })
      .expect(200);
    expect(quote.body.ok).toBe(true);
    expect(quote.body.total).toBe(19800);
    expect(quote.body.message).toContain(p.sku);
    expect(quote.body.message).toContain('Размер: M');
    expect(quote.body.message).toContain(`?product=${p.id}`);
    expect(new URL(quote.body.url).searchParams.get('text')).toBe(
      quote.body.message,
    );
    expect(store.get(p.id)!.stock.M).toBe(2);
    await agent
      .patch(`/api/admin/products/${p.id}/stock`)
      .set('X-CSRF-Token', csrf)
      .send({ version: p.version, stock: { M: 0, L: 0 } })
      .expect(200);
    const unavailable = await request(app)
      .post('/api/cart/quote')
      .send({
        items: [{ id: p.id, size: 'M', quantity: 1, expectedPrice: 8900 }],
      })
      .expect(200);
    expect(unavailable.body.ok).toBe(false);
    expect(unavailable.body.url).toBeNull();
    expect(unavailable.body.issues).toHaveLength(2);
    expect(store.get(p.id)!.availability).toBe('sold_out');
    await request(app)
      .post('/api/cart/quote')
      .send({ items: [{ id: p.id, size: '__proto__', quantity: 1 }] })
      .expect(200)
      .expect((r) => expect(r.body.ok).toBe(false));
    await request(app)
      .post('/api/cart/quote')
      .send({
        items: [
          { id: p.id, size: 'M', quantity: 1 },
          { id: p.id, size: 'M', quantity: 1 },
        ],
      })
      .expect(400);
  });
  it('отделяет демо, проверяет скрытые и удалённые товары и смешанные корзины', async () => {
    const { app, store } = await setup();
    expect((await request(app).get('/api/catalog')).body.products).toHaveLength(
      0,
    );
    expect(
      (await request(app).get('/api/catalog?mode=demo')).body.products,
    ).toHaveLength(8);
    const p = store.get('nk-01')!;
    store.write({ ...p, published: false }, p.id, p.version);
    const hidden = await request(app)
      .post('/api/cart/quote')
      .send({ items: [{ id: p.id, size: '42', quantity: 1 }] })
      .expect(200);
    expect(hidden.body.ok).toBe(false);
    const removed = await request(app)
      .post('/api/cart/quote')
      .send({ items: [{ id: 'missing', size: 'M', quantity: 1 }] })
      .expect(200);
    expect(removed.body.ok).toBe(false);
  });
  it('управляет справочниками и username менеджера с сервера', async () => {
    const { agent, csrf, app, store } = await setup();
    await agent
      .post('/api/admin/tags/brands')
      .set('X-CSRF-Token', csrf)
      .send({ name: 'Новый бренд' })
      .expect(201);
    await agent
      .put('/api/admin/tags/brands')
      .set('X-CSRF-Token', csrf)
      .send({ name: 'Новый бренд', newName: 'Переименованный' })
      .expect(200);
    expect(store.tags('brands')).toContain('Переименованный');
    await agent
      .delete('/api/admin/tags/brands')
      .set('X-CSRF-Token', csrf)
      .send({ name: 'Переименованный' })
      .expect(200);
    await agent
      .delete('/api/admin/tags/brands')
      .set('X-CSRF-Token', csrf)
      .send({ name: 'НЕ УКАЗАН' })
      .expect(409);
    await agent
      .put('/api/admin/settings')
      .set('X-CSRF-Token', csrf)
      .send({ manager: 'new_manager' })
      .expect(200);
    expect((await request(app).get('/api/catalog')).body.settings.manager).toBe(
      'new_manager',
    );
    await agent
      .put('/api/admin/settings')
      .set('X-CSRF-Token', csrf)
      .send({ manager: 'https://evil.example' })
      .expect(400);
  });
  it('сохраняет товары и фото после перезапуска, делает и восстанавливает проверяемую копию', async () => {
    const { agent, csrf, config, directory, store } = await setup();
    const photo = await upload(agent, csrf);
    const p = (
      await agent
        .post('/api/admin/products')
        .set('X-CSRF-Token', csrf)
        .send(input(photo.body.url))
    ).body;
    const snapshot = await makeBackup(
      config.dataDir,
      path.join(directory, 'backups'),
    );
    store.close();
    const restarted = createApp(config);
    cleanups.push(() => restarted.store.close());
    expect(restarted.store.get(p.id)?.sku).toBe(p.sku);
    const target = path.join(directory, 'restored');
    await restoreBackup(snapshot, target);
    const restored = createApp({ ...config, dataDir: target, seed: undefined });
    cleanups.push(() => restored.store.close());
    expect(restored.store.get(p.id)?.price).toBe(9900);
    expect(await readFile(path.join(target, photo.body.url.slice(1)))).toEqual(
      await readFile(path.join(config.dataDir, photo.body.url.slice(1))),
    );
    expect(
      restored.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get(),
    ).toEqual({ n: 0 });
    await expect(restoreBackup(snapshot, target)).rejects.toThrow(
      'пустой каталог',
    );
    await writeFile(path.join(snapshot, photo.body.url.slice(1)), 'corrupted');
    await expect(
      restoreBackup(snapshot, path.join(directory, 'invalid-restore')),
    ).rejects.toThrow('Повреждён');
    expect(restarted.store.get(p.id)).toBeDefined();
  });
});

describe('Упрощённый товар и фото iPhone', () => {
  it('генерирует уникальные неизменяемые артикулы, включая параллельное создание и перезапуск', async () => {
    const { agent, csrf, config, store } = await setup();
    const photo = await upload(agent, csrf);
    const products = await Promise.all(
      Array.from({ length: 8 }, () =>
        agent
          .post('/api/admin/products')
          .set('X-CSRF-Token', csrf)
          .send(input(photo.body.url))
          .expect(201),
      ),
    );
    const skus = products.map((r) => r.body.sku);
    expect(new Set(skus).size).toBe(8);
    for (const sku of skus) expect(sku).toMatch(/^US-\d{6,}$/);
    const p = products[0].body;
    await agent
      .post('/api/admin/products')
      .set('X-CSRF-Token', csrf)
      .send({ ...input(photo.body.url), sku: 'FORGED' })
      .expect(400);
    await agent
      .put(`/api/admin/products/${p.id}`)
      .set('X-CSRF-Token', csrf)
      .send({ ...input(photo.body.url), version: p.version, sku: 'FORGED' })
      .expect(400);
    const changed = await agent
      .put(`/api/admin/products/${p.id}`)
      .set('X-CSRF-Token', csrf)
      .send({
        ...input(photo.body.url),
        version: p.version,
        name: 'Другое название',
      })
      .expect(200);
    expect(changed.body.sku).toBe(p.sku);
    store.close();
    const restarted = createApp(config);
    cleanups.push(() => restarted.store.close());
    const after = restarted.store.write(input(photo.body.url));
    expect(skus).not.toContain(after.sku);
  });
  it('удаляет старые поля миграцией v1 → v2, сохраняя артикул, остаток и данные после повторного запуска', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'vitrina-v1-'));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const db = new DatabaseSync(path.join(directory, 'store.sqlite'));
    db.exec(
      'CREATE TABLE products(id TEXT PRIMARY KEY,sku TEXT UNIQUE NOT NULL,data TEXT NOT NULL); PRAGMA user_version=1;',
    );
    const { hasSizes, ...legacy } = demoProducts[7];
    const p = {
      ...legacy,
      sku: 'US-000099',
      description: 'Старое описание',
      condition: 'Старое состояние',
      sizes: ['Единый'],
      stock: { Единый: 7 },
    };
    db.prepare('INSERT INTO products(id,sku,data) VALUES(?,?,?)').run(
      p.id,
      p.sku,
      JSON.stringify(p),
    );
    db.close();
    const migrated = new Store(directory);
    expect(migrated.get(p.id)).toMatchObject({
      sku: p.sku,
      hasSizes: false,
      sizes: [],
      stock: { [NO_SIZE]: 7 },
    });
    expect(migrated.get(p.id)).not.toHaveProperty('description');
    expect(migrated.get(p.id)).not.toHaveProperty('condition');
    expect(
      migrated.write({ ...input('/images/bag.jpg'), isDemo: true }).sku,
    ).toBe('US-000100');
    migrated.close();
    const reopened = new Store(directory);
    expect(reopened.get(p.id)?.sku).toBe(p.sku);
    reopened.close();
  });
  it('проверяет товары без размеров, остатки и обращение к менеджеру по актуальным данным', async () => {
    const { agent, csrf, app } = await setup();
    const photo = await upload(agent, csrf);
    const p = (
      await agent
        .post('/api/admin/products')
        .set('X-CSRF-Token', csrf)
        .send({
          ...input(photo.body.url),
          hasSizes: false,
          stock: { [NO_SIZE]: 3 },
        })
        .expect(201)
    ).body;
    expect(p.sizes).toEqual([]);
    const aliases = await request(app)
      .post('/api/cart/quote')
      .send({
        items: [
          { id: p.id, size: NO_SIZE, quantity: 1 },
          { id: p.id, size: 'Единый', quantity: 1 },
        ],
      })
      .expect(200);
    expect(aliases.body.ok).toBe(false);
    expect(aliases.body.url).toBeNull();

    const q = await request(app)
      .post('/api/cart/quote')
      .send({
        items: [{ id: p.id, size: NO_SIZE, quantity: 2, expectedPrice: 9900 }],
      })
      .expect(200);
    expect(q.body.ok).toBe(true);
    expect(q.body.total).toBe(19800);
    expect(q.body.message).toContain('Размер: не требуется');
    expect(q.body.message).toContain(p.sku);
    const invalid = await request(app)
      .post('/api/cart/quote')
      .send({ items: [{ id: p.id, size: 'M', quantity: 1 }] })
      .expect(200);
    expect(invalid.body.ok).toBe(false);
    const inquiry = await request(app)
      .post(`/api/products/${p.id}/inquiry`)
      .send({})
      .expect(200);
    expect(inquiry.body.message).toContain(p.sku);
    expect(inquiry.body.message).toContain('Без размера');
    expect(new URL(inquiry.body.url).searchParams.get('text')).toBe(
      inquiry.body.message,
    );
    await agent
      .patch(`/api/admin/products/${p.id}/stock`)
      .set('X-CSRF-Token', csrf)
      .send({ version: p.version, stock: { [NO_SIZE]: 0 } })
      .expect(200);
    expect(
      (
        await request(app)
          .post('/api/cart/quote')
          .send({ items: [{ id: p.id, size: NO_SIZE, quantity: 1 }] })
      ).body.ok,
    ).toBe(false);
    await agent
      .patch(`/api/admin/products/${p.id}/stock`)
      .set('X-CSRF-Token', csrf)
      .send({ version: 2, stock: { M: 2 } })
      .expect(400);
  });
  it('быстро меняет цену и скидку, не меняет фото/артикул и защищает endpoint', async () => {
    const { agent, csrf, app } = await setup();
    const photo = await upload(agent, csrf);
    const p = (
      await agent
        .post('/api/admin/products')
        .set('X-CSRF-Token', csrf)
        .send(input(photo.body.url))
    ).body;
    await request(app)
      .patch(`/api/admin/products/${p.id}/price`)
      .send({ price: 1, version: 1 })
      .expect(401);
    await agent
      .patch(`/api/admin/products/${p.id}/price`)
      .send({ price: 1, version: 1 })
      .expect(403);
    const updated = await agent
      .patch(`/api/admin/products/${p.id}/price`)
      .set('X-CSRF-Token', csrf)
      .send({ price: 10900, oldPrice: 13900, version: p.version })
      .expect(200);
    expect(updated.body.sku).toBe(p.sku);
    expect(updated.body.images).toEqual(p.images);
    await agent
      .patch(`/api/admin/products/${p.id}/price`)
      .set('X-CSRF-Token', csrf)
      .send({ price: 10000, version: p.version })
      .expect(409);
    await agent
      .patch(`/api/admin/products/${p.id}/price`)
      .set('X-CSRF-Token', csrf)
      .send({ price: 10000, oldPrice: 5000, version: updated.body.version })
      .expect(400);
    const cleared = await agent
      .patch(`/api/admin/products/${p.id}/price`)
      .set('X-CSRF-Token', csrf)
      .send({ price: 10000, oldPrice: null, version: updated.body.version })
      .expect(200);
    expect(cleared.body.oldPrice).toBeUndefined();
  });
  it('декодирует настоящий HEIC/HEIF и сохраняет детализацию, а не заглушку', async () => {
    const { agent, csrf, config } = await setup();
    const source = await readFile('tests/fixtures/example.heic');
    expect(source.toString('ascii', 4, 8)).toBe('ftyp');
    for (const extension of ['heic', 'heif']) {
      const photo = await agent
        .post('/api/admin/images')
        .set('X-CSRF-Token', csrf)
        .attach('image', source, `iphone.${extension}`)
        .expect(201);
      const output = await readFile(
        path.join(config.dataDir, photo.body.url.slice(1)),
      );
      const meta = await sharp(output).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(1280);
      expect(meta.height).toBe(854);
      expect(meta.exif).toBeUndefined();
      expect((await sharp(output).stats()).channels[0].stdev).toBeGreaterThan(
        10,
      );
    }
    await agent
      .post('/api/admin/images')
      .set('X-CSRF-Token', csrf)
      .attach('image', source.subarray(0, 40), 'broken.heic')
      .expect(400);
  });
});

describe('публичные заявки и прямой диалог менеджера', () => {
  it('кодирует запрос и берёт текущего менеджера из серверных настроек', async () => {
    const { app, store } = await setup();
    store.setSetting('manager', 'usmanagerus');
    const query = 'куртка & кеды + #42 🖤';
    const result = await request(app)
      .post('/api/contact')
      .send({ query })
      .expect(200);
    const url = new URL(result.body.url);
    expect(url.pathname).toBe('/usmanagerus');
    expect(url.searchParams.get('text')).toBe(
      `Здравствуйте! Хочу заказать товар через ВИТРИНА US?\nПоисковый запрос: ${query}`,
    );
    await request(app)
      .post('/api/contact')
      .send({ query: 'x'.repeat(301) })
      .expect(400);
    const splitEmoji = await request(app)
      .post('/api/contact')
      .send({ query: '\ud83d' })
      .expect(200);
    expect(new URL(splitEmoji.body.url).searchParams.get('text')).toContain(
      '�',
    );
    store.setSetting('manager', 'changed_manager');
    expect(
      (await request(app).post('/api/contact').send({})).body.url,
    ).toContain('/changed_manager?text=');
  });
  it('сохраняет неизменяемый снимок, переживает рестарт и восстановление без данных покупателя', async () => {
    const { app, store, config, directory } = await setup();
    const p = demoProducts[0],
      size = p.sizes[0];
    const result = await request(app)
      .post('/api/cart/checkout')
      .send({
        items: [{ id: p.id, size, quantity: 1, expectedPrice: p.price }],
      })
      .expect(200);
    expect(result.body.ok).toBe(true);
    const text = new URL(result.body.url).searchParams.get('text')!;
    const link = text.match(/http:\/\/localhost:3000\/\?order=([a-f0-9]{64})/)!;
    expect(link).toBeTruthy();
    const id = link[1];
    const snapshot = (await request(app).get(`/api/orders/${id}`).expect(200))
      .body;
    expect(snapshot.items[0]).toMatchObject({
      name: p.name,
      sku: p.sku,
      size,
      quantity: 1,
      unitPrice: p.price,
      lineTotal: p.price,
      availability: 'available',
    });
    expect(Object.keys(snapshot).sort()).toEqual([
      'createdAt',
      'expiresAt',
      'id',
      'isDemo',
      'items',
      'total',
    ]);
    expect(store.get(p.id)?.stock[size]).toBe(p.stock[size]);
    for (const method of ['put', 'patch', 'delete'] as const)
      await request(app)
        [method](`/api/orders/${id}`)
        .send({ total: 1 })
        .expect(404);
    const changed = {
      ...store.get(p.id)!,
      price: p.price + 1000,
      stock: { ...p.stock, [size]: 0 },
    };
    store.db
      .prepare('UPDATE products SET data=? WHERE id=?')
      .run(JSON.stringify(changed), p.id);
    const latest = (await request(app).get(`/api/orders/${id}`).expect(200))
      .body;
    expect(latest.total).toBe(p.price);
    expect(latest.items[0].availability).toBe('unavailable');
    const backup = await makeBackup(
      config.dataDir,
      path.join(directory, 'snapshots-backup'),
    );
    store.close();
    const restarted = createApp(config);
    cleanups.push(() => restarted.store.close());
    expect(
      (await request(restarted.app).get(`/api/orders/${id}`).expect(200)).body
        .total,
    ).toBe(p.price);
    const restoredDir = path.join(directory, 'restored-snapshots');
    await restoreBackup(backup, restoredDir);
    const restored = createApp({ ...config, dataDir: restoredDir });
    cleanups.push(() => restored.store.close());
    await request(restored.app).get(`/api/orders/${id}`).expect(200);
    restored.store.db
      .prepare('UPDATE cart_snapshots SET expires=? WHERE id=?')
      .run(Date.now() - 1, id);
    await request(restored.app).get(`/api/orders/${id}`).expect(404);
    expect(
      restored.store.db
        .prepare('SELECT id FROM cart_snapshots WHERE id=?')
        .get(id),
    ).toBeUndefined();
    await request(restored.app).get('/api/orders/guess').expect(404);
  });
  it('не создаёт снимки при изменении цен, нехватке остатков или скрытом товаре', async () => {
    const { app, store } = await setup();
    const p = demoProducts[0],
      size = p.sizes[0];
    for (const item of [
      { id: p.id, size, quantity: 1, expectedPrice: 1 },
      { id: p.id, size, quantity: 99 },
      { id: 'missing', size, quantity: 1 },
    ]) {
      const response = await request(app)
        .post('/api/cart/checkout')
        .send({ items: [item] })
        .expect(200);
      expect(response.body.ok).toBe(false);
      expect(response.body.url).toBeNull();
    }
    expect(
      store.db.prepare('SELECT count(*) AS n FROM cart_snapshots').get(),
    ).toMatchObject({ n: 0 });
  });
  it('ограничивает длинные сообщения, сохраняя все позиции в снимке и поддерживая startapp', async () => {
    const { config, store } = await setup();
    const linked = createApp({ ...config, botUsername: 'configured_test_bot' });
    cleanups.push(() => linked.store.close());
    const items = [];
    for (let i = 0; i < 60; i++) {
      const p = store.write({
        ...demoProducts[0],
        name: `${i} Очень длинное название `.padEnd(170, 'я'),
        stock: { M: 3 },
        hasSizes: true,
      });
      items.push({ id: p.id, size: 'M', quantity: 1, expectedPrice: p.price });
    }
    const checkout = (
      await request(linked.app)
        .post('/api/cart/checkout')
        .send({ items })
        .expect(200)
    ).body;
    expect(checkout.url.length).toBeLessThanOrEqual(3500);
    const message = new URL(checkout.url).searchParams.get('text')!;
    expect(message).toContain('Ещё');
    const deepLink = message.match(
      /https:\/\/t.me\/configured_test_bot\?startapp=o_([A-Za-z0-9_-]+)/,
    )!;
    expect(deepLink).toBeTruthy();
    const id = Buffer.from(deepLink[1], 'base64url').toString();
    const snapshot = (
      await request(linked.app).get(`/api/orders/${id}`).expect(200)
    ).body;
    expect(snapshot.items).toHaveLength(60);
    const inquiry = (
      await request(linked.app)
        .post(`/api/products/${items[0].id}/inquiry`)
        .send({ size: 'M' })
        .expect(200)
    ).body;
    const productLink = new URL(inquiry.url).searchParams
      .get('text')!
      .match(/startapp=p_([A-Za-z0-9_-]+)/)!;
    expect(Buffer.from(productLink[1], 'base64url').toString()).toBe(
      items[0].id,
    );
    await request(linked.app).get(`/api/products/${items[0].id}`).expect(200);
  });
  it('ограничивает частоту чтения заявок и не раскрывает различия идентификаторов', async () => {
    const { app } = await setup();
    for (let i = 0; i < 30; i++)
      await request(app)
        .get(`/api/orders/${'a'.repeat(64)}`)
        .expect(404);
    await request(app)
      .get(`/api/orders/${'b'.repeat(64)}`)
      .expect(429);
  });
});

describe('изолированная обработка фотографий', () => {
  it('не допускает гостя и сохраняет оригинал при выключенном ИИ', async () => {
    const { app, agent, csrf } = await setup();
    const uploaded = await upload(agent, csrf);
    await request(app)
      .post('/api/admin/images/process')
      .send({ image: uploaded.body.url, background: 'white' })
      .expect(401);
    await agent
      .post('/api/admin/images/process')
      .send({ image: uploaded.body.url, background: 'white' })
      .expect(403);
    await agent
      .post('/api/admin/images/process')
      .set('X-CSRF-Token', csrf)
      .send({ image: uploaded.body.url, background: 'white' })
      .expect(503);
    const source = (
      await agent
        .get('/api/admin/images/source')
        .query({ image: uploaded.body.url })
        .expect(200)
    ).body;
    expect(source).toEqual({
      source: uploaded.body.url,
      enabled: false,
      usageMode: 'local',
      hasAlpha: false,
      hasMask: false,
      warnings: [],
    });
    await request(app).get(uploaded.body.url).expect(200);
    await agent
      .post('/api/admin/images/process')
      .set('X-CSRF-Token', csrf)
      .send({ image: '/etc/passwd', background: 'white' })
      .expect(400);
  });
  it('сохраняет alpha и связь с оригиналом, включая backup/restore; при недоступности сервиса не меняет товар', async () => {
    // Deterministic transport fixture, not a model-quality or memory benchmark.
    const { createServer } = await import('node:http');
    const transparent = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 4,
        background: { r: 20, g: 40, b: 60, alpha: 0.5 },
      },
    })
      .webp()
      .toBuffer();
    let hold = false;
    let releaseReply: () => void = () => {};
    let arrived: () => void = () => {};
    const processor = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const reply = () => {
          res.writeHead(200, { 'Content-Type': 'image/webp' });
          res.end(transparent);
        };
        if (hold) {
          releaseReply = reply;
          arrived();
        } else reply();
      });
    });
    await new Promise<void>((resolve) =>
      processor.listen(0, '127.0.0.1', resolve),
    );
    cleanups.push(
      () => new Promise<void>((resolve) => processor.close(() => resolve())),
    );
    const { agent, csrf, config, directory } = await setup();
    const connected = createApp({
      ...config,
      aiUsageMode: 'internal-test',
      aiServiceUrl: `http://127.0.0.1:${(processor.address() as { port: number }).port}`,
    });
    cleanups.push(() => connected.store.close());
    const uploadResult = await upload(agent, csrf);
    const authenticated = request.agent(connected.app);
    const auth = (
      await authenticated
        .post('/api/auth/telegram')
        .send({ initData: signInitData() })
        .expect(200)
    ).body;
    const result = (
      await authenticated
        .post('/api/admin/images/process')
        .set('X-CSRF-Token', auth.csrfToken)
        .send({ image: uploadResult.body.url, background: 'transparent' })
        .expect(201)
    ).body;
    expect(result.source).toBe(uploadResult.body.url);
    const bytes = await readFile(
      path.join(config.dataDir, result.url.slice(1)),
    );
    expect((await sharp(bytes).metadata()).hasAlpha).toBe(true);
    expect(
      (
        await authenticated
          .get('/api/admin/images/source')
          .query({ image: result.url })
      ).body.source,
    ).toBe(uploadResult.body.url);
    await authenticated
      .post('/api/admin/products')
      .set('X-CSRF-Token', auth.csrfToken)
      .send(input(result.url))
      .expect(201);
    const draft = (
      await authenticated
        .post('/api/admin/products')
        .set('X-CSRF-Token', auth.csrfToken)
        .send({ ...input(result.url), published: false })
        .expect(201)
    ).body;
    await authenticated
      .put(`/api/admin/products/${draft.id}`)
      .set('X-CSRF-Token', auth.csrfToken)
      .send({ ...input(result.url), version: draft.version })
      .expect(200);
    expect(connected.store.get(draft.id)?.published).toBe(true);
    expect(connected.store.get(draft.id)?.images).toEqual([result.url]);
    connected.store.setSetting('ai_internal_enabled', '0');
    expect(
      (
        await authenticated
          .get('/api/admin/images/source')
          .query({ image: result.url })
      ).body.enabled,
    ).toBe(false);
    await authenticated
      .post('/api/admin/images/process')
      .set('X-CSRF-Token', auth.csrfToken)
      .send({ image: result.source, background: 'white' })
      .expect(503);
    connected.store.setSetting('ai_internal_enabled', '1');
    const noMode = createApp({
      ...config,
      aiServiceUrl: 'http://127.0.0.1:9000',
    });
    cleanups.push(() => noMode.store.close());
    expect(
      (
        await request(noMode.app)
          .get('/api/admin/images/source')
          .set('Authorization', `Bearer ${auth.sessionToken}`)
          .query({ image: result.url })
      ).body.enabled,
    ).toBe(false);
    hold = true;
    const reached = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const first = authenticated
      .post('/api/admin/images/process')
      .set('X-CSRF-Token', auth.csrfToken)
      .send({ image: result.source, background: 'white' })
      .then((response) => response);
    await reached;
    await authenticated
      .post('/api/admin/images/process')
      .set('X-CSRF-Token', auth.csrfToken)
      .send({ image: result.source, background: 'white' })
      .expect(429);
    releaseReply();
    expect((await first).status).toBe(201);
    hold = false;
    const p = connected.store.write({ ...input(result.url), published: false });
    const backup = await makeBackup(
      config.dataDir,
      path.join(directory, 'ai-backup'),
    );
    const target = path.join(directory, 'ai-restored');
    await restoreBackup(backup, target);
    const restored = new Store(target);
    cleanups.push(() => restored.close());
    expect(restored.get(p.id)?.images).toEqual([result.url]);
    expect(await readFile(path.join(target, result.source.slice(1)))).toEqual(
      await readFile(path.join(config.dataDir, result.source.slice(1))),
    );
    expect(
      restored.db
        .prepare('SELECT source FROM image_variants WHERE path=?')
        .get(result.url),
    ).toMatchObject({ source: result.source });
    await new Promise<void>((resolve) => processor.close(() => resolve()));
    await authenticated
      .post('/api/admin/images/process')
      .set('X-CSRF-Token', auth.csrfToken)
      .send({ image: result.url, background: 'white' })
      .expect(503);
    expect(connected.store.get(p.id)?.images).toEqual([result.url]);
  });
});

it('дополняет существующую SQLite v3 без изменения товаров и настроек и без повышения версии', async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), 'vitrina-v3-extension-'),
  );
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(directory, 'store.sqlite'));
  db.exec(
    'CREATE TABLE products(id TEXT PRIMARY KEY,sku TEXT UNIQUE NOT NULL,data TEXT NOT NULL);CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);PRAGMA user_version=3;',
  );
  const p = {
    ...demoProducts[0],
    id: 'existing-commercial',
    sku: 'EXISTING-123',
    isDemo: false,
    price: 76543,
    stock: { '42': 7 },
  };
  db.prepare('INSERT INTO products(id,sku,data) VALUES(?,?,?)').run(
    p.id,
    p.sku,
    JSON.stringify(p),
  );
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(
    'manager',
    'existing_manager',
  );
  db.close();
  const extended = new Store(directory);
  cleanups.push(() => extended.close());
  expect(extended.get(p.id)).toEqual(p);
  expect(extended.setting('manager')).toBe('existing_manager');
  expect(extended.db.prepare('PRAGMA user_version').get()).toMatchObject({
    user_version: 3,
  });
  expect(
    extended.db
      .prepare("SELECT name FROM sqlite_master WHERE name='image_variants'")
      .get(),
  ).toBeTruthy();
});

describe('СБИС: административный периметр', () => {
  it('не предоставляет гостю/постороннему доступ и сохраняет CSRF/Origin проверки для всех новых команд', async () => {
    const { app, agent, csrf } = await setup();
    for (const endpoint of ['/api/admin/saby', '/api/admin/saby/items'])
      await request(app).get(endpoint).expect(401);
    for (const endpoint of [
      'config',
      'connect',
      'probe',
      'runs',
      'confirm',
      'variants',
      'runs/10000000-0000-4000-8000-000000000001',
    ]) {
      const call = endpoint === 'config' ? 'put' : 'post';
      await request(app)
        [call](`/api/admin/saby/${endpoint}`)
        .send({})
        .expect(401);
      await agent[call](`/api/admin/saby/${endpoint}`).send({}).expect(403);
      await agent[call](`/api/admin/saby/${endpoint}`)
        .set('X-CSRF-Token', csrf)
        .set('Origin', 'https://foreign.example')
        .send({})
        .expect(403);
    }
    await agent
      .post('/api/admin/saby/connect')
      .set('X-CSRF-Token', csrf)
      .send({})
      .expect(409);
    await agent
      .post('/api/admin/saby/confirm')
      .set('X-CSRF-Token', csrf)
      .send({})
      .expect(409);
    const other = request.agent(app);
    const auth = await other
      .post('/api/auth/telegram')
      .send({ initData: signInitData(2002) })
      .expect(200);
    await other.get('/api/admin/saby').expect(403);
    await other
      .post('/api/admin/saby/runs')
      .set('X-CSRF-Token', auth.body.csrfToken)
      .send({ intent: 'full', confirm: true })
      .expect(403);
    const status = await agent.get('/api/admin/saby').expect(200);
    expect(status.body.config.enabled).toBe(false);
    expect(status.body.config.confirmed).toBe(false);
    expect(status.body.configured).toBe(false);
    await agent
      .put('/api/admin/saby/config')
      .set('X-CSRF-Token', csrf)
      .send({ ...status.body.config, confirmed: true })
      .expect(200);
    expect((await agent.get('/api/admin/saby')).body.config.confirmed).toBe(
      false,
    );
  });
});
it('не раздаёт архивные оригиналы СБИС с EXIF; опубликованные WebP остаются доступны', async () => {
  const { app, agent, csrf, config } = await setup();
  const source = '/uploads/' + 'a'.repeat(64) + '-source.bin';
  await writeFile(
    path.join(config.dataDir, source.slice(1)),
    Buffer.from('private-source-with-metadata'),
  );
  await request(app).get(source).expect(404);
  const uploaded = await upload(agent, csrf);
  await request(app).get(uploaded.body.url).expect(200);
});

it('US STONE: маска хранится отдельно, кисти восстанавливают RGB оригинала, публикация и backup/restore сохраняются', async () => {
  const t = await setup();
  const uploaded = await upload(t.agent, t.csrf, 'red');
  const source = uploaded.body.url as string;
  const mask = await sharp({
    create: {
      width: 64,
      height: 64,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .webp()
    .toBuffer();
  const masked = '/uploads/10000000-0000-4000-8000-000000000022-a3.webp';
  await writeFile(path.join(t.config.dataDir, masked.slice(1)), mask);
  t.store.db
    .prepare('INSERT INTO media(path,createdAt) VALUES(?,?)')
    .run(masked, new Date().toISOString());
  t.store.db
    .prepare(
      "INSERT INTO image_variants(path,source,background) VALUES(?,?,'stone')",
    )
    .run(masked, source);
  const original = await readFile(path.join(t.config.dataDir, source.slice(1)));
  await request(t.app).post('/api/admin/images/refine').send({}).expect(401);
  await t.agent.post('/api/admin/images/refine').send({}).expect(403);
  await t.agent
    .post('/api/admin/images/refine')
    .set('X-CSRF-Token', t.csrf)
    .send({
      image: masked,
      background: 'stone',
      strokes: [{ mode: 'restore', radius: 0.1, points: [[2, 0.5]] }],
    })
    .expect(400);
  const result = (
    await t.agent
      .post('/api/admin/images/refine')
      .set('X-CSRF-Token', t.csrf)
      .send({
        image: masked,
        background: 'stone',
        cleanup: 0.5,
        strokes: [{ mode: 'restore', radius: 0.1, points: [[0.5, 0.5]] }],
      })
      .expect(201)
  ).body;
  expect(result.url).toMatch(/-a3\.webp$/);
  const bytes = await readFile(
    path.join(t.config.dataDir, result.url.slice(1)),
  );
  expect((await sharp(bytes).metadata()).hasAlpha).toBe(true);
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const i = (32 * info.width + 32) * 4;
  expect(data[i]).toBeGreaterThan(220);
  expect(data[i + 1]).toBeLessThan(30);
  expect(data[i + 3]).toBe(255);
  expect(data[3]).toBe(0);
  const erased = (
    await t.agent
      .post('/api/admin/images/refine')
      .set('X-CSRF-Token', t.csrf)
      .send({
        image: result.url,
        background: 'white',
        strokes: [{ mode: 'erase', radius: 0.15, points: [[0.5, 0.5]] }],
      })
      .expect(201)
  ).body;
  expect(erased.url).toMatch(/-a4\.webp$/);
  const alpha = await sharp(
    await readFile(path.join(t.config.dataDir, erased.url.slice(1))),
  )
    .extractChannel('alpha')
    .raw()
    .toBuffer();
  expect(alpha[32 * 64 + 32]).toBe(0);
  expect(
    (
      await t.agent
        .get('/api/admin/images/source')
        .query({ image: erased.url })
        .expect(200)
    ).body.source,
  ).toBe(source);
  expect(await readFile(path.join(t.config.dataDir, source.slice(1)))).toEqual(
    original,
  );
  await t.agent
    .post('/api/admin/products')
    .set('X-CSRF-Token', t.csrf)
    .send(input(result.url))
    .expect(201);
  const copy = await makeBackup(
      t.config.dataDir,
      path.join(t.directory, 'v22-backup'),
    ),
    dest = path.join(t.directory, 'v22-restore');
  await restoreBackup(copy, dest);
  const restored = new Store(dest);
  try {
    expect(
      restored.list().some((p) => p.images.includes(result.url) && p.published),
    ).toBe(true);
    expect(restored.db.prepare('PRAGMA user_version').get()).toMatchObject({
      user_version: 3,
    });
    expect(await readFile(path.join(dest, result.url.slice(1)))).toEqual(bytes);
  } finally {
    restored.close();
  }
});

it('protects local Saby availability actions and permits versioned local stock editing only in catalogue mode', async () => {
  const t = await setup();
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'catalogue' });
  const photo = (await upload(t.agent, t.csrf)).body.url as string;
  const p = t.store.write({
    ...input(photo),
    price: 10990.99,
    published: false,
    stockConfirmed: false,
  });
  t.store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:local-test', p.id);
  const body = { action: 'confirm', items: [{ id: p.id, version: p.version }] };
  await request(t.app)
    .post('/api/admin/saby/availability')
    .send(body)
    .expect(401);
  await t.agent.post('/api/admin/saby/availability').send(body).expect(403);
  const confirmed = await t.agent
    .post('/api/admin/saby/availability')
    .set('X-CSRF-Token', t.csrf)
    .send(body)
    .expect(200);
  expect(confirmed.body[0].stockConfirmed).toBe(true);
  let current = t.store.get(p.id)!;
  const stock = Object.fromEntries(
    Object.keys(current.stock).map((size) => [size, 3]),
  );
  await t.agent
    .patch('/api/admin/products/' + p.id + '/stock')
    .set('X-CSRF-Token', t.csrf)
    .send({ version: current.version, stock })
    .expect(200);
  current = t.store.get(p.id)!;
  expect(current.stock).toEqual(stock);
  await t.agent
    .put('/api/admin/products/' + p.id)
    .set('X-CSRF-Token', t.csrf)
    .send({
      ...input(photo),
      price: 10990.99,
      stock,
      published: true,
      version: current.version,
    })
    .expect(200);
  await request(t.app)
    .post('/api/cart/quote')
    .send({
      items: [{ id: p.id, size: 'M', quantity: 1, expectedPrice: 10990.99 }],
    })
    .expect(200);
  current = t.store.get(p.id)!;
  await t.agent
    .post('/api/admin/saby/availability')
    .set('X-CSRF-Token', t.csrf)
    .send({ action: 'sold', items: [{ id: p.id, version: current.version }] })
    .expect(200);
  expect(Object.values(t.store.get(p.id)!.stock).every((n) => n === 0)).toBe(
    true,
  );
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'warehouse' });
  current = t.store.get(p.id)!;
  await t.agent
    .patch('/api/admin/products/' + p.id + '/stock')
    .set('X-CSRF-Token', t.csrf)
    .send({ version: current.version, stock })
    .expect(409);
});

it('confirms local catalogue stock and publishes directly from the product editor', async () => {
  const t = await setup();
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'catalogue' });
  const photo = (await upload(t.agent, t.csrf)).body.url as string;
  const p = t.store.write({
    ...input(photo),
    hasSizes: true,
    stock: { L: 0 },
    stockConfirmed: false,
    published: false,
    color: 'Чёрный',
  });
  t.store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:editor-local', p.id);
  const edit = { ...input(photo), stock: { L: 0 }, version: p.version };
  await t.agent
    .put('/api/admin/products/' + p.id)
    .set('X-CSRF-Token', t.csrf)
    .send(edit)
    .expect(400);
  const response = await t.agent
    .put('/api/admin/products/' + p.id)
    .set('X-CSRF-Token', t.csrf)
    .send({ ...edit, stock: { L: 1 } })
    .expect(200);
  expect(response.body).toMatchObject({
    id: p.id,
    sku: p.sku,
    stock: { L: 1 },
    stockConfirmed: true,
    published: true,
    availability: 'available',
    color: 'Чёрный',
  });
  expect(JSON.parse(t.store.setting('saby_local_' + p.id))).toMatchObject({
    stock: { L: 1 },
    stockConfirmed: true,
  });
});

it('bulk publishes eligible cards, skips incomplete ones and removes selected cards atomically', async () => {
  const t = await setup();
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'catalogue' });
  const photo = (await upload(t.agent, t.csrf)).body.url as string;
  const ready = t.store.write({
    ...input(photo),
    published: false,
    stockConfirmed: true,
  });
  const noPhoto = t.store.write({
    ...input(photo),
    images: [],
    published: false,
  });
  const unknown = t.store.write({
    ...input(photo),
    published: false,
    stockConfirmed: false,
  });
  t.store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:bulk-ready', ready.id);
  const items = [ready, noPhoto, unknown].map(({ id, version }) => ({
    id,
    version,
  }));
  const body = { action: 'publish', items };
  await request(t.app).post('/api/admin/products/bulk').send(body).expect(401);
  await t.agent.post('/api/admin/products/bulk').send(body).expect(403);
  const published = await t.agent
    .post('/api/admin/products/bulk')
    .set('X-CSRF-Token', t.csrf)
    .send(body)
    .expect(200);
  expect(published.body).toEqual({
    done: 2,
    skipped: { 'наличие не подтверждено': 1 },
  });
  expect(t.store.get(ready.id)?.published).toBe(true);
  expect(t.store.get(unknown.id)?.published).toBe(false);
  expect(t.store.get(noPhoto.id)?.published).toBe(true);
  await t.agent
    .post('/api/admin/products/bulk')
    .set('X-CSRF-Token', t.csrf)
    .send({ action: 'delete', items: [items[1], items[0]] })
    .expect(409);
  expect(t.store.get(noPhoto.id)).toBeDefined();
  const current = t.store.get(ready.id)!;
  const removed = await t.agent
    .post('/api/admin/products/bulk')
    .set('X-CSRF-Token', t.csrf)
    .send({
      action: 'delete',
      items: [
        { id: noPhoto.id, version: t.store.get(noPhoto.id)!.version },
        { id: current.id, version: current.version },
      ],
    })
    .expect(200);
  expect(removed.body.done).toBe(2);
  expect(t.store.get(noPhoto.id)?.archivedAt).toBeTruthy();
  expect(t.store.get(ready.id)?.published).toBe(false);
  expect(t.saby.info(ready.id)?.hidden).toBe(2);
  const admin = await t.agent.get('/api/admin/products').expect(200);
  expect(
    admin.body.products.some(
      (p: { id: string; archivedAt?: string }) =>
        p.id === ready.id && p.archivedAt,
    ),
  ).toBe(true);
  expect(
    admin.body.products.some((p: { id: string }) => p.id === unknown.id),
  ).toBe(true);
  expect(
    await readFile(path.join(t.config.dataDir, photo.slice(1))),
  ).toBeTruthy();
});

it('архивирует без потери SKU и восстанавливает только черновиком', async () => {
  const { agent, app, csrf, store } = await setup();
  const url = (await upload(agent, csrf)).body.url as string;
  const p = store.write(input(url));
  await agent
    .delete('/api/admin/products/' + p.id)
    .set('X-CSRF-Token', csrf)
    .send({ version: p.version })
    .expect(200);
  await request(app)
    .get('/api/products/' + p.id)
    .expect(404);
  const archived = store.get(p.id)!;
  expect(archived.archivedAt).toBeTruthy();
  expect(archived.sku).toBe(p.sku);
  await agent
    .post('/api/admin/products/' + p.id + '/restore')
    .set('X-CSRF-Token', csrf)
    .send({ version: archived.version })
    .expect(200);
  expect(store.get(p.id)).toMatchObject({ sku: p.sku, published: false });
  expect(store.get(p.id)?.archivedAt).toBeUndefined();
  await request(app)
    .get('/api/products/' + p.id)
    .expect(404);
});
it('продавец фиксирует продажу одного размера, переповтор не списывает, настройки закрыты', async () => {
  const { agent, app, csrf, store } = await setup();
  const url = (await upload(agent, csrf)).body.url as string;
  const p = store.write({
    ...input(url),
    stock: { M: 2, L: 1 },
    stockConfirmed: true,
  });
  await agent
    .put('/api/admin/staff/2002')
    .set('X-CSRF-Token', csrf)
    .send({ enabled: true })
    .expect(200);
  const seller = request.agent(app);
  const auth = await seller
    .post('/api/auth/telegram')
    .send({ initData: signInitData(2002) })
    .expect(200);
  expect(auth.body.role).toBe('seller');
  const sellerCsrf = auth.body.csrfToken;
  await seller.get('/api/admin/saby').expect(403);
  await seller.get('/api/admin/export').expect(403);
  const endpoint = '/api/admin/products/' + p.id + '/sale';
  const sale = {
    version: p.version,
    size: 'L',
    quantity: 1,
    key: randomUUID(),
  };
  await seller
    .post(endpoint)
    .set('X-CSRF-Token', sellerCsrf)
    .send(sale)
    .expect(200);
  await seller
    .post(endpoint)
    .set('X-CSRF-Token', sellerCsrf)
    .send(sale)
    .expect(200);
  await seller
    .post(endpoint)
    .set('X-CSRF-Token', sellerCsrf)
    .send({ ...sale, size: 'M' })
    .expect(409);
  expect(store.get(p.id)?.stock).toEqual({ M: 2, L: 0 });
  expect(store.get(p.id)?.version).toBe(p.version + 1);
});

it('полное удаление требует прав владельца, архива и точного подтверждения, сохраняя исходные фото и связь СБИС', async () => {
  const { agent, app, csrf, store, saby, config } = await setup();
  const url = (await upload(agent, csrf)).body.url as string;
  const p = store.write(input(url));
  store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:purge', p.id);
  const endpoint = '/api/admin/products/purge';
  const send = (version: number, confirm: number) =>
    agent
      .post(endpoint)
      .set('X-CSRF-Token', csrf)
      .send({ items: [{ id: p.id, version }], confirm });
  await send(p.version, 1).expect(409);
  await agent
    .delete('/api/admin/products/' + p.id)
    .set('X-CSRF-Token', csrf)
    .send({ version: p.version })
    .expect(200);
  const archived = store.get(p.id)!;
  await send(archived.version, 2).expect(400);
  await send(p.version, 1).expect(409);
  await request(app)
    .post(endpoint)
    .send({ items: [{ id: p.id, version: archived.version }], confirm: 1 })
    .expect(401);
  await send(archived.version, 1).expect(200);
  await send(archived.version, 1).expect(409);
  expect(store.get(p.id)).toBeUndefined();
  expect(saby.info(p.id)?.hidden).toBe(2);
  expect(await readFile(path.join(config.dataDir, url.slice(1)))).toBeTruthy();
});

it('не публикует нулевой остаток ни из редактора, ни массово, но принимает L=1 одним запросом', async () => {
  const { agent, app, csrf, store, saby } = await setup();
  saby.saveConfig({ ...saby.config(), inventoryMode: 'catalogue' });
  const photo = (await upload(agent, csrf)).body.url as string;
  const draft = store.write({
    ...input(photo),
    published: false,
    stockConfirmed: true,
    stock: { L: 0 },
  });
  store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:publish-transition', draft.id);
  const post = (body: object) =>
    agent.post('/api/admin/products').set('X-CSRF-Token', csrf).send(body);
  const edit = (stock: Record<string, number>) =>
    agent
      .put('/api/admin/products/' + draft.id)
      .set('X-CSRF-Token', csrf)
      .send({ ...input(photo), version: draft.version, stock });
  await post({ ...input(photo), stock: { L: 0 } }).expect(400);
  const failure = await edit({ L: 0 }).expect(400);
  expect(failure.body.error).toContain('нет в наличии');
  expect(store.get(draft.id)).toMatchObject({
    published: false,
    version: draft.version,
  });
  const result = await agent
    .post('/api/admin/products/bulk')
    .set('X-CSRF-Token', csrf)
    .send({
      action: 'publish',
      items: [{ id: draft.id, version: draft.version }],
    })
    .expect(200);
  expect(result.body).toEqual({ done: 0, skipped: { 'нет в наличии': 1 } });
  await edit({ L: 1 }).expect(200);
  expect(
    (await request(app).get('/api/products/' + draft.id)).body,
  ).toMatchObject({ published: true, stock: { L: 1 }, stockConfirmed: true });
  expect(JSON.parse(store.setting('saby_local_' + draft.id))).toMatchObject({
    stock: { L: 1 },
  });
});

it('быстрый остаток откатывается целиком, если не сохранился локальный снимок СБИС', async () => {
  const { agent, csrf, store, saby } = await setup();
  saby.saveConfig({ ...saby.config(), inventoryMode: 'catalogue' });
  const p = store.write({
    ...input('/images/coat.jpg'),
    published: false,
    stock: { L: 0 },
    stockConfirmed: false,
  });
  store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:quick-stock-rollback', p.id);
  store.db.exec(`CREATE TRIGGER reject_test_stock BEFORE INSERT ON settings
    WHEN NEW.key = 'saby_local_${p.id}' BEGIN SELECT RAISE(ABORT, 'synthetic disk failure'); END`);
  const patch = () =>
    agent
      .patch('/api/admin/products/' + p.id + '/stock')
      .set('X-CSRF-Token', csrf)
      .send({ version: p.version, stock: { L: 1 } });
  await patch().expect(500);
  expect(store.get(p.id)).toEqual(p);
  expect(store.setting('saby_local_' + p.id)).toBe('');
  expect(
    store.db
      .prepare("SELECT id FROM audit WHERE target=? AND action='stock'")
      .get(p.id),
  ).toBeUndefined();
  store.db.exec('DROP TRIGGER reject_test_stock');
  await patch().expect(200);
  expect(store.get(p.id)).toMatchObject({
    version: p.version + 1,
    stock: { L: 1 },
    stockConfirmed: true,
  });
  expect(JSON.parse(store.setting('saby_local_' + p.id))).toMatchObject({
    stock: { L: 1 },
  });
  expect(
    store.db
      .prepare("SELECT id FROM audit WHERE target=? AND action='stock'")
      .get(p.id),
  ).toBeDefined();
});

it('сверяет продажу после входа заново и блокирует отложенную отправку отменённой попытки', async () => {
  const { agent, app, csrf, store } = await setup();
  const url = (await upload(agent, csrf)).body.url as string;
  const p = store.write({
    ...input(url),
    stock: { M: 3 },
    stockConfirmed: true,
  });
  const endpoint = '/api/admin/products/' + p.id + '/sale';
  const reconcile = endpoint + '/reconcile';
  const value = {
    key: randomUUID(),
    version: p.version,
    size: 'M',
    quantity: 1,
  };
  await agent.post(endpoint).set('X-CSRF-Token', csrf).send(value).expect(200);
  const reopened = request.agent(app);
  const auth = await reopened
    .post('/api/auth/telegram')
    .send({ initData: signInitData() })
    .expect(200);
  const token = auth.body.csrfToken;
  await request(app)
    .post(reconcile)
    .send({ ...value, action: 'check' })
    .expect(401);
  for (const action of ['check', 'cancel']) {
    await reopened
      .post(reconcile)
      .set('X-CSRF-Token', token)
      .send({ ...value, action })
      .expect(200, { status: 'recorded' });
  }
  await reopened
    .post(endpoint)
    .set('X-CSRF-Token', token)
    .send(value)
    .expect(200);
  expect(store.get(p.id)?.stock.M).toBe(2);

  const other = { ...value, key: randomUUID(), version: p.version + 1 };
  await reopened
    .post(reconcile)
    .set('X-CSRF-Token', token)
    .send({ ...other, action: 'check' })
    .expect(200, { status: 'unknown' });
  await reopened
    .post(reconcile)
    .set('X-CSRF-Token', token)
    .send({ ...other, action: 'cancel' })
    .expect(200, { status: 'cancelled' });
  await reopened
    .post(endpoint)
    .set('X-CSRF-Token', token)
    .send(other)
    .expect(409);
  expect(store.get(p.id)?.stock.M).toBe(2);
});

it('показывает целые рубли в сообщениях менеджеру, не меняя цену и остаток', async () => {
  const { agent, app, csrf, store } = await setup();
  const image = (await upload(agent, csrf)).body.url as string;
  const price = 24990.5;
  const product = store.write({
    ...input(image),
    price,
    stock: { M: 2 },
    stockConfirmed: true,
    published: true,
  });
  const inquiry = await request(app)
    .post('/api/products/' + product.id + '/inquiry')
    .send({ size: 'M' })
    .expect(200);
  expect(inquiry.body.message).toMatch(/24\s991\s₽/u);
  expect(inquiry.body.message).not.toMatch(/,\d+\s*₽/u);
  const checkout = await request(app)
    .post('/api/cart/checkout')
    .send({
      items: [{ id: product.id, size: 'M', quantity: 2, expectedPrice: price }],
    })
    .expect(200);
  expect(checkout.body.ok).toBe(true);
  expect(checkout.body.total).toBe(49981);
  expect(checkout.body.message).toMatch(/Итого: 49\s981\s₽/u);
  expect(checkout.body.message).not.toMatch(/,\d+\s*₽/u);
  expect(store.get(product.id)).toMatchObject({ price, stock: { M: 2 } });
});

it('не создаёт черновик менеджеру с размером, который успел закончиться', async () => {
  const { agent, app, csrf, store } = await setup();
  const url = (await upload(agent, csrf)).body.url as string;
  const p = store.write({
    ...input(url),
    stock: { M: 1, L: 0 },
    stockConfirmed: true,
    published: true,
  });
  const endpoint = '/api/products/' + p.id + '/inquiry';
  const stale = await request(app)
    .post(endpoint)
    .send({ size: 'L' })
    .expect(409);
  expect(stale.body.url).toBeUndefined();
  expect(stale.body.message).toBeUndefined();
  const valid = await request(app)
    .post(endpoint)
    .send({ size: 'M' })
    .expect(200);
  expect(valid.body.message).toContain('Размер: M');
  await request(app).post(endpoint).send({}).expect(200);
});

it('центрирует перед и спинку с общей высотой и не принимает обрезанный исходник', async () => {
  const { agent, csrf, config, store } = await setup();
  const original = (await upload(agent, csrf)).body.url as string;
  async function mask(x: number, y: number, width: number, height: number) {
    const image = '/uploads/' + randomUUID() + '-a3.webp';
    const layer = Buffer.from(
      `<svg width="320" height="300"><rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#98213d"/></svg>`,
    );
    const output = await sharp(layer).webp({ lossless: true }).toBuffer();
    await writeFile(path.join(config.dataDir, image.slice(1)), output);
    store.db
      .prepare('INSERT INTO media(path,createdAt) VALUES (?,?)')
      .run(image, new Date().toISOString());
    store.db
      .prepare(
        "INSERT INTO image_variants(path,source,background) VALUES (?,?,'stone')",
      )
      .run(image, original);
    return image;
  }
  const images = [
    await mask(10, 45, 158, 160),
    await mask(114, 20, 99, 104),
    await mask(0, 20, 104, 200),
  ];
  const output = await agent
    .post('/api/admin/images/center-series')
    .set('X-CSRF-Token', csrf)
    .send({ images })
    .expect(201);
  expect(
    output.body.results.map((item: { image: string }) => item.image),
  ).toEqual(images);
  expect(output.body.results[2]).toEqual({
    image: images[2],
    warning: expect.any(String),
  });
  const values = output.body.results
    .slice(0, 2)
    .map((item: { url: string }) => item.url);
  const centers = await Promise.all(
    values.map(async (url: string, i: number) => {
      expect(url).toMatch(/-a5\.webp$/);
      const file = path.join(config.dataDir, url.slice(1));
      expect(await sharp(file).metadata()).toEqual(
        expect.objectContaining({ width: 1200, height: 1200, hasAlpha: true }),
      );
      const row = (
        await agent
          .get('/api/admin/images/source')
          .query({ image: url })
          .expect(200)
      ).body;
      expect(row).toEqual(
        expect.objectContaining({
          source: original,
          maskSource: images[i],
          hasMask: false,
        }),
      );
      const { data } = await sharp(file)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const rows = [];
      for (let y = 0; y < 1200; y++)
        if (data[(y * 1200 + 600) * 4 + 3] > 180) rows.push(y);
      expect(rows.length).toBeGreaterThan(800);
      expect(
        Math.abs((rows[0] + rows[rows.length - 1]) / 2 - 599.5),
      ).toBeLessThan(3);
      return rows.length;
    }),
  );
  expect(Math.abs(centers[0] - centers[1])).toBeLessThan(30);
  await agent
    .post('/api/admin/images/center-series')
    .set('X-CSRF-Token', csrf)
    .send({ images: [images[0], images[0]] })
    .expect(400);
});

it('разрешает браузеру читать выбранное локальное видео без открытия исходящих соединений', async () => {
  const { app } = await setup();
  const response = await request(app).get('/api/health').expect(200);
  const csp = response.headers['content-security-policy'] as string;
  expect(csp.split(';')).toContain("media-src 'self' blob:");
  expect(csp.split(';')).toContain("connect-src 'self'");
});

it('считает Telegram-аккаунт один раз даже в разных сессиях, гостя и сотрудника не считает', async () => {
  const { agent, app, store } = await setup();
  const firstProduct = store.write(input('/images/coat.jpg'));
  const secondProduct = store.write({
    ...input('/images/coat.jpg'),
    name: 'Другая куртка',
  });
  const model = 'commercial';
  const event = (
    kind: 'catalog_view' | 'product_view',
    productId?: string,
  ) => ({
    kind,
    mode: model,
    source: 'telegram',
    eventId: randomUUID(),
    ...(productId ? { productId } : {}),
  });
  const guest = request.agent(app);
  await guest
    .post('/api/analytics/events')
    .send(event('catalog_view'))
    .expect(204);
  await guest
    .post('/api/analytics/events')
    .send({ ...event('catalog_view'), account: 2002 })
    .expect(400);
  await guest
    .post('/api/auth/telegram')
    .send({ initData: signInitData(2002, undefined, 'bad token') })
    .expect(401);
  await guest
    .post('/api/analytics/events')
    .send(event('product_view', firstProduct.id))
    .expect(204);
  await agent
    .post('/api/analytics/events')
    .send(event('catalog_view'))
    .expect(204);
  const clients = [request.agent(app), request.agent(app), request.agent(app)];
  for (const [i, client] of clients.entries()) {
    await client
      .post('/api/auth/telegram')
      .send({ initData: signInitData(i === 2 ? 3003 : 2002) })
      .expect(200);
    for (let n = 0; n < 3; n++) {
      await client
        .post('/api/analytics/events')
        .send(event('catalog_view'))
        .expect(204);
      await client
        .post('/api/analytics/events')
        .send(event('product_view', firstProduct.id))
        .expect(204);
    }
    if (i === 1)
      await client
        .post('/api/analytics/events')
        .send(event('product_view', secondProduct.id))
        .expect(204);
  }
  const metrics = await agent.get('/api/admin/analytics?days=7').expect(200);
  expect(metrics.body).toMatchObject({
    totals: { catalog_view: 2, product_view: 3 },
    products: [
      { value: firstProduct.sku, count: 2 },
      { value: secondProduct.sku, count: 1 },
    ],
    sources: [
      { source: 'telegram', kind: 'catalog_view', count: 2 },
      { source: 'telegram', kind: 'product_view', count: 3 },
    ],
    legacyViews: {},
  });
});

it('presents ordinary photos only and does not expose retired 360 or image search routes', async () => {
  const { agent, app, csrf, store, config } = await setup();
  const first = (await upload(agent, csrf, 'blue')).body.url as string;
  const second = (await upload(agent, csrf, 'black')).body.url as string;
  const frames = Array.from(
    { length: 12 },
    () => `/uploads/${randomUUID()}-f360.webp`,
  );
  const p = store.write({
    ...input(first),
    images: [first, second],
    spin360: { frames, kind: 'frames' },
    photoAngles: true,
  });
  await writeFile(
    path.join(config.dataDir, frames[0].slice(1)),
    Buffer.from('backup'),
  );
  const check = (product: Record<string, unknown>) => {
    expect(product.images).toEqual([first, second]);
    for (const key of ['spin360', 'illustration360', 'photoAngles'])
      expect(product).not.toHaveProperty(key);
  };
  check(
    (
      await request(app)
        .get('/api/products/' + p.id)
        .expect(200)
    ).body,
  );
  const admin = await agent.get('/api/admin/products').expect(200);
  check(admin.body.products.find((item: { id: string }) => item.id === p.id));
  for (const endpoint of [
    '/api/admin/images/spin-frame',
    '/api/admin/image-search',
    '/api/admin/internet-spin',
    `/api/admin/products/${p.id}/illustration`,
  ])
    await agent.post(endpoint).set('X-CSRF-Token', csrf).send({}).expect(404);
  await agent
    .get(`/api/admin/products/${p.id}/illustration/frames/0`)
    .expect(404);
  await request(app).get(frames[0]).expect(404);
  await request(app)
    .get(frames[0] + '/thumbnail')
    .expect(404);
  await request(app).get(first).expect(200);
  expect(store.get(p.id)?.spin360?.frames).toEqual(frames);
});

describe('Подготовка каталога', () => {
  it('применяет исправления ровно один раз, сохраняет фото, остатки, цены и ручные решения', async () => {
    const { store, config } = await setup();
    const draft = {
      ...input('/uploads/fixture.webp'),
      published: false,
      brand: 'Не указан',
      category: 'Без категории',
      name: 'maison margela зип-худи б/у',
    };
    const first = store.write(draft);
    const other = store.write({ ...draft, category: 'Трикотаж' });
    store.db
      .prepare(
        'INSERT INTO saby_groups(key,product_id,local_presentation) VALUES(?,?,1)',
      )
      .run('saby-manual', other.id);
    store.db
      .prepare(
        "DELETE FROM settings WHERE key='catalogue_names_and_categories_1'",
      )
      .run();
    const v2 = createApp(config);
    cleanups.push(() => v2.store.close());
    const migrated = v2.store.get(first.id)!;
    expect(migrated).toMatchObject({
      name: 'MAISON MARGIELA ЗИП-ХУДИ',
      category: 'Худи',
      brand: 'MAISON MARGIELA',
      version: first.version + 1,
      sku: first.sku,
      stock: first.stock,
      images: first.images,
      price: first.price,
      published: false,
    });
    expect(v2.store.get(other.id)?.category).toBe('Трикотаж');
    const v3 = createApp(config);
    cleanups.push(() => v3.store.close());
    expect(v3.store.get(first.id)).toEqual(migrated);
  });
  it('принимает название без категории, запоминает ручную правку и перепроверяет массовый выпуск', async () => {
    const { agent, csrf, store } = await setup();
    const image = (await upload(agent, csrf)).body.url;
    const body = {
      ...input(image),
      published: false,
      name: 'nike dunk low',
      category: '',
      brand: '',
    };
    const post = (data: object) =>
      agent
        .post('/api/admin/products')
        .set('X-CSRF-Token', csrf)
        .send(data)
        .expect(201);
    const first = (await post(body)).body;
    expect(first).toMatchObject({
      category: 'Кроссовки',
      name: 'NIKE DUNK LOW',
      brand: 'NIKE',
    });
    const noPhoto = (await post({ ...body, images: [] })).body;
    const ambiguous = (await post({ ...body, name: 'JORDAN 1 HI "COFFEE"' }))
      .body;
    const manual = (
      await post({
        ...body,
        name: 'Футболка oversize',
        category: 'Лонгсливы',
        manualCategory: true,
      })
    ).body;
    expect(
      (await post({ ...body, name: 'футболка oversize' })).body.category,
    ).toBe('Лонгсливы');
    const res = await agent
      .post('/api/admin/products/bulk')
      .set('X-CSRF-Token', csrf)
      .send({
        action: 'publish',
        readyOnly: true,
        items: [
          first,
          noPhoto,
          ambiguous,
          { ...manual, version: manual.version + 1 },
        ].map(({ id, version }) => ({ id, version })),
      })
      .expect(200);
    expect(res.body).toMatchObject({
      done: 2,
      skipped: { 'без фото': 1, 'товар изменён': 1 },
    });
    expect(store.get(first.id)?.published).toBe(true);
    expect(store.get(ambiguous.id)?.published).toBe(true);
    for (const p of [noPhoto, manual])
      expect(store.get(p.id)?.published).toBe(false);
  });
});

it('publishes over 60 ready photographed drafts and identifies each blocked item without starting photo work', async () => {
  const t = await setup();
  const image = (await upload(t.agent, t.csrf)).body.url as string;
  const review = (await upload(t.agent, t.csrf, 'black')).body.url as string;
  t.store.setSetting('gap-review:' + review, '1');
  const fixture = { ...input(image), published: false, stockConfirmed: true };
  const ready = Array.from({ length: 68 }, (_, index) =>
    t.store.write({ ...fixture, name: `КУРТКА ${index + 10}` }),
  );
  const unsized = t.store.write({
    ...fixture,
    hasSizes: false,
    stock: { [NO_SIZE]: 3 },
  });
  const unconfirmed = t.store.write({ ...fixture, stockConfirmed: false });
  const needsReview = t.store.write({ ...fixture, images: [review] });
  const missingFile = t.store.write({
    ...fixture,
    images: ['/uploads/does-not-exist.webp'],
  });
  const stale = t.store.write(fixture);
  const already = t.store.write({ ...fixture, published: true });
  const noPhoto = t.store.write({ ...fixture, images: [] });
  const selected = [
    ...ready,
    unsized,
    unconfirmed,
    needsReview,
    missingFile,
    { ...stale, version: stale.version + 1 },
    already,
  ];
  const result = await t.agent
    .post('/api/admin/products/bulk')
    .set('X-CSRF-Token', t.csrf)
    .send({
      action: 'publish',
      readyOnly: true,
      items: selected.map(({ id, version }) => ({ id, version })),
    })
    .expect(200);
  expect(result.body).toEqual({
    done: 69,
    skipped: {
      'указать размеры': 1,
      'наличие не подтверждено': 1,
      'файл фото не найден': 1,
      'товар изменён': 1,
      'уже опубликован': 1,
    },
    skippedItems: [
      { id: unsized.id, reason: 'указать размеры' },
      { id: unconfirmed.id, reason: 'наличие не подтверждено' },
      { id: missingFile.id, reason: 'файл фото не найден' },
      { id: stale.id, reason: 'товар изменён' },
      { id: already.id, reason: 'уже опубликован' },
    ],
  });
  expect(t.store.get(ready[67].id)).toMatchObject({
    published: true,
    images: [image],
    stock: fixture.stock,
  });
  expect(t.store.get(needsReview.id)).toMatchObject({
    published: true,
    images: [review],
  });
  for (const p of [unsized, unconfirmed, missingFile, stale, noPhoto])
    expect(t.store.get(p.id)).toMatchObject({
      published: false,
      version: p.version,
      images: p.images,
      stock: p.stock,
    });
});

it('renames a local variant inline without merging stock or changing the Saby product identity', async () => {
  const t = await setup();
  const photo = (await upload(t.agent, t.csrf)).body.url as string;
  const save = (id: string, version: number, to: string) =>
    t.agent
      .patch('/api/admin/products/' + id + '/stock')
      .set('X-CSRF-Token', t.csrf)
      .send({
        version,
        stock: { M: 2, L: 1 },
        sizeRenames: [{ from: 'M', to }],
      });
  const p = t.store.write({ ...input(photo), stock: { M: 2, L: 1 } });
  await save(p.id, p.version, 'l').expect(409);
  expect(t.store.get(p.id)?.stock).toEqual({ M: 2, L: 1 });
  await save(p.id, p.version, 'XL').expect(200);
  expect(t.store.get(p.id)?.stock).toEqual({ XL: 2, L: 1 });
  await save(p.id, p.version, 'XXL').expect(409);

  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'catalogue' });
  const sbis = t.store.write({ ...input(photo), stock: { M: 2, L: 1 } });
  t.store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:inline-size-test', sbis.id);
  await save(sbis.id, sbis.version, 'XXL').expect(200);
  expect(t.saby.info(sbis.id)?.key).toBe('external:inline-size-test');
  expect(
    JSON.parse(t.store.setting('saby_local_' + sbis.id) ?? '{}').stock,
  ).toEqual({ XXL: 2, L: 1 });
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'warehouse' });
  await t.agent
    .patch('/api/admin/products/' + sbis.id + '/stock')
    .set('X-CSRF-Token', t.csrf)
    .send({
      version: t.store.get(sbis.id)!.version,
      stock: { XXL: 2, L: 1 },
      sizeRenames: [{ from: 'XXL', to: '3XL' }],
    })
    .expect(409);
  expect(t.store.get(sbis.id)?.stock).toEqual({ XXL: 2, L: 1 });
});

it('splits the original Saby local total into sizes without changing the source link or total', async () => {
  const t = await setup();
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'catalogue' });
  const photo = (await upload(t.agent, t.csrf)).body.url as string;
  const p = t.store.write({
    ...input(photo),
    stock: { [NO_SIZE]: 3 },
    hasSizes: false,
  });
  t.store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:inline-split-test', p.id);
  const split = (
    rows: { size: string; quantity: number }[],
    modeVersion = t.store.get(p.id)!.version,
  ) =>
    t.agent
      .patch('/api/admin/products/' + p.id + '/stock')
      .set('X-CSRF-Token', t.csrf)
      .send({
        version: modeVersion,
        stock: { [NO_SIZE]: 3 },
        splitSizes: rows,
      });
  await split([{ size: 'M', quantity: 1 }]).expect(409);
  await split([
    { size: 'M', quantity: 1 },
    { size: 'ｍ', quantity: 2 },
  ]).expect(409);
  expect(t.store.get(p.id)?.stock).toEqual({ [NO_SIZE]: 3 });
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'warehouse' });
  await split([{ size: 'M', quantity: 3 }]).expect(409);
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'catalogue' });
  await split([
    { size: 'M', quantity: 1 },
    { size: 'L', quantity: 2 },
  ]).expect(200);
  expect(t.store.get(p.id)).toMatchObject({
    hasSizes: true,
    stock: { M: 1, L: 2 },
  });
  expect(t.saby.info(p.id)?.key).toBe('external:inline-split-test');
  expect(JSON.parse(t.store.setting('saby_local_' + p.id))).toMatchObject({
    hasSizes: true,
    stock: { M: 1, L: 2 },
  });
});

it('allows an explicit revised apparel total and adds variants without overwriting existing stock or external Saby', async () => {
  const t = await setup();
  const p = t.store.write({
    ...input('/images/coat.jpg'),
    category: 'Кроссовки',
    hasSizes: false,
    stock: { [NO_SIZE]: 3 },
  });
  const send = (id: string, data: Record<string, unknown>) =>
    t.agent
      .patch('/api/admin/products/' + id + '/stock')
      .set('X-CSRF-Token', t.csrf)
      .send(data);
  const first = {
    stock: { [NO_SIZE]: 3 },
    splitSizes: [{ size: '44.5', quantity: 1 }],
    replaceTotal: true,
  };
  await send(p.id, { version: p.version, ...first }).expect(200);
  expect(t.store.get(p.id)).toMatchObject({
    hasSizes: true,
    stock: { '44.5': 1 },
  });
  const version = t.store.get(p.id)!.version;
  await send(p.id, {
    version,
    stock: {},
    addSizes: [{ size: '43', quantity: 2 }],
  }).expect(409);
  await send(p.id, {
    version,
    stock: { '44.5': 1 },
    addSizes: [{ size: '４４.５', quantity: 2 }],
  }).expect(409);
  await send(p.id, {
    version,
    stock: { '44.5': 1 },
    addSizes: [{ size: '43', quantity: 2 }],
  }).expect(200);
  expect(t.store.get(p.id)?.stock).toEqual({ '44.5': 1, '43': 2 });
  const accessory = t.store.write({
    ...input('/images/coat.jpg'),
    category: 'Сумки',
    hasSizes: false,
    stock: { [NO_SIZE]: 3 },
  });
  await send(accessory.id, { version: accessory.version, ...first }).expect(
    409,
  );
  const tied = t.store.write({
    ...input('/images/coat.jpg'),
    category: 'Кроссовки',
    hasSizes: false,
    stock: { [NO_SIZE]: 3 },
  });
  t.saby.saveConfig({ ...t.saby.config(), inventoryMode: 'warehouse' });
  t.store.db
    .prepare('INSERT INTO saby_groups(key,product_id) VALUES(?,?)')
    .run('external:required-size-test', tied.id);
  await send(tied.id, {
    version: t.store.get(tied.id)!.version,
    ...first,
  }).expect(409);
  expect(t.store.get(tied.id)).toMatchObject({
    hasSizes: false,
    stock: { [NO_SIZE]: 3 },
  });
});

it('saves a sized Saby draft stock without re-submitting stored illustration metadata', async () => {
  const t = await setup();
  t.saby.saveConfig({
    ...t.saby.config(),
    inventoryMode: 'catalogue',
    autoPublish: false,
  });
  const photo = (await upload(t.agent, t.csrf)).body.url as string;
  const p = t.store.write({
    ...input(photo),
    stock: { S: 0 },
    hasSizes: true,
    published: false,
    stockConfirmed: false,
  });
  t.store.db
    .prepare('INSERT INTO saby_groups(key,product_id,hidden) VALUES(?,?,1)')
    .run('source:illustration-stock', p.id);
  const illustration360 = {
    kind: 'illustration',
    approved: true,
    frames: ['/api/illustrations/internal-fixture/0.webp'],
  };
  t.store.db
    .prepare('UPDATE products SET data=? WHERE id=?')
    .run(JSON.stringify({ ...p, illustration360 }), p.id);
  const saved = await t.agent
    .patch('/api/admin/products/' + p.id + '/stock')
    .set('X-CSRF-Token', t.csrf)
    .send({ version: p.version, stock: { S: 1 } })
    .expect(200);
  expect(saved.body).toMatchObject({
    stock: { S: 1 },
    stockConfirmed: true,
    published: false,
    images: [photo],
  });
  expect(t.store.get(p.id)).toMatchObject({
    stock: { S: 1 },
    stockConfirmed: true,
    published: false,
    images: [photo],
    illustration360,
  });
  expect(JSON.parse(t.store.setting('saby_local_' + p.id))).toMatchObject({
    stock: { S: 1 },
    stockConfirmed: true,
  });
});
