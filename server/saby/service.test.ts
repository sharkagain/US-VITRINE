// SYNTHETIC adapter fixtures, not a recording or confirmation of a real Saby account.
import { it, expect, afterEach, vi } from 'vitest';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { Store } from '../database';
import request from 'supertest';
import { createApp } from '../app';
import { testBotToken, testInitData } from '../../tests/telegram-fixture';
import type { Product } from '../../shared/types';
import { SabyClient } from './client';
import { SabyService } from './service';
import { defaultConfig, digest, type SourceItem } from './contracts';
import { NO_SIZE } from '../../shared/types';
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});
const uuid = (i: number) =>
  `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const item = (i: number): SourceItem => ({
  id: i,
  externalId: uuid(i),
  name: `Синтетический товар ${i}`,
  article: `SOURCE-${i}`,
  cost: 1000 + i,
  images: ['images/synthetic.jpg'],
  hierarchicalParent: 10,
  isParent: false,
  published: true,
  attributes: [],
  modifiers: [{ size: 'DO NOT USE' }],
});
async function setup(count = 6) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'saby-service-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  cleanups.push(() => store.close());
  let items = Array.from({ length: count }, (_, i) => item(i + 1)),
    stock = 2,
    zeroBefore = 0,
    broken = false;
  let photoCalls = 0;
  const source = await sharp({
    create: { width: 64, height: 64, channels: 3, background: 'white' },
  })
    .jpeg()
    .toBuffer();
  const file = path.join(dir, 'credentials');
  await writeFile(
    file,
    JSON.stringify({
      app_client_id: 'synthetic',
      app_secret: 'synthetic',
      secret_key: 'synthetic',
    }),
    { mode: 0o600 },
  );
  const client = new SabyClient(
    file,
    async (url) => {
      const u = new URL(url);
      if (u.pathname.includes('oauth'))
        return new Response(JSON.stringify({ token: 'synthetic-token' }));
      if (u.pathname.endsWith('/balances')) {
        const ids = JSON.parse(
          u.searchParams.get('nomenclatures')!,
        ) as number[];
        return new Response(
          JSON.stringify({
            syntheticRows: ids.slice(broken ? 1 : 0).map((id) => ({
              nomenclature: id,
              balance: id <= zeroBefore ? 0 : stock,
            })),
          }),
        );
      }
      if (u.pathname.endsWith('/list')) {
        const page = Number(u.searchParams.get('page')),
          folder = u.searchParams.get('folder');
        const data =
          folder === null
            ? [
                {
                  id: 10000,
                  name: 'Аксессуары',
                  isParent: true,
                  cost: null,
                  externalId: null,
                  hierarchicalParent: null,
                  images: null,
                  barcodes: null,
                  article: null,
                  attributes: {},
                  description: null,
                  description_simple: null,
                  short_code: null,
                  tru_code: null,
                  unit: null,
                  published: null,
                  hierarchicalId: 10,
                },
              ]
            : items.slice(page * 25, (page + 1) * 25);
        return new Response(
          JSON.stringify({
            syntheticRows: data,
            outcome: folder === null ? false : (page + 1) * 25 < items.length,
          }),
        );
      }
      throw Error('Unmocked official endpoint');
    },
    0,
  );
  vi.spyOn(client, 'photo').mockImplementation(
    async (_url, _config, validators) => {
      photoCalls++;
      return validators?.etag
        ? { status: 304 as const, bytes: Buffer.alloc(0) }
        : { status: 200 as const, bytes: source, etag: 'synthetic-etag' };
    },
  );
  const service = new SabyService(store, client);
  service.saveConfig({
    ...defaultConfig(),
    pointId: 1,
    priceListId: 2,
    companyId: 3,
    warehouseId: 4,
    firstPage: 0,
    arrayEncoding: 'json',
    outcomePath: ['outcome'],
    costUnit: 'rubles',
    imageAuth: 'none',
    arrayPaths: { catalogue: ['syntheticRows'], balances: ['syntheticRows'] },
    noSizeCategories: [10],
    autoPublish: true,
  });
  async function drain(n = 3000) {
    for (let i = 0; i < n; i++) {
      await service.tick();
      const active = store.db
        .prepare("SELECT 1 FROM saby_runs WHERE status='running' LIMIT 1")
        .get();
      if (!active) return;
    }
    throw Error('Queue did not settle');
  }
  return {
    dir,
    store,
    service,
    client,
    drain,
    source,
    get photoCalls() {
      return photoCalls;
    },
    setItems: (value: SourceItem[]) => {
      items = value;
    },
    setZeroBefore: (n: number) => {
      zeroBefore = n;
    },
    setStock: (n: number) => {
      stock = n;
    },
    setBroken: () => {
      broken = true;
    },
  };
}
it('previews nested paginated catalogue, test-imports five only, then idempotently imports 300; preserves SKU and original', async () => {
  const t = await setup(300);
  const version = t.store.db.prepare('PRAGMA user_version').get();
  t.service.begin('preview');
  await t.drain();
  expect(t.store.list()).toHaveLength(0);
  expect(t.service.status().runs[0].found).toBe(300);
  t.service.begin('test');
  await t.drain();
  expect(t.store.list()).toHaveLength(5);
  expect(t.service.status().found).toBe(5);
  const first = t.store.list()[0];
  expect(first.stock[NO_SIZE]).toBe(2);
  expect(first.sizes).toEqual([]);
  expect(t.photoCalls).toBe(1);
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(300);
  expect(t.store.get(first.id)?.sku).toBe(first.sku);
  expect(t.photoCalls).toBe(2);
  const media = t.store.db.prepare('SELECT original FROM saby_media').get() as {
    original: string;
  };
  expect(await readFile(path.join(t.dir, media.original.slice(1)))).toEqual(
    t.source,
  );
  expect(t.store.db.prepare('PRAGMA user_version').get()).toEqual(version);
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(300);
  expect(t.store.get(first.id)?.sku).toBe(first.sku);
}, 30000);
it('updates authoritative price/stock, zero prevents sale, restock restores, local hidden and images survive', async () => {
  const t = await setup(1);
  t.service.begin('test');
  await t.drain();
  let p = t.store.list()[0];
  const sku = p.sku;
  t.service.hide(p);
  t.setStock(0);
  t.setItems([{ ...item(1), cost: 7777 }]);
  t.service.begin('full', true);
  await t.drain();
  p = t.store.list()[0];
  expect(p.price).toBe(7777);
  expect(p.stock[NO_SIZE]).toBe(0);
  expect(p.published).toBe(false);
  expect(p.sku).toBe(sku);
  t.setStock(3);
  t.service.begin('stock');
  await t.drain();
  expect(t.store.get(p.id)?.stock[NO_SIZE]).toBe(3);
  expect(t.store.get(p.id)?.published).toBe(false);
  expect(() => t.service.guardEdit(p, { ...p, price: 8 })).toThrow('СБИС');
});
it('keeps a removed Saby product excluded after a full resynchronization', async () => {
  const t = await setup(1);
  t.service.begin('test');
  await t.drain();
  const p = t.store.list()[0];
  t.service.hide(p, true);
  t.setStock(3);
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(1);
  expect(t.store.get(p.id)?.sku).toBe(p.sku);
  expect(t.store.get(p.id)?.published).toBe(false);
  expect(t.service.info(p.id)?.hidden).toBe(2);
});
it('never treats incomplete balances as zero or archives products on failed/incomplete scan', async () => {
  const t = await setup(2);
  t.service.begin('test');
  await t.drain();
  const previous = t.store.list();
  t.setBroken();
  const run = t.service.begin('stock');
  await t.service.tick();
  expect(t.store.list()).toEqual(previous);
  expect(
    t.service.info(
      previous.find((p) => t.service.info(p.id)?.issue === 'stock_unknown')!.id,
    )?.issue,
  ).toBe('stock_unknown');
  t.service.queue.cancel(run);
});
it('size attributes and variant grouping require explicit mapping; modifiers never infer sizes', async () => {
  const t = await setup(2);
  t.setItems([
    {
      ...item(1),
      cost: 1000,
      attributes: [
        { label: 'Размер', value: 'M' },
        { label: 'Модель', value: 'A' },
      ],
    },
    {
      ...item(2),
      cost: 1000,
      attributes: [
        { label: 'Размер', value: 'L' },
        { label: 'Модель', value: 'A' },
      ],
    },
  ]);
  const c = t.service.config();
  t.service.saveConfig({
    ...c,
    noSizeCategories: [],
    sizeRule: {
      path: ['attributes'],
      match: { field: 'label', equals: 'Размер' },
      valuePath: ['value'],
    },
    groupRule: {
      path: ['attributes'],
      match: { field: 'label', equals: 'Модель' },
      valuePath: ['value'],
    },
  });
  t.service.begin('test');
  await t.drain();
  expect(t.store.list()).toHaveLength(1);
  expect(t.store.list()[0].stock).toEqual({ M: 2, L: 2 });
});
it('AI outage preserves originals and API state', async () => {
  const t = await setup(1);
  t.service.saveConfig({
    ...t.service.config(),
    autoAI: true,
    mlFallback: 'original',
  });
  t.service.begin('test');
  for (let i = 0; i < 20; i++) await t.service.tick();
  expect(t.store.list()).toHaveLength(1);
  expect(t.store.list()[0].images[0]).not.toMatch(/-a1\.webp$/);
  expect(t.service.status().ml.commercial).toBe(true);
  expect(
    t.service.status().runs.some((r) => r.error === 'ml_original_fallback'),
  ).toBe(true);
});
it('resumes persisted scan after restart without duplicating products and includes raw originals in backup', async () => {
  const t = await setup(30);
  const run = t.service.begin('test');
  await t.service.tick();
  await t.service.tick();
  const restarted = new SabyService(t.store, t.client);
  for (let n = 0; n < 200; n++) await restarted.tick();
  expect(t.store.list()).toHaveLength(5);
  expect(restarted.status().runs.find((r) => r.id === run)?.status).toBe(
    'completed',
  );
  const { makeBackup } = await import('../../scripts/backup');
  const { restoreBackup } = await import('../../scripts/restore');
  const backup = await makeBackup(t.dir, path.join(t.dir, 'backups'));
  const destination = path.join(t.dir, 'restored');
  await restoreBackup(backup, destination);
  const restored = new Store(destination);
  try {
    const service = new SabyService(restored, t.client);
    expect(service.status().imported).toBe(5);
    const media = restored.db
      .prepare('SELECT original FROM saby_media')
      .get() as { original: string };
    expect(
      await readFile(path.join(destination, media.original.slice(1))),
    ).toEqual(t.source);
  } finally {
    restored.close();
  }
});
it('successful inference is published while the original is preserved', async () => {
  const t = await setup(1);
  const output = await sharp(t.source).ensureAlpha(0.5).webp().toBuffer();
  const fakeML = {
    id: 'synthetic-local',
    publicationAllowed: true,
    process: async () => output,
  };
  const service = new SabyService(t.store, t.client, fakeML);
  service.saveConfig({
    ...service.config(),
    autoAI: true,
    mlFallback: 'original',
  });
  service.begin('test');
  for (let i = 0; i < 60; i++) await service.tick();
  const media = t.store.db.prepare('SELECT * FROM saby_media').get() as {
    original: string;
    optimized: string;
    ai_path: string;
  };
  expect(media.ai_path).toMatch(/a3\.webp$/);
  expect(t.store.list()[0].images).toEqual([media.ai_path]);
  expect(t.store.list()[0].published).toBe(true);
  expect(await readFile(path.join(t.dir, media.original.slice(1)))).toEqual(
    t.source,
  );
});

it.each([
  ['original', ['mask_uncertain', 'mask_review_required'], true, true],
  ['review', ['mask_uncertain', 'mask_review_required'], true, false],
  ['original', ['mask_uncertain'], false, true],
] as const)(
  'keeps new uncertain Saby masks off storefront (%s, %j)',
  async (mode, warnings, holdMask, published) => {
    const t = await setup(1);
    const output = await sharp(t.source).ensureAlpha(0.5).webp().toBuffer();
    const process = vi.fn(async () => output);
    const ml = {
      id: 'synthetic-local',
      publicationAllowed: true,
      qualityWarnings: [...warnings],
      process,
    };
    let service = new SabyService(t.store, t.client, ml);
    service.saveConfig({ ...service.config(), autoAI: true, mlFallback: mode });
    service.begin('test');
    for (let i = 0; i < 60; i++) await service.tick();
    const media = t.store.db.prepare('SELECT * FROM saby_media').get() as {
      original: string;
      optimized: string;
      ai_path: string;
    };
    const first = t.store.list()[0];
    expect(media.ai_path).toMatch(/a3\.webp$/);
    expect(first.images).toEqual([holdMask ? media.optimized : media.ai_path]);
    expect(first.published).toBe(published);
    expect(service.info(first.id)?.issue).toBe(
      holdMask ? 'ml_mask_review' : null,
    );
    const state = t.store.db
      .prepare('SELECT warnings FROM photo_processing WHERE path=?')
      .get(media.ai_path);
    expect(state).toMatchObject({ warnings: JSON.stringify(warnings) });
    expect(await readFile(path.join(t.dir, media.original.slice(1)))).toEqual(
      t.source,
    );
    service = new SabyService(t.store, t.client, ml);
    service.begin('full', true);
    for (let i = 0; i < 60; i++) await service.tick();
    const second = t.store.get(first.id);
    expect(second?.images).toEqual(first.images);
    expect(second?.published).toBe(published);
    expect(process).toHaveBeenCalledTimes(1);
    if (mode === 'review') {
      const current = t.store.get(first.id)!;
      const approved = t.store.write(
        { ...current, published: true },
        current.id,
        current.version,
      );
      service.afterEdit(current, approved);
      service.begin('full', true);
      for (let i = 0; i < 60; i++) await service.tick();
      expect(t.store.get(first.id)).toMatchObject({
        published: true,
        images: first.images,
      });
      expect(
        t.store.db
          .prepare('SELECT local_images FROM saby_groups WHERE product_id=?')
          .get(first.id),
      ).toMatchObject({ local_images: 1 });
    }
  },
);
it('price-only polling cannot silently import products when automatic import is off', async () => {
  const t = await setup(2);
  t.service.begin('test');
  await t.drain();
  t.setItems([item(1), item(2), item(3)]);
  t.service.begin('prices');
  await t.drain();
  expect(t.store.list()).toHaveLength(2);
  expect(t.service.status().found).toBe(2);
});
it('reclaims a crash after a committed page but before job completion without false repeated-page failure', async () => {
  const t = await setup(5);
  const run = t.service.begin('test');
  vi.spyOn(t.service.queue, 'complete').mockImplementationOnce(() => false);
  await t.service.tick();
  t.store.db.exec(
    "UPDATE saby_jobs SET lease_until=0 WHERE status='running'; UPDATE saby_worker_lease SET expires=0;",
  );
  const restarted = new SabyService(t.store, t.client);
  for (let n = 0; n < 100; n++) await restarted.tick();
  expect(t.store.list()).toHaveLength(5);
  expect(restarted.status().runs.find((r) => r.id === run)?.status).toBe(
    'completed',
  );
});
it('fences a cancelled catalogue request before persisting returned source data', async () => {
  const t = await setup();
  let release!: (v: unknown) => void;
  const pending = new Promise<unknown>((r) => {
    release = r;
  });
  vi.spyOn(t.client, 'get').mockImplementationOnce(() => pending);
  const run = t.service.begin('test');
  const ticking = t.service.tick();
  await Promise.resolve();
  t.service.queue.cancel(run);
  release({ syntheticRows: [item(1)], outcome: false });
  await ticking;
  expect(t.store.list()).toHaveLength(0);
  expect(
    t.store.db.prepare('SELECT COUNT(*) n FROM saby_stage').get(),
  ).toMatchObject({ n: 0 });
});
it.each([undefined, null])(
  'preserves confirmed price and applies zero stock when source cost is %s',
  async (cost) => {
    const t = await setup(1);
    t.service.begin('test');
    await t.drain();
    const p = t.store.list()[0];
    t.setItems([{ ...item(1), cost }]);
    t.setStock(0);
    t.service.begin('full', true);
    await t.drain();
    const next = t.store.get(p.id)!;
    expect(next.price).toBe(p.price);
    expect(next.stock[NO_SIZE]).toBe(0);
    expect(t.service.info(p.id)?.issue).toBe('price_review');
  },
);
it('retains a manually corrected colour across price and catalogue sync without freezing other fields', async () => {
  const t = await setup(2);
  t.service.begin('test');
  await t.drain();
  const p = t.store
    .list()
    .find((row) => row.name === item(1).name.toUpperCase())!;
  const local = t.store.write({ ...p, color: 'Графит' }, p.id, p.version);
  t.service.afterEdit(p, local);
  t.service.begin('prices');
  await t.drain();
  expect(t.store.get(p.id)?.color).toBe('Графит');
  t.setItems(
    [1, 2].map((n) => ({
      ...item(n),
      name: 'Футболка ' + n,
      cost: 1360,
      attributes: { Цвет: 'Синий' },
    })),
  );
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.get(p.id)).toMatchObject({
    name: 'ФУТБОЛКА 1',
    color: 'Графит',
    price: 1360,
    images: p.images,
  });
  expect(t.store.list().find((row) => row.id !== p.id)?.color).toBe('Синий');
});
it('source synchronization preserves a locally selected AI photo', async () => {
  const t = await setup(1);
  t.service.begin('test');
  await t.drain();
  const p = t.store.list()[0],
    variant = `/uploads/${uuid(999)}-a1.webp`;
  await writeFile(
    path.join(t.dir, variant.slice(1)),
    await sharp(t.source).webp().toBuffer(),
  );
  t.store.db
    .prepare('INSERT INTO media(path,createdAt) VALUES(?,?)')
    .run(variant, new Date().toISOString());
  t.store.db
    .prepare(
      "INSERT INTO image_variants(path,source,background) VALUES(?,?,'white')",
    )
    .run(variant, p.images[0]);
  const local = t.store.write(
    { ...p, images: [variant], isDemo: true, published: true },
    p.id,
    p.version,
  );
  t.service.afterEdit(p, local);
  t.service.begin('stock');
  await t.drain();
  const synced = t.store.get(p.id)!;
  expect(synced.images).toEqual([variant]);
  expect(synced.isDemo).toBe(false);
  expect(synced.published).toBe(true);
  expect(t.service.info(p.id)?.issue).toBeNull();
});
it('retries with a corrected response adapter but refuses changing the source or currency halfway through a run', async () => {
  const t = await setup(1);
  const c = t.service.config();
  t.service.saveConfig({
    ...c,
    arrayPaths: { ...c.arrayPaths, catalogue: ['unconfirmed-wrapper'] },
  });
  const run = t.service.begin('test');
  await t.service.tick();
  expect(t.service.status().runs.find((r) => r.id === run)?.error).toBe(
    'contract_catalogue_array',
  );
  t.service.saveConfig(c);
  t.service.retryRun(run);
  t.store.db.prepare('UPDATE saby_jobs SET next_at=0 WHERE run_id=?').run(run);
  await t.drain();
  expect(t.store.list()).toHaveLength(1);
  const second = t.service.begin('stock');
  t.service.saveConfig({ ...t.service.config(), warehouseId: 999 });
  expect(() => t.service.retryRun(second)).toThrow(
    'configuration_new_run_required',
  );
  t.service.queue.cancel(second);
});
it('continues downloading and publishing originals of new products after an optional AI outage', async () => {
  const t = await setup(1);
  t.service.saveConfig({
    ...t.service.config(),
    autoAI: true,
    mlFallback: 'original',
  });
  t.service.begin('test');
  await t.drain();
  expect(t.store.list()).toHaveLength(1);
  expect(
    t.service.status().runs.some((r) => r.error === 'ml_original_fallback'),
  ).toBe(true);
  t.setItems([
    item(1),
    { ...item(2), images: ['images/another-synthetic.jpg'] },
  ]);
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(2);
  expect(t.store.list().every((p) => p.published)).toBe(true);
  expect(t.service.status().runs.every((r) => r.status === 'completed')).toBe(
    true,
  );
  expect(t.service.status().processed).toBe(0);
});
it('imports separate live-shaped windbreakers without articles or source publication permission; keeps cents and shared size stock', async () => {
  const t = await setup(2);
  t.service.saveConfig({
    ...t.service.config(),
    pointId: null,
    priceListId: null,
    noSizeCategories: [],
  });
  t.setItems(
    [1, 2].map((i) => ({
      ...item(i),
      name: 'ADIDAS Ветровка б/у',
      article: null,
      isParent: null,
      published: null,
      cost: 10990.99,
      attributes: {
        Размер: i === 1 ? 'L' : '41, 44, 43, 42.5',
        Цвет: i === 1 ? 'Серый' : 'Зеленый',
      },
    })),
  );
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(2);
  for (const p of t.store.list()) {
    expect(p.price).toBe(10990.99);
    expect(p.published).toBe(true);
    expect(Object.values(p.stock).reduce((a, b) => a + b, 0)).toBe(2);
    expect(p.sku).toMatch(/^US-/);
  }
  expect(t.store.list().find((p) => !p.hasSizes)?.sizeNote).toContain(
    'у менеджера',
  );
});

it('finds five positive products beyond a zero-stock first page', async () => {
  const t = await setup(30);
  t.setZeroBefore(25);
  t.service.begin('test');
  await t.drain();
  expect(t.store.list()).toHaveLength(5);
  expect(t.service.status().runs[0].status).toBe('completed');
  for (const p of t.store.list()) expect(Object.values(p.stock)).toEqual([2]);
});

it('imports confirmed zero-stock drafts only when requested, leaving unknown products unimported', async () => {
  const t = await setup(3);
  t.setStock(0);
  t.setBroken();
  t.service.saveConfig({
    ...t.service.config(),
    importZeroStockDrafts: true,
    autoPublish: true,
  });
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(2);
  for (const p of t.store.list()) {
    expect(p.published).toBe(false);
    expect(p.availability).toBe('sold_out');
    expect(Object.values(p.stock)).toEqual([0]);
  }
});

it('uses hierarchicalId for cursor position and never sends page or indexNumber in cursor mode', async () => {
  const t = await setup(2);
  t.service.saveConfig({ ...t.service.config(), pagination: 'cursor' });
  const calls: Record<string, unknown>[] = [];
  vi.spyOn(t.client, 'get').mockImplementation(async (_endpoint, params) => {
    calls.push(params);
    if (params.folder !== undefined)
      return { syntheticRows: [], outcome: false };
    return params.position === undefined
      ? {
          syntheticRows: [
            {
              id: 10000,
              name: 'Аксессуары',
              isParent: true,
              hierarchicalId: 10,
            },
            { ...item(1), hierarchicalId: 100, indexNumber: 999 },
          ],
          outcome: true,
        }
      : {
          syntheticRows: [
            { ...item(2), hierarchicalId: 200, indexNumber: 888 },
          ],
          outcome: false,
        };
  });
  t.service.begin('preview');
  await t.drain();
  expect(t.service.status().runs[0].found).toBe(2);
  const root = calls.filter((p) => p.folder === undefined);
  expect(root).toHaveLength(2);
  expect(root[1].position).toBe('100');
  for (const params of root) {
    expect(params.page).toBeUndefined();
    expect(params.order).toBe('after');
  }
});
it('rolls back a catalogue page when a numeric ID points to different external IDs', async () => {
  const t = await setup(2);
  t.setItems([
    { ...item(1), id: 777 },
    { ...item(2), id: 777 },
  ]);
  t.service.begin('preview');
  await t.service.tick();
  await t.service.tick();
  expect(t.service.status().runs[0].error).toBe('contract_duplicate_id');
  expect(t.store.list()).toHaveLength(0);
});

it('does not silently resume an old price-list job as a general catalogue job', async () => {
  const t = await setup(1);
  const run = t.service.begin('preview');
  const snapshot = t.service.config() as Partial<
    ReturnType<typeof t.service.config>
  >;
  delete snapshot.catalogueMode;
  t.store.db
    .prepare('UPDATE saby_meta SET config=? WHERE id=?')
    .run(JSON.stringify(snapshot), run);
  const get = vi.spyOn(t.client, 'get');
  await t.service.tick();
  expect(get).not.toHaveBeenCalled();
  expect(t.service.status().runs[0].error).toBe(
    'configuration_new_run_required',
  );
  expect(() => t.service.retryRun(run)).toThrow(
    'configuration_new_run_required',
  );
});

function threeCategories(
  t: Awaited<ReturnType<typeof setup>>,
  broken = false,
  noBalances = false,
) {
  t.service.saveConfig({
    ...t.service.config(),
    arrayPaths: { catalogue: ['nomenclatures'], balances: ['balances'] },
    outcomePath: ['outcome', 'hasMore'],
  });
  let invalid = broken;
  const get = vi
    .spyOn(t.client, 'get')
    .mockImplementation(async (endpoint, params) => {
      if (endpoint === 'balances')
        return {
          balances: noBalances
            ? {}
            : (params.nomenclatures as number[]).map((id) => ({
                nomenclature: id,
                balance: 2,
              })),
          outcome: { hasMore: false },
        };
      if (params.folder === undefined)
        return {
          nomenclatures: [10, 20, 30].map((id) => ({
            id,
            name: 'Категория ' + id,
            isParent: true,
            externalId: null,
            cost: null,
            hierarchicalId: id,
          })),
          outcome: { hasMore: false },
        };
      if (params.folder === 20)
        return { nomenclatures: {}, outcome: { hasMore: invalid } };
      const id = params.folder === 10 ? 1 : 2;
      return {
        nomenclatures: [{ ...item(id), hierarchicalParent: params.folder }],
        outcome: { hasMore: false },
      };
    });
  return {
    get,
    fix: () => {
      invalid = false;
    },
  };
}
it('fully imports populated siblings around an empty nested category', async () => {
  const t = await setup(2);
  threeCategories(t);
  const run = t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(2);
  expect(t.service.status().runs.find((r) => r.id === run)?.status).toBe(
    'completed',
  );
  expect(
    (
      t.store.db
        .prepare(
          'SELECT COUNT(*) n FROM saby_page_receipts p JOIN saby_jobs j ON j.id=p.job_id WHERE j.run_id=?',
        )
        .get(run) as { n: number }
    ).n,
  ).toBe(4);
});
it('resumes a stopped import without rereading committed pages and retains precise failure context', async () => {
  const t = await setup(2);
  const fixture = threeCategories(t, true);
  const run = t.service.begin('full', true);
  for (let i = 0; i < 5; i++) {
    await t.service.tick();
    if (t.service.status().runs.find((r) => r.id === run)?.error) break;
  }
  expect(
    t.service.status().runs.find((r) => r.id === run)?.failure,
  ).toMatchObject({
    endpoint: 'catalogue',
    folder: 20,
    page: 0,
    responseType: 'object',
    hasMore: true,
  });
  t.service.queue.pause(run);
  t.store.db
    .prepare(
      "UPDATE saby_jobs SET status='failed',attempts=5 WHERE run_id=? AND error_code='schema'",
    )
    .run(run);
  const before = (
    t.store.db.prepare('SELECT COUNT(*) n FROM saby_page_receipts').get() as {
      n: number;
    }
  ).n;
  expect(before).toBeGreaterThan(0);
  fixture.fix();
  t.service.retryRun(run);
  await t.drain();
  expect(t.store.list()).toHaveLength(2);
  expect(
    fixture.get.mock.calls.filter(
      ([, params]) =>
        params.folder === undefined && !('nomenclatures' in params),
    ),
  ).toHaveLength(1);
  expect(
    fixture.get.mock.calls.filter(([, params]) => params.folder === 10),
  ).toHaveLength(1);
  expect(t.service.status().runs.find((r) => r.id === run)?.status).toBe(
    'completed',
  );
});
it('treats a terminal empty balances object as unknown, never as confirmed zero', async () => {
  const t = await setup(2);
  threeCategories(t, false, true);
  t.service.saveConfig({ ...t.service.config(), importZeroStockDrafts: true });
  const run = t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(0);
  expect(t.service.analysis(run).stock).toMatchObject({
    positive: 0,
    zero: 0,
    unknown: 2,
    checked: 2,
  });
});

it('recognizes normalized terminal empty objects in administrative API checks', async () => {
  const t = await setup(1);
  t.service.saveConfig({
    ...t.service.config(),
    arrayPaths: { ...t.service.config().arrayPaths, companies: ['companies'] },
  });
  vi.spyOn(t.client, 'get').mockResolvedValue({
    companies: {},
    outcome: { hasMore: false },
  });
  expect(await t.service.probe('companies')).toMatchObject({
    choices: [],
    contractReady: true,
  });
});
it('catalogue-only imports unknown stock, missing categories/photos as drafts and preserves sold local stock on sync', async () => {
  const t = await setup(3);
  t.service.saveConfig({
    ...t.service.config(),
    inventoryMode: 'catalogue',
    autoPublish: true,
  });
  t.setItems([
    { ...item(1), hierarchicalParent: null, images: [] },
    item(2),
    { ...item(3), isKit: true },
  ]);
  const get = vi.spyOn(t.client, 'get');
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(3);
  expect(get.mock.calls.some(([endpoint]) => endpoint === 'balances')).toBe(
    false,
  );
  const missing = t.store
    .list()
    .find((p) => p.name === item(1).name.toUpperCase())!;
  expect(missing).toMatchObject({
    category: 'Без категории',
    images: [],
    published: false,
    stockConfirmed: false,
    availability: 'sold_out',
  });
  let p = t.store.list().find((p) => p.name === item(2).name.toUpperCase())!;
  expect(() => t.service.guardEdit(p, { ...p, published: true })).toThrow();
  t.service.localAvailability([{ id: p.id, version: p.version }], 'confirm');
  p = t.store.get(p.id)!;
  expect(p.stock[NO_SIZE]).toBe(1);
  t.service.begin('prices');
  await t.drain();
  p = t.store.get(p.id)!;
  expect(p.stock[NO_SIZE]).toBe(1);
  expect(p.published).toBe(true);
  t.service.localAvailability([{ id: p.id, version: p.version }], 'sold');
  const sku = p.sku;
  t.setItems([
    { ...item(1), hierarchicalParent: null, images: [] },
    { ...item(2), cost: 7777 },
    { ...item(3), isKit: true },
  ]);
  t.service.begin('full', true);
  await t.drain();
  p = t.store.get(p.id)!;
  expect(p).toMatchObject({
    sku,
    price: 7777,
    stockConfirmed: true,
    availability: 'sold_out',
  });
  expect(p.stock[NO_SIZE]).toBe(0);
  t.service.saveConfig({ ...t.service.config(), inventoryMode: 'warehouse' });
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.get(p.id)?.stock[NO_SIZE]).toBe(2);
  t.service.saveConfig({ ...t.service.config(), inventoryMode: 'catalogue' });
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.get(p.id)?.stock[NO_SIZE]).toBe(0);
  expect(t.store.get(p.id)?.sku).toBe(sku);
});
it('retains a manually published empty gallery through Saby sync', async () => {
  const t = await setup(2);
  t.setItems([
    { ...item(1), images: [] },
    { ...item(2), images: [] },
  ]);
  t.service.begin('full', true);
  await t.drain();
  const first = t.store
    .list()
    .find((p) => p.name === item(1).name.toUpperCase())!;
  const second = t.store
    .list()
    .find((p) => p.name === item(2).name.toUpperCase())!;
  expect(first.published).toBe(false);
  expect(second.published).toBe(false);
  const input = { ...first, published: true };
  t.service.guardEdit(first, input);
  const saved = t.store.write(input, first.id, first.version);
  t.service.afterEdit(first, saved);
  expect(saved).toMatchObject({ images: [], published: true });
  t.setItems([
    { ...item(1), cost: 7777 },
    { ...item(2), images: [] },
  ]);
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.get(first.id)).toMatchObject({
    price: 7777,
    images: [],
    published: true,
  });
  expect(t.store.get(second.id)).toMatchObject({
    images: [],
    published: false,
  });
});
it('adopts completed cached data idempotently without replacing manual products or redownloading photos', async () => {
  const { adoptSavedCatalogue } = await import('./adopt');
  const source = await setup(3);
  source.service.saveConfig({
    ...source.service.config(),
    companyId: 259,
    warehouseId: 291,
  });
  source.service.begin('full', true);
  await source.drain();
  const target = await setup(0);
  const sample = source.store.list()[0];
  const manual = target.store.write({
    ...sample,
    name: 'Manual',
    images: ['/images/shoe-1.jpg'],
  });
  const get = vi.spyOn(target.client, 'get');
  const first = await adoptSavedCatalogue(
    target.service,
    source.dir,
    path.join(target.dir, 'backups'),
  );
  expect(first.records).toBe(3);
  expect(first.copiedFiles).toBeGreaterThan(0);
  await target.drain();
  expect(target.store.list()).toHaveLength(4);
  expect(target.store.get(manual.id)?.name).toBe('Manual');
  expect(get).not.toHaveBeenCalled();
  expect(target.photoCalls).toBe(0);
  let p = target.store.list().find((p) => target.service.info(p.id))!;
  target.service.localAvailability(
    [{ id: p.id, version: p.version }],
    'confirm',
  );
  p = target.store.get(p.id)!;
  target.service.localAvailability([{ id: p.id, version: p.version }], 'sold');
  const next = await adoptSavedCatalogue(
    target.service,
    source.dir,
    path.join(target.dir, 'backups'),
  );
  expect(next.copiedFiles).toBe(0);
  await target.drain();
  expect(target.store.list()).toHaveLength(4);
  expect(target.store.get(p.id)?.stock[NO_SIZE]).toBe(0);
  expect(target.store.get(p.id)?.sku).toBe(p.sku);
  expect(target.photoCalls).toBe(0);
});
it('rolls back bulk confirmation completely on a stale product version', async () => {
  const t = await setup(2);
  t.service.saveConfig({ ...t.service.config(), inventoryMode: 'catalogue' });
  t.service.begin('full', true);
  await t.drain();
  const [a, b] = t.store.list();
  expect(() =>
    t.service.localAvailability(
      [
        { id: a.id, version: a.version },
        { id: b.id, version: b.version + 1 },
      ],
      'confirm',
    ),
  ).toThrow();
  expect(t.store.get(a.id)).toEqual(a);
  expect(t.store.setting('saby_local_' + a.id)).toBe('');
});
it('fences a warehouse reply when switching to catalogue mode before marking an item sold', async () => {
  const t = await setup(1);
  t.service.begin('full', true);
  await t.drain();
  let resolve!: (value: unknown) => void;
  vi.spyOn(t.client, 'get').mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  t.service.begin('stock');
  const pending = t.service.tick();
  await Promise.resolve();
  t.service.saveConfig({ ...t.service.config(), inventoryMode: 'catalogue' });
  const p = t.store.list()[0];
  t.service.localAvailability([{ id: p.id, version: p.version }], 'sold');
  resolve({ syntheticRows: [{ nomenclature: 1, balance: 9 }] });
  await pending;
  expect(t.store.get(p.id)?.stock[NO_SIZE]).toBe(0);
  expect(t.store.get(p.id)?.stockConfirmed).toBe(true);
});

it('сохраняет L=1 и публикацию одним HTTP PUT, после открытия SQLite и повторного импорта', async () => {
  const t = await setup(2);
  const variants = ['M', 'L'].map((size, index) => ({
    ...item(index + 1),
    name: 'Тестовый свитшот',
    cost: 1000,
    attributes: [
      { label: 'Размер', value: size },
      { label: 'Модель', value: 'Свитшот' },
    ],
  }));
  t.setItems(variants);
  t.service.saveConfig({
    ...t.service.config(),
    inventoryMode: 'catalogue',
    autoPublish: false,
    noSizeCategories: [],
    sizeRule: {
      path: ['attributes'],
      match: { field: 'label', equals: 'Размер' },
      valuePath: ['value'],
    },
    groupRule: {
      path: ['attributes'],
      match: { field: 'label', equals: 'Модель' },
      valuePath: ['value'],
    },
  });
  const externalReads = vi.spyOn(t.client, 'get');
  t.service.begin('full', true);
  await t.drain();
  expect(t.store.list()).toHaveLength(1);
  const imported = t.store.list()[0];
  expect(imported).toMatchObject({
    stock: { M: 0, L: 0 },
    stockConfirmed: false,
    published: false,
  });
  const config = {
    dataDir: t.dir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'test_manager',
    allowDemo: false,
    production: false,
  };
  const writer = createApp(config);
  const saved = await (async () => {
    try {
      const session = request.agent(writer.app);
      const auth = await session
        .post('/api/auth/telegram')
        .send({ initData: testInitData() })
        .expect(200);
      return await session
        .put('/api/admin/products/' + imported.id)
        .set('X-CSRF-Token', auth.body.csrfToken)
        .send({
          name: imported.name,
          category: imported.category,
          brand: imported.brand,
          price: imported.price,
          images: imported.images,
          hasSizes: true,
          stock: { M: 0, L: 1 },
          stockConfirmed: true,
          published: true,
          isDemo: false,
          version: imported.version,
        })
        .expect(200);
    } finally {
      writer.store.close();
    }
  })();
  const expected = {
    id: imported.id,
    sku: imported.sku,
    stock: { M: 0, L: 1 },
    stockConfirmed: true,
    published: true,
    availability: 'available',
  };
  expect(saved.body).toMatchObject(expected);
  const reader = createApp(config);
  try {
    const session = request.agent(reader.app);
    await session
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    const readListing = async () => {
      const response = await session.get('/api/admin/products').expect(200);
      return (response.body.products as Product[]).find(
        (p) => p.id === imported.id,
      );
    };
    expect(await readListing()).toMatchObject({
      ...expected,
      version: saved.body.version,
    });
    expect(
      (
        await request(reader.app)
          .get('/api/products/' + imported.id)
          .expect(200)
      ).body,
    ).toMatchObject(expected);
    t.setItems(variants.map((row) => ({ ...row, cost: 7777 })));
    externalReads.mockClear();
    t.service.begin('full', true);
    await t.drain();
    expect(
      externalReads.mock.calls.some(([endpoint]) => endpoint === 'catalogue'),
    ).toBe(true);
    expect(
      externalReads.mock.calls.some(([endpoint]) => endpoint === 'balances'),
    ).toBe(false);
    expect(t.store.list()).toHaveLength(1);
    expect(await readListing()).toMatchObject({ ...expected, price: 7777 });
    expect(
      (
        await request(reader.app)
          .get('/api/products/' + imported.id)
          .expect(200)
      ).body,
    ).toMatchObject({ ...expected, price: 7777 });
  } finally {
    reader.store.close();
  }
});

it('does not promote a supplier photo to the cover of a Saby item, even after reopening', async () => {
  const t = await setup(1);
  t.service.begin('test');
  await t.drain();
  const p = t.store.list()[0];
  const example = '/uploads/abcd.webp';
  const next = { ...p, images: [...p.images, example], modelImages: [example] };
  expect(() => t.service.guardEdit(p, next)).not.toThrow();
  expect(() => t.service.guardEdit(p, { ...next, images: [example] })).toThrow(
    'Первым оставьте',
  );
  const saved = t.store.write(next, p.id, p.version);
  t.service.afterEdit(p, saved);
  t.service.begin('prices');
  await t.drain();
  const current = t.store.get(p.id)!;
  expect(current.modelImages).toEqual([example]);
  expect(() =>
    t.service.guardEdit(current, {
      ...current,
      modelImages: undefined,
      images: [example],
    }),
  ).toThrow('Первым оставьте');
});
