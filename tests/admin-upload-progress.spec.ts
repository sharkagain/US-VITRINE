import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('photos appear in selection order before the remaining upload finishes', async ({
  page,
}) => {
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
  const urls = [
    '/uploads/1111.webp',
    '/uploads/2222.webp',
    '/uploads/3333.webp',
  ];
  await page.route('**/uploads/**', (r) =>
    r.fulfill({ path: 'public/images/coat.jpg' }),
  );
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let index = 0;
  await page.route('**/api/admin/images', async (r) => {
    const i = index++;
    if (i === 1) await wait;
    if (i === 2)
      return r.fulfill({
        status: 422,
        json: { error: 'Пробный сбой загрузки' },
      });
    await r.fulfill({ json: { url: urls[i] } });
  });
  await page.goto('/#admin');
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
  try {
    await page
      .getByLabel('Фотографии товара')
      .setInputFiles(
        urls.map((_, i) => ({
          name: i + '.png',
          mimeType: 'image/png',
          buffer: Buffer.from('test'),
        })),
      );
    const gallery = page.locator('.photo-list img');
    await expect(gallery).toHaveCount(1);
    await expect(gallery.first()).toHaveAttribute('src', urls[0]);
    await expect(page.getByText('Загружаем фото 2 из 3')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Обработать', exact: true }),
    ).toBeDisabled();
  } finally {
    release();
  }
  const gallery = page.locator('.photo-list img');
  await expect(gallery).toHaveCount(2);
  await expect(gallery.nth(1)).toHaveAttribute('src', urls[1]);
  await expect(page.getByText('Пробный сбой загрузки')).toBeVisible();
  await expect(page.getByText('Загружаем фото', { exact: false })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('button', { name: 'Обработать', exact: true }),
  ).toBeEnabled();
});
