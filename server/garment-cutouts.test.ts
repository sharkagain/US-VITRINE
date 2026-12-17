import { execFileSync } from 'node:child_process';
import { inspectCutout, checkedMask } from './cutout';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { expect, test, vi } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { createApp } from './app';

async function setup(aiServiceUrl?: string) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'us-editor-gallery-'));
  const { app, store } = createApp({
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'https://test.invalid',
    manager: '',
    allowDemo: false,
    production: false,
    aiUsageMode: 'internal-test',
    aiServiceUrl,
  });
  const api = request(app);
  const auth = await api
    .post('/api/auth/telegram')
    .send({ initData: testInitData(1001) })
    .expect(200);
  const headers = {
    Authorization: 'Bearer ' + auth.body.sessionToken,
    'X-CSRF-Token': auth.body.csrfToken,
  };
  const upload = async (jpeg: Buffer) =>
    (
      await api
        .post('/api/admin/images')
        .set(headers)
        .attach('image', jpeg, 'item.jpg')
        .expect(201)
    ).body.url as string;
  return {
    api,
    store,
    dataDir,
    headers,
    upload,
    close: async () => {
      store.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

const product = {
  name: 'Пробный товар',
  brand: 'US',
  category: 'Одежда',
  price: 2500,
  stock: { L: 3 },
  hasSizes: true,
  published: false,
  isDemo: false,
};

function garment(panel = false, shadow = false) {
  const size = 320;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 16; y < 308; y++) {
    for (let x = 19; x < 301; x++) {
      const gap = 3 + Math.floor((y - 165) / 4);
      const bright =
        (y >= 110 && y < 125) ||
        (y >= 245 && y < 260 && x > 120 && x < 200) ||
        (!panel && y >= 295 && x > 50 && x < 270) ||
        (y >= 165 &&
          (!panel || y < 280) &&
          ((x >= 85 - gap && x < 85) || (x >= 235 && x < 235 + gap)));
      let level = bright ? 249 : 35;
      if (shadow && bright && y >= 305) level = 141;
      pixels.set([level, level, level, 255], (y * size + x) * 4);
    }
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 4 } });
}

async function assertCutout(bytes: Buffer) {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const a = (x: number, y: number) => {
    const u = Math.floor((x * info.width) / 320);
    const v = Math.floor((y * info.height) / 320);
    return data[(v * info.width + u) * 4 + 3];
  };
  expect(a(70, 265)).toBe(0);
  expect(a(246, 275)).toBe(0);
  expect(a(136, 301)).toBe(0);
  expect(a(129, 115)).toBe(255);
  expect(a(159, 250)).toBe(255);
  expect(a(139, 292)).toBe(255);
  expect(a(39, 298)).toBe(255);
}

test('removes bridged backdrop but never a white stripe above a closed seam', async () => {
  const input = await garment().webp({ lossless: true }).toBuffer();
  const warnings: string[] = [];
  const output = await checkedMask(input, warnings);
  expect(warnings).toContain('sleeve_gap_cleared');
  await assertCutout(output);
  expect((await inspectCutout(output)).bytes).toBe(output);
  const closed = await garment(true).webp({ lossless: true }).toBuffer();
  expect((await inspectCutout(closed)).bytes).toBe(closed);
  const ambiguous = await checkedMask(input, ['mask_review_required']);
  expect(ambiguous).toBe(input);
});

test('a shadow blocking the exit flags the photo without erasing a possible seam', async () => {
  const input = await garment(false, true).webp({ lossless: true }).toBuffer();
  const warnings: string[] = [];
  expect(await checkedMask(input, warnings)).toBe(input);
  expect(warnings).toContain('mask_review_required');
});

test('editor checks cached 1200 px photos without regenerating the garment', async () => {
  const t = await setup();
  try {
    const first = await t.upload(await garment().jpeg().toBuffer());
    const previous = '/uploads/aaa-a5.webp';
    const bad = await garment()
      .resize(1200)
      .webp({ lossless: true })
      .toBuffer();
    await writeFile(path.join(t.dataDir, previous), bad);
    const db = t.store.db;
    db.prepare('INSERT INTO media VALUES(?,?)').run(previous, 'test');
    db.prepare("INSERT INTO image_variants VALUES(?,?,'stone')").run(
      previous,
      first,
    );
    const { body } = await t.api
      .post('/api/admin/images/editor-batch')
      .set(t.headers)
      .send({ images: [previous] })
      .expect(201);
    const url = body.results[0].url;
    expect(url).toBeTruthy();
    expect(url).not.toBe(previous);
    await assertCutout(await readFile(path.join(t.dataDir, url)));
    expect(await readFile(path.join(t.dataDir, previous))).toEqual(bad);
    const again = await t.api
      .post('/api/admin/images/editor-batch')
      .set(t.headers)
      .send({ images: [url] })
      .expect(201);
    expect(again.body.results[0].url).toBe(url);
  } finally {
    await t.close();
  }
});

