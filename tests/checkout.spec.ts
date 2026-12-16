import { test, expect } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('поздний SDK, safe area, BackButton и заказ менеджеру', async ({
  page,
}) => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    'https://telegram.org/js/telegram-web-app.js',
    async (route) => {
      await released;
      await route.fulfill({
        contentType: 'application/javascript',
        body: `window.calls={ready:0,expanded:0,haptic:0,links:[],back:null};window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){window.calls.ready++},expand(){window.calls.expanded++},safeAreaInset:{top:10,bottom:12,left:0,right:0},contentSafeAreaInset:{top:15,bottom:0,left:0,right:0},BackButton:{show(){},hide(){},onClick(fn){window.calls.back=fn},offClick(){window.calls.back=null}},HapticFeedback:{impactOccurred(){window.calls.haptic++}},openTelegramLink(url){window.calls.links.push(url)}}};`,
      });
    },
  );
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  release();
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue(
          '--telegram-safe-top',
        ),
      ),
    )
    .toBe('25px');
  await expect
    .poll(() => page.evaluate(() => Boolean((window as any).calls.back)))
    .toBe(true);
  await page.evaluate(() => (window as any).calls.back());
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Узнать детали у менеджера', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).calls.links.length))
    .toBe(1);
  const inquiry = await page.evaluate(() => (window as any).calls.links[0]);
  expect(new URL(inquiry).searchParams.get('text')).toContain('DEMO-NK-01');
  expect(new URL(inquiry).searchParams.get('text')).toContain('Размер: 42');
  await page.evaluate(() => {
    (window as any).calls.links = [];
  });

  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  const checkout = page.getByRole('button', {
    name: 'Оформить заказ с менеджером',
  });
  await checkout.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).calls.links.length))
    .toBe(1);
  const calls = await page.evaluate(() => (window as any).calls);
  const href = calls.links[0];
  const url = new URL(href);
  expect(url.hostname).toBe('t.me');
  expect(url.pathname).toBe('/vitrina_test_manager');
  expect(url.searchParams.get('text')).toContain('Размер: 42');
  expect(calls.ready).toBeGreaterThan(0);
  expect(calls.expanded).toBeGreaterThan(0);
  expect(calls.haptic).toBeGreaterThan(0);
  expect(calls.links).toEqual([href]);
  await expect(page.locator('.cart-item')).toHaveCount(1);
});

