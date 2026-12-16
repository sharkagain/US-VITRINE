import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('обработка остаётся в редакторе, а не в настройках магазина', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  expect(
    (
      await page.request.post('/api/auth/telegram', {
        data: { initData: testInitData() },
      })
    ).ok(),
  ).toBe(true);
  await page.goto('/#admin');
  let oldRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/admin/photo-batch')
      oldRequests++;
  });
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(
    page.getByText('Обработка главного фото', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('switch', { name: 'Новогодний снег' }),
  ).toBeVisible();
  expect(oldRequests).toBe(0);
  await page.getByRole('button', { name: 'Товары', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Обработать', exact: true }),
  ).toBeDisabled();
});
