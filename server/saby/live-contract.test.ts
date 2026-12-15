import { it, expect } from 'vitest';
import {
  catalogueRecord,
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
