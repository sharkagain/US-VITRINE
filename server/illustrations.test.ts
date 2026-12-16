import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { expect, it } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { makeBackup } from '../scripts/backup';
import { restoreBackup } from '../scripts/restore';
import { createApp } from './app';

it('approves distinct illustrations only for the current saved pair and revokes stale media', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'vitrina-spin-'));
  const config = {
    dataDir,
    buyerIllustrations: true,
    adminIllustrations: true,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    allowDemo: false,
    production: false,
  };
  const { app, store } = createApp(config);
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
    const back = (
      await upload('/api/admin/images', await jpeg(200)).expect(201)
    ).body.url;
    const input = {
      name: 'Test Camo',
      brand: 'US',
      category: 'Одежда',
      price: 17000,
      images: [plain, back],
      hasSizes: true,
      stock: { L: 1 },
      published: true,
      isDemo: false,
    };
    const p = (
      await employee
        .post('/api/admin/products')
        .set('X-CSRF-Token', token)
        .send(input)
        .expect(201)
    ).body;
    const url = '/api/admin/products/' + p.id + '/illustration';
    const files = await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        sharp({
          create: {
            width: 80,
            height: 80,
            channels: 3,
            background: { r: i * 10, g: 80, b: 90 },
          },
        })
          .webp({ lossless: true })
          .toBuffer(),
      ),
    );
    function send(v: number, duplicate = false, approval = 'true') {
      const r = employee
        .post(url)
        .set('X-CSRF-Token', token)
        .field('version', String(v))
        .field('front', plain)
        .field('back', back)
        .field('approved', approval);
      for (const file of files)
        r.attach('frames', duplicate ? files[0] : file, 'frame.webp');
      return r;
    }
    await request(app).post(url).expect(401);
    await send(p.version, true).expect(400);
    await send(p.version, false, 'false').expect(400);
    const saved = (await send(p.version).expect(200)).body;
    expect(saved.images).toEqual(input.images);
    await send(p.version).expect(409);
    const pub = (
      await request(app)
        .get('/api/products/' + p.id)
        .expect(200)
    ).body;
    expect(pub.illustration360.frames).toHaveLength(24);
    const first = pub.illustration360.frames[0];
    expect((await request(app).get(first).expect(200)).body).toEqual(files[0]);
    const privateFrame = url + '/frames/0';
    await request(app).get(privateFrame).expect(401);
    await employee
      .get(privateFrame)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    await employee.get(url + '/frames/24').expect(404);
    const snapshot = await makeBackup(dataDir, path.join(dataDir, 'backups'));
    const restoredDir = path.join(dataDir, 'restored');
    await restoreBackup(snapshot, restoredDir);
    const restored = createApp({ ...config, dataDir: restoredDir });
    try {
      expect((await request(restored.app).get(first).expect(200)).body).toEqual(
        files[0],
      );
    } finally {
      restored.store.close();
    }
    const disabled = createApp({
      ...config,
      dataDir: restoredDir,
      buyerIllustrations: false,
    });
    try {
      await request(disabled.app).get(first).expect(404);
      const { body } = await request(disabled.app)
        .get('/api/products/' + p.id)
        .expect(200);
      expect(body.illustration360).toBeUndefined();
    } finally {
      disabled.store.close();
    }
    const privateOnly = createApp({
      ...config,
      dataDir: restoredDir,
      adminIllustrations: true,
      buyerIllustrations: false,
    });
    try {
      const session = await request(privateOnly.app)
        .post('/api/auth/telegram')
        .send({ initData: testInitData() })
        .expect(200);
      const admin = request(privateOnly.app);
      const auth = { Authorization: 'Bearer ' + session.body.sessionToken };
      const list = await admin.get('/api/admin/products').set(auth).expect(200);
      expect(list.body.illustrationEnabled).toBe(true);
      expect(
        list.body.products.find((item: { id: string }) => item.id === p.id)
          .illustration360.frames,
      ).toHaveLength(24);
      await admin
        .get(privateFrame)
        .set(auth)
        .expect(200)
        .expect('Cache-Control', 'private, no-store');
      await request(privateOnly.app).get(first).expect(404);
      const buyer = await request(privateOnly.app)
        .get('/api/products/' + p.id)
        .expect(200);
      expect(buyer.body.illustration360).toBeUndefined();
      privateOnly.store.db
        .prepare(
          "UPDATE products SET data=json_set(data,'$.published',json('false')) WHERE id=?",
        )
        .run(p.id);
      await admin.get(privateFrame).set(auth).expect(200);
      await request(privateOnly.app).get(privateFrame).expect(401);
      await request(privateOnly.app).get(first).expect(404);
      await request(privateOnly.app)
        .get('/api/products/' + p.id)
        .expect(404);
    } finally {
      privateOnly.store.close();
    }
    const cleared = (
      await employee
        .delete(url)
        .set('X-CSRF-Token', token)
        .send({ version: saved.version })
        .expect(200)
    ).body;
    await request(app).get(first).expect(404);
    const reapproved = (await send(cleared.version).expect(200)).body;
    const modified = (
      await employee
        .put('/api/admin/products/' + p.id)
        .set('X-CSRF-Token', token)
        .send({ ...input, version: reapproved.version, images: [back, plain] })
        .expect(200)
    ).body;
    expect(modified.illustration360).toBeUndefined();
    await request(app).get(reapproved.illustration360.frames[0]).expect(404);
  } finally {
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
