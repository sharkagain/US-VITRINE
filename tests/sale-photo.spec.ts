import { expect, test } from '@playwright/test';

test('featured SALE uses the selected photo and keeps its normal catalog card', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  await page.route('**/api/catalog?*', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('mode') !== 'commercial') return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    return route.fulfill({
      response,
      json: {
        ...data,
        settings: {
          ...data.settings,
          store: {
            ...data.settings?.store,
            saleProductId: 'sale-photo',
            saleImage: '/images/shoe-2.jpg',
          },
        },
        products: [
          {
            id: 'sale-photo',
            sku: 'US-000350',
            brand: 'VETEMENTS',
            name: 'Проверочный VETEMENTS',
            category: 'Свитшоты',
            price: 19990,
            oldPrice: 24990,
            published: true,
            isDemo: false,
            availability: 'available',
            hasSizes: true,
            sizes: ['L'],
            stock: { L: 1 },
            images: ['/images/shoe-1.jpg', '/images/shoe-2.jpg'],
          },
        ],
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Магазин', exact: true }).click();
  await page.getByRole('button', { name: 'Ассортимент', exact: true }).click();
  await page.getByRole('button', { name: 'Каталог', exact: true }).click();
  const hero = page.getByTestId('sale-hero');
  await expect(hero).toBeVisible();
  await expect(hero.locator('img')).toHaveAttribute('src', /shoe-2\.jpg/);
  const card = page
    .locator('.product-card')
    .filter({ hasText: 'Проверочный VETEMENTS' });
  await expect(card).toHaveCount(1);
  await expect(card.locator('img').first()).toHaveAttribute(
    'src',
    /shoe-1\.jpg/,
  );
});
