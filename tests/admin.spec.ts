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
  const directory = path.resolve('docs/screenshots');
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
  await page.getByLabel('Артикул', { exact: true }).fill('E2E-COMBO-001');
  await page
    .locator('.admin')
    .getByLabel('Бренд', { exact: true })
    .fill('НЕ УКАЗАН');
  await page.getByLabel('Цена, ₽', { exact: true }).fill('9900');
  await page.getByLabel('Старая цена, ₽', { exact: true }).fill('12900');
  await page
    .getByLabel('Описание', { exact: true })
    .fill('Плащ и лонгслив. Проверка загрузки двух фотографий.');
  await page.getByLabel('Количество', { exact: true }).fill('3');
  await page.getByLabel('Опубликовать в каталоге').check();
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture('add-product');
  await page
    .getByRole('button', { name: 'Сохранить товар', exact: true })
    .click();
  await expect(page.getByText('Товар сохранён', { exact: true })).toBeVisible();
  await page.getByLabel('Поиск в админ-панели').fill('E2E-COMBO-001');
  await expect(page.locator('.admin-card')).toHaveCount(1);
  await page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click();
  await page.getByLabel('Цена, ₽', { exact: true }).fill('10900');
  await page
    .getByRole('button', { name: 'Сохранить товар', exact: true })
    .click();
  await expect(page.getByText('Товар сохранён', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Наличие', exact: true }).click();
  await page.getByLabel('Остаток E2E-COMBO-001 M', { exact: true }).fill('2');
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
  ).products.find((p: any) => p.sku === 'E2E-COMBO-001');
  await page.request.put(`/api/admin/products/${live.id}`, {
    headers: { 'X-CSRF-Token': session.csrfToken },
    data: {
      sku: live.sku,
      name: live.name,
      brand: live.brand,
      category: live.category,
      description: live.description,
      price: 11900,
      oldPrice: 12900,
      condition: live.condition,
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
  // Leave isolated API clean for the Telegram checkout scenario.
  const last = (
    await (await page.request.get('/api/admin/products')).json()
  ).products.find((p: any) => p.id === live.id);
  await page.request.delete(`/api/admin/products/${live.id}`, {
    headers: { 'X-CSRF-Token': session.csrfToken },
    data: { version: last.version },
  });
});
