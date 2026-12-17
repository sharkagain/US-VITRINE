import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('add sizes directly to unconfirmed clothing with zero stock', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const headers = { 'X-CSRF-Token': (await auth.json()).csrfToken };
  const created = await page.request.post('/api/admin/products', {
    headers,
    data: {
      name: 'Проверка одежды без размеров',
      category: 'Худи',
      brand: 'Фикстура',
      images: [],
      stock: { 'Без размера': 0 },
      stockConfirmed: false,
      hasSizes: false,
      price: 2500,
      published: false,
      isDemo: false,
    },
  });
  expect(created.status()).toBe(201);
  const { id, sku } = await created.json();
  await page.goto('/#admin');
  await page.getByLabel('Поиск в админ-панели').fill(sku);
  const card = page.locator('#admin-item-' + id);
  await card.getByRole('button', { name: 'Размеры и остатки' }).click();
  await expect(card.getByText('Всего', { exact: true })).toHaveCount(0);
  await expect(card.getByLabel('Новый размер 1')).toBeEmpty();
  await expect(card.getByLabel('Остаток размера 1')).toBeEmpty();
  await card.getByLabel('Новый размер 1').fill('M');
  await card.getByLabel('Остаток размера 1').fill('1');
  await card.getByRole('button', { name: 'Добавить размер' }).click();
  await card.getByLabel('Новый размер 2').fill('L');
  await card.getByLabel('Остаток размера 2').fill('2');
  await card
    .getByRole('button', { name: 'Сохранить размеры и остатки' })
    .click();
  await expect(card.getByLabel(`Остаток ${sku} M`)).toHaveValue('1');
  await expect(card.getByLabel(`Остаток ${sku} L`)).toHaveValue('2');
  const all = await (await page.request.get('/api/admin/products')).json();
  expect(
    all.products.find((item: { id: string }) => item.id === id),
  ).toMatchObject({
    hasSizes: true,
    published: false,
    stock: { M: 1, L: 2 },
  });
});
