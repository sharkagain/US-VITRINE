import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { expect, test } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { createApp } from './app';
import { detectForeground } from './photo-layout';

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

test('editor batch does all five with the same backdrop, centers offsets and leaves uncertain originals untouched', async () => {
  const rightSubject = Buffer.from(
    '<svg width="200" height="160"><rect x="120" y="12" width="56" height="68" rx="8" fill="#204b3a"/><path d="M140 78v12h17V78" fill="#204b3a"/></svg>',
  );
  const image = await sharp(rightSubject)
    .flatten({ background: 'white' })
    .jpeg()
    .toBuffer();
  const mask = await sharp(rightSubject).webp().toBuffer();
  const clipped = await sharp(
    Buffer.from(
      '<svg width="200" height="160"><rect x="0" y="0" width="96" height="80" fill="#222"/></svg>',
    ),
  )
    .webp()
    .toBuffer();
  let calls = 0;
  let busyReplies = 0;
  let active = 0;
  let maxActive = 0;
  const mockAI = createServer(async (req, res) => {
    active++;
    maxActive = Math.max(maxActive, active);
    for await (const _chunk of req) {
      /* request body must be drained */
    }
    if (
      req.url !== '/process/transparent' ||
      req.headers['x-edge-cleanup'] !== '0.2'
    )
      throw new Error(
        'Editor should use the existing local segmentation service',
      );
    if (calls === 2 && !busyReplies) {
      busyReplies++;
      active--;
      res.writeHead(429);
      return res.end();
    }
    const sequence = ++calls;
    const warnings = sequence === 2 ? 'mask_uncertain' : '';
    res.writeHead(200, {
      'Content-Type': 'image/webp',
      'X-Mask-Warnings': warnings,
    });
    active--;
    res.end(sequence === 4 ? clipped : mask);
  });
  mockAI.listen(0, '127.0.0.1');
  await once(mockAI, 'listening');
  const address = mockAI.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const t = await setup('http://127.0.0.1:' + address.port);
  try {
    const urls = [];
    for (let i = 0; i < 5; i++) urls.push(await t.upload(image));
    const inputBytes = await Promise.all(
      urls.map((url) => readFile(path.join(t.dataDir, url.slice(1)))),
    );
    const p = t.store.write({ ...product, images: urls });
    const base = '/api/admin/images/editor-batch';
    await t.api.post(base).send({ images: urls }).expect(401);
    await t.api
      .post(base)
      .set(t.headers)
      .send({ images: [] })
      .expect(200, { results: [] });
    await t.api
      .post(base)
      .set(t.headers)
      .send({ images: [...urls, '/uploads/abc.webp'] })
      .expect(400);
    const { body } = await t.api
      .post(base)
      .set(t.headers)
      .send({ images: urls })
      .expect(201);
    expect(body.results.map((entry: { image: string }) => entry.image)).toEqual(
      urls,
    );
    expect(body.results[1]).toEqual({ image: urls[1] });
    expect(body.results[3]).toEqual({ image: urls[3] });
    expect(calls).toBe(5);
    expect(busyReplies).toBe(1);
    expect(maxActive).toBe(1);
    expect(t.store.get(p.id)?.images).toEqual(urls);
    const accepted = [0, 2, 4];
    for (const index of accepted) {
      const url = body.results[index].url as string;
      expect(url).toMatch(/-a5\.webp$/);
      const output = await readFile(path.join(t.dataDir, url.slice(1)));
      expect(await sharp(output).metadata()).toMatchObject({
        width: 1200,
        height: 1200,
        hasAlpha: true,
      });
      const bounds = await detectForeground(output);
      expect(bounds).toBeDefined();
      expect(bounds!.left + bounds!.width / 2).toBeCloseTo(600, -1);
      expect(bounds!.top + bounds!.height / 2).toBeCloseTo(600, -1);
      expect(
        t.store.db
          .prepare('SELECT source,background FROM image_variants WHERE path=?')
          .get(url),
      ).toEqual({ source: urls[index], background: 'stone' });
    }
    // Applying changes is still part of the editor's normal save transaction.
    const expected = urls.map((url, i) => body.results[i].url ?? url);
    await t.api
      .put('/api/admin/products/' + p.id)
      .set(t.headers)
      .send({
        ...product,
        version: p.version,
        images: expected,
      })
      .expect(200);
    expect(t.store.get(p.id)?.images).toEqual(expected);
    expect(
      await Promise.all(
        urls.map((url) => readFile(path.join(t.dataDir, url.slice(1)))),
      ),
    ).toEqual(inputBytes);
    await t.api
      .post(base)
      .set(t.headers)
      .send({ images: [expected[0]] })
      .expect(201, {
        results: [{ image: expected[0], url: expected[0] }],
      });
    expect(calls).toBe(5);
  } finally {
    await t.close();
    mockAI.closeAllConnections();
    await new Promise<void>((resolve) => mockAI.close(() => resolve()));
  }
}, 20000);

