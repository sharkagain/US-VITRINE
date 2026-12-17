import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('change size in the stock card without navigating to full edit', async ({
  page,
}, testInfo) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.setViewportSize({ width: 320, height: 680 });
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const headers = { 'X-CSRF-Token': (await auth.json()).csrfToken };
  const created = await page.request.post('/api/admin/products', {
    headers,
    data: {
      name: 'Проверка размера',
      category: 'Футболки',
      brand: 'Фикстура',
      images: [],
      stock: { XL: 2 },
      stockConfirmed: true,
      hasSizes: true,
      price: 1500,
      published: false,
      isDemo: false,
    },
  });
  expect(created.status()).toBe(201);
  const { sku, id } = await created.json();
  await page.goto('/#admin');
  await page.getByLabel('Поиск в админ-панели').fill(sku);
  await page
    .getByRole('button', { name: 'Размеры и остатки', exact: true })
    .click();
  const panel = page.getByRole('region', {
    name: 'Размеры и остатки: Проверка размера',
  });
  await expect(panel.locator('select')).toHaveCount(0);
  await panel.getByLabel('Размер ' + sku + ' XL', { exact: true }).fill('M');
  await expect(panel.getByText('XL → M', { exact: true })).toBeVisible();
  await panel
    .getByRole('button', { name: 'Сохранить размеры и остатки', exact: true })
    .click();
  await expect(
    panel.getByLabel('Размер ' + sku + ' M', { exact: true }),
  ).toHaveValue('M');
  await expect(
    panel.getByLabel('Остаток ' + sku + ' M', { exact: true }),
  ).toHaveValue('2');
  await expect(
    panel.getByRole('button', { name: 'Отметить продажу' }),
  ).toHaveCount(0);
  expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
    true,
  );
  await panel.screenshot({
    path: testInfo.outputPath('admin-inline-size.png'),
  });
  const items = (await (await page.request.get('/api/admin/products')).json())
    .products;
  expect(items.find((p: { id: string }) => p.id === id).stock).toEqual({
    M: 2,
  });
});

test('distribute all units into multiple sizes before saving', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.setViewportSize({ width: 320, height: 680 });
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  const headers = { 'X-CSRF-Token': (await auth.json()).csrfToken };
  const created = await page.request.post('/api/admin/products', {
    headers,
    data: {
      name: 'Разбивка остатка',
      category: 'Футболки',
      brand: 'Фикстура',
      images: [],
      stock: { 'Без размера': 3 },
      stockConfirmed: true,
      hasSizes: false,
      price: 1500,
      published: false,
      isDemo: false,
    },
  });
  expect(created.status()).toBe(201);
  const { sku } = await created.json();
  await page.goto('/#admin');
  await page.getByLabel('Поиск в админ-панели').fill(sku);
  await page
    .getByRole('button', { name: 'Размеры и остатки', exact: true })
    .click();
  const panel = page.getByRole('region', {
    name: 'Размеры и остатки: Разбивка остатка',
  });
  await panel
    .getByRole('button', { name: 'Разбить по размерам', exact: true })
    .click();
  await panel.getByLabel('Новый размер 1').fill('M');
  await panel.getByLabel('Остаток размера 1').fill('1');
  await panel
    .getByRole('button', { name: 'Добавить размер', exact: true })
    .click();
  const save = panel.getByRole('button', {
    name: 'Сохранить размеры и остатки',
  });
  await expect(save).toBeDisabled();
  await panel.getByLabel('Новый размер 2').fill('L');
  await panel.getByLabel('Остаток размера 2').fill('2');
  await save.click();
  await expect(
    panel.getByLabel('Остаток ' + sku + ' M', { exact: true }),
  ).toHaveValue('1');
  await expect(
    panel.getByLabel('Остаток ' + sku + ' L', { exact: true }),
  ).toHaveValue('2');
  await expect(
    panel.getByRole('button', { name: 'Разбить по размерам' }),
  ).toHaveCount(0);
  await expect(panel.locator('select')).toHaveCount(0);
});
