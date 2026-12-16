import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
});

test('выдача 0, 1, 387 и 501: состояние, поиск и задержка карточек', async ({
  page,
}) => {
  let total = 0;
  let offline = false;
  await page.route('**/api/catalog?*', async (route) => {
    if (offline)
      return route.fulfill({ status: 503, json: { error: 'Test offline' } });
    const response = await route.fetch();
    const data = await response.json();
    const sample = data.products.find((p: { hasSizes: boolean }) => p.hasSizes);
    data.products = Array.from({ length: total }, (_, i) => ({
      ...sample,
      id: 'scale-' + i,
      name: 'Проверочный свитшот',
      sku: 'US-' + (100000 + i),
      category: 'Свитшоты',
      stock: { L: i === 1 ? 1 : 0, M: 1 },
      sizes: ['L', 'M'],
    }));
    return route.fulfill({ response, json: data });
  });
  const cards = page.locator('.product-card:not(.skeleton)');
  for (const n of [0, 1, 387, 501]) {
    total = n;
    await page.goto('/');
    await expect(cards).toHaveCount(n);
    if (!n) {
      await expect(
        page.getByRole('heading', { name: 'Не нашли нужный товар?' }),
      ).toBeVisible();
      continue;
    }
    const lastDelay = await cards
      .last()
      .evaluate((el) => parseFloat(getComputedStyle(el).animationDelay));
    expect(lastDelay).toBeLessThanOrEqual(0.2);
    await page.getByLabel('Поиск товаров').fill('  СВИТШОТЫ   US-100000  ');
    await expect(cards).toHaveCount(1);
  }
  offline = true;
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText(
    'Не удалось загрузить каталог',
  );
  await expect(
    page.getByRole('heading', { name: 'Не нашли нужный товар?' }),
  ).toHaveCount(0);
});

test('адрес: обе карты, отказ буфера, Escape и восстановление фокуса', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('Test denied');
        },
      },
    }),
  );
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'АДРЕС', exact: true });
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'US?' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Воронеж');
  await expect(sheet).toContainText('Проспект Революции, 38');
  await expect(sheet).not.toContainText('ЦУМ');
  await sheet.getByRole('button', { name: 'Построить маршрут' }).click();
  await expect(
    sheet.getByRole('link', { name: 'Яндекс Карты' }),
  ).toHaveAttribute('href', /39189995108/);
  await expect(sheet.getByRole('link', { name: '2ГИС' })).toHaveAttribute(
    'href',
    /^https:\/\/2gis\.ru\/voronezh\//,
  );
  await sheet.getByRole('button', { name: 'Скопировать адрес' }).click();
  await expect(
    sheet.getByRole('textbox', { name: 'Адрес для копирования' }),
  ).toHaveValue('Воронеж, Проспект Революции, 38');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('«Мой размер» виден до настройки; текстовые табы и корзина удобны на 320 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/');
  const mySize = page.getByRole('button', { name: 'Мой размер', exact: true });
  await expect(mySize).toBeVisible();
  await mySize.click();
  const filters = page.getByRole('dialog', { name: 'Фильтры' });
  await filters.getByRole('textbox', { name: 'Обувь', exact: true }).fill('42');
  await filters.getByRole('button', { name: /^Показать/ }).click();
  await expect(mySize).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', {
      name: 'Открыть Кроссовки Court Low',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Открыть Плетёный браслет', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', {
      name: 'Открыть Плащ с воротником',
      exact: true,
    }),
  ).toHaveCount(0);
  await page.reload();
  await mySize.click();
  await expect(mySize).toHaveAttribute('aria-pressed', 'true');
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  await expect(
    nav.getByRole('button', { name: 'Каталог', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('svg')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  const cart = nav.getByRole('button', {
    name: 'Корзина, товаров: 1',
    exact: true,
  });
  await cart.click();
  await expect(cart).toHaveAttribute('aria-current', 'page');
  const quantity = page.getByRole('button', { name: /Увеличить количество/ });
  await expect(quantity).toBeEnabled();
  for (const control of [
    cart,
    quantity,
    page.getByRole('button', { name: /^Удалить / }),
  ]) {
    const rect = await control.boundingBox();
    // Chromium can round a 44px transformed target to 43.9999847px.
    expect(rect!.width).toBeGreaterThanOrEqual(44 - 0.001);
    expect(rect!.height).toBeGreaterThanOrEqual(44 - 0.001);
  }
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test('ряд размеров 40–44 у Court Low не распадается на 320 и 393 px', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const shoe = page
    .locator('.product-card')
    .filter({
      has: page.getByRole('heading', {
        name: 'Кроссовки Court Low',
        exact: true,
      }),
    });
  const sizes = shoe.locator('.sizes');
  await expect(sizes).toHaveText('40 · 41 · 42 · 43 · 44');
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 852 });
    const rows = await sizes.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].filter((r) => r.width > 0).length;
    });
    expect(rows).toBe(1);
    expect(await sizes.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await expect(shoe.getByRole('heading')).toBeVisible();
  }
});