test('empty image galleries save/publish and six new photos are rejected without touching legacy galleries', async () => {
  const t = await setup();
  try {
    const base = '/api/admin/products';
    const empty = await t.api
      .post(base)
      .set(t.headers)
      .send({ ...product, images: [] })
      .expect(201);
    await t.api
      .put(base + '/' + empty.body.id)
      .set(t.headers)
      .send({
        ...product,
        published: true,
        images: [],
        version: empty.body.version,
      })
      .expect(200);
    const publicProduct = await t.api
      .get('/api/products/' + empty.body.id)
      .expect(200);
    expect(publicProduct.body.images).toEqual([]);
    const jpeg = await sharp({
      create: { width: 64, height: 64, channels: 3, background: 'white' },
    })
      .jpeg()
      .toBuffer();
    const urls = [];
    for (let i = 0; i < 7; i++) urls.push(await t.upload(jpeg));
    await t.api
      .post(base)
      .set(t.headers)
      .send({ ...product, images: urls.slice(0, 5) })
      .expect(201);
    await t.api
      .post(base)
      .set(t.headers)
      .send({ ...product, images: urls.slice(0, 6) })
      .expect(400);
    const old = t.store.write({ ...product, images: urls.slice(0, 6) });
    await t.api
      .put(base + '/' + old.id)
      .set(t.headers)
      .send({
        ...product,
        version: old.version,
        images: urls.slice(1),
      })
      .expect(400);
    await t.api
      .put(base + '/' + old.id)
      .set(t.headers)
      .send({
        ...product,
        version: old.version,
        images: old.images,
      })
      .expect(200);
    expect(t.store.get(old.id)?.images).toEqual(old.images);
  } finally {
    await t.close();
  }
}, 20000);

test('older centered studio photo is only replaced when the worker confirms its new mask', async () => {
  const subject = Buffer.from(
    '<svg width="640" height="420" xmlns="http://www.w3.org/2000/svg"><rect x="85" y="95" width="460" height="230" rx="35" fill="#204b3a"/><path d="M92 256h447v36H92z" fill="#e2dfd9"/></svg>',
  );
  const image = await sharp(subject)
    .flatten({ background: 'white' })
    .jpeg()
    .toBuffer();
  const mask = await sharp(subject).webp().toBuffer();
  let studio = false;
  let calls = 0;
  const mockAI = createServer(async (req, res) => {
    for await (const _chunk of req) {
      // Drain the request before returning the fixture matte.
    }
    calls++;
    res.writeHead(200, {
      'Content-Type': 'image/webp',
      ...(studio ? { 'X-Mask-Method': 'white_studio_v1' } : {}),
    });
    res.end(mask);
  });
  mockAI.listen(0, '127.0.0.1');
  await once(mockAI, 'listening');
  const address = mockAI.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const t = await setup('http://127.0.0.1:' + address.port);
  try {
    const original = await t.upload(image);
    const process = async (url: string) =>
      (
        await t.api
          .post('/api/admin/images/editor-batch')
          .set(t.headers)
          .send({ images: [url] })
          .expect(201)
      ).body.results[0];
    const first = await process(original);
    expect(first.url).toMatch(/-a5\.webp$/);
    expect(await process(first.url)).toEqual({ image: first.url });
    expect(calls).toBe(2);

    studio = true;
    const refreshed = await process(first.url);
    expect(refreshed.url).toMatch(/-a5\.webp$/);
    expect(refreshed.url).not.toBe(first.url);
    expect(await process(refreshed.url)).toEqual({
      image: refreshed.url,
      url: refreshed.url,
    });
    expect(calls).toBe(3);
    const source = await t.api
      .get('/api/admin/images/source')
      .set(t.headers)
      .query({ image: refreshed.url })
      .expect(200);
    expect(source.body).toMatchObject({ source: original, warnings: [] });
    expect(await readFile(path.join(t.dataDir, first.url.slice(1)))).toEqual(
      await readFile(path.join(t.dataDir, refreshed.url.slice(1))),
    );
  } finally {
    await t.close();
    mockAI.closeAllConnections();
    await new Promise<void>((resolve) => mockAI.close(() => resolve()));
  }
}, 20000);
