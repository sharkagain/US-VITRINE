import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('publish all photographed matches beyond first page with explicit confirmation and exact skips', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  expect(
    (
      await page.request.post('/api/auth/telegram', {
        data: { initData: testInitData() },
      })
    ).ok(),
  ).toBe(true);
  const items = Array.from({ length: 74 }, (_, i) => ({
    id: 'bulk-photo-' + i,
    sku: 'US-' + String(i + 1).padStart(6, '0'),
    name: i === 0 ? 'ФУТБОЛКА NINE' : 'ФУТБОЛКА НОМЕР ' + i,
    brand: 'Марка',
    category: i === 67 ? 'Без категории' : 'Футболки',
    price: 1000,
    hasSizes: i !== 68,
    sizes: ['M'],
    stock: i === 68 ? { 'Без размера': 1 } : { M: 1 },
    stockConfirmed: i !== 66,
    published: i === 69,
    isDemo: false,
    version: i + 1,
    images: i >= 70 ? [] : ['/images/coat.jpg'],
    availability: 'available',
  }));
  let actual:
    | {
        action: string;
        readyOnly: boolean;
        scope: string;
        items: { id: string; version: number }[];
      }
    | undefined;
  const photoCalls: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/admin/images/'))
      photoCalls.push(r.url());
  });
  await page.route('**/api/admin/products**', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          products: items,
          brands: ['Марка'],
          categories: ['Футболки'],
          manager: 'test',
          photoReview: ['/images/coat.jpg'],
        },
      });
    actual = route.request().postDataJSON() as NonNullable<typeof actual>;
    const stale = 'bulk-photo-65';
    for (const row of items)
      if (row.id !== stale && actual.items.some((row2) => row2.id === row.id))
        row.published = true;
    return route.fulfill({
      json: {
        done: actual.items.length - 1,
        skipped: { 'товар изменён': 1 },
        skippedItems: [{ id: stale, reason: 'товар изменён' }],
      },
    });
  });
  await page.goto('/#admin');
  await expect(page.locator('.admin-quick-actions button')).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: /^Опубликовать (из списка|по фильтрам)/ }),
  ).toHaveCount(0);
  const filter = page.getByRole('button', { name: /^С фото/ });
  await filter.click();
  await expect(
    page.getByRole('button', { name: /^Опубликовать (из списка|по фильтрам)/ }),
  ).toHaveCount(0);
  await expect(page.locator('.admin-quick-actions button')).toHaveCount(1);
  const confirm = page.getByRole('group', {
    name: 'Подтверждение массового действия',
  });
  const selectedPublish = page.getByRole('button', {
    name: 'Опубликовать выбранные',
    exact: true,
  });
  await expect(selectedPublish).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Выбрать товары', exact: true })
    .click();
  await expect(page.locator('.product-admin-card')).toHaveCount(60);
  await expect(selectedPublish).toBeDisabled();
  await page.getByRole('button', { name: /^Выбрать всё/ }).click();
  await expect(page.getByText('Выбрано: 69', { exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: 'Опубликовать выбранные', exact: true })
    .click();
  await expect(confirm).toContainText('Готовы: 66 из 69. Пропустим: 3.');
  await confirm.getByRole('button', { name: 'Отмена действия' }).click();
  expect(actual).toBeUndefined();
  await selectedPublish.click();
  expect(actual).toBeUndefined();
  await confirm.getByRole('button', { name: 'Подтвердить публикацию' }).click();
  await expect(page.getByText(/Опубликовано: 65 · Пропущено: 4/)).toBeVisible();
  expect(actual).toEqual({
    action: 'publish',
    readyOnly: true,
    scope: 'selected',
    items: items.slice(0, 66).map(({ id, version }) => ({ id, version })),
  });
  expect(photoCalls).toEqual([]);
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await page.getByText('Какие товары пропущены (4)', { exact: true }).click();
  await expect(page.getByText(/US-000066.*товар изменён/)).toBeVisible();
  await expect(page.getByText(/US-000070.*уже на витрине/)).toHaveCount(0);
  const cards = page.locator('.product-admin-card');
  await expect(cards).toHaveCount(4);
  await expect(filter.locator('span')).toHaveText('4');
  await expect(cards.filter({ hasText: 'US-000070' })).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Выбрать товары', exact: true })
    .click();
  await page.getByRole('button', { name: /^Выбрать всё/ }).click();
  await expect(page.getByText('Выбрано: 4', { exact: true })).toBeVisible();
  expect(actual!.items.some(({ id }) => id === 'bulk-photo-69')).toBe(false);
  await page
    .getByRole('button', { name: 'Опубликованные', exact: true })
    .click();
  await expect(filter).toHaveCount(0);
  await expect(
    page.getByRole('group', { name: 'Фильтры черновиков' }),
  ).toHaveCount(0);
  await expect(page.getByText('Выбрано: 4', { exact: true })).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Выбрать товары', exact: true })
    .click();
  await page.getByRole('button', { name: /^Выбрать всё/ }).click();
  await expect(page.getByText('Выбрано: 66', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Опубликовать выбранные', exact: true }),
  ).toHaveCount(0);
  await page
    .locator('.admin-selection-heading')
    .getByRole('button', { name: 'Отмена', exact: true })
    .click();
  const search = page.getByLabel('Поиск в админ-панели');
  await search.fill('US-000070');
  await expect(cards).toHaveCount(1);
  await cards
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click();
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue(
    'ФУТБОЛКА НОМЕР 69',
  );
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await page.getByRole('button', { name: 'Черновики', exact: true }).click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveCount(0);
  await search.clear();
  await expect(cards).toHaveCount(4);
});
