import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { expect, it } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
import { createApp } from './app';
import { parseInternetSpins } from './internet-spin';

const host = 'https://supplier.example.com';
const record = {
  sku: '24CMOW001A',
  color: 'Чёрный',
  license: 'Разрешено поставщиком; договор 123',
  origin: host + '/product/24CMOW001A',
  frames: Array.from({ length: 12 }, (_, i) => ({
    angle: i * 30,
    url: host + '/spin/frame-' + i + '.jpg',
  })),
};

it('accepts a complete ordered licensed spin and rejects incomplete, duplicated or non-allowlisted series', () => {
  const valid = parseInternetSpins(JSON.stringify([record]), [host]);
  expect([...valid.values()][0].frames).toEqual(
    record.frames.map((f) => f.url),
  );
  for (const data of [
    [{ ...record, frames: record.frames.slice(0, 6) }],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({ ...f, angle: f.angle / 2 })),
      },
    ],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({ ...f, url: record.frames[0].url })),
      },
    ],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({
          ...f,
          url: f.url + '?token=private',
        })),
      },
    ],
    [
      {
        ...record,
        frames: record.frames.map((f) => ({
          ...f,
          url: f.url.replace('.com', '.com.attacker.com'),
        })),
      },
    ],
    [{ ...record, license: '' }],
    [record, { ...record, color: 'черный' }],
  ])
    expect(parseInternetSpins(JSON.stringify(data), [host]).size).toBe(0);
});

it('loads one supplier index for a 400-product assortment', () => {
  const fullIndex = Array.from({ length: 400 }, (_, i) => ({
    ...record,
    sku: 'MODEL-' + String(i).padStart(4, '0'),
  }));
  expect(parseInternetSpins(JSON.stringify(fullIndex), [host]).size).toBe(400);
});

it('matches only exact SKU/color behind Telegram staff/CSRF; manifests have no public payload or key', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'spin-catalog-'));
  await writeFile(
    path.join(dataDir, 'authorized-spins.json'),
    JSON.stringify([record]),
  );
  const config = {
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    photoImportHosts: 'supplier.example.com',
    photoSpinImport: true,
    allowDemo: false,
    production: false,
  };
  const enabled = createApp(config);
  const disabled = createApp({ ...config, photoSpinImport: false });
  try {
    const direct = request(enabled.app);
    const endpoint = '/api/admin/internet-spin';
    await direct
      .post(endpoint)
      .send({ sku: record.sku, color: record.color })
      .expect(401);
    const auth = await direct
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    await direct
      .post(endpoint)
      .set('Authorization', 'Bearer ' + auth.body.sessionToken)
      .send({ sku: record.sku, color: record.color })
      .expect(403);
    const search = (sku: string, color: string) =>
      direct
        .post(endpoint)
        .set('Authorization', 'Bearer ' + auth.body.sessionToken)
        .set('X-CSRF-Token', auth.body.csrfToken)
        .send({ sku, color });
    expect((await search('24CMOW001', 'Чёрный')).body).toEqual({
      state: 'not-found',
    });
    expect((await search(record.sku, 'Чёрно-белый')).body).toEqual({
      state: 'not-found',
    });
    const found = await search(record.sku.toLowerCase(), ' черный ').expect(
      200,
    );
    expect(found.body).toEqual({
      state: 'ready',
      origin: host,
      frames: record.frames.map((f) => f.url),
    });
    expect(found.text).not.toContain('договор');
    const csp = found.headers['content-security-policy'] as string;
    expect(csp).toMatch(/connect-src [^;]*supplier\.example\.com/);
    const guest = await direct.get('/api/catalog').expect(200);
    expect(guest.text).not.toContain('supplier');
    const client = request(disabled.app);
    const off = await client
      .post('/api/auth/telegram')
      .send({ initData: testInitData() })
      .expect(200);
    const response = await client
      .post(endpoint)
      .set('Authorization', 'Bearer ' + off.body.sessionToken)
      .set('X-CSRF-Token', off.body.csrfToken)
      .send({ sku: record.sku, color: record.color })
      .expect(200);
    expect(response.body).toEqual({ state: 'disabled' });
  } finally {
    enabled.store.close();
    disabled.store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
