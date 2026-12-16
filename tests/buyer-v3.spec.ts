import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
});

test('выдача 0, 1, 387 и 501: состояние, поиск и задержка карточек', async ({
  page,
}) => {
  let total = 0;
  let offline = false;
  await page.route('**/api/catalog?*', async (route) => {
    if (offline)
      return route.fulfill({ status: 503, json: { error: 'Test offline' } });
    const response = await route.fetch();
    const data = await response.json();
    const sample = data.products.find((p: { hasSizes: boolean }) => p.hasSizes);
    data.products = Array.from({ length: total }, (_, i) => ({
      ...sample,
      id: 'scale-' + i,
      name: 'Проверочный свитшот',
      sku: 'US-' + (100000 + i),
      category: 'Свитшоты',
      stock: { L: i === 1 ? 1 : 0, M: 1 },
      sizes: ['L', 'M'],
    }));
    return route.fulfill({ response, json: data });
  });
  const cards = page.locator('.product-card:not(.skeleton)');
  for (const n of [0, 1, 387, 501]) {
    total = n;
    await page.goto('/');
    await expect(cards).toHaveCount(n);
    if (!n) {
      await expect(
        page.getByRole('heading', { name: 'Ничего не найдено' }),
      ).toBeVisible();
      await expect(
        page.getByRole('complementary', { name: 'Товар под заказ' }),
      ).toHaveCount(0);
      continue;
    }
    const lastDelay = await cards
      .last()
      .evaluate((el) => parseFloat(getComputedStyle(el).animationDelay));
    expect(lastDelay).toBeLessThanOrEqual(0.2);
    await page.getByLabel('Поиск товаров').fill('  СВИТШОТЫ   US-100000  ');
    await expect(cards).toHaveCount(1);
  }
  offline = true;
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText(
    'Не удалось загрузить каталог',
  );
  await expect(
    page.getByRole('heading', { name: 'Не нашли то, что искали❓' }),
  ).toHaveCount(0);
});

test('нижняя шторка адреса: четыре карты, копирование и способы закрытия', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('test denied');
        },
      },
    }),
  );
  const trigger = page.getByRole('button', { name: 'АДРЕС', exact: true });
  const popover = page.getByRole('dialog', { name: 'US?' });
  for (const width of [320, 393, 1280]) {
    await page.setViewportSize({ width, height: 852 });
    await page.goto('/');
    await trigger.click();
    await expect(popover).toBeVisible();
    await expect(popover.locator('p')).toContainText('Проспект Революции, 38');
    await expect(popover.locator('p')).toContainText('Воронеж');
    await expect(popover).not.toContainText('ЦУМ');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    expect(await page.evaluate(() => document.body.style.overflow)).toBe(
      'hidden',
    );
    const box = (await popover.boundingBox())!;
    expect(box.y).toBeGreaterThan(852 / 2);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    if (process.env.VITRINA_CAPTURE_RELEASE === '1' && width <= 393)
      await page.screenshot({
        path: testInfo.outputPath(`address-sheet-${width}.png`),
        animations: 'disabled',
      });
    await popover.getByRole('button', { name: 'Построить маршрут' }).click();
    await expect(popover.getByRole('link')).toHaveCount(4);
    const expected = {
      'Яндекс Карты': [
        /^https:\/\/yandex\.ru\/maps\//,
        /rtext=~51\.667870%2C39\.206503/,
      ],
      '2ГИС': [
        /^https:\/\/2gis\.ru\/directions\/points\//,
        /39\.206503,51\.667870/,
      ],
      'Apple Maps': [
        /^https:\/\/maps\.apple\.com\/directions/,
        /destination=51\.667870%2C39\.206503/,
      ],
      'Google Maps': [
        /^https:\/\/www\.google\.com\/maps\/dir\//,
        /api=1&destination=51\.667870%2C39\.206503/,
      ],
    };
    for (const [label, checks] of Object.entries(expected))
      for (const regex of checks)
        await expect(
          popover.getByRole('link', { name: label, exact: true }),
        ).toHaveAttribute('href', regex);
    if (process.env.VITRINA_CAPTURE_RELEASE === '1' && width === 393)
      await page.screenshot({
        path: testInfo.outputPath('address-providers-393.png'),
        animations: 'disabled',
      });
    await popover.getByRole('button', { name: 'Скопировать адрес' }).click();
    await expect(
      popover.getByRole('textbox', { name: 'Адрес для копирования' }),
    ).toHaveValue('Воронеж, Проспект Революции, 38');
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.mouse.click(10, 65);
    await expect(popover).toBeHidden();
    await trigger.click();
    await popover.getByRole('button', { name: 'Закрыть адрес' }).click();
    await expect(popover).toBeHidden();
    if (width === 393) {
      await trigger.click();
      const grip = (await popover.locator('.address-grip').boundingBox())!;
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        grip.x + grip.width / 2,
        grip.y + grip.height / 2 + 65,
        { steps: 4 },
      );
      await page.mouse.up();
      await expect(popover).toBeHidden();
    }
  }
});

