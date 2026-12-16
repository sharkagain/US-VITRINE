import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { expect, it } from 'vitest';
import { testBotToken, testInitData } from '../tests/telegram-fixture';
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

it('isolates malformed records, rejects internal identifiers and ambiguous releases, and honours separate import switches', () => {
  const product = {
    ...record,
    brand: 'C.P. Company',
    photos: { front: host + '/front.jpg', back: host + '/back.jpg' },
  };
  const parse = (data: unknown[]) =>
    parseInternetSpins(JSON.stringify(data), [host]);
  expect(
    parse([product, { ...product, sku: 'OTHER23', license: '' }]).size,
  ).toBe(1);
  expect(
    parse([product, { ...product, brand: 'c.p. company', license: '' }]).size,
  ).toBe(0);
  expect(parse([product, { ...product, brand: 'Other' }]).size).toBe(2);
  expect(parse([product, { ...product, color: 'Синий' }]).size).toBe(2);
  for (const sku of ['X3408389', '2000000000411', 'US-000392'])
    expect(parse([{ ...product, sku }]).size).toBe(0);
  expect(
    parse([{ ...product, photos: { front: 'https://unknown.example.com/a' } }])
      .size,
  ).toBe(0);
  expect(
    parse([{ ...product, photos: { front: host + '/f', back: host + '/f' } }])
      .size,
  ).toBe(0);
  const read = (spins: boolean, photos: boolean) =>
    [
      ...parseInternetSpins(JSON.stringify([product]), [host], {
        spins,
        photos,
      }).values(),
    ][0];
  expect(read(false, false)).toBeUndefined();
  expect(read(true, false)?.photos).toBeUndefined();
  expect(read(false, true)).toMatchObject({
    frames: [],
    photos: [{ role: 'front' }, { role: 'back' }],
  });
  expect(read(true, true).frames).toHaveLength(12);
  expect(parseInternetSpins('invalid', [host]).size).toBe(0);
});

const shoe = {
  ...record,
  brand: 'Example Sport',
  presentation: 'pair',
  licensed: true,
  evidence: 'real-ordered',
};
it('requires explicit rights and real photography; refuses ambiguous shoes', () => {
  for (const data of [
    [{ ...shoe, licensed: false }],
    [{ ...shoe, evidence: 'illustration' }],
    [{ ...shoe, presentation: 'unknown' }],
    [shoe, { ...shoe, brand: 'example  sport' }],
  ]) {
    expect(parseInternetSpins(JSON.stringify(data), [host]).size).toBe(0);
  }
});

it('rejects shared supplier aliases even when one matching SKU has invalid angles', () => {
  const aliases = ['An Exact Model'];
  const first = { ...shoe, aliases };
  const second = {
    ...shoe,
    sku: 'ALIAS002',
    aliases,
    frames: shoe.frames.map((f) => ({ ...f, angle: f.angle / 2 })),
  };
  expect(parseInternetSpins(JSON.stringify([first]), [host]).size).toBe(2);
  expect(parseInternetSpins(JSON.stringify([first, second]), [host]).size).toBe(
    1,
  );
});
