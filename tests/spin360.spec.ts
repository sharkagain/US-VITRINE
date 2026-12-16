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
    item.images.push('/images/shoe-white2.png', '/images/shoe-3.jpg');
    item.spin360 = { kind: 'frames', frames: frameUrls };
    await route.fulfill({ response, json: data });
  });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
    .click();
  return page.getByRole('region', { name: 'Фотографии товара' });
}

test('360: статичная обложка до движения, тонкий ползунок между фото и названием', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const requested: string[] = [];
  await page.route('**/uploads/test-angle-*.webp', (route) => {
    requested.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path d="M25 25h50v50H25z"/></svg>',
    });
  });
  const gallery = await mountSpin(page, frames);
  const slider = page.getByRole('slider', { name: 'Обзор 360°' });
  await expect(slider).toBeVisible();
  expect(requested).toEqual([]);
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await expect(
    page.getByRole('button', { name: /Обзор 360|Обычное фото/ }),
  ).toHaveCount(0);
  await expect(page.getByText('Повернуть', { exact: true })).toHaveCount(0);
  const area = (await gallery.boundingBox())!,
    track = (await slider.boundingBox())!;
  const title = (await page
    .getByRole('heading', {
      name: 'Кроссовки Court Low',
      exact: true,
      level: 2,
    })
    .boundingBox())!;
  expect(area.y + area.height).toBeLessThanOrEqual(track.y + 0.1);
  expect(track.y + track.height).toBeLessThanOrEqual(title.y + 0.1);
  expect(track.width / area.width).toBeCloseTo(0.46, 2);
  expect(track.height).toBeGreaterThanOrEqual(44 - 0.001);
  await expect(slider).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  if (process.env.VITRINA_CAPTURE_RELEASE === '1')
    await page.screenshot({
      path: testInfo.outputPath('spin-slider-393.png'),
      animations: 'disabled',
    });

  await expect(gallery.getByText('1 / 4')).toBeVisible();
  const next = gallery.getByRole('button', {
    name: 'Следующее фото',
    exact: true,
  });
  await next.click();
  await expect(slider).toHaveCount(0);
  await expect(gallery.getByText('2 / 4')).toBeVisible();
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await next.click();
  await expect(gallery.getByText('3 / 4')).toBeVisible();
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white2.png',
  );
  await next.click();
  await expect(gallery.getByText('4 / 4')).toBeVisible();
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-3.jpg',
  );
  expect(requested).toEqual([]);
  await next.click();
  await expect(slider).toBeVisible();

  await slider.press('ArrowRight');
  await expect.poll(() => requested).toEqual([frames[1]]);
  await expect(gallery.locator('img')).toHaveAttribute('src', frames[1]);
  await expect(slider).toHaveAttribute('aria-valuetext', 'Кадр 2 из 12');
  await expect(slider).toHaveCSS('outline-style', 'none');
  expect(await slider.evaluate((el) => el.matches(':focus-visible'))).toBe(
    true,
  );
  await slider.click({ position: { x: track.width - 10, y: 22 } });
  await expect.poll(() => requested.length).toBe(2);
  await expect(gallery.locator('img')).toHaveAttribute('src', frames[11]);
  await gallery
    .getByRole('button', { name: 'Следующее фото', exact: true })
    .click();
  await expect(slider).toHaveCount(0);
  await gallery
    .getByRole('button', { name: 'Предыдущее фото', exact: true })
    .click();
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
});

test('без полного набора кадров на первом экране остаётся только обычная галерея', async ({
  page,
}) => {
  const gallery = await mountSpin(page, frames.slice(0, 4));
  await expect(page.getByRole('slider', { name: 'Обзор 360°' })).toHaveCount(0);
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
});

test('при ошибке кадра 360 возвращается первое статичное фото', async ({
  page,
}) => {
  await page.route('**/uploads/test-angle-*.webp', (route) =>
    route.fulfill({ status: 404 }),
  );
  const gallery = await mountSpin(page, frames);
  const slider = page.getByRole('slider', { name: 'Обзор 360°' });
  await slider.press('ArrowRight');
  await expect(page.getByRole('status')).toContainText('Показали обычное фото');
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await expect(slider).toHaveCount(0);
});

test('подпись поставщика видна на серии модели и при увеличении, обложка экземпляра остаётся первой', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.route('**/api/catalog?*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const item = data.products.find((p: { id: string }) => p.id === 'nk-01');
    item.isDemo = false;
    item.spin360 = { kind: 'frames', frames, modelOnly: true };
    item.images.push('/images/shoe-white2.png');
    item.modelImages = [item.images[1]];
    await route.fulfill({ response, json: data });
  });
  await page.route('**/uploads/test-angle-*.webp', (r) =>
    r.fulfill({ path: 'public/images/shoe-1.jpg' }),
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
    .click();
  const gallery = page.getByRole('region', { name: 'Фотографии товара' });
  const image = gallery.locator('.gallery-image-button img');
  const badge = gallery.locator(':scope > .gallery-spin-caption');
  const slider = page.getByRole('slider', { name: 'Обзор 360°' });
  const next = gallery.getByRole('button', { name: 'Следующее фото' });
  await expect(image).toHaveAttribute('src', '/images/shoe-white1.png');
  await expect(badge).toHaveCount(0);
  await expect(slider).toHaveCount(0);
  await next.click();
  await expect(image).toHaveAttribute('src', frames[0]);
  await expect(badge).toHaveText('Фото модели');
  await slider.press('ArrowRight');
  await expect(image).toHaveAttribute('src', frames[1]);
  await expect(badge).toHaveText('Фото модели');
  await gallery.getByRole('button', { name: 'Увеличить фотографию' }).click();
  await expect(
    gallery.locator('.gallery-zoom .gallery-spin-caption'),
  ).toHaveText('Фото модели');
  await gallery
    .getByRole('button', { name: 'Закрыть увеличенное фото' })
    .click();
  await gallery.getByRole('button', { name: 'Фото 1', exact: true }).click();
  await expect(image).toHaveAttribute('src', '/images/shoe-white1.png');
  await expect(badge).toHaveCount(0);
  await next.click();
  await next.click();
  await expect(slider).toHaveCount(0);
  await expect(image).toHaveAttribute('src', '/images/shoe-white2.png');
  await expect(badge).toHaveText('Фото модели');
});
