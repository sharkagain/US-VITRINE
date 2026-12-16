import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('покупатель: категория в фильтрах меняет счётчик и синхронизируется с чипом', async ({
  page,
}) => {
  await page.goto('/');
  const filters = page.getByRole('dialog', { name: 'Фильтры' });
  const category = filters.getByRole('combobox', {
    name: 'Категория',
    exact: true,
  });
  await page.getByRole('button', { name: 'Одежда', exact: true }).click();
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await expect(category).toHaveValue('Одежда');
  await expect(
    filters.getByRole('button', { name: /^Показать/ }),
  ).toBeInViewport({ ratio: 1 });

  await category.selectOption('Обувь');
  await expect(
    filters.getByRole('button', { name: 'Показать (3)', exact: true }),
  ).toBeVisible();
  await filters.getByRole('button', { name: 'Закрыть фильтры' }).click();
  await expect(
    page.getByRole('button', { name: 'Одежда', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await expect(category).toHaveValue('Одежда');
  await category.selectOption('Обувь');
  await filters
    .getByRole('button', { name: 'Показать (3)', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Обувь', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.product-card')).toHaveCount(3);
  await expect(page.locator('.product-card').first()).toContainText(
    'Court Low',
  );
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await filters.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(category).toHaveValue('Всё');
  await filters
    .getByRole('button', { name: 'Показать (8)', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Всё', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('админка: категории реальных карточек, два статуса и фильтр наличия фото', async ({
  page,
}, testInfo) => {
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const item = {
    id: 'a',
    sku: 'US-1',
    brand: 'US?',
    name: 'Свитшот с фото',
    price: 1000,
    category: 'Свитшоты',
    images: ['/images/coat.jpg'],
    hasSizes: true,
    sizes: ['L'],
    stock: { L: 1 },
    published: true,
    isDemo: false,
    availability: 'available',
    version: 1,
  };
  await page.route('**/api/admin/products', (r) =>
    r.fulfill({
      json: {
        products: [
          item,
          {
            ...item,
            id: 'b',
            sku: 'US-2',
            name: 'Куртка без фото',
            category: 'Куртки',
            images: [],
            published: false,
          },
          {
            ...item,
            id: 'c',
            sku: 'US-3',
            name: 'Брюки архив',
            category: 'Брюки',
            archivedAt: '2026-12-01',
            published: false,
          },
          {
            ...item,
            id: 'd',
            sku: 'US-4',
            name: 'Ботинки с фото',
            category: 'Ботинки',
            published: false,
          },
        ],
        categories: ['Лишний тег из справочника'],
        brands: ['US?'],
        manager: 'test_manager',
      },
    }),
  );
  await page.goto('/#admin');
  const cards = page.locator('.product-admin-card');
  await expect(cards).toHaveCount(3);
  const category = page.getByRole('combobox', {
    name: 'Категория в админ-панели',
  });
  await expect(category.getByRole('option', { name: 'Свитшоты' })).toHaveCount(
    1,
  );
  await category.selectOption('Одежда');
  await expect(cards).toHaveCount(2);
  const group = page.getByRole('group', { name: 'Фотографии и публикация' });
  const [withPhotos, withoutPhotos, published, unpublished] = [
    'С фото',
    'Без фото',
    'Опубликованные',
    'Неопубликованные',
  ].map((name) => group.getByRole('button', { name, exact: true }));
  await expect(group.getByRole('button')).toHaveCount(4);
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 820 });
    const [a, b, c, d] = await Promise.all(
      [withPhotos, withoutPhotos, published, unpublished].map((el) =>
        el.boundingBox(),
      ),
    );
    expect(a!.x).toBeLessThan(b!.x);
    expect(a!.x).toBeCloseTo(c!.x);
    expect(b!.x).toBeCloseTo(d!.x);
    expect(a!.y).toBeCloseTo(b!.y);
    expect(c!.y).toBeCloseTo(d!.y);
    expect(c!.y).toBeGreaterThan(a!.y);
    for (const rect of [a, b, c, d])
      expect(rect!.height).toBeGreaterThanOrEqual(44 - 0.001);
    if (process.env.VITRINA_CAPTURE_RELEASE === '1')
      await group.screenshot({
        path: testInfo.outputPath(`admin-filters-${width}.png`),
        animations: 'disabled',
      });
  }
  await unpublished.click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Куртка без фото');
  await withPhotos.click();
  await expect(cards).toHaveCount(0);
  await expect(unpublished).toHaveAttribute('aria-pressed', 'true');
  await expect(withPhotos).toHaveAttribute('aria-pressed', 'true');
  await withoutPhotos.click();
  await expect(cards).toHaveCount(1);
  await expect(withPhotos).toHaveAttribute('aria-pressed', 'false');
  await withoutPhotos.click();
  await expect(withoutPhotos).toHaveAttribute('aria-pressed', 'false');
  await expect(unpublished).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveCount(1);
  await unpublished.click();
  await expect(unpublished).toHaveAttribute('aria-pressed', 'false');
  await expect(cards).toHaveCount(2);
  await published.click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Свитшот с фото');
  await page.getByRole('button', { name: 'Открыть архив' }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Брюки архив');
  await page.getByRole('button', { name: 'Назад к товарам' }).click();
  await expect(cards).toHaveCount(3);
});