test('три входа под заказ, кодирование запроса и снимок на другом устройстве', async ({
  page,
  browser,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.links=[];window.Telegram={WebApp:{initData:${JSON.stringify(testInitData())},ready(){},expand(){},openTelegramLink(url){window.links.push(url)}}};`,
    }),
  );
  await page.goto('/');
  const endOfCatalog = page.locator('.sourcing-end');
  await expect(endOfCatalog).toHaveCount(1);
  await endOfCatalog
    .getByRole('button', { name: 'Связаться с менеджером' })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).links.length))
    .toBe(1);
  expect(
    new URL(
      await page.evaluate(() => (window as any).links[0]),
    ).searchParams.get('text'),
  ).toBe('Здравствуйте! Хочу заказать товар через ВИТРИНА US?');
  await page.getByLabel('Поиск товаров').fill('модель & + #42 🖤');
  await expect(
    page.getByRole('heading', { name: 'Не нашли нужный товар?' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Заказать через менеджера', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).links.length))
    .toBe(2);
  expect(
    new URL(
      await page.evaluate(() => (window as any).links[1]),
    ).searchParams.get('text'),
  ).toContain('Поисковый запрос: модель & + #42 🖤');
  await page.screenshot({
    path: 'docs/screenshots/v2/search-empty.png',
    fullPage: false,
    animations: 'disabled',
  });
  await page.getByLabel('Поиск товаров').fill('');
  const navigation = page.getByRole('navigation');
  await navigation
    .getByRole('button', { name: 'Магазин', exact: true })
    .click();
  await page
    .locator('.sourcing-end')
    .getByRole('button', { name: 'Связаться с менеджером', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).links.length))
    .toBe(3);
  await navigation
    .getByRole('button', { name: 'Каталог', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  for (const control of await page.locator('.quantity button').all()) {
    const bounds = await control.boundingBox();
    // Chromium's transformed bounds can report 43.9999847 for a 44px target.
    // Tolerate only floating-point precision, not a smaller touch target.
    const epsilon = 0.001;
    expect(bounds!.width).toBeGreaterThanOrEqual(44 - epsilon);
    expect(bounds!.height).toBeGreaterThanOrEqual(44 - epsilon);
  }
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await page.screenshot({
    path: 'docs/screenshots/v2/cart.png',
    fullPage: false,
    animations: 'disabled',
  });
  await page
    .getByRole('button', { name: 'Оформить заказ с менеджером', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).links.length))
    .toBe(4);
  const message = new URL(
    await page.evaluate(() => (window as any).links[3]),
  ).searchParams.get('text')!;
  const link = message.match(
    /http:\/\/127.0.0.1:5174\/\?order=([a-f0-9]{64})/,
  )![0];
  const other = await browser.newContext({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
  });
  const device = await other.newPage();
  await device.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  await device.goto(link);
  await expect(
    device.getByRole('heading', { name: 'Заявка на заказ', exact: true }),
  ).toBeVisible();
  await expect(device.locator('.snapshot-item')).toHaveCount(1);
  await expect(
    device.getByText('Демонстрационная заявка · товары из демокаталога'),
  ).toBeVisible();
  await expect(device.locator('.snapshot-item')).toContainText('DEMO-NK-01');
  await expect(device.locator('.snapshot-item')).toContainText(
    'Сейчас в наличии',
  );
  expect(
    await device.evaluate(() => localStorage.getItem('vitrina:cart:v1')),
  ).toBe('[]');
  await expect(
    device.locator('.snapshot-item').locator('button,input'),
  ).toHaveCount(0);
  await device.screenshot({
    path: 'docs/screenshots/v2/order.png',
    fullPage: false,
    animations: 'disabled',
  });
  await device
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(
    device.getByRole('heading', { name: 'Корзина пуста', exact: true }),
  ).toBeVisible();
  await device.goBack();
  await expect(device.locator('.snapshot-item')).toHaveCount(1);
  const otherAccount = await device.request.post('/api/auth/telegram', {
    data: { initData: testInitData(2002) },
  });
  expect(otherAccount.ok()).toBe(true);
  expect((await otherAccount.json()).user.id).toBe(2002);
  await device.reload();
  await expect(device.locator('.snapshot-item')).toHaveCount(1);
  expect(
    (await (await device.request.get('/api/session')).json()).isAdmin,
  ).toBe(false);
  const id = new URL(link).searchParams.get('order')!;
  const payload = `o_${Buffer.from(id).toString('base64url')}`;
  await device.goto(`http://127.0.0.1:5174/?tgWebAppStartParam=${payload}`);
  await expect(device.locator('.snapshot-item')).toHaveCount(1);
  // Use the real product id rather than inferring it from a display name.
  const catalog = await (
    await page.request.get('/api/catalog?mode=demo')
  ).json();
  const product = catalog.products.find(
    (item: any) => item.sku === 'DEMO-NK-01',
  );
  await device.goto(
    `http://127.0.0.1:5174/?tgWebAppStartParam=p_${Buffer.from(product.id).toString('base64url')}`,
  );
  await expect(device.getByRole('dialog')).toBeVisible();
  await expect(device.getByRole('dialog')).toContainText('Кроссовки Court Low');
  await device.goto(
    `http://127.0.0.1:5174/?product=${encodeURIComponent(product.id)}`,
  );
  await expect(device.getByRole('dialog')).toBeVisible();
  await other.close();
});

test('устаревший выбранный размер не уходит менеджеру и карточка обновляется', async ({
  page,
}) => {
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  const session = await auth.json();
  const headers = { 'X-CSRF-Token': session.csrfToken };
  const created = await page.request.post('/api/admin/products', {
    headers,
    data: {
      name: 'Проверка устаревшего размера',
      brand: 'Тест',
      category: 'Одежда',
      price: 1000,
      hasSizes: true,
      stock: { M: 1, L: 1 },
      images: ['/images/coat.jpg'],
      published: true,
      isDemo: true,
      stockConfirmed: true,
    },
  });
  expect(created.status()).toBe(201);
  const item = await created.json();
  try {
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: 'window.openedLinks=[];window.Telegram={WebApp:{ready(){},expand(){},openTelegramLink(url){window.openedLinks.push(url)}}};',
      }),
    );
    await page.goto('/?product=' + encodeURIComponent(item.id) + '&mode=demo');
    const detail = page.getByRole('dialog', { name: item.name });
    await detail.getByRole('button', { name: 'M', exact: true }).click();
    const changed = await page.request.patch(
      '/api/admin/products/' + item.id + '/stock',
      {
        headers,
        data: { stock: { M: 0, L: 1 }, version: item.version },
      },
    );
    expect(changed.ok()).toBe(true);
    const posted = page.waitForResponse(
      '**/api/products/' + item.id + '/inquiry',
    );
    await detail
      .getByRole('button', { name: 'Узнать детали у менеджера' })
      .click();
    expect((await posted).status()).toBe(409);
    await expect(
      page.getByText('Этот размер больше недоступен. Выберите другой размер.'),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { openedLinks: string[] }).openedLinks,
      ),
    ).toEqual([]);
    await expect(
      detail.getByRole('button', { name: 'M', exact: true }),
    ).toBeDisabled();
  } finally {
    const current = await page.request.get('/api/products/' + item.id);
    if (current.ok()) {
      const latest = await current.json();
      await page.request.delete('/api/admin/products/' + item.id, {
        headers,
        data: { version: latest.version },
      });
    }
  }
});
