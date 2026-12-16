import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

async function openEditor(page: import('@playwright/test').Page) {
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

test('поиск по данным редактора, источники и ручной запасной путь', async ({
  page,
}) => {
  await openEditor(page);
  await page.getByLabel('Название', { exact: true }).fill('Ghost Piece');
  await page
    .locator('form')
    .getByLabel('Бренд', { exact: true })
    .fill('Stone Island');
  const search = page.locator('.admin-photo-search');
  await expect(search.getByLabel('Модель')).toHaveCount(0);
  await search.getByText('Найти фото', { exact: true }).click();
  await expect(search.getByLabel('Бренд')).toHaveValue('Stone Island');
  await expect(search.getByLabel('Модель')).toHaveValue('Ghost Piece');
  await search.getByLabel('Артикул производителя').fill('801540610');
  await search.getByLabel('Цвет').fill('Black');
  let requests = 0;
  await page.route('**/api/admin/image-search', (route) => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({
      brand: 'Stone Island',
      name: 'Ghost Piece',
      sku: '801540610',
      color: 'Black',
    });
    return route.fulfill({ status: 503, json: { error: 'No provider' } });
  });
  await search.getByLabel('Цвет').press('Enter');
  await expect(search.getByRole('status')).toContainText(
    'Встроенный поиск недоступен',
  );
  expect(requests).toBe(1);
  const links = search.getByRole('link');
  await expect(links).toHaveCount(3);
  const url = new URL(
    (await search
      .getByRole('link', { name: 'Google Картинки: Патч снаружи' })
      .getAttribute('href'))!,
  );
  expect(url.hostname).toBe('www.google.com');
  expect(url.searchParams.get('q')).toBe(
    'Stone Island Ghost Piece 801540610 Black outer sleeve badge close up',
  );
  await expect(
    page.getByRole('button', { name: 'Из галереи', exact: true }),
  ).toBeEnabled();
});

test('выбранные фото добавляются только после подтверждения прав, без публикации', async ({
  page,
}) => {
  await openEditor(page);
  await page.getByLabel('Название', { exact: true }).fill('Goggle Jacket');
  await page
    .locator('form')
    .getByLabel('Бренд', { exact: true })
    .fill('C.P. Company');
  const thumb = 'https://imgs.search.brave.com/mock';
  const file = 'https://media.example.test/coat.png';
  const frontFile = 'https://media.example.test/front.png';
  const source = 'https://supplier.example.test/model';
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5cAAAAASUVORK5CYII=',
    'base64',
  );
  const downloads: string[] = [];
  let uploads = 0;
  let productWrites = 0;
  const submittedMasks: string[] = [];
  await page.route(thumb, (route) =>
    route.fulfill({ contentType: 'image/png', body: image }),
  );
  await page.route('https://media.example.test/**', (route) => {
    downloads.push(route.request().url());
    expect(route.request().headers().cookie).toBeUndefined();
    expect(route.request().headers().referer).toBeUndefined();
    return route.fulfill({
      contentType: 'image/png',
      body: image,
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await page.route('**/api/admin/images', (route) => {
    expect(route.request().postDataBuffer()?.includes(image)).toBe(true);
    uploads++;
    return route.fulfill({
      status: 201,
      json: { url: `/uploads/${uploads}.webp` },
    });
  });
  await page.route('**/api/admin/images/source?*', (route) =>
    route.fulfill({ json: { hasMask: false } }),
  );
  await page.route('**/api/admin/images/process', (route) => {
    const { image } = route.request().postDataJSON();
    submittedMasks.push(image);
    return route.fulfill({
      status: 201,
      json: { url: image.replace('.webp', '-a3.webp') },
    });
  });
  await page.route('**/api/admin/images/center-series', (route) => {
    const { images, matchPair } = route.request().postDataJSON();
    expect(matchPair).toBe(false); // front + lens are not front + back.
    return route.fulfill({
      status: 201,
      json: {
        results: images.map((image: string) => ({
          image,
          url: image.replace('-a3', '-a5'),
        })),
      },
    });
  });
  await page.route('**/api/admin/products**', (route) => {
    if (route.request().method() !== 'GET') productWrites++;
    return route.continue();
  });
  await page.route('**/api/admin/image-search', (route) =>
    route.fulfill({
      json: {
        groups: [
          {
            role: 'front',
            label: 'Спереди',
            results: [
              {
                title: 'Спереди',
                previewUrl: thumb,
                sourceUrl: source,
                importUrl: frontFile,
              },
            ],
          },
          {
            role: 'detail',
            label: 'Линза',
            results: [
              {
                title: 'Крупно',
                previewUrl: thumb,
                sourceUrl: source,
                importUrl: file,
              },
              {
                title: 'Не показывать',
                previewUrl: 'https://external.example/spy.png',
                sourceUrl: source,
              },
            ],
          },
        ],
        partial: true,
      },
    }),
  );
  const search = page.locator('.admin-photo-search');
  await search.getByText('Найти фото', { exact: true }).click();
  await search.getByRole('button', { name: 'Найти изображения' }).click();
  const slot = search.getByRole('region', { name: 'Линза' });
  await expect(
    slot.getByRole('link', { name: 'Открыть источник: Крупно' }),
  ).toHaveAttribute('href', source);
  await expect(search.getByText('Не показывать')).toHaveCount(0);
  await slot.getByRole('button', { name: 'Выбрать', exact: true }).click();
  await search
    .getByRole('region', { name: 'Спереди' })
    .getByRole('button', { name: 'Выбрать', exact: true })
    .click();
  const attach = search.getByRole('button', { name: 'Добавить и обработать' });
  await expect(attach).toBeDisabled();
  expect(downloads).toEqual([]);
  await search.getByRole('checkbox', { name: /есть право/ }).check();
  await attach.click();
  await expect(page.locator('.photo-list .admin-photo-tile')).toHaveCount(2);
  const processing = page.getByRole('dialog', {
    name: 'Обработать фотографии',
  });
  await expect(processing).toBeVisible();
  await expect(processing.getByText('Проверено 2 из 2')).toBeVisible();
  expect(submittedMasks).toEqual(['/uploads/1.webp', '/uploads/2.webp']);
  expect(downloads).toEqual([frontFile, file]);
  expect(uploads).toBe(2);
  expect(productWrites).toBe(0);
});
