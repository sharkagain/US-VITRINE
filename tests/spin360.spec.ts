import { expect, test } from '@playwright/test';

const frames = Array.from(
  { length: 12 },
  (_, i) => '/uploads/test-angle-' + i + '.webp',
);
async function mountSpin(
  page: import('@playwright/test').Page,
  frameUrls: string[],
) {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  await page.route('**/api/catalog?*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const item = data.products.find((p: { id: string }) => p.id === 'nk-01');
    item.images.push('/images/shoe-white2.png');
    item.spin360 = { kind: 'frames', frames: frameUrls };
    await route.fulfill({ response, json: data });
  });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
    .click();
  return page.getByRole('region', { name: 'Фотографии товара' });
}

test('360 загружает только запрошенный настоящий кадр и не меняет обычные фото', async ({
  page,
}) => {
  const requested: string[] = [];
  await page.route('**/uploads/test-angle-*.webp', (route) => {
    requested.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path d="M25 25h50v50H25z"/></svg>',
    });
  });
  const gallery = await mountSpin(page, frames);
  const toggle = gallery.getByRole('button', {
    name: 'Обзор 360°',
    exact: true,
  });
  await expect(toggle).toBeVisible();
  expect(requested).toEqual([]);
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await gallery
    .getByRole('button', { name: 'Следующее фото', exact: true })
    .click();
  await expect(toggle).toHaveCount(0);
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white2.png',
  );
  expect(requested).toEqual([]);
  await gallery
    .getByRole('button', { name: 'Предыдущее фото', exact: true })
    .click();
  await toggle.click();
  await expect.poll(() => requested).toEqual([frames[0]]);
  await gallery
    .getByRole('slider', { name: 'Повернуть товар' })
    .press('ArrowRight');
  await expect.poll(() => requested).toEqual([frames[0], frames[1]]);
  await expect(gallery.locator('.gallery-spin-surface img')).toHaveAttribute(
    'src',
    frames[1],
  );
  const surface = (await gallery
    .locator('.gallery-spin-surface')
    .boundingBox())!;
  await page.mouse.move(
    surface.x + surface.width / 2,
    surface.y + surface.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    surface.x + surface.width / 2 + 38,
    surface.y + surface.height / 2,
  );
  await page.mouse.up();
  await expect(gallery.locator('.gallery-spin-surface img')).toHaveAttribute(
    'src',
    frames[3],
  );
  await gallery.getByRole('button', { name: 'Обычное фото' }).click();
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
});

test('360 не предлагается с неполным набором кадров; при сбое остаётся первое фото', async ({
  page,
}) => {
  const gallery = await mountSpin(page, frames.slice(0, 4));
  await expect(gallery.getByRole('button', { name: 'Обзор 360°' })).toHaveCount(
    0,
  );
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
});

test('бракованный 360 возвращает первое статичное фото', async ({ page }) => {
  await page.route('**/uploads/test-angle-*.webp', (route) =>
    route.fulfill({ status: 404 }),
  );
  const gallery = await mountSpin(page, frames);
  await gallery.getByRole('button', { name: 'Обзор 360°' }).click();
  await expect(gallery.getByRole('status')).toContainText(
    'Показали обычное фото',
  );
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await gallery.getByRole('button', { name: 'Обычное фото' }).click();
  await expect(gallery.getByRole('button', { name: 'Обзор 360°' })).toHaveCount(
    0,
  );
});
