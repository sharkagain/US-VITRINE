import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { testInitData } from './telegram-fixture';
// UI transport fixture uses recorded ONNX results from repository demo photos.
// This does not claim quality on the owner's Stone Island/iPhone photographs.
test('US STONE, мобильная админка и кисти редактора на шести ширинах', async ({
  page,
}) => {
  const dir = 'docs/screenshots/v2.2';
  await mkdir(dir, { recursive: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.fulfill({
      contentType: 'application/javascript',
      body: `window.events={};window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){},expand(){},safeAreaInset:{top:47,bottom:34,left:0,right:0},contentSafeAreaInset:{top:56,bottom:0,left:0,right:0},viewportHeight:852,viewportStableHeight:852,onEvent(n,f){window.events[n]=f},offEvent(){},openTelegramLink(){}}};`,
    }),
  );
  await page.route('**/api/catalog?*', async (r) => {
    const response = await r.fetch(),
      data = await response.json();
    const pairs = [
      ['shoe-white1', 'Кроссовки Court Low'],
      ['coat', 'Пальто прямого кроя'],
      ['jacket', 'Куртка'],
      ['shirt', 'Рубашка'],
    ];
    data.products = data.products.map((p: any, i: number) =>
      i < 4
        ? {
            ...p,
            name: pairs[i][1],
            images: [
              `/docs/screenshots/v2.2/quality/${pairs[i][0]}-after-a3.webp`,
            ],
          }
        : p,
    );
    await r.fulfill({ json: data });
  });
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(8);
  await expect(page.locator('.product-card img').first()).toHaveClass(
    /surface-stone/,
  );
  await page
    .locator('.product-card img')
    .first()
    .evaluate(async (el) => {
      await (el as HTMLImageElement).decode();
    });
  await page.locator('.product-card img').evaluateAll(async (images) => {
    await Promise.all(
      images.slice(0, 4).map((el) => (el as HTMLImageElement).decode()),
    );
  });
  await page.screenshot({
    path: `${dir}/catalog-393.png`,
    animations: 'disabled',
  });
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
    .click();
  await expect(page.locator('dialog[open] img')).toHaveClass(/surface-stone/);
  await page.screenshot({
    path: `${dir}/product-393.png`,
    animations: 'disabled',
  });
  await page.getByLabel('Закрыть товар').click();
  await page.goto('/#admin');
  await expect(
    page.getByRole('heading', { name: 'Управление', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Основная навигация' }),
  ).toHaveCount(0);
  for (const width of [320, 375, 390, 393, 402, 430]) {
    await page.setViewportSize({ width, height: 852 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.evaluate(() => window.scrollTo(0, 320));
    expect(
      (await page.locator('.admin-chrome').boundingBox())!.y,
    ).toBeGreaterThanOrEqual(102.99);
    const search = page.getByLabel('Поиск в админ-панели');
    await search.scrollIntoViewIfNeeded();
    const box = await search.boundingBox();
    expect(box!.width).toBeGreaterThan(width * 0.6);
    await page.evaluate(() => window.scrollTo(0, 0));
    if (width === 320)
      await page.screenshot({
        path: `${dir}/admin-320.png`,
        animations: 'disabled',
      });
  }
  await page.setViewportSize({ width: 393, height: 852 });
  await page.screenshot({
    path: `${dir}/admin-393.png`,
    animations: 'disabled',
  });
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
  await page
    .getByLabel('Фотографии товара', { exact: true })
    .setInputFiles('docs/screenshots/v2.2/quality/coat-original.webp');
  await expect(page.locator('.photo-list img')).toHaveCount(1);
  const source = await page.locator('.photo-list img').getAttribute('src');
  await page.route('**/api/admin/images/source?*', async (r) => {
    if (
      new URL(r.request().url()).searchParams.get('image')?.startsWith('/docs/')
    ) {
      await r.fulfill({
        json: { source, hasMask: true, warnings: ['mask_review_required'] },
      });
    } else await r.continue();
  });
  await page.route('**/api/admin/images/process', (r) =>
    r.fulfill({
      status: 201,
      json: {
        url: '/docs/screenshots/v2.2/quality/coat-after-a3.webp',
        warnings: ['mask_review_required'],
      },
    }),
  );
  await page.getByRole('button', { name: 'Обработать', exact: true }).click();
  const batch = page.getByRole('dialog', { name: 'Обработать фотографии' });
  await batch.getByRole('button', { name: 'Исправить маску фото 1' }).click();
  const panel = page.getByRole('dialog', {
    name: 'Кисть для маски фотографии',
  });
  const canvas = panel.getByRole('img', { name: 'Редактируемая маска товара' });
  await expect(canvas).toBeVisible();
  await expect
    .poll(async () => canvas.evaluate((c) => (c as HTMLCanvasElement).width))
    .toBeGreaterThan(300);
  await panel
    .getByRole('button', { name: 'Восстановить', exact: true })
    .click();
  await canvas.scrollIntoViewIfNeeded();
  const bounds = (await canvas.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width * 0.5,
    bounds.y + bounds.height * 0.4,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width * 0.55,
    bounds.y + bounds.height * 0.44,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect(
    panel.getByRole('button', { name: 'Отменить штрих' }),
  ).toBeEnabled();
  await panel.getByRole('button', { name: 'Отменить штрих' }).click();
  await expect(
    panel.getByRole('button', { name: 'Отменить штрих' }),
  ).toBeDisabled();
  await panel.getByLabel('Интенсивность очистки краёв').fill('0.6');
  await panel
    .getByRole('button', { name: 'Сравнить оригинал и результат' })
    .click();
  await panel.evaluate((el) => el.scrollTo(0, 0));
  await page.screenshot({
    path: `${dir}/editor-393.png`,
    animations: 'disabled',
  });
  await panel
    .getByRole('button', { name: 'Вернуть оригинал', exact: true })
    .click();
  await expect(panel).not.toBeVisible();
  await batch
    .getByRole('button', { name: 'Закрыть обработку фотографий' })
    .click();
  // Actual model outputs from repo demo photographs, not customer quality validation.
  await page.setContent(
    `<html lang="ru"><head><style>body{margin:0;padding:24px 12px;background:#090909;color:white;font:14px system-ui}h1{font-size:21px}p{color:#aaa}section{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:20px 0}figure{margin:0}img{width:100%;aspect-ratio:3/4;object-fit:contain;border-radius:16px;background:#E2E0DA url('/us-stone.svg') center/cover}figcaption{text-align:center;margin-top:8px;font-size:12px}</style></head><body><h1>U²-Net Small / V2.2</h1><p>Демо-фотографии из репозитория.<br>Исходник → V2.1 → V2.2</p>${['coat', 'shoe-white1', 'shirt'].map((n) => `<section>${['original', 'before-a3', 'after-a3'].map((v, i) => `<figure><img src="/docs/screenshots/v2.2/quality/${n}-${v}.webp"><figcaption>${['Оригинал', 'V2.1', 'V2.2'][i]}</figcaption></figure>`).join('')}</section>`).join('')}<p>Пропорции сохранены. Реальные патчи и светлая вязка требуют проверки на фотографиях магазина.</p></body></html>`,
  );
  await page.locator('img').evaluateAll(async (images) => {
    await Promise.all(images.map((el) => (el as HTMLImageElement).decode()));
  });
  await page.screenshot({
    path: `${dir}/quality-comparison-393.png`,
    animations: 'disabled',
  });
});

test('US WINTER: глобальный переключатель, открытая сессия, reduced motion и пауза', async ({
  page,
  browser,
}) => {
  // The actual 15 s polling interval runs alongside two browser sessions.
  test.setTimeout(60_000);
  await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.fulfill({
      contentType: 'application/javascript',
      body: `window.events={};window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){},expand(){},onEvent(n,f){window.events[n]=f},offEvent(){}}};`,
    }),
  );
  await page.goto('/');
  const snow = page.getByTestId('snowfall');
  await expect(snow.locator('.winter-fall')).toHaveCount(20);
  await expect(snow.locator('svg')).toHaveCount(16);
  await expect(snow.locator('.winter-particle')).toHaveCount(4);
  expect(await snow.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe(
    'none',
  );
  await page.evaluate(() => (window as any).events.deactivated());
  expect(
    await snow
      .locator('.winter-fall')
      .first()
      .evaluate((el) => getComputedStyle(el).animationPlayState),
  ).toBe('paused');
  await page.evaluate(() => (window as any).events.activated());
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished),
    );
  });
  await page.screenshot({
    path: 'docs/screenshots/v2.2/winter-catalog-393.png',
  });
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
  });
  await context.route('https://telegram.org/js/telegram-web-app.js', (r) =>
    r.fulfill({ body: '' }),
  );
  const customer = await context.newPage();
  try {
    await customer.goto('http://127.0.0.1:5174/');
    await expect(customer.getByTestId('snowfall')).toHaveCount(1);
    await page.goto('/#admin');
    await page.getByRole('button', { name: 'Настройки', exact: true }).click();
    await expect(page.getByTestId('snowfall')).toHaveCount(0);
    const toggle = page.getByRole('switch', { name: 'Новогодний снег' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('snow-preview')).toHaveCount(1);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('snow-preview')).toHaveCount(0);
    // Real polling in an already-open independent browser, without reload.
    await expect(customer.getByTestId('snowfall')).toHaveCount(0, {
      timeout: 20000,
    });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('snow-preview')).toHaveCount(1);
    await expect(toggle).toBeEnabled();
    await page.evaluate(async () => {
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      );
    });
    await expect(toggle).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.screenshot({
      path: 'docs/screenshots/v2.2/winter-settings-393.png',
    });
    await customer.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(customer.getByTestId('snowfall')).toHaveCount(1);
    await customer.emulateMedia({ reducedMotion: 'reduce' });
    await expect(customer.getByTestId('snowfall')).toBeHidden();
    for (const width of [320, 375, 390, 393, 402, 430]) {
      await page.setViewportSize({ width, height: 852 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
    }
  } finally {
    await context.close();
  }
});

