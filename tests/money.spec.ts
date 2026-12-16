import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('показывает целые рубли и сохраняет старую точность при изменении другого поля', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const authBody = await auth.json();
  const response = await page.request.post('/api/admin/products', {
    headers: { 'X-CSRF-Token': authBody.csrfToken },
    data: {
      name: 'Проверка отображения цены',
      brand: 'Тест',
      category: 'Одежда',
      price: 24990.5,
      oldPrice: 29990.49,
      hasSizes: true,
      stock: { M: 3 },
      images: ['/images/coat.jpg'],
      published: true,
      isDemo: true,
    },
  });
  expect(response.status()).toBe(201);
  const product = await response.json();
  const saved = () =>
    page.request
      .get('/api/admin/products')
      .then((r) => r.json())
      .then((data) =>
        data.products.find((row: { id: string }) => row.id === product.id),
      );
  try {
    await page.goto('/?mode=demo');
    const open = page.getByRole('button', {
      name: 'Открыть Проверка отображения цены',
      exact: true,
    });
    await expect(open).toBeVisible();
    const card = page.locator('.product-card').filter({ has: open });
    await expect(card).toContainText(/≈ 24\s991\s₽/);
    await expect(card).not.toContainText(/,\d{2}/);
    await open.click();
    const dialog = page.getByRole('dialog', {
      name: 'Проверка отображения цены',
    });
    await expect(dialog.locator('.prices')).toContainText(/≈ 29\s990\s₽/);
    await dialog
      .getByRole('button', { name: 'Добавить в корзину', exact: true })
      .click();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: /Корзина/ })
      .click();
    await expect(page.locator('.summary-total')).toContainText(/≈ 24\s991\s₽/);
    await page
      .getByRole('button', {
        name: 'Увеличить количество Проверка отображения цены',
      })
      .click();
    await expect(page.locator('.summary-total')).toContainText(/49\s981\s₽/);
    await expect(page.locator('.summary-total')).not.toContainText('≈');

    await page.goto('/#admin');
    await page.getByLabel('Поиск в админ-панели').fill(product.sku);
    await page
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    const price = page.getByLabel('Цена, ₽', { exact: true });
    await expect(price).toHaveValue('24991');
    await price.focus();
    await expect(price).toHaveValue('24991');
    const previous = page.getByLabel('Старая цена, ₽', { exact: true });
    await previous.focus();
    await expect(previous).toHaveValue('29990');
    await page
      .getByLabel('Название', { exact: true })
      .fill('Переименованный товар');
    await page
      .getByRole('button', { name: 'Сохранить товар', exact: true })
      .click();
    await expect(
      page.getByText('Товар сохранён', { exact: true }),
    ).toBeVisible();
    expect(await saved()).toMatchObject({
      name: 'Переименованный товар',
      price: 24990.5,
      oldPrice: 29990.49,
    });

    await page.getByText('Цена и скидка', { exact: true }).click();
    await page.getByLabel(`Цена ${product.sku}`, { exact: true }).fill('24500');
    await page
      .getByLabel(`Старая цена ${product.sku}`, { exact: true })
      .fill('');
    await page
      .getByRole('button', { name: 'Сохранить цену', exact: true })
      .click();
    await expect(
      page.getByText('Цена обновлена', { exact: true }),
    ).toBeVisible();
    const updated = await saved();
    expect(updated.price).toBe(24500);
    expect(updated.oldPrice).toBeUndefined();
  } finally {
    // All Playwright projects share the demo servers and depend on the exact
    // initial catalogue size; never leave this temporary published fixture.
    const current = await saved();
    if (current && !current.archivedAt) {
      const cleanup = await page.request.delete(
        '/api/admin/products/' + product.id,
        {
          headers: { 'X-CSRF-Token': authBody.csrfToken },
          data: { version: current.version },
        },
      );
      expect(cleanup.status(), 'Archive the temporary demo product').toBe(200);
    }
    const catalogue = await page.request.get('/api/catalog?mode=demo');
    expect(catalogue.ok()).toBe(true);
    expect((await catalogue.json()).products).not.toContainEqual(
      expect.objectContaining({ id: product.id }),
    );
  }
});
