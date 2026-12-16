import { expect, test, type Page } from '@playwright/test';
import { testInitData } from './telegram-fixture';
import { readFile } from 'node:fs/promises';

async function openEditor(page: Page) {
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
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
}

test('название и цвет: нет точного совпадения, ручная загрузка доступна', async ({
  page,
}) => {
  await openEditor(page);
  await page.getByLabel('Название', { exact: true }).fill('Ghost Piece');
  await page.getByLabel('Цвет', { exact: true }).fill('Чёрный');
  await page.route('**/api/admin/image-search', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      name: 'Ghost Piece',
      color: 'Чёрный',
      automatic: true,
    });
    return route.fulfill({
      json: {
        automatic: {
          state: 'no-confident-match',
          candidates: [],
          partial: true,
        },
      },
    });
  });
  await page
    .getByRole('button', { name: 'Найти и обработать', exact: true })
    .click();
  await expect(page.getByText('Точного совпадения не найдено.')).toBeVisible();
  await expect(page.locator('.admin-photo-tile')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Из галереи', exact: true }),
  ).toBeEnabled();
  await expect(page.getByLabel('Артикул производителя')).toHaveCount(0);
});

test('готовит точные кадры за один клик, сохраняет оригинал сомнительной маски, не публикует', async ({
  page,
}) => {
  await openEditor(page);
  await page
    .getByLabel('Название', { exact: true })
    .fill('Stone Island Ghost Piece');
  await page.getByLabel('Цвет', { exact: true }).fill('Black');
  const front = 'https://example.test/front.png';
  const back = 'https://example.test/back.png';
  const downloads: string[] = [];
  let written = 0;
  let uploaded = 0;
  const coat = await readFile('public/images/coat.jpg');
  const jacket = await readFile('public/images/jacket.jpg');
  const ordered = ['/uploads/111-a5.webp', '/uploads/222.webp'];
  await page.route('https://example.test/**', (route) => {
    downloads.push(route.request().url());
    return route.fulfill({
      contentType: 'image/jpeg',
      body: route.request().url() === front ? coat : jacket,
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await page.route('**/uploads/*', (route) =>
    route.fulfill({
      contentType: 'image/jpeg',
      body: route.request().url().includes('111') ? coat : jacket,
    }),
  );
  await page.route('**/api/admin/image-search', (route) =>
    route.fulfill({
      json: {
        automatic: {
          state: 'ready',
          candidates: [
            { role: 'back', importUrl: back },
            { role: 'front', importUrl: front },
          ],
          partial: true,
        },
      },
    }),
  );
  await page.route('**/api/admin/images', (route) => {
    uploaded++;
    return route.fulfill({
      status: 201,
      json: { url: uploaded === 1 ? '/uploads/111.webp' : '/uploads/222.webp' },
    });
  });
  await page.route('**/api/admin/images/process', (route) => {
    const { image, background } = route.request().postDataJSON();
    expect(background).toBe('stone');
    return route.fulfill({
      status: 201,
      json: {
        url: image.replace('.webp', '-a3.webp'),
        warnings: image.includes('222') ? ['mask_uncertain'] : [],
      },
    });
  });
  await page.route('**/api/admin/images/center-series', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      images: ['/uploads/111-a3.webp'],
      matchPair: false,
    });
    return route.fulfill({
      json: { results: [{ image: '/uploads/111-a3.webp', url: ordered[0] }] },
    });
  });
  await page.route('**/api/admin/products**', (route) => {
    if (route.request().method() === 'GET') return route.continue();
    written++;
    expect(route.request().postDataJSON()).toMatchObject({
      images: ordered,
      photoAngles: true,
      published: false,
    });
    return route.fulfill({ status: 201, json: { id: 'fixture' } });
  });
  if (process.env.PHOTO_UI_SCREENSHOT)
    await page.screenshot({
      path: process.env.PHOTO_UI_SCREENSHOT + '-input.png',
      animations: 'disabled',
    });
  await page
    .getByRole('button', { name: 'Найти и обработать', exact: true })
    .click();
  await expect(
    page.getByText(/В черновике: 2.*Оригиналов сохранено: 1/),
  ).toBeVisible();
  await expect(page.locator('.admin-photo-tile img')).toHaveCount(2);
  for (const [i, url] of ordered.entries())
    await expect(page.locator('.admin-photo-tile img').nth(i)).toHaveAttribute(
      'src',
      url,
    );
  if (process.env.PHOTO_UI_SCREENSHOT)
    await page.screenshot({
      path: process.env.PHOTO_UI_SCREENSHOT + '-ready.png',
      animations: 'disabled',
    });
  expect(downloads).toEqual([front, back]);
  expect(written).toBe(0);
  await page.getByLabel('Цена, ₽', { exact: true }).fill('12000');
  await page
    .getByRole('button', { name: 'Сохранить товар', exact: true })
    .click();
  await expect.poll(() => written).toBe(1);
});
