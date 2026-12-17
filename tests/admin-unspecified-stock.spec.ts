import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';
for (const width of [320, 393]) {
  test(
    'Не указан остаток: фильтр по отсутствию размеров · ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
        r.abort(),
      );
      await page.addInitScript(
        (initData) =>
          Object.assign(window, {
            Telegram: { WebApp: { initData, ready() {}, expand() {} } },
          }),
        testInitData(),
      );
      const products = [
        {
          id: 'one',
          name: 'БЕЗ РАЗМЕРА В НАЛИЧИИ',
          hasSizes: false,
          stock: { 'Без размера': 3 },
          sizes: [],
          images: [],
          published: true,
        },
        {
          id: 'two',
          name: 'БЕЗ РАЗМЕРА НОЛЬ',
          hasSizes: false,
          stock: { 'Без размера': 0 },
          sizes: [],
          images: [],
          published: false,
        },
        {
          id: 'three',
          name: 'С РАЗМЕРОМ НОЛЬ',
          hasSizes: true,
          stock: { M: 0 },
          sizes: ['M'],
          images: [],
          published: false,
        },
      ].map((p, i) => ({
        ...p,
        sku: 'US-90000' + i,
        brand: 'STONE ISLAND',
        category: 'Свитшоты',
        version: 1,
        isDemo: false,
        stockConfirmed: true,
        price: 2000,
        availability: i ? 'sold_out' : 'available',
      }));
      await page.route('**/api/admin/products', (r) =>
        r.fulfill({
          json: { products, brands: [], categories: [], manager: '' },
        }),
      );
      await page.goto('/#admin');
      const cards = page.locator('.product-admin-card');
      const group = page.locator('.admin-catalog-filter-grid');
      const filter = group.getByRole('button', {
        name: 'Не указан остаток',
        exact: true,
      });
      await expect(cards).toHaveCount(2);
      await expect(filter.locator('span')).toHaveText('1');
      const bounds = await group.locator('button').evaluateAll((nodes) =>
        nodes.map((el) => {
          const b = el.getBoundingClientRect();
          return {
            x: b.x,
            y: b.y,
            right: b.right,
            bottom: b.bottom,
            height: b.height,
          };
        }),
      );
      for (const [i, b] of bounds.entries()) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(width);
        expect(b.height).toBeGreaterThanOrEqual(44);
        for (const other of bounds.slice(0, i))
          expect(
            b.x >= other.right ||
              b.right <= other.x ||
              b.y >= other.bottom ||
              b.bottom <= other.y,
          ).toBeTruthy();
      }
      await filter.click();
      await expect(filter).toHaveAttribute('aria-pressed', 'true');
      await expect(cards).toHaveCount(1);
      await expect(cards.filter({ hasText: 'С РАЗМЕРОМ НОЛЬ' })).toHaveCount(0);
      const views = page.getByRole('group', { name: 'Статус публикации' });
      await views
        .getByRole('button', { name: 'Опубликованные', exact: true })
        .click();
      await expect(cards).toHaveCount(1);
      await expect(cards).toContainText('БЕЗ РАЗМЕРА В НАЛИЧИИ');
      await expect(group).toHaveCount(0);
      await views
        .getByRole('button', { name: 'Неопубликованные', exact: true })
        .click();
      await expect(filter).toHaveAttribute('aria-pressed', 'true');
      await expect(filter.locator('span')).toHaveText('1');
      await expect(cards).toHaveCount(1);
      await expect(cards).toContainText('БЕЗ РАЗМЕРА НОЛЬ');
    },
  );
}
