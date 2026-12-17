import { expect, test } from '@playwright/test';

test('Графитовый фон показывает ту же вещь без прямоугольной тени', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile');
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  await page.route('**/api/catalog?*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.products = data.products.slice(0, 2).map((p: any, i: number) => ({
      ...p,
      name: i ? 'Демо: пальто с обработкой' : 'Демо: оригинал пальто',
      images: [
        `/docs/screenshots/v2.2/quality/coat-${i ? 'after-a3' : 'original'}.webp`,
      ],
    }));
    await route.fulfill({ json: data });
  });
  await page.goto('/');
  const cards = page.locator('.product-card');
  await expect(cards).toHaveCount(2);
  const original = cards.locator('img.surface-original');
  const processed = cards.locator('.stone-photo img.surface-stone');
  await expect(original).toHaveCount(1);
  await expect(processed).toHaveCount(1);
  await cards.locator('img').evaluateAll(async (images) => {
    await Promise.all(
      images.map((image) => (image as HTMLImageElement).decode()),
    );
  });
  expect(
    await processed.evaluate((img) => [
      getComputedStyle(img).backgroundImage,
      getComputedStyle(img).backgroundColor,
      getComputedStyle(img).filter,
      getComputedStyle(img.parentElement!).backgroundImage,
    ]),
  ).toEqual([
    'none',
    'rgba(0, 0, 0, 0)',
    expect.stringContaining('drop-shadow'),
    expect.stringContaining('radial-gradient'),
  ]);
  await expect(cards.locator('.stone-photo')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  );
  await page.screenshot({ path: testInfo.outputPath('photo-grid.png') });
  await page
    .getByRole('button', { name: /Открыть Демо: пальто с обработкой/ })
    .click();
  const large = page.locator('.gallery .stone-photo img');
  await expect(large).toBeVisible();
  expect(await large.evaluate((img) => getComputedStyle(img).objectFit)).toBe(
    'contain',
  );
  expect(
    await large.evaluate(
      (img) => getComputedStyle(img.parentElement!).backgroundImage,
    ),
  ).toBe(
    await processed.evaluate(
      (img) => getComputedStyle(img.parentElement!).backgroundImage,
    ),
  );
  await expect(page.locator('.gallery .stone-photo')).toHaveCSS(
    'background-color',
    'rgb(22, 21, 20)',
  );
  await page.screenshot({ path: testInfo.outputPath('photo-large.png') });
});