test('адрес: Telegram BackButton и маршруты для изменённого магазина', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let handler: (() => void) | null = null;
    document.addEventListener('test-telegram-back', () => handler?.());
    Object.defineProperty(window, 'Telegram', {
      value: {
        WebApp: {
          initData: 'synthetic=true',
          ready() {},
          expand() {},
          openLink(url: string) {
            document.documentElement.dataset.openedMap = url;
          },
          BackButton: {
            show() {},
            hide() {},
            onClick(next: () => void) {
              handler = next;
            },
            offClick() {
              handler = null;
            },
          },
        },
      },
    });
  });
  const street = 'Улица Очень Длинное Новое Название, 99';
  await page.route('**/api/catalog?*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.settings.store = {
      city: 'Краснодар',
      address: street,
      yandexUrl: 'https://yandex.ru/maps/org/us_/39189995108/',
    };
    await route.fulfill({ response, json: data });
  });
  await page.goto('/');
  await expect(
    page.locator('.product-card:not(.skeleton)').first(),
  ).toBeVisible();
  const trigger = page.getByRole('button', { name: 'АДРЕС', exact: true });
  const popover = page.getByRole('dialog', { name: 'US?' });
  await trigger.click();
  await expect(popover.locator('p')).toContainText(street);
  await popover.getByRole('button', { name: 'Построить маршрут' }).click();
  for (const link of await popover.getByRole('link').all())
    expect(
      decodeURIComponent((await link.getAttribute('href')) ?? ''),
    ).toContain(`Краснодар, ${street}`);
  await popover.getByRole('link', { name: 'Apple Maps', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-opened-map',
    /^https:\/\/maps\.apple\.com/,
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event('test-telegram-back')),
  );
  await expect(popover).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(popover.getByRole('link')).toHaveCount(0);
});

test('«Мой размер» виден до настройки; текстовые табы и корзина удобны на 320 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/');
  const mySize = page.getByRole('button', { name: 'Мой размер', exact: true });
  await expect(mySize).toBeVisible();
  await mySize.click();
  const filters = page.getByRole('dialog', { name: 'Фильтры' });
  await filters.getByRole('textbox', { name: 'Обувь', exact: true }).fill('42');
  await filters.getByRole('button', { name: /^Показать/ }).click();
  await expect(mySize).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', {
      name: 'Открыть Кроссовки Court Low',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Открыть Плетёный браслет', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', {
      name: 'Открыть Плащ с воротником',
      exact: true,
    }),
  ).toHaveCount(0);
  await page.reload();
  await mySize.click();
  await expect(mySize).toHaveAttribute('aria-pressed', 'true');
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  await expect(
    nav.getByRole('button', { name: 'Каталог', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('svg')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  const cart = nav.getByRole('button', {
    name: 'Корзина, товаров: 1',
    exact: true,
  });
  await cart.click();
  await expect(cart).toHaveAttribute('aria-current', 'page');
  const quantity = page.getByRole('button', { name: /Увеличить количество/ });
  await expect(quantity).toBeEnabled();
  for (const control of [
    cart,
    quantity,
    page.getByRole('button', { name: /^Удалить / }),
  ]) {
    const rect = await control.boundingBox();
    // Chromium can round a 44px transformed target to 43.9999847px.
    expect(rect!.width).toBeGreaterThanOrEqual(44 - 0.001);
    expect(rect!.height).toBeGreaterThanOrEqual(44 - 0.001);
  }
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test('ряд размеров 40–44 у Court Low не распадается на 320 и 393 px', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const shoe = page.locator('.product-card').filter({
    has: page.getByRole('heading', {
      name: 'Кроссовки Court Low',
      exact: true,
    }),
  });
  const sizes = shoe.locator('.sizes');
  await expect(sizes).toHaveText('40 · 41 · 42 · 43 · 44');
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 852 });
    const rows = await sizes.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].filter((r) => r.width > 0).length;
    });
    expect(rows).toBe(1);
    expect(await sizes.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await expect(shoe.getByRole('heading')).toBeVisible();
  }
});

