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
  await expect(
    page.getByLabel('Артикул производителя для 360°', { exact: true }),
  ).toBeHidden();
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

test('в существующей карточке СБИС поиск добавляет точное фото, не затрагивая оригинал и публикацию', async ({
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
  const existing = {
    id: 'saby-photo',
    sku: 'US-000392',
    name: 'Stone Island Ghost Raso Gommato',
    color: 'Black',
    brand: 'Stone Island',
    category: 'Одежда',
    price: 12000,
    images: ['/images/coat.jpg'],
    hasSizes: true,
    stock: { L: 1 },
    sizes: ['L'],
    published: true,
    isDemo: false,
    version: 4,
  };
  let saved = 0;
  await page.route('**/api/admin/products**', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          products: [existing],
          brands: ['Stone Island'],
          categories: ['Одежда'],
          manager: 'test_manager',
          sources: {
            [existing.id]: {
              source: 'saby',
              localStock: true,
              hidden: 0,
              archived: 0,
            },
          },
        },
      });
    saved++;
    expect(route.request().postDataJSON()).toMatchObject({
      version: 4,
      images: ['/images/coat.jpg', '/uploads/111.webp'],
      published: true,
      stock: { L: 1 },
    });
    return route.fulfill({ json: existing });
  });
  const image = await readFile('public/images/jacket.jpg');
  await page.route('https://supplier.example.com/front.jpg', (route) =>
    route.fulfill({
      contentType: 'image/jpeg',
      body: image,
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  await page.route('**/api/admin/image-search', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      name: existing.name,
      color: existing.color,
      automatic: true,
    });
    return route.fulfill({
      json: {
        automatic: {
          state: 'ready',
          candidates: [
            {
              role: 'front',
              importUrl: 'https://supplier.example.com/front.jpg',
            },
          ],
          partial: true,
        },
      },
    });
  });
  await page.route('**/api/admin/images', (route) =>
    route.fulfill({ status: 201, json: { url: '/uploads/111.webp' } }),
  );
  await page.route('**/api/admin/images/process', (route) =>
    route.fulfill({
      status: 201,
      json: { url: '/uploads/111-a3.webp', warnings: ['mask_uncertain'] },
    }),
  );
  await page.route('**/uploads/111.webp', (route) =>
    route.fulfill({ contentType: 'image/jpeg', body: image }),
  );
  await page.goto('/#admin');
  await page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click();
  page.once('dialog', (dialog) => dialog.accept());
  await page
    .getByRole('button', { name: 'Найти и обработать', exact: true })
    .click();
  await expect(page.locator('.admin-photo-tile img')).toHaveCount(2);
  await expect(page.locator('.admin-photo-tile img').first()).toHaveAttribute(
    'src',
    '/images/coat.jpg',
  );
  expect(saved).toBe(0);
  await page
    .getByRole('button', { name: 'Сохранить товар', exact: true })
    .click();
  await expect.poll(() => saved).toBe(1);
});

test('серия 360° от поставщика загружается по точному артикулу и цвету, не применяясь автоматически', async ({
  page,
}) => {
  await openEditor(page);
  await page
    .getByLabel('Название', { exact: true })
    .fill('C.P. Company Goggle 24CMOW001A');
  await page.getByLabel('Цвет', { exact: true }).fill('Чёрный');
  const originals = Array.from(
    { length: 12 },
    (_, i) => 'https://supplier.example.com/frame-' + i + '.jpg',
  );
  const image = await readFile('public/images/jacket.jpg');
  const downloaded: string[] = [];
  let uploads = 0;
  let writes = 0;
  let available = false;
  await page.route('**/api/admin/internet-spin', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      sku: '24CMOW001A',
      color: 'Чёрный',
    });
    return route.fulfill({
      json: available
        ? { state: 'ready', frames: originals }
        : { state: 'not-found' },
    });
  });
  await page.route('https://supplier.example.com/**', (route) => {
    downloaded.push(route.request().url());
    const suffix = Buffer.from([downloaded.length]);
    return route.fulfill({
      contentType: 'image/jpeg',
      body: Buffer.concat([image, suffix]),
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await page.route('**/api/admin/images/spin-frame', (route) => {
    uploads++;
    return route.fulfill({
      status: 201,
      json: {
        url:
          '/uploads/00000000-0000-0000-0000-' +
          String(uploads).padStart(12, '0') +
          '-f360.webp',
      },
    });
  });
  await page.route('**/api/admin/products', (route) => {
    if (route.request().method() === 'GET') return route.continue();
    writes++;
    expect(route.request().postDataJSON()).toMatchObject({
      published: false,
      spin360: { kind: 'frames' },
    });
    expect(route.request().postDataJSON().spin360.frames).toHaveLength(12);
    return route.fulfill({ status: 201, json: { id: 'fixture' } });
  });
  await page.getByText('360°', { exact: true }).click();
  const search = page.getByRole('button', {
    name: 'Найти 360° у поставщика',
    exact: true,
  });
  await search.click();
  await expect(page.getByText(/Точная серия 360° .* не найдена/)).toBeVisible();
  expect(uploads).toBe(0);
  available = true;
  await search.click();
  await expect(page.getByText('360° (12)', { exact: true })).toBeVisible();
  expect(downloaded).toEqual(originals);
  expect(writes).toBe(0);
  await page.getByLabel('Цена, ₽', { exact: true }).fill('12000');
  await page
    .getByRole('button', { name: 'Сохранить товар', exact: true })
    .click();
  await expect.poll(() => writes).toBe(1);
});
