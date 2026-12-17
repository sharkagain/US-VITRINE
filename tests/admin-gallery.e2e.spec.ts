import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('галерея: карточка без фото, затем одна обработка пяти кадров', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const { csrfToken } = await auth.json();
  await page.goto('/#profile');
  await page.getByRole('button', { name: 'Управление магазином' }).click();
  const add = page.getByRole('button', { name: 'Добавить товар', exact: true });
  await add.click();
  const process = page.getByRole('button', { name: 'Обработать', exact: true });
  await expect(process).toBeDisabled();
  await page.getByLabel('Название', { exact: true }).fill('Галерея: без фото');
  await page.getByRole('textbox', { name: 'Размер', exact: true }).fill('M');
  await page.getByLabel('Цена, ₽', { exact: true }).fill('9900');
  await page
    .locator('.admin')
    .getByLabel('Категория', { exact: true })
    .fill('Одежда');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Товар сохранён', { exact: true })).toBeVisible();

  const { products } = await (
    await page.request.get('/api/admin/products')
  ).json();
  const saved = products.find(
    (p: { name: string }) => p.name === 'ГАЛЕРЕЯ: БЕЗ ФОТО',
  );
  expect(saved).toMatchObject({ images: [], published: false });
  expect(
    (
      await page.request.delete('/api/admin/products/' + saved.id, {
        headers: { 'X-CSRF-Token': csrfToken },
        data: { version: saved.version },
      })
    ).ok(),
  ).toBe(true);
  await add.click();
  const originals = Array.from(
    { length: 5 },
    (_, i) => '/uploads/' + String(i + 1).repeat(32) + '.webp',
  );
  await page.route('**/uploads/**', (route) =>
    route.fulfill({
      path: 'public/images/coat.jpg',
      contentType: 'image/jpeg',
    }),
  );
  let uploads = 0;
  let batches = 0;
  await page.route('**/api/admin/images', (route) =>
    route.fulfill({ json: { url: originals[uploads++] } }),
  );
  await page.route('**/api/admin/images/editor-batch', async (route) => {
    batches++;
    expect(route.request().postDataJSON()).toEqual({ images: originals });
    await route.fulfill({
      json: {
        results: originals.map((image, i) => ({
          image,
          ...(i === 4 ? {} : { url: image.replace('.webp', '-a5.webp') }),
        })),
      },
    });
  });
  const files = Array.from({ length: 5 }, (_, i) => ({
    name: `photo-${i}.png`,
    mimeType: 'image/png',
    buffer: Buffer.from('mock file'),
  }));
  await page
    .getByLabel('Фотографии товара', { exact: true })
    .setInputFiles(files);
  const pictures = page.locator('.photo-list img');
  await expect(pictures).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Из галереи' })).toBeDisabled();
  await expect(
    page.getByText(/Исправить маску|Найти и обработать|Ракурсы|360°/),
  ).toHaveCount(0);
  await process.click();
  await expect(pictures.nth(0)).toHaveAttribute(
    'src',
    originals[0].replace('.webp', '-a5.webp'),
  );
  await expect(pictures.nth(4)).toHaveAttribute('src', originals[4]);
  await expect(page.locator('.photo-list .stone-photo')).toHaveCount(4);
  const photoBackdrop = /linear-gradient\(157deg, rgb\(219, 215, 206\)/;
  await expect(page.locator('.admin-photo-preview').first()).toHaveCSS(
    'background-image',
    photoBackdrop,
  );
  await expect(page.locator('.admin-photo-preview').last()).toHaveCSS(
    'background-image',
    photoBackdrop,
  );
  await expect(page.locator('.photo-list .stone-photo').first()).toHaveCSS(
    'background-image',
    'none',
  );
  await page.getByRole('button', { name: 'Увеличить фото 1' }).click();
  await expect(page.locator('.admin-photo-dialog .stone-photo')).toHaveCSS(
    'background-image',
    photoBackdrop,
  );
  expect(batches).toBe(1);
});