test('US STONE: 2–4 снимка в редакторе, слабая маска не заменяет оригинал', async ({
  page,
}, testInfo) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){},expand(){},onEvent(){},offEvent(){}}};`,
    }),
  );
  const login = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/auth/telegram') &&
      response.request().method() === 'POST',
  );
  await page.goto('/#admin');
  const response = await login;
  expect(response.status(), 'Telegram test login HTTP status').toBe(200);
  await page
    .getByRole('button', { name: 'Добавить товар', exact: true })
    .click();
  await page
    .getByLabel('Фотографии товара', { exact: true })
    .setInputFiles([
      'docs/screenshots/v2.2/quality/coat-original.webp',
      'docs/screenshots/v2.2/quality/jacket-original.webp',
      'docs/screenshots/v2.2/quality/shirt-original.webp',
    ]);
  const photos = page.locator('.photo-list img');
  await expect(photos).toHaveCount(3);
  const original = await photos.evaluateAll((items) =>
    items.map((item) => item.getAttribute('src')),
  );
  const processed = '/docs/screenshots/v2.2/quality/coat-after-a3.webp';
  const sequence: string[] = [];
  let active = 0;
  let maxActive = 0;
  await page.route('**/api/admin/images/process', async (route) => {
    const { image, background } = route.request().postDataJSON();
    expect(background).toBe('stone');
    sequence.push(image);
    const attempt = sequence.length;
    maxActive = Math.max(maxActive, ++active);
    await new Promise((resolve) => setTimeout(resolve, 70));
    --active;
    await route.fulfill({
      status: 201,
      json: {
        url:
          attempt === 3
            ? '/docs/screenshots/v2.2/quality/shirt-after-a3.webp'
            : processed,
        warnings: attempt === 2 ? ['mask_review_required'] : [],
      },
    });
  });
  const centered = ['/uploads/abcdef-a5.webp', '/uploads/abcdee-a5.webp'];
  await page.route('**/api/admin/images/center-series', async (route) => {
    const { images, matchPair } = route.request().postDataJSON();
    expect(images).toEqual([
      processed,
      '/docs/screenshots/v2.2/quality/shirt-after-a3.webp',
    ]);
    expect(matchPair).toBe(false); // second/full back was flagged; do not align the detail.
    await route.fulfill({
      json: {
        results: images.map((image: string, index: number) => ({
          image,
          url: centered[index],
        })),
      },
    });
  });
  await page.route('**/uploads/*-a5.webp', (route) =>
    route.fulfill({ path: 'docs/screenshots/v2.2/quality/coat-after-a3.webp' }),
  );
  await page.getByRole('button', { name: 'Обработать', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Обработать фотографии' });
  await expect(
    panel.getByRole('button', { name: 'Обработать', exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole('button', { name: /белый|прозрачный/i }),
  ).toHaveCount(0);
  await expect(panel.getByText('Проверено 3 из 3')).toBeVisible();
  await expect(
    panel.getByText(/Оригиналы не меняются|Для единого масштаба/),
  ).toHaveCount(0);
  await expect(panel.getByText('До', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText('После', { exact: true }).first()).toBeVisible();
  expect(sequence).toEqual(original);
  expect(maxActive).toBe(1);
  await expect(panel.getByText(/Маска сомнительна/)).toBeVisible();
  await expect(
    panel.getByRole('checkbox', { name: 'Применить фото 2' }),
  ).toHaveCount(0);
  expect(
    await photos.evaluateAll((items) =>
      items.map((item) => item.getAttribute('src')),
    ),
  ).toEqual(original);
  await page.screenshot({
    path: testInfo.outputPath('editor-photo-batch.png'),
  });
  await panel.getByRole('button', { name: 'Применить к карточке' }).click();
  await expect(panel).toHaveCount(0);
  expect(
    await photos.evaluateAll((items) =>
      items.map((item) => item.getAttribute('src')),
    ),
  ).toEqual([centered[0], original[1], centered[1]]);
});
