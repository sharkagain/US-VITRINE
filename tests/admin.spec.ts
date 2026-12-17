import { test, expect } from '@playwright/test';
import path from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { testInitData } from './telegram-fixture';

test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('локальное наличие из редактора и массовые действия на экране 320px', async ({
  page,
}, testInfo) => {
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const p = {
    id: 'bulk-photo',
    sku: 'US-TESTPHOTO',
    name: 'Товар с фото',
    brand: 'Бренд',
    category: 'Одежда',
    price: 1000,
    images: ['/images/coat.jpg'],
    hasSizes: true,
    sizes: ['L'],
    stock: { L: 0 },
    stockConfirmed: false,
    published: false,
    isDemo: false,
    availability: 'sold_out',
    version: 1,
  };
  const missing = {
    ...p,
    id: 'bulk-missing',
    sku: 'US-TESTMISSING',
    name: 'Товар без фото',
    images: [] as string[],
  };
  let products = [p, missing];
  const requests: {
    action: string;
    items: { id: string; version: number }[];
  }[] = [];
  await page.route('**/api/admin/products**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      return route.fulfill({
        json: {
          products,
          categories: ['Одежда'],
          brands: ['Бренд'],
          manager: 'test_manager',
          localAutoPublish: true,
          sources: Object.fromEntries(
            products.map((x) => [
              x.id,
              {
                source: 'saby',
                localStock: true,
                hidden: 0,
                archived: 0,
                issue: null,
              },
            ]),
          ),
        },
      });
    }
    if (request.method() === 'PUT') {
      const body = request.postDataJSON();
      expect(body).toMatchObject({
        stock: { L: 1 },
        stockConfirmed: true,
        published: false,
        version: 1,
      });
      products = [
        { ...p, ...body, version: 2, availability: 'available' },
        missing,
      ];
      return route.fulfill({ json: products[0] });
    }
    const body = request.postDataJSON();
    requests.push(body);
    if (body.action === 'delete')
      products = products.filter(
        (item) => !body.items.some((x: { id: string }) => x.id === item.id),
      );
    return route.fulfill({ json: { done: body.items.length, skipped: {} } });
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/#admin');
  await expect(page.locator('.product-admin-card')).toHaveCount(2);
  await page.getByRole('button', { name: /^С фото/ }).click();
  await expect(page.locator('.product-admin-card')).toHaveCount(1);
  await page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click();
  await page.getByLabel('Количество', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Товар сохранён', { exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: 'Выбрать товары', exact: true })
    .click();
  await page.getByRole('button', { name: /^Выбрать всё/ }).click();
  await page
    .getByRole('button', { name: 'Опубликовать выбранные', exact: true })
    .click();
  await expect(page.getByText('Опубликовать 1 товар?')).toBeVisible();
  await expect(page.getByText('Готовы: 1 из 1. Пропустим: 0.')).toBeVisible();
  await page
    .getByRole('button', { name: 'Отмена действия', exact: true })
    .click();
  await page.getByRole('button', { name: /^Без фото/ }).click();
  await expect(page.locator('.product-admin-card')).toHaveCount(1);
  await page.getByRole('button', { name: /^Выбрать всё/ }).click();
  await expect(page.getByLabel('Выбрать US-TESTMISSING')).toBeChecked();
  await page
    .getByRole('button', { name: 'Опубликовать выбранные', exact: true })
    .click();
  await expect(page.getByText(/Нет готовых товаров/)).toBeVisible();
  await expect(page.getByText('без фото — 1')).toBeVisible();
  await page
    .getByRole('button', { name: 'Отмена действия', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Удалить все товары', exact: true })
    .click();
  await expect(page.getByText('Удалить 2 товара?')).toBeVisible();
  await page
    .getByRole('button', { name: 'Отмена действия', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Удалить выбранные', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Подтвердить удаление', exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    await page.locator('.admin-bulk-grid button').evaluateAll((buttons) => {
      const boxes = buttons.map((button) => button.getBoundingClientRect());
      return boxes.every((a, i) =>
        boxes.every(
          (b, j) =>
            i === j ||
            a.right <= b.left ||
            b.right <= a.left ||
            a.bottom <= b.top ||
            b.bottom <= a.top,
        ),
      );
    }),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('bulk-mobile-320.png'),
    fullPage: true,
  });
  expect(requests).toHaveLength(0);
  await page
    .getByRole('button', { name: 'Подтвердить удаление', exact: true })
    .click();
  await expect(
    page.getByText('Перенесено в архив: 1', { exact: true }),
  ).toBeVisible();
  expect(requests).toEqual([
    {
      action: 'delete',
      scope: 'selected',
      items: [{ id: missing.id, version: 1 }],
    },
  ]);
  await page.getByRole('button', { name: /^Без фото/ }).click();
  await expect(page.locator('.product-admin-card')).toHaveCount(1);
});

test('гость не может открыть управление или отправить административный запрос', async ({
  page,
}) => {
  await page.goto('/#admin');
  await expect(
    page.getByRole('heading', { name: 'Доступ ограничен' }),
  ).toBeVisible();
  const result = await page.request.post('/api/admin/products', {
    data: { name: 'Подделка' },
  });
  expect(result.status()).toBe(401);
});

test('сотрудник добавляет, редактирует товар, загружает фото и меняет остатки', async ({
  page,
}) => {
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const session = await auth.json();
  const directory = path.resolve('docs/screenshots/v2');
  await mkdir(directory, { recursive: true });
  const capture = async (name: string) => {
    const png = await page.screenshot({
      path: path.join(directory, `${name}.png`),
      fullPage: false,
      animations: 'disabled',
    });
    expect(png.readUInt32BE(16)).toBe(393);
    expect(png.readUInt32BE(20)).toBe(852);
  };
  await page.goto('/#profile');
  await expect(
    page.getByRole('button', { name: 'Управление магазином' }),
  ).toBeVisible();
  await capture('profile');
  await page.getByRole('button', { name: 'Управление магазином' }).click();
  await expect(
    page.getByRole('heading', { name: 'Управление', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.admin-card')).toHaveCount(0);
  const publishedView = page.getByRole('button', {
    name: 'Опубликованные',
    exact: true,
  });
  await publishedView.click();
  await expect(page.locator('.admin-card')).toHaveCount(8);
  await capture('admin');
  await page
    .getByRole('button', { name: 'Неопубликованные', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
  await page
    .getByLabel('Фотографии товара', { exact: true })
    .setInputFiles(['public/images/coat.jpg', 'public/images/shirt.jpg']);
  await expect(page.locator('.photo-list img')).toHaveCount(2);
  await page.getByLabel('Название', { exact: true }).fill('КОМПЛЕКТ ОДЕЖДЫ');
  await page
    .locator('.admin')
    .getByLabel('Бренд', { exact: true })
    .fill('НЕ УКАЗАН');
  await page.getByLabel('Цена, ₽', { exact: true }).fill('9900');
  await page.getByLabel('Старая цена, ₽', { exact: true }).fill('12900');
  await expect(page.getByLabel('Описание', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Состояние', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Артикул', { exact: true })).toHaveCount(0);
  const uploaded = await page
    .locator('.photo-list img')
    .evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src')));
  await expect(
    page.getByRole('button', { name: /Переместить фото/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Обложка', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Размер', exact: true }).fill('M');
  await page.getByLabel('Количество', { exact: true }).fill('3');
  await page
    .locator('.admin')
    .getByLabel('Категория', { exact: true })
    .fill('Одежда');
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture('add-product');
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(
    page.getByText('Товар опубликован', { exact: true }),
  ).toBeVisible();
  const created = (
    await (await page.request.get('/api/admin/products')).json()
  ).products.find((p: any) => p.name === 'КОМПЛЕКТ ОДЕЖДЫ');
  const sku = created.sku;
  expect(sku).toMatch(/^US-\d{6,}$/);
  expect(created.images).toEqual(uploaded);
  await page
    .getByRole('button', { name: 'Опубликованные', exact: true })
    .click();
  await page.getByLabel('Поиск в админ-панели').fill(sku);
  await expect(page.locator('.admin-card')).toHaveCount(1);
  await page.getByText('Цена и скидка', { exact: true }).click();
  await page.getByLabel(`Цена ${sku}`, { exact: true }).fill('10900');
  await page
    .getByRole('button', { name: 'Сохранить цену', exact: true })
    .click();
  await expect(page.getByText('Цена обновлена', { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Разделы управления' })
      .getByRole('button', { name: 'Наличие', exact: true }),
  ).toHaveCount(0);
  await page
    .locator('.admin-card')
    .filter({ hasText: sku })
    .getByLabel('Дополнительные действия: КОМПЛЕКТ ОДЕЖДЫ')
    .click();
  await page
    .getByRole('button', { name: 'Размеры и остатки', exact: true })
    .click();
  await page.getByLabel(`Остаток ${sku} M`, { exact: true }).fill('2');
  await page
    .getByRole('button', { name: 'Сохранить остатки', exact: true })
    .click();
  await expect(
    page.getByText('Остатки обновлены', { exact: true }),
  ).toBeVisible();
  await capture('inventory');
  await page.getByRole('button', { name: 'В каталог', exact: true }).click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Магазин', exact: true })
    .click();
  await page.getByRole('button', { name: 'Ассортимент', exact: true }).click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Каталог', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Открыть КОМПЛЕКТ ОДЕЖДЫ' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Открыть КОМПЛЕКТ ОДЕЖДЫ' }).click();
  const gallery = page.getByRole('region', { name: 'Фотографии товара' });
  const first = await gallery.locator('img').getAttribute('src');
  await page.getByRole('button', { name: 'Следующее фото' }).click();
  await expect(gallery.locator('img')).not.toHaveAttribute('src', first!);
  await page.getByRole('button', { name: 'M', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  const live = (
    await (await page.request.get('/api/admin/products')).json()
  ).products.find((p: any) => p.sku === sku);
  await page.request.put(`/api/admin/products/${live.id}`, {
    headers: { 'X-CSRF-Token': session.csrfToken },
    data: {
      name: live.name,
      brand: live.brand,
      category: live.category,
      price: 11900,
      oldPrice: 12900,
      hasSizes: live.hasSizes,
      images: live.images,
      stock: live.stock,
      published: true,
      isDemo: false,
      version: live.version,
    },
  });
  await page
    .getByRole('button', { name: 'Оформить заказ с менеджером', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('изменилась');
  await page.getByRole('button', { name: 'Принять актуальные цены' }).click();
  const updated = (
    await (await page.request.get('/api/admin/products')).json()
  ).products.find((p: any) => p.id === live.id);
  await page.request.patch(`/api/admin/products/${live.id}/stock`, {
    headers: { 'X-CSRF-Token': session.csrfToken },
    data: { version: updated.version, stock: { M: 0 } },
  });
  await page
    .getByRole('button', { name: 'Оформить заказ с менеджером', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('доступно 0');
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Магазин', exact: true })
    .click();
  await page.getByRole('button', { name: 'Управление магазином' }).click();
  await page
    .getByRole('button', { name: 'Опубликованные', exact: true })
    .click();
  await page.getByLabel('Поиск в админ-панели').fill(sku);
  // Telegram may suppress native confirmation. The in-app prompt must still work.
  await page.evaluate(() => (window.confirm = () => false));
  const menu = page.getByLabel('Дополнительные действия: КОМПЛЕКТ ОДЕЖДЫ');
  const remove = page.getByRole('button', { name: 'Удалить', exact: true });
  await menu.click();
  await remove.click();
  const archive = page.getByRole('alertdialog', {
    name: 'Перенести товар в архив?',
  });
  await expect(archive).toBeVisible();
  await archive.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(archive).toHaveCount(0);
  await expect(page.locator('.admin-card')).toHaveCount(1);
  await menu.click();
  await remove.click();
  await archive.getByRole('button', { name: 'В архив', exact: true }).click();
  await expect(
    page.getByText('Товар перенесён в архив', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.admin-card')).toHaveCount(0);
  // Leave isolated API clean for the Telegram checkout scenario.
});

test('владелец открывает аналитику и меняет период на телефоне', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){},expand(){},onEvent(){},offEvent(){}}};`,
    }),
  );
  await page.goto('/#admin');
  await page.getByRole('button', { name: 'Аналитика', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Аналитика магазина' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('table', { name: 'Сводка' })).toBeVisible();
  for (const title of ['Популярные размеры', 'Популярные бренды'])
    await expect(
      panel
        .getByRole('table', { name: title })
        .getByText('Пока нет данных за этот период.'),
    ).toBeVisible();
  const updated = page.waitForResponse('**/api/admin/analytics?days=7');
  await panel.getByLabel('Период').selectOption('7');
  expect((await updated).status()).toBe(200);
  await expect(panel.getByText('Созданные снимки корзины')).toBeVisible();
  await expect(panel.getByText('Принятые заявки')).toHaveCount(0);
  await expect(panel.getByText('Отметки о продажах')).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 393);
});

test('сводка показывает реальные значения ответа, разбивка по размерам и брендам помещается на 320 px', async ({
  page,
}) => {
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  // Controlled analytics payload for layout. Production still uses its real endpoint.
  await page.route('**/api/admin/analytics?days=*', (route) =>
    route.fulfill({
      json: {
        days: Number(new URL(route.request().url()).searchParams.get('days')),
        totals: {
          catalog_view: 245,
          product_view: 684,
          cart_add: 83,
          favorite_add: 56,
          manager_click: 19,
          under_order_click: 7,
          search_empty: 14,
          cart_snapshot: 21,
          sale: 12,
          lead_accepted: 4,
        },
        sizes: [
          { value: 'L', count: 29 },
          { value: '42', count: 21 },
          { value: 'M', count: 18 },
        ],
        brands: [
          { value: 'Stone Island', count: 24 },
          { value: 'C.P. Company', count: 17 },
          { value: 'Nike', count: 15 },
        ],
        products: [{ value: 'US-000182', count: 55 }],
        sources: [{ source: 'telegram', kind: 'product_view', count: 684 }],
        legacyViews: { product_view: 33 },
      },
    }),
  );
  await page.goto('/#admin');
  await page.getByRole('button', { name: 'Аналитика', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Аналитика магазина' });
  await expect(
    panel.getByRole('row', { name: 'Уникальные посетители каталога 245' }),
  ).toBeVisible();
  await expect(
    panel.getByRole('row', { name: 'Добавления в корзину 83' }),
  ).toBeVisible();
  await expect(
    panel
      .getByRole('table', { name: 'Популярные размеры' })
      .getByRole('row', { name: 'L 29' }),
  ).toBeVisible();
  await expect(
    panel
      .getByRole('table', { name: 'Популярные бренды' })
      .getByRole('row', { name: 'Stone Island 24' }),
  ).toBeVisible();
  await expect(panel.getByText('Принятые заявки')).toHaveCount(0);
  await expect(
    panel.getByRole('row', { name: 'Просмотры 684', exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText(/подтверждённый аккаунт|Рейтинг по сумме/),
  ).toHaveCount(0);
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 852 });
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: test.info().outputPath('analytics-tables-393.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await panel.getByText('Товары и источники').click();
  await expect(panel.getByRole('row', { name: 'US-000182 55' })).toBeVisible();
  await expect(panel.getByText(/Старый счётчик/)).toHaveCount(0);
});

for (const width of [320, 393]) {
  test(`редактор фото без камеры, удобные действия и подтверждение · ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 852 });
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
    const uploader = page.getByLabel('Фотографии товара', { exact: true });
    const drop = page.locator('.admin-upload-gallery');
    const label = drop.getByText('Из галереи', { exact: true });
    await expect(label).toBeVisible();
    await expect(uploader).toHaveAttribute('multiple', '');
    await expect(uploader).toHaveAttribute('accept', /\.heic,\.heif/);
    await expect(page.locator('.admin input[capture]')).toHaveCount(0);
    await expect(page.getByText('Камера', { exact: true })).toHaveCount(0);
    const bounds = await drop.boundingBox();
    const caption = await label.boundingBox();
    expect(bounds).toBeTruthy();
    expect(caption).toBeTruthy();
    expect(
      Math.abs(bounds!.x + bounds!.width / 2 - caption!.x - caption!.width / 2),
    ).toBeLessThan(2);
    expect(
      Math.abs(
        bounds!.y + bounds!.height / 2 - caption!.y - caption!.height / 2,
      ),
    ).toBeLessThan(2);
    const chooserEvent = page.waitForEvent('filechooser');
    await label.click();
    const chooser = await chooserEvent;
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles([
      'public/images/coat.jpg',
      'public/images/jacket.jpg',
    ]);
    await expect(page.locator('.admin-photo-tile')).toHaveCount(2);
    const firstTile = await page
      .locator('.admin-photo-tile')
      .first()
      .boundingBox();
    const uploaderBox = await drop.boundingBox();
    expect(
      firstTile!.y - (uploaderBox!.y + uploaderBox!.height),
    ).toBeGreaterThanOrEqual(12 - 0.001);
    const preview = page.getByRole('button', { name: 'Увеличить фото 1' });
    const process = page.getByRole('button', {
      name: 'Обработать',
      exact: true,
    });
    const remove = page.getByRole('button', { name: 'Удалить фото 1' });
    const boxes = await Promise.all(
      [preview, process, remove].map((target) => target.boundingBox()),
    );
    expect(
      boxes.every((box) => box && box.height >= 44 && box.width >= 44),
    ).toBe(true);
    const [image, edit, trash] = boxes;
    expect(edit!.y + edit!.height).toBeLessThanOrEqual(image!.y);
    expect(Math.abs(trash!.y - image!.y)).toBeLessThan(1);
    expect(
      Math.abs(trash!.x + trash!.width - image!.x - image!.width),
    ).toBeLessThan(1);
    expect(trash!.y + trash!.height).toBeLessThanOrEqual(
      image!.y + image!.height,
    );
    const nextPhoto = await page
      .locator('.admin-photo-tile img')
      .nth(1)
      .getAttribute('src');
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`admin-editor-${width}.png`),
    });
    await preview.click();
    await expect(
      page.getByRole('dialog', { name: 'Фото 1', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('dialog', { name: 'Фото 1', exact: true }),
    ).toHaveCount(0);
    page.once('dialog', (dialog) => dialog.dismiss());
    await remove.click();
    await expect(page.locator('.admin-photo-tile')).toHaveCount(2);
    page.once('dialog', (dialog) => dialog.accept());
    await remove.click();
    await expect(page.locator('.admin-photo-tile')).toHaveCount(1);
    await expect(page.locator('.admin-photo-tile img').first()).toHaveAttribute(
      'src',
      nextPhoto!,
    );
  });
}

test('из редактора: один запрос сохраняет L=1 и публикует без автопубликации', async ({
  page,
}) => {
  expect(
    (
      await page.request.post('/api/auth/telegram', {
        data: { initData: testInitData() },
      })
    ).ok(),
  ).toBe(true);
  const p = {
    id: 'editor-publish-v3',
    sku: 'US-TESTPUBLISH',
    name: 'Контрольный свитшот',
    brand: 'Бренд',
    category: 'Свитшоты',
    price: 2500,
    images: ['/images/coat.jpg'],
    hasSizes: true,
    sizes: ['L'],
    stock: { L: 0 },
    stockConfirmed: false,
    published: false,
    isDemo: false,
    availability: 'sold_out',
    version: 1,
  };
  let saves = 0;
  await page.route('**/api/admin/products**', async (route) => {
    if (route.request().method() === 'PUT') {
      saves++;
      expect(route.request().url()).toContain('/api/admin/products/' + p.id);
      expect(route.request().postDataJSON()).toMatchObject({
        stock: { L: 1 },
        stockConfirmed: true,
        published: true,
        version: 1,
      });
      return route.fulfill({
        json: { ...p, stock: { L: 1 }, published: true, version: 2 },
      });
    }
    await route.fulfill({
      json: {
        products: [p],
        categories: ['Свитшоты'],
        brands: ['Бренд'],
        manager: 'test_manager',
        localAutoPublish: false,
        sources: {
          [p.id]: { source: 'saby', localStock: true, hidden: 0, archived: 0 },
        },
      },
    });
  });
  await page.goto('/#admin');
  await page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click();
  const publish = page.getByRole('button', {
    name: 'Опубликовать',
    exact: true,
  });
  await publish.click();
  await expect(page.getByText('Не опубликовано: нет в наличии.')).toBeVisible();
  await page.getByLabel('Количество', { exact: true }).fill('1');
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(
    page.getByText('Товар опубликован', { exact: true }),
  ).toBeVisible();
  expect(saves).toBe(1);
});

test('после потери ответа и перезагрузки продавец сверяет сохранённый ключ без второго списания', async ({
  page,
}) => {
  const authorize = async () => {
    const response = await page.request.post('/api/auth/telegram', {
      data: { initData: testInitData() },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const initial = await authorize();
  const created = await page.request.post('/api/admin/products', {
    headers: { 'X-CSRF-Token': initial.csrfToken },
    data: {
      name: 'Продажа после обрыва',
      brand: 'Тест',
      category: 'Одежда',
      price: 1000,
      hasSizes: true,
      stock: { M: 3 },
      images: [],
      published: false,
      isDemo: false,
      stockConfirmed: true,
    },
  });
  expect(created.status()).toBe(201);
  const item = await created.json();
  const endpoint = '/api/admin/products/' + item.id + '/sale';
  // Legacy pending attempts created before the sale button was removed remain recoverable.
  const postedKey = 'faa1cde3-312c-4c72-82ed-681f3a527000';
  const request = {
    key: postedKey,
    version: item.version,
    size: 'M',
    quantity: 1,
  };
  const committed = await page.request.post(endpoint, {
    headers: { 'X-CSRF-Token': initial.csrfToken },
    data: request,
  });
  expect(committed.status()).toBe(200);
  await page.addInitScript(
    (pending) => {
      if (!sessionStorage.getItem('seedPendingSale')) {
        localStorage.setItem(
          'vitrina_pending_sale_v1:1001',
          JSON.stringify(pending),
        );
        sessionStorage.setItem('seedPendingSale', '1');
      }
    },
    { id: item.id, sku: item.sku, submittedAt: Date.now(), request },
  );
  await page.goto('/#admin');

  const newSession = await authorize();
  expect(newSession.sessionToken).not.toBe(initial.sessionToken);
  await page.reload();
  const recovery = page.getByRole('region', { name: 'Незавершённая продажа' });
  await expect(recovery).toContainText(item.sku);
  const seen = page.waitForRequest('**' + endpoint + '/reconcile');
  await recovery.getByRole('button', { name: 'Проверить продажу' }).click();
  expect((await seen).postDataJSON()).toMatchObject({
    key: postedKey,
    action: 'check',
  });
  await expect(
    page.getByText('Продажа уже учтена. Остаток повторно не списан.'),
  ).toBeVisible();
  await expect(recovery).toHaveCount(0);
  const saved = await (await page.request.get('/api/admin/products')).json();
  expect(
    saved.products.find((p: { id: string }) => p.id === item.id),
  ).toMatchObject({ stock: { M: 2 }, version: item.version + 1 });
  expect(
    (
      await page.request.delete('/api/admin/products/' + item.id, {
        headers: { 'X-CSRF-Token': newSession.csrfToken },
        data: { version: item.version + 1 },
      })
    ).ok(),
  ).toBe(true);
});

test('прямая ссылка считает просмотр только после поздней авторизации Telegram', async ({
  page,
  browser,
  baseURL,
}) => {
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const headers = { 'X-CSRF-Token': (await auth.json()).csrfToken };
  const upload = await page.request.post('/api/admin/images', {
    headers,
    multipart: {
      image: {
        name: 'coat.jpg',
        mimeType: 'image/jpeg',
        buffer: await readFile('public/images/coat.jpg'),
      },
    },
  });
  expect(upload.status()).toBe(201);
  const created = await page.request.post('/api/admin/products', {
    headers,
    data: {
      name: 'Тест уникального просмотра',
      brand: 'Тест',
      category: 'Одежда',
      price: 1200,
      hasSizes: true,
      stock: { M: 1 },
      images: [(await upload.json()).url],
      published: true,
      isDemo: false,
      stockConfirmed: true,
    },
  });
  expect(created.status()).toBe(201);
  const product = await created.json();
  const buyer = await browser.newContext({ baseURL });
  let allowSDK!: () => void;
  const waitSDK = new Promise<void>((resolve) => {
    allowSDK = resolve;
  });
  try {
    const customer = await buyer.newPage();
    await customer.route(
      'https://telegram.org/js/telegram-web-app.js',
      async (route) => {
        await waitSDK;
        await route.fulfill({
          contentType: 'application/javascript',
          body: `window.Telegram={WebApp:{initData:${JSON.stringify(testInitData(2002))},ready(){},expand(){},onEvent(){},offEvent(){}}};`,
        });
      },
    );
    await customer.goto('/?product=' + encodeURIComponent(product.id), {
      waitUntil: 'domcontentloaded',
    });
    await expect(
      customer.getByRole('dialog', { name: product.name }),
    ).toBeVisible();
    const seen = customer.waitForResponse(
      (resp) =>
        resp.url().endsWith('/api/analytics/events') &&
        resp.request().postDataJSON().kind === 'product_view',
    );
    allowSDK();
    const view = await seen;
    expect(view.status()).toBe(204);
    expect(view.request().postDataJSON()).not.toHaveProperty('verifiedAccount');
    const report = await page.request.get('/api/admin/analytics?days=7');
    expect(report.ok()).toBe(true);
    expect((await report.json()).products).toContainEqual({
      value: product.sku,
      count: 1,
    });
  } finally {
    allowSDK();
    await buyer.close();
    await page.request.delete('/api/admin/products/' + product.id, {
      headers,
      data: { version: product.version },
    });
  }
});

test('одновременная продажа не возвращает остаток при сохранении правок другого сотрудника', async ({
  page,
}) => {
  await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  let item = {
    id: 'race',
    sku: 'US-000001',
    name: 'Куртка',
    category: 'Одежда',
    price: 12000,
    brand: 'Марка',
    stock: { L: 1 },
    sizes: ['L'],
    hasSizes: true,
    isDemo: false,
    version: 1,
    published: false,
    images: [],
    stockConfirmed: true,
  };
  let saved: Record<string, unknown> | undefined;
  await page.route('**/api/admin/products**', (r) => {
    if (r.request().method() === 'GET')
      return r.fulfill({
        json: { products: [item], brands: [], categories: [], manager: 'test' },
      });
    if (item.version === 1) {
      item = { ...item, version: 2, stock: { L: 0 } };
      return r.fulfill({
        status: 409,
        json: { error: 'Товар изменён', current: item },
      });
    }
    saved = r.request().postDataJSON();
    return r.fulfill({ json: item });
  });
  await page.goto('/#admin');
  await page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click();
  await page.getByLabel('Название', { exact: true }).fill('Куртка летняя');
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  await save.click();
  await expect(page.getByText('Товар сохранён', { exact: true })).toBeVisible();
  await expect(page.getByText(/Другой сотрудник обновил/i)).toHaveCount(0);
  await expect
    .poll(() => saved)
    .toMatchObject({ version: 2, name: 'КУРТКА ЛЕТНЯЯ', stock: { L: 0 } });
});