test('release scans every slot, keeps order, refreshes Saby and safely retries', async () => {
  const t = await setup();
  try {
    const first = await t.upload(await garment(true).jpeg().toBuffer());
    const previous = '/uploads/abc-a3.webp';
    const missing = '/uploads/dead.webp';
    const pathFor = (url: string) => path.join(t.dataDir, url);
    const bad = await garment().webp({ lossless: true }).toBuffer();
    await writeFile(pathFor(previous), bad);
    const db = t.store.db;
    db.prepare('INSERT INTO media VALUES(?,?)').run(previous, 'test');
    db.prepare("INSERT INTO image_variants VALUES(?,?,'stone')").run(
      previous,
      first,
    );
    db.prepare(
      "INSERT INTO saby_media(key,url,original,optimized,ai_path) VALUES('key','test','raw',?,?)",
    ).run(first, previous);
    const item = t.store.write({
      ...product,
      published: true,
      images: [first, previous],
      modelImages: [previous],
    });
    const draft = t.store.write({
      ...product,
      images: [first, missing, previous],
    });
    const audit = (mode: string) =>
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/audit-gallery.mjs', mode],
        {
          env: { ...process.env, DATA_DIR: t.dataDir, AI_SERVICE_URL: '' },
          encoding: 'utf8',
        },
      );
    expect(audit('--check')).toContain('фото 5');
    expect(t.store.get(item.id)?.version).toBe(item.version);
    expect(audit('--apply')).toContain('заменено 2');
    const changed = t.store.get(item.id)!;
    const url = changed.images[1];
    await assertCutout(await readFile(pathFor(url)));
    expect(changed).toMatchObject({
      version: item.version + 1,
      published: true,
      price: item.price,
      sku: item.sku,
      stock: item.stock,
      images: [first, url],
      modelImages: [url],
    });
    expect(t.store.get(draft.id)?.images).toEqual([first, missing, url]);
    expect(db.prepare('SELECT ai_path FROM saby_media').get()?.ai_path).toBe(
      url,
    );
    expect(await readFile(pathFor(previous))).toEqual(bad);
    expect(audit('--apply')).toContain('заменено 0');
    expect(t.store.get(item.id)).toEqual(changed);
    const result = await t.api.get('/api/admin/products').set(t.headers);
    expect(result.body.photoReview).toContain(missing);
    const version = t.store.get(draft.id)!.version;
    const bulk = await t.api
      .post('/api/admin/products/bulk')
      .set(t.headers)
      .send({
        readyOnly: true,
        action: 'publish',
        items: [{ id: draft.id, version }],
      })
      .expect(200);
    expect(bulk.body.skipped['файл фото не найден']).toBe(1);
    expect(t.store.get(draft.id)?.published).toBe(false);
  } finally {
    await t.close();
  }
}, 20000);

test('selected items process every photo once and ignore unrelated, empty or stale cards', async () => {
  const t = await setup('http://ai.test');
  try {
    const bytes = await garment(true).webp({ lossless: true }).toBuffer();
    const first = await t.upload(await garment().jpeg().toBuffer());
    const second = await t.upload(await garment(true).jpeg().toBuffer());
    const photo = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(new Uint8Array(bytes), {
          headers: { 'Content-Type': 'image/webp' },
        }),
    );
    const a = t.store.write({
      ...product,
      images: [first, second],
      modelImages: [second],
      published: true,
    });
    const b = t.store.write({ ...product, images: [second] });
    const c = t.store.write({ ...product, images: [] });
    const stale = t.store.write({ ...product, images: [first] });
    const path = '/api/admin/images/selected';
    const items = [
      { id: a.id, version: a.version },
      { id: c.id, version: c.version },
      { id: stale.id, version: stale.version + 1 },
    ];
    await t.api.post(path).send({ items }).expect(401);
    const { body } = await t.api
      .post(path)
      .set(t.headers)
      .send({ items })
      .expect(202);
    let status = body;
    for (let i = 0; i < 120 && !status.finished; i++) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      status = (
        await t.api
          .get(path + '/' + body.id)
          .set(t.headers)
          .expect(200)
      ).body;
    }
    expect(status).toMatchObject({
      finished: true,
      total: 3,
      done: 3,
      updated: 2,
      failed: 0,
      skipped: 2,
    });
    const saved = t.store.get(a.id)!;
    expect(saved).toMatchObject({
      stock: a.stock,
      price: a.price,
      published: true,
      version: a.version + 1,
      modelImages: [saved.images[1]],
    });
    for (const [i, url] of saved.images.entries()) {
      expect(url).toMatch(/-a5\.webp$/);
      expect(
        t.store.db
          .prepare('select source from image_variants where path=?')
          .get(url)?.source,
      ).toBe(a.images[i]);
    }
    for (const other of [b, c, stale])
      expect(t.store.get(other.id)).toEqual(other);
    expect(photo).toHaveBeenCalledTimes(2);
  } finally {
    vi.restoreAllMocks();
    await t.close();
  }
}, 15000);
