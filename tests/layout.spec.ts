import { test, expect } from '@playwright/test';

test('каталог и карточка без горизонтального переполнения от 320 до 1440 px', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  for (const width of [320, 360, 375, 390, 393, 402, 414, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('.product-card')).toHaveCount(8);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
    await page
      .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const bounds = await page.getByRole('dialog').boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await page.getByRole('button', { name: 'Закрыть товар' }).click();
    if (width === 1440) {
      for (const image of await page.locator('.product-card img').all()) {
        await image.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            image.evaluate((el) => (el as HTMLImageElement).naturalWidth),
          )
          .toBeGreaterThan(0);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `/tmp/vitrina-${test.info().project.name}.png`,
        fullPage: true,
      });
    }
  }
});
