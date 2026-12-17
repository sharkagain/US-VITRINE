import { expect, test, type Page } from '@playwright/test';
import { testInitData } from './telegram-fixture';

async function withinViewport(page: Page, width: number) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width + 1);
}

for (const width of [320, 393]) {
  test(`owner admin ${width}px: SALE, analytics, photo controls fit`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 852 });
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    await page.addInitScript((initData) => {
      Object.assign(window, {
        Telegram: { WebApp: { initData, ready() {}, expand() {} } },
      });
    }, testInitData());
    await page.goto('/#profile');
    await page.getByRole('button', { name: 'Управление магазином' }).click();
    const admin = page.locator('.admin');
    const tabs = admin.getByRole('navigation', { name: 'Разделы управления' });
    await page.route('**/api/admin/store/sale', (route) =>
      route.fulfill({
        json: {
          productId: 'ink-test',
          version: 1,
          products: [
            {
              id: 'ink-test',
              sku: 'RUS-406',
              name: 'Stone Island Shadow Project Overshirt Black Garment Dyed Cotton',
              price: 18000,
              oldPrice: 24000,
              version: 1,
              priceLocked: false,
            },
          ],
        },
      }),
    );
    await tabs.getByRole('button', { name: 'Настройки', exact: true }).click();
    await admin.getByText('Товар в блоке SALE', { exact: true }).click();
    const sale = admin.locator('.admin-store-sale');
    await expect(sale.getByText('Скидка 25%', { exact: true })).toBeVisible();
    await expect(
      sale.getByRole('button', { name: 'Сохранить SALE' }),
    ).toBeEnabled();
    await expect(
      sale.getByRole('button', { name: 'Скрыть блок SALE' }),
    ).toBeVisible();
    await withinViewport(page, width);
    await sale.screenshot({ path: info.outputPath('admin-sale.png') });

    await tabs.getByRole('button', { name: 'Аналитика', exact: true }).click();
    const analytics = admin.getByRole('region', { name: 'Аналитика магазина' });
    await expect(
      analytics.getByRole('table', { name: 'Сводка' }),
    ).toBeVisible();
    await analytics.getByLabel('Период').selectOption('7');
    await analytics.getByText('Товары и источники', { exact: true }).click();
    await expect(
      analytics.getByRole('table', { name: 'Источники' }),
    ).toBeVisible();
    await withinViewport(page, width);
    await analytics.screenshot({
      path: info.outputPath('admin-analytics.png'),
    });

    await tabs.getByRole('button', { name: 'Товары', exact: true }).click();
    await admin
      .getByRole('button', { name: 'Добавить товар', exact: true })
      .click();
    await page.route('**/api/admin/images', (route) =>
      route.fulfill({
        json: { url: '/uploads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp' },
      }),
    );
    await page.route(
      '**/uploads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp',
      (route) =>
        route.fulfill({
          path: 'public/images/coat.jpg',
          contentType: 'image/jpeg',
        }),
    );
    await admin.getByLabel('Фотографии товара', { exact: true }).setInputFiles({
      name: 'coat.png',
      mimeType: 'image/png',
      buffer: Buffer.from('fixture'),
    });
    const frame = admin.locator('.admin-photo-frame');
    const remove = frame.getByRole('button', { name: 'Удалить фото 1' });
    await expect(remove).toHaveCSS('width', '44px');
    await expect(remove).toHaveCSS('height', '44px');
    await withinViewport(page, width);
    await frame.screenshot({ path: info.outputPath('admin-photo.png') });
    await frame.getByRole('button', { name: 'Увеличить фото 1' }).click();
    const preview = admin.getByRole('dialog', { name: 'Фото 1' });
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: 'Закрыть фото' }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await remove.click();
    await expect(frame).toHaveCount(0);
    await expect(
      admin.getByRole('button', { name: 'Обработать', exact: true }),
    ).toBeDisabled();
  });
}
