import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { expect, test } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { createApp } from './app';

function panel(bad: boolean) {
  return sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><path fill="#ddd" d="M140 40h140v240H140z"/><path fill="#ddd" opacity="' +
        (bad ? '.42' : '1') +
        '" d="M40 40h100v240H40z"/></svg>',
    ),
  )
    .resize(1200)
    .webp({ lossless: true })
    .toBuffer();
}
test('editor retries damaged cached variants from the original without replacing it on a second failure', async () => {
  const bad = await panel(true),
    good = await panel(false);
  const calls: Buffer[] = [];
  const mock = createServer(async (req, res) => {
    const pieces: Buffer[] = [];
    for await (const piece of req) pieces.push(piece);
    calls.push(Buffer.concat(pieces));
    res.writeHead(200, { 'Content-Type': 'image/webp' });
    res.end(calls.length === 1 ? bad : good);
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const address = mock.address();
  if (!address || typeof address === 'string') throw Error('missing mock port');
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'opacity-editor-'));
  const { app, store } = createApp({
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'https://test.invalid',
    manager: '',
    allowDemo: false,
    production: false,
    aiUsageMode: 'internal-test',
    aiServiceUrl: 'http://127.0.0.1:' + address.port,
  });
  try {
    const api = request(app);
    const auth = await api
      .post('/api/auth/telegram')
      .send({ initData: testInitData(1001) })
      .expect(200);
    const headers = {
      Authorization: 'Bearer ' + auth.body.sessionToken,
      'X-CSRF-Token': auth.body.csrfToken,
    };
    const jpeg = await sharp(good)
      .flatten({ background: 'white' })
      .jpeg()
      .toBuffer();
    const original = (
      await api
        .post('/api/admin/images')
        .set(headers)
        .attach('image', jpeg, 'item.jpg')
        .expect(201)
    ).body.url;
    const bytes = await readFile(path.join(dataDir, original));
    const previous = '/uploads/bad-a5.webp';
    await writeFile(path.join(dataDir, previous), bad);
    store.db.prepare('INSERT INTO media VALUES(?,?)').run(previous, 'test');
    store.db
      .prepare("INSERT INTO image_variants VALUES(?,?,'stone')")
      .run(previous, original);
    const run = async (image: string) =>
      (
        await api
          .post('/api/admin/images/editor-batch')
          .set(headers)
          .send({ images: [image] })
          .expect(201)
      ).body.results[0];
    expect(await run(previous)).toEqual({ image: previous });
    expect(await readFile(path.join(dataDir, previous))).toEqual(bad);
    const fixed = await run(previous);
    expect(fixed.url).toMatch(/-a5\.webp$/);
    expect(fixed.url).not.toBe(previous);
    expect(await run(fixed.url)).toEqual({ image: fixed.url, url: fixed.url });
    expect(calls).toEqual([bytes, bytes]);
    expect(await readFile(path.join(dataDir, original))).toEqual(bytes);
  } finally {
    mock.closeAllConnections();
    mock.close();
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}, 15000);
