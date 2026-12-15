import { it, expect } from 'vitest';
import {
  catalogueRecord,
  cataloguePrice,
  defaultConfig,
  rows,
  hasMore,
  imageUrl,
  rule,
} from './contracts';
it('accepts the supplied live structures and preserves rubles and nulls', () => {
  const c = defaultConfig();
  const item = catalogueRecord.parse({
    id: 910,
    externalId: '10000000-0000-4000-8000-000000000910',
    name: 'Товар',
    article: null,
    cost: 10990.99,
    isParent: null,
    published: false,
    attributes: { Размер: '41, 44, 43, 42.5', Цвет: 'В ассортименте' },
    images: ['images/a.jpg'],
  });
  expect(item.cost).toBe(10990.99);
  expect(rule(item, c.sizeRule)).toBe('41, 44, 43, 42.5');
  expect(rule(item, c.colorRule)).toBe('В ассортименте');
  expect(
    rows({ companies: [{ companyId: 259, name: 'US' }] }, 'companies', c),
  ).toHaveLength(1);
  expect(
    rows(
      { warehouses: [{ id: 291, name: 'US ЦУМ', address: 'ЦУМ' }] },
      'warehouses',
      c,
    ),
  ).toHaveLength(1);
  expect(rows({ nomenclatures: [item] }, 'catalogue', c)).toEqual([item]);
  expect(hasMore({ outcome: { hasMore: true } }, 'catalogue', c)).toBe(true);
  expect(
    rows({ balances: [{ balance: 0.0, nomenclature: 910 }] }, 'balances', c),
  ).toHaveLength(1);
});

it('accepts same-origin image paths without authorizing other domains', () => {
  for (const fragment of [
    'images/a.jpg',
    '/retail/images/a.jpg',
    'https://api.sbis.ru/retail/images/a.jpg',
  ])
    expect(imageUrl(fragment)).toBe('https://api.sbis.ru/retail/images/a.jpg');
  expect(() => imageUrl('https://other.example/retail/images/a.jpg')).toThrow();
});

it('accepts a real folder with null cost in the parser used by import and diagnostics', () => {
  const folder = {
    id: 10000,
    name: 'Обувь',
    isParent: true,
    cost: null,
    article: null,
    published: null,
    hierarchicalId: 10,
  };
  const page = { nomenclatures: [folder], outcome: { hasMore: false } };
  const parsed = rows(page, 'catalogue', defaultConfig()).map((v) =>
    catalogueRecord.parse(v),
  );
  expect(parsed[0]).toMatchObject(folder);
  expect(catalogueRecord.safeParse(folder).success).toBe(true);
  expect(parsed[0].cost).toBeNull();
});
it.each([null, undefined])(
  'keeps absent cost %s unknown in both currency modes',
  (cost) => {
    expect(cataloguePrice(cost, 'rubles')).toBeNull();
    expect(cataloguePrice(cost, 'kopecks')).toBeNull();
  },
);
it('preserves real fractional ruble prices', () => {
  expect(cataloguePrice(10990.99, 'rubles')).toBe(10990.99);
});

it('appends documented root-relative image fragments and preserves query without double retail prefix', () => {
  for (const fragment of [
    '/image?fileId=123&x=a%2Bb',
    'image?fileId=123&x=a%2Bb',
    '/retail/image?fileId=123&x=a%2Bb',
    'retail/image?fileId=123&x=a%2Bb',
  ])
    expect(imageUrl(fragment)).toBe(
      'https://api.sbis.ru/retail/image?fileId=123&x=a%2Bb',
    );
  for (const fragment of [
    '//evil.example/x?token=1',
    'https://evil.example/x',
    '/../oauth',
    '/%2e%2e/oauth',
  ])
    expect(() => imageUrl(fragment)).toThrow();
});

it('accepts only terminal empty objects as empty rows for catalogue and other mapped endpoints', () => {
  const c = defaultConfig();
  c.arrayPaths.prices = ['priceLists'];
  for (const [endpoint, field] of [
    ['catalogue', 'nomenclatures'],
    ['points', 'salesPoints'],
    ['prices', 'priceLists'],
    ['companies', 'companies'],
    ['warehouses', 'warehouses'],
    ['balances', 'balances'],
  ] as const) {
    expect(
      rows({ [field]: {}, outcome: { hasMore: false } }, endpoint, c),
    ).toEqual([]);
    for (const marker of [true, undefined, null, 'false'])
      expect(() =>
        rows({ [field]: {}, outcome: { hasMore: marker } }, endpoint, c),
      ).toThrow();
    expect(() =>
      rows(
        { [field]: { unexpected: [] }, outcome: { hasMore: false } },
        endpoint,
        c,
      ),
    ).toThrow();
    expect(() =>
      rows({ [field]: null, outcome: { hasMore: false } }, endpoint, c),
    ).toThrow();
  }
});