test('магазин: адрес, сетка 2×2 и заказ только при настоящем промахе поиска', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile');
  await page.route('**/api/catalog?*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.settings.store = {
      ...data.settings.store,
      hours: 'Ежедневно, 11:00–20:00',
      about: 'Демонстрационное описание магазина.',
      delivery: 'Самовывоз и доставка',
      payment: 'Уточняйте при оформлении',
    };
    await route.fulfill({ response, json: data });
  });
  const specialOrder = page.getByRole('complementary', {
    name: 'Товар под заказ',
  });
  await page.goto('/');
  await expect(page.locator('.product-card:not(.skeleton)')).not.toHaveCount(0);
  await expect(specialOrder).toHaveCount(0);

  const search = page.getByLabel('Поиск товаров');
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('Бренд', { exact: true }).selectOption('JOHN HARDY');
  await page.getByRole('button', { name: 'Показать (1)' }).click();
  await search.fill('Court Low');
  await expect(
    page.getByRole('heading', { name: 'Ничего не найдено' }),
  ).toBeVisible();
  await expect(specialOrder).toHaveCount(0);
  await search.fill('  ');
  await expect(specialOrder).toHaveCount(0);
  await search.fill('Отсутствующая модель 000357');
  await expect(
    specialOrder.getByRole('heading', { name: 'Не нашли то, что искали❓' }),
  ).toBeVisible();
  await expect(
    specialOrder.getByText('Поможем оформить любой товар под заказ'),
  ).toBeVisible();
  await expect(
    specialOrder.getByRole('button', { name: 'связаться с менеджером ➡️' }),
  ).toBeVisible();

  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Магазин', exact: true })
    .click();
  const address = 'Воронеж, Проспект Революции, 38';
  await expect(page.getByRole('heading', { name: address })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'АДРЕС', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Магазин US?', exact: true }),
  ).toHaveCount(0);
  const items = page.locator('.shop-info-grid h2');
  await expect(items).toHaveText([
    'Часы работы',
    'О магазине',
    'Доставка',
    'Оплата',
  ]);
  const boxes = await Promise.all(
    (await items.all()).map((item) => item.boundingBox()),
  );
  expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x);
  expect(Math.abs(boxes[0]!.y - boxes[1]!.y)).toBeLessThan(1);
  expect(Math.abs(boxes[2]!.y - boxes[3]!.y)).toBeLessThan(1);
  expect(boxes[2]!.x).toBe(boxes[0]!.x);
  expect(boxes[3]!.x).toBe(boxes[1]!.x);
  expect(boxes[2]!.y).toBeGreaterThan(boxes[0]!.y);
  const socials = page.getByRole('group', { name: 'Социальные сети' });
  await expect(socials.getByRole('link', { name: 'Telegram' })).toHaveAttribute(
    'href',
    'https://t.me/UndeadStore',
  );
  await expect(socials.getByRole('link', { name: 'ВК' })).toHaveAttribute(
    'href',
    'https://m.vk.ru/undeadstor',
  );
  expect((await specialOrder.boundingBox())!.y).toBeGreaterThan(
    (await socials.boundingBox())!.y,
  );
  await page.screenshot({
    path: testInfo.outputPath('shop-393.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: address }).click();
  await expect(page.getByRole('dialog', { name: 'US?' })).toBeVisible();
});
