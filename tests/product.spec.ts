import { test, expect } from '@playwright/test';

test('увеличение фотографии и ручное копирование ссылки на товар', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () => Promise.reject(new Error('Clipboard unavailable')),
      },
    });
  });
  await page.goto('/?product=nk-01&mode=demo');
  const gallery = page.getByRole('region', { name: 'Фотографии товара' });
  await expect(gallery).toBeVisible();
  const first = await gallery.locator('img').getAttribute('src');
  await gallery.getByRole('button', { name: 'Увеличить фотографию' }).click();
  const enlarged = page.getByRole('dialog', { name: 'Увеличенное фото' });
  await expect(enlarged.locator('img')).toHaveAttribute('src', first!);
  await enlarged
    .getByRole('button', { name: 'Увеличить', exact: true })
    .click();
  await page.keyboard.press('Escape');
  await expect(enlarged).not.toBeVisible();
  await expect(gallery.locator('img')).toHaveAttribute('src', first!);
  await page.getByRole('button', { name: 'Поделиться' }).click();
  const link = page.getByRole('textbox', { name: 'Ссылка на товар' });
  await expect(link).toBeVisible();
  const url = new URL(await link.inputValue());
  expect(url.searchParams.get('product')).toBe('nk-01');
});

test('недоступная ссылка оставляет безопасный путь обратно к ассортименту', async ({
  page,
}) => {
  await page.goto('/?product=unknown-fixture&mode=demo');
  await expect(
    page.getByRole('heading', { name: 'Товар больше недоступен' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Открыть Кроссовки Court Low' }),
  ).toBeVisible();
});
