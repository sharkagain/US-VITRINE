import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

test('мобильные экраны 393 × 852: каталог, товар и корзина', async ({
  page,
}) => {
  test.skip(
    test.info().project.name !== 'mobile',
    'Скриншоты только в мобильном режиме',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 393, height: 852 });
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(8);
  await expect(page.locator('.hero,.manifesto,footer')).toHaveCount(0);
  const cards = page.locator('.product-card');
  const first = await cards.nth(0).boundingBox(),
    second = await cards.nth(1).boundingBox(),
    third = await cards.nth(2).boundingBox();
  expect(first!.y).toBe(second!.y);
  expect(third!.y).toBeGreaterThan(first!.y);
  expect(first!.y).toBeLessThan(280);
  const photo = await page.locator('.product-visual').first().boundingBox();
  expect(Math.abs(photo!.width / photo!.height - 3 / 4)).toBeLessThan(0.01);
  for (const img of await page.locator('.product-card img').all()) {
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const directory = path.resolve('docs/screenshots/v2');
  await mkdir(directory, { recursive: true });
  const capture = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({
      path: path.join(directory, `${name}.png`),
      fullPage: false,
      animations: 'disabled',
    });
    expect(png.readUInt32BE(16)).toBe(393);
    expect(png.readUInt32BE(20)).toBe(852);
  };
  await capture('catalog');
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await capture('filters');
  await page
    .getByRole('button', { name: 'Закрыть фильтры', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Добавить в избранное: Кроссовки Court Low' })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Избранное', exact: true })
    .click();
  await capture('favorites');
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Каталог', exact: true })
    .click();

  await page
    .getByRole('button', { name: 'Выбрать размер: Кроссовки Court Low' })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await capture('product');
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Выбрать размер: Плащ с воротником' })
    .click();
  await page.getByRole('button', { name: 'M', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(page.locator('.cart-item')).toHaveCount(2);
  await expect(page.locator('.summary-total')).toContainText('40');
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture('cart');
});
