import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { expect, test, vi } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { createApp } from './app';

test('admin photo batch is owner-only and reuses an existing mask with the AI service disabled', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'us-batch-int-'));
  const { app, store } = createApp({
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'https://test.invalid',
    manager: '',
    allowDemo: false,
    production: false,
  });
  const api = request(app);
  try {
    const source = '/uploads/01.webp';
    const mask = '/uploads/02-a4.webp';
    const svg = Buffer.from(
      '<svg width="200" height="200"><circle cx="100" cy="100" r="67" fill="#222"/></svg>',
    );
    const original = await sharp(svg)
      .flatten({ background: 'white' })
      .webp()
      .toBuffer();
    const alpha = await sharp(svg).webp().toBuffer();
    for (const [url, bytes] of [
      [source, original],
      [mask, alpha],
    ] as const) {
      await writeFile(path.join(dataDir, url.slice(1)), bytes);
      store.db
        .prepare('INSERT INTO media(path,createdAt) VALUES(?,?)')
        .run(url, new Date().toISOString());
    }
    store.db
      .prepare(
        'INSERT INTO image_variants(path,source,background) VALUES(?,?,?)',
      )
      .run(mask, source, 'white');
    store.db.prepare('INSERT INTO staff_members(user_id) VALUES(?)').run(2001);
    const product = store.write({
      name: 'Тестовое пальто',
      brand: 'US',
      category: 'Одежда',
      price: 2500,
      images: [mask],
      stock: { L: 3 },
      hasSizes: true,
      published: true,
      isDemo: false,
    });
    const auth = async (id: number) => {
      const result = await api
        .post('/api/auth/telegram')
        .send({ initData: testInitData(id) })
        .expect(200);
      return {
        Authorization: 'Bearer ' + result.body.sessionToken,
        'X-CSRF-Token': result.body.csrfToken,
      };
    };
    const base = '/api/admin/photo-batch';
    await api.get(base).expect(401);
    await api
      .get(base)
      .set(await auth(2001))
      .expect(403);
    const owner = await auth(1001);
    const { body } = await api
      .post(base)
      .set(owner)
      .send({ ids: [product.id] })
      .expect(201);
    const uri = base + '/' + body.job.id;
    await api
      .post(uri + '/pause')
      .set(owner)
      .send({ paused: false })
      .expect(200);
    // No browser calls to advance the queue after its explicit start.
    const realPreview = await vi.waitFor(async () => {
      const snapshot = await api.get(base).set(owner).expect(200);
      expect(snapshot.body.working).toBe(false);
      expect(snapshot.body.job.entries[0].status).toBe('ready');
      return snapshot;
    });
    const entry = realPreview.body.job.entries[0];
    expect(entry.status).toBe('ready');
    expect(entry.after).toMatch(/-a3\.webp$/);
    expect(await readFile(path.join(dataDir, entry.after.slice(1)))).toEqual(
      alpha,
    );
    expect(store.get(product.id)?.images).toEqual([mask]);
    await api
      .post(uri + '/apply')
      .set(owner)
      .send({ ids: [product.id] })
      .expect(200);
    expect(store.get(product.id)?.images).toEqual([entry.after]);
    await api.delete(uri).set(owner).expect(200);
    await api
      .post(uri + '/restore')
      .set(owner)
      .send({ ids: [product.id] })
      .expect(200);
    expect(store.get(product.id)?.images).toEqual([mask]);
    expect(await readFile(path.join(dataDir, source.slice(1)))).toEqual(
      original,
    );
  } finally {
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
