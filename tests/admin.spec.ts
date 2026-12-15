import { test, expect } from '@playwright/test';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { testInitData } from './telegram-fixture';

test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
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
  await expect(page.locator('.admin-card')).toHaveCount(8);
  await capture('admin');
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
  await page
    .getByLabel('Фотографии товара', { exact: true })
    .setInputFiles(['public/images/coat.jpg', 'public/images/shirt.jpg']);
  await expect(page.locator('.photo-list img')).toHaveCount(2);
  await page.getByLabel('Название', { exact: true }).fill('Комплект одежды');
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
  await page
    .getByRole('button', { name: 'Переместить фото 2 влево', exact: true })
    .click();
  await expect(page.locator('.photo-list img').first()).toHaveAttribute(
    'src',
    uploaded[1]!,
  );
  await page.getByRole('button', { name: 'Обложка', exact: true }).click();
  await expect(page.locator('.photo-list img').first()).toHaveAttribute(
    'src',
    uploaded[0]!,
  );
  await page
    .getByRole('button', { name: 'Переместить фото 1 вправо', exact: true })
    .click();
  await page.getByLabel('Количество', { exact: true }).fill('3');
  await page.getByLabel('Опубликовать в каталоге').check();
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture('add-product');
  await page
    .getByRole('button', { name: 'Сохранить товар', exact: true })
    .click();
  await expect(page.getByText('Товар сохранён', { exact: true })).toBeVisible();
  const created = (
    await (await page.request.get('/api/admin/products')).json()
  ).products.find((p: any) => p.name === 'Комплект одежды');
  const sku = created.sku;
  expect(sku).toMatch(/^US-\d{6,}$/);
  expect(created.images).toEqual([uploaded[1], uploaded[0]]);
  await page.getByLabel('Поиск в админ-панели').fill(sku);
  await expect(page.locator('.admin-card')).toHaveCount(1);
  await page.getByText('Цена и скидка', { exact: true }).click();
  await page.getByLabel(`Цена ${sku}`, { exact: true }).fill('10900');
  await page
    .getByRole('button', { name: 'Сохранить цену', exact: true })
    .click();
  await expect(page.getByText('Цена обновлена', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Наличие', exact: true }).click();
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
    .getByRole('button', { name: 'Профиль', exact: true })
    .click();
  await page.getByRole('button', { name: 'Ассортимент', exact: true }).click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Каталог', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Открыть Комплект одежды' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Открыть Комплект одежды' }).click();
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
    .getByRole('button', { name: 'Профиль', exact: true })
    .click();
  await page.getByRole('button', { name: 'Управление магазином' }).click();
  await page.getByLabel('Поиск в админ-панели').fill(sku);
  await page.getByLabel('Дополнительные действия: Комплект одежды').click();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.locator('.admin-card')).toHaveCount(1);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByText('Товар удалён', { exact: true })).toBeVisible();
  await expect(page.locator('.admin-card')).toHaveCount(0);
  // Leave isolated API clean for the Telegram checkout scenario.
});

test('локальный ИИ: сравнение, подтверждение, alpha, возврат оригинала и отмена', async ({
  page,
}) => {
  test.skip(
    !process.env.AI_SERVICE_URL ||
      process.env.AI_USAGE_MODE !== 'internal-test',
    'Нужен запущенный настоящий CPU-сервис; не подменяем модель',
  );
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  await page.goto('/#admin');
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
  await page
    .getByLabel('Фотографии товара', { exact: true })
    .setInputFiles('public/images/shoe-white1.png');
  await expect(page.locator('.photo-list img')).toHaveCount(1);
  const source = await page.locator('.photo-list img').getAttribute('src');
  await page.getByRole('button', { name: 'Обработать фото 1' }).click();
  const panel = page.getByRole('dialog', { name: 'Обработка фотографии' });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole('button', { name: 'Удалить фон — белый', exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: 'docs/screenshots/v2/photo-processing.png',
    animations: 'disabled',
  });
  await panel
    .getByRole('button', { name: 'Удалить фон — прозрачный', exact: true })
    .click();
  await expect(panel.locator('canvas')).toHaveAttribute(
    'data-mask-url',
    /-a2\.webp$/,
    { timeout: 45000 },
  );
  const variant = await panel.locator('canvas').getAttribute('data-mask-url');
  await page.screenshot({
    path: 'docs/screenshots/v2/photo-comparison.png',
    animations: 'disabled',
  });
  // The product form keeps its source until explicit confirmation.
  await expect(page.locator('.photo-list img')).toHaveAttribute('src', source!);
  await panel
    .getByRole('button', { name: 'Применить фотографию', exact: true })
    .click();
  await expect(page.locator('.photo-list img')).toHaveAttribute(
    'src',
    /-a2\.webp$/,
  );
  await page.getByRole('button', { name: 'Обработать фото 1' }).click();
  await panel
    .getByRole('button', { name: 'Сравнить оригинал и результат' })
    .click();
  await expect(panel.getByAltText('Оригинал фотографии')).toHaveAttribute(
    'src',
    source!,
  );
  await panel.getByRole('button', { name: 'Оригинал', exact: true }).click();
  await panel
    .getByRole('button', { name: 'Применить фотографию', exact: true })
    .click();
  await expect(page.locator('.photo-list img')).toHaveAttribute('src', source!);
  await page.getByRole('button', { name: 'Обработать фото 1' }).click();
  await panel
    .getByRole('button', { name: 'Удалить фон — белый', exact: true })
    .click();
  await expect(panel.locator('canvas')).toHaveAttribute(
    'data-mask-url',
    /-a4\.webp$/,
    { timeout: 45000 },
  );
  await panel.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(page.locator('.photo-list img')).toHaveAttribute('src', source!);
  expect((await page.request.get(source!)).ok()).toBe(true);
  await page.route('**/api/admin/images/process', (r) =>
    r.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'ИИ временно недоступен' }),
    }),
  );
  await page.getByRole('button', { name: 'Обработать фото 1' }).click();
  await panel
    .getByRole('button', { name: 'Удалить фон — белый', exact: true })
    .click();
  await expect(panel.getByRole('alert')).toHaveText('ИИ временно недоступен');
  await expect(
    panel.getByRole('button', { name: 'Удалить фон — белый', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByAltText('Результат обработки')).toHaveAttribute(
    'src',
    source!,
  );
});
