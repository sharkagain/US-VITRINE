import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { Store } from './database';
import { cleanProductName } from './product-name';

test.each([
  ['БУ Куртка', 'Куртка'],
  ['Куртка б/у', 'Куртка'],
  ['Куртка  Б/У  чёрная', 'Куртка чёрная'],
  ['Куртка бу бу Б/У чёрная', 'Куртка чёрная'],
  ['Табу, Бутсы, булавка', 'Табу, Бутсы, булавка'],
  ['Куртка(б/у)', 'Куртка'],
  ['Шорты [БУ]', 'Шорты'],
  ['JORDAN Пуховик б\\у', 'JORDAN Пуховик'],
  ['Бутсы Б\\У цвет', 'Бутсы цвет'],
  ['АБ\\У123', 'АБ\\У123'],
  ['Carhartt BY', 'Carhartt BY'],
  ['Артикул БУ123', 'Артикул БУ123'],
  ['б/у', 'б/у'],
  ['Пальто  шерстяное', 'Пальто  шерстяное'],
])('clean name %s → %s', (before, after) => {
  expect(cleanProductName(before)).toBe(after);
  expect(cleanProductName(after)).toBe(after);
});

test('existing published, draft and archived products change only in name; later writes stay clean', () => {
  const dir = mkdtempSync(join(tmpdir(), 'product-name-test-'));
  let store: Store | undefined;
  try {
    store = new Store(dir);
    const input = {
      name: 'Куртка',
      brand: 'Brand',
      category: 'Куртки',
      price: 2500,
      hasSizes: true,
      stock: { M: 2 },
      images: ['/images/item.webp'],
      published: false,
      isDemo: false,
    };
    const fixtures = [
      { ...store.write({ ...input, published: true }), name: 'Куртка Б/У' },
      { ...store.write(input), name: 'БУ Пальто' },
      { ...store.setArchive(store.write(input), true), name: 'Топ (б/у)' },
      { ...store.write(input), name: 'Бутсы' },
    ];
    for (const p of fixtures)
      store.db
        .prepare('UPDATE products SET data=? WHERE id=?')
        .run(JSON.stringify(p), p.id);
    store.db
      .prepare(
        "DELETE FROM settings WHERE key LIKE 'cleanup_product_name_markers_v%'",
      )
      .run();
    store.db.close();

    for (let i = 0; i < 2; i++) {
      store = new Store(dir);
      for (const [index, product] of fixtures.entries())
        expect(store.get(product.id)).toEqual({
          ...product,
          name: ['Куртка', 'Пальто', 'Топ', 'Бутсы'][index],
        });
      expect(store.db.prepare('PRAGMA user_version').get()).toEqual({
        user_version: 3,
      });
      const p = fixtures[0];
      expect(
        store.write(
          { ...input, published: true, name: 'Куртка Б/У' },
          p.id,
          store.get(p.id)?.version,
        ).name,
      ).toBe('Куртка');
      if (i === 0)
        // Put back the original metadata so reopening can assert exact equality.
        store.db
          .prepare('UPDATE products SET data=? WHERE id=?')
          .run(JSON.stringify({ ...p, name: 'Куртка' }), p.id);
      store.db.close();
      store = undefined;
    }
  } finally {
    store?.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
