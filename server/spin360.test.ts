import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { expect, it } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { spinFrameInputBytes } from '../shared/spin360';
import { createApp } from './app';

it('stores ordered captured frames, preserves the lead photo and refuses unsafe series', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'vitrina-spin-'));
  const { app, store } = createApp({
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    allowDemo: false,
    production: false,
  });
  const employee = request.agent(app);
  const album = '/api/admin/images/spin-frame';
  try {
    await request(app).post(album).expect(401);
    const auth = await employee
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    const token = auth.body.csrfToken;
    const upload = (url: string, image: Buffer) =>
      employee
        .post(url)
        .set('X-CSRF-Token', token)
        .attach('image', image, 'photo.jpg');
    const jpeg = (red: number) =>
      sharp({
        create: {
          width: 950,
          height: 700,
          channels: 3,
          background: { r: red, g: 81, b: 36 },
        },
      })
        .jpeg()
        .toBuffer();
    const plain = (
      await upload('/api/admin/images', await jpeg(30)).expect(201)
    ).body.url as string;
    await upload(album, Buffer.alloc(spinFrameInputBytes + 1)).expect(400);
    const frames: string[] = [];
    for (let i = 0; i < 12; i++)
      frames.push(
        (await upload(album, await jpeg(35 + i * 10)).expect(201)).body.url,
      );
    const first = await request(app).get(frames[0]).expect(200);
    const meta = await sharp(first.body).metadata();
    expect(meta.width).toBe(900);
    const input = {
      name: 'Тест 360',
      brand: 'US?',
      category: 'Одежда',
      price: 24990,
      images: [plain],
      hasSizes: true,
      stock: { L: 1 },
      published: true,
      isDemo: false,
    };
    const payload = { kind: 'frames', frames: [...frames].reverse() };
    const create = (spin360: object) =>
      employee
        .post('/api/admin/products')
        .set('X-CSRF-Token', token)
        .send({ ...input, spin360 });
    await create({ ...payload, frames: frames.slice(0, 11) }).expect(400);
    await create({
      ...payload,
      frames: [...frames.slice(0, 11), frames[0]],
    }).expect(400);
    await create({
      ...payload,
      frames: [...frames.slice(0, 11), plain],
    }).expect(400);
    await create({
      ...payload,
      frames: [
        ...frames.slice(0, 11),
        '/uploads/ffffffff-ffff-4fff-8fff-ffffffffffff-f360.webp',
      ],
    }).expect(400);
    await create({ kind: 'video', src: frames[0] }).expect(400);
    const product = (await create(payload).expect(201)).body;
    expect(product.images).toEqual([plain]);
    expect(product.spin360).toEqual(payload);
    const put = (data: object) =>
      employee
        .put('/api/admin/products/' + product.id)
        .set('X-CSRF-Token', token)
        .send(data);
    const updated = (
      await put({ ...input, price: 20000, version: product.version }).expect(
        200,
      )
    ).body;
    expect(updated.images).toEqual([plain]);
    expect(updated.spin360).toEqual(payload);
    const publicProduct = (
      await request(app)
        .get('/api/products/' + product.id)
        .expect(200)
    ).body;
    expect(publicProduct.spin360).toEqual(payload);
    const model = { ...payload, modelPhoto: true };
    const marked = (
      await put({ ...input, spin360: model, version: updated.version }).expect(
        200,
      )
    ).body;
    expect(
      (
        await request(app)
          .get('/api/products/' + product.id)
          .expect(200)
      ).body.spin360,
    ).toEqual(model);
    const cleared = (
      await put({ ...input, spin360: null, version: marked.version }).expect(
        200,
      )
    ).body;
    expect(cleared.images).toEqual([plain]);
    expect(cleared.spin360).toBeUndefined();
  } finally {
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
