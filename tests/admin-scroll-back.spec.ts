import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('назад из редактора возвращает к товару 253 и сохраняет положение', async ({
  page,
}) => {
  const products = Array.from({ length: 300 }, (_, i) => ({
    id: 'scroll-' + i,
    sku: 'US-' + String(i).padStart(6, '0'),
    name: 'ТОВАР ' + String(i).padStart(3, '0'),
    category: 'Свитшоты',
    brand: 'STONE ISLAND',
    hasSizes: true,
    stock: { M: 1 },
    sizes: ['M'],
    stockConfirmed: true,
    images: [],
    price: 10000,
    published: false,
    isDemo: false,
    version: 1,
    availability: 'available',
  }));
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.addInitScript((initData) => {
    let handler: (() => void) | undefined;
    Object.assign(window, {
      Telegram: {
        WebApp: {
          initData,
          ready() {},
          expand() {},
          BackButton: {
            show() {},
            hide() {},
            onClick(callback: () => void) {
              handler = callback;
            },
            offClick() {
              handler = undefined;
            },
          },
        },
      },
      editorTestBack: () => handler?.(),
    });
  }, testInitData());
  await page.route('**/api/admin/products', (r) =>
    r.fulfill({ json: { products, brands: [], categories: [], manager: '' } }),
  );
  await page.route('**/api/admin/products/scroll-253', async (route) => {
    expect(route.request().method()).toBe('PUT');
    const update = route.request().postDataJSON();
    products[253] = { ...products[253], ...update, version: 2 };
    await route.fulfill({ json: products[253] });
  });
  await page.goto('/#admin');
  for (let i = 0; i < 4; i++)
    await page.getByRole('button', { name: /Показать ещё/ }).click();
  const item = page.locator('#admin-item-scroll-253');
  const top = () => item.evaluate((el) => el.getBoundingClientRect().top);
  await item.evaluate((el) =>
    el.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const before = await top();
  const edit = item.getByRole('button', { name: 'Редактировать', exact: true });
  for (const back of [
    () => page.evaluate(() => history.back()),
    () =>
      page.evaluate(() =>
        (window as unknown as { editorTestBack: () => void }).editorTestBack(),
      ),
    () => page.getByRole('button', { name: 'Отмена', exact: true }).click(),
    () => page.getByRole('button', { name: 'Сохранить', exact: true }).click(),
  ]) {
    await expect(edit).toBeInViewport();
    const hit = (await edit.boundingBox())!;
    await page.touchscreen.tap(hit.x + hit.width / 2, hit.y + hit.height / 2);
    await expect(
      page.getByRole('heading', { name: 'Редактирование', exact: true }),
    ).toBeVisible();
    await back();
    await expect(item).toBeVisible();
    await expect
      .poll(async () => Math.abs((await top()) - before))
      .toBeLessThan(3);
    await expect(page.locator('.product-admin-card')).toHaveCount(300);
  }
});
