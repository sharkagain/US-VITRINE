import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { testInitData } from './telegram-fixture';
test('US V2: подписи навигации и геометрия на восьми мобильных ширинах', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'mobile');
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(8);
  await expect(page.locator('.logo-us')).toHaveText('US?');
  await expect(page.locator('.wordmark > span')).toHaveText(['US?', 'Витрина']);
  await expect(
    page.getByRole('button', { name: 'US? Витрина', exact: true }),
  ).toBeVisible();
  await mkdir('docs/screenshots/v2', { recursive: true });
  for (const width of [320, 360, 375, 390, 393, 402, 414, 430]) {
    await page.setViewportSize({ width, height: 852 });
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
    await expect(page.getByPlaceholder('Название или артикул')).toBeVisible();
    expect(
      await page.getByPlaceholder('Название или артикул').evaluate((el) => {
        const input = el as HTMLInputElement;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d')!;
        context.font = getComputedStyle(input).font;
        return (
          context.measureText(input.placeholder).width <= input.clientWidth
        );
      }),
    ).toBe(true);
    for (const name of ['Каталог', 'Избранное', 'Корзина', 'Магазин']) {
      const tab = page
        .getByRole('navigation')
        .getByRole('button', { name: new RegExp(name) });
      expect(await tab.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe(
        'nowrap',
      );
      expect(await tab.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      );
      const bounds = await tab.boundingBox();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
    }
    if (width === 320)
      await page.screenshot({
        path: 'docs/screenshots/v2/catalog-320.png',
        animations: 'disabled',
      });
  }
  await expect(page.locator('.product-info .brand')).toHaveCount(2);
  expect(
    await page
      .locator('.logo-us')
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe('none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(
    await page
      .locator('.logo-us')
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe('us-turn');
  expect(
    await page
      .locator('.logo-us')
      .evaluate((el) => getComputedStyle(el).animationDuration),
  ).toBe('7s');
  expect(
    await page
      .locator('.logo-star')
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe('us-spark');
});
test('US V2: Telegram safe area, viewport/keyboard и отказ fullscreen', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'mobile');
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.fulfill({
      contentType: 'application/javascript',
      body: `window.events={};window.full=0;window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){},expand(){},isVersionAtLeast(){return true},requestFullscreen(){window.full++},safeAreaInset:{top:47,bottom:34,left:0,right:0},contentSafeAreaInset:{top:56,bottom:0,left:0,right:0},viewportHeight:852,viewportStableHeight:852,onEvent(n,f){window.events[n]=f},offEvent(n){delete window.events[n]},openTelegramLink(){}}};`,
    }),
  );
  await page.goto('/');
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue(
          '--telegram-safe-top',
        ),
      ),
    )
    .toBe('103px');
  expect((await page.locator('header').boundingBox())!.y).toBe(103);
  expect(await page.evaluate(() => (window as any).full)).toBe(0);
  await page.evaluate(() => {
    (window as any).Telegram.WebApp.viewportHeight = 450;
    (window as any).events.viewportChanged();
  });
  await expect(page.getByRole('navigation')).toBeHidden();
  await page.evaluate(() => {
    (window as any).Telegram.WebApp.viewportHeight = 852;
    (window as any).events.fullscreenFailed();
  });
  await expect(page.getByRole('navigation')).toBeVisible();
  await page.evaluate(() => {
    (window as any).events.deactivated();
  });
  expect(
    await page
      .locator('.logo-us')
      .evaluate((el) => getComputedStyle(el).animationPlayState),
  ).toBe('paused');
});

test('Размер в наличии, поиск по артикулу и ограниченная задержка длинной ленты', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.abort(),
  );
  await page.route('**/api/catalog?mode=demo', async (r) => {
    const response = await r.fetch();
    const data = await response.json();
    const sample = data.products.find((p: { hasSizes: boolean }) => p.hasSizes);
    data.products = Array.from({ length: 32 }, (_, i) => ({
      ...sample,
      category: 'Свитшоты',
      oldPrice: undefined,
      id: 'audit-' + i,
      sku: 'US-' + (100000 + i),
      sizes: ['M', 'L', 'XL'],
      stock: { M: 1, L: i === 1 ? 1 : 0, XL: 0 },
    }));
    await r.fulfill({ response, json: data });
  });
  await page.goto('/');
  const cards = page.locator('.product-card');
  await expect(cards).toHaveCount(32);
  await expect(
    page.getByRole('button', { name: 'SALE', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Обувь', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Одежда', exact: true }).click();
  await expect(cards).toHaveCount(32);
  const sheet = page.getByRole('dialog', { name: 'Одежда' });
  await sheet.getByRole('button', { name: /^Свитшоты\s*32$/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(cards).toHaveCount(32);
  expect(
    await cards
      .last()
      .evaluate((e) => parseFloat(getComputedStyle(e).animationDelay)),
  ).toBeLessThanOrEqual(0.2);
  const search = page.getByLabel('Поиск товаров');
  await search.fill('us-100000');
  await expect(cards).toHaveCount(1);
  await search.clear();
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  const sizes = page.getByLabel('Размер', { exact: true });
  await expect(sizes.locator('option[value="XL"]')).toHaveCount(0);
  await sizes.selectOption('L');
  await page.getByRole('button', { name: /^Показать \(\d+\)$/ }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.locator('.sizes')).toHaveText('M · L');
});
