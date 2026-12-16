import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { testInitData } from './telegram-fixture';
test('сотрудник сохраняет серию 360°, покупатель листает загруженные кадры', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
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
  await page.getByRole('button', { name: 'Добавить товар' }).click();
  await page
    .getByLabel('Фотографии товара')
    .setInputFiles('public/images/shoe-3.jpg');
  await expect(page.locator('.admin-photo-tile img')).toHaveCount(1);
  const poster = await page
    .locator('.admin-photo-tile img')
    .getAttribute('src');
  await page.getByText(/^360°(?: · реальные кадры)?$/).click();
  const fileOrder: string[] = [];
  await page.route('**/api/admin/images/spin-frame', (route) => {
    const name = /filename="(\d{2}\.jpg)"/.exec(
      route.request().postDataBuffer()?.toString('latin1') ?? '',
    )?.[1];
    if (name) fileOrder.push(name);
    return route.continue();
  });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Загрузить кадры 360°' }).click();
  await (
    await chooser
  ).setFiles(
    await Promise.all(
      Array.from({ length: 12 }, async (_, i) => ({
        name: String(12 - i).padStart(2, '0') + '.jpg',
        mimeType: 'image/jpeg',
        // Separate synthetic frames to exercise ordering and file transport.
        buffer: await sharp('public/images/shoe-' + ((i % 3) + 1) + '.jpg')
          .resize({ width: 450 + i * 10 })
          .jpeg()
          .toBuffer(),
      })),
    ),
  );
  await expect(
    page.getByText(
      'Серия готова. Чтобы добавить её к товару, сохраните карточку.',
    ),
  ).toBeVisible({ timeout: 25_000 });
  expect(fileOrder).toEqual(
    Array.from(
      { length: 12 },
      (_, i) => String(i + 1).padStart(2, '0') + '.jpg',
    ),
  );
  await page
    .getByLabel('Название', { exact: true })
    .fill('Демо: кроссовки 360°');
  await page.locator('.admin').getByLabel('Бренд', { exact: true }).fill('US?');
  await page.getByLabel('Цена, ₽', { exact: true }).fill('24000');
  await page
    .locator('.admin')
    .getByLabel('Категория', { exact: true })
    .fill('Одежда');
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(
    page.getByText('Товар опубликован', { exact: true }),
  ).toBeVisible();
  const item = (
    await (await page.request.get('/api/admin/products')).json()
  ).products.find(
    ({ name }: { name: string }) => name === 'Демо: кроссовки 360°',
  );
  expect(item.images).toEqual([poster]);
  expect(item.spin360.frames).toHaveLength(12);
  const guest = await browser.newContext({
    baseURL,
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  try {
    const buyer = await guest.newPage();
    await buyer.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    await buyer.goto('/?product=' + item.id);
    const gallery = buyer.getByRole('region', { name: 'Фотографии товара' });
    await expect(gallery.locator('img')).toHaveAttribute('src', poster!);
    const capture = async (name: string) => {
      if (process.env.VITRINA_CAPTURE_360 !== '1') return;
      await gallery
        .locator('img')
        .evaluate((node) => (node as HTMLImageElement).decode());
      await buyer.screenshot({
        path: testInfo.outputPath(name),
        animations: 'disabled',
      });
    };
    await capture('spin360-ordinary-393.png');
    const slider = buyer.getByRole('slider', { name: 'Обзор 360°' });
    await expect(slider).toBeVisible();
    await slider.press('ArrowRight');
    await expect(gallery.locator('img')).toHaveAttribute(
      'src',
      item.spin360.frames[1],
    );
    await capture('spin360-open-393.png');
  } finally {
    await guest.close();
  }
});
