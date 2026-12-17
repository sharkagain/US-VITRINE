import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { testInitData } from './telegram-fixture';

test('скрыты настройки подборок, существующая подборка открывается по ссылке и startapp', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const auth = await page.request.post('/api/auth/telegram', {
    data: { initData: testInitData() },
  });
  expect(auth.ok()).toBe(true);
  const session = await auth.json();
  const headers = { 'X-CSRF-Token': session.csrfToken };
  const photo = await page.request.post('/api/admin/images', {
    headers,
    multipart: {
      image: {
        name: 'coat.jpg',
        mimeType: 'image/jpeg',
        buffer: readFileSync('public/images/coat.jpg'),
      },
    },
  });
  expect(photo.ok(), await photo.text()).toBe(true);
  const { url: photoUrl } = await photo.json();
  const item = await page.request.post('/api/admin/products', {
    headers,
    data: {
      brand: 'US?',
      name: 'Проверочный свитшот 3.0',
      category: 'Одежда',
      price: 24990,
      images: [photoUrl],
      hasSizes: true,
      stock: { L: 1 },
      published: true,
      isDemo: false,
    },
  });
  expect(item.ok(), await item.text()).toBe(true);
  const product = await item.json();
  const create = await page.request.post('/api/admin/store/collections', {
    headers,
    data: {
      title: 'Проверочный образ 3.0',
      productIds: [product.id],
      published: true,
      version: 0,
    },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const { collection } = await create.json();
  const guest = await browser.newContext({
    baseURL,
    viewport: page.viewportSize() ?? { width: 393, height: 852 },
    hasTouch: testInfo.project.name === 'mobile',
    isMobile: testInfo.project.name === 'mobile',
  });
  try {
    const buyer = await guest.newPage();
    await buyer.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    await buyer.goto('/c/' + collection.id);
    await expect(
      buyer.getByRole('heading', { name: collection.title }),
    ).toBeVisible();
    await expect(
      buyer.getByRole('button', { name: /ПРОВЕРОЧНЫЙ СВИТШОТ 3.0/ }),
    ).toBeVisible();
    if (process.env.VITRINA_CAPTURE_RELEASE === '1') {
      await buyer.evaluate(async () => {
        await Promise.all(
          [...document.images].map((image) =>
            image.decode().catch(() => undefined),
          ),
        );
      });
      await buyer.screenshot({
        path: testInfo.outputPath('collection-demo.png'),
        animations: 'disabled',
      });
    }
    const [startCollection] = await Promise.all([
      buyer.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
          '/api/collections/' + collection.id,
      ),
      buyer.goto('/?tgWebAppStartParam=c_' + collection.id),
    ]);
    expect(
      startCollection.ok(),
      'Startapp collection API status: ' + startCollection.status(),
    ).toBe(true);
    await expect(
      buyer.getByRole('heading', { name: collection.title }),
    ).toBeVisible();
    expect((await guest.request.get('/api/admin/store')).status()).toBe(401);
    await buyer.goto('/');
    await expect(
      buyer.getByRole('navigation').getByRole('button', { name: /Подборк/i }),
    ).toHaveCount(0);
    await expect(
      buyer.getByRole('link', { name: collection.title }),
    ).toHaveCount(0);

    if (process.env.VITRINA_CAPTURE_RELEASE === '1') {
      await buyer.goto('/');
      await buyer.getByRole('button', { name: 'АДРЕС', exact: true }).click();
      await expect(
        buyer.getByRole('dialog', { name: 'US?', exact: true }),
      ).toBeVisible();
      await buyer.screenshot({
        path: testInfo.outputPath('address-demo.png'),
        animations: 'disabled',
      });
      await buyer
        .getByRole('button', { name: 'Закрыть адрес', exact: true })
        .click();
      await buyer
        .getByRole('navigation')
        .getByRole('button', { name: 'Магазин', exact: true })
        .click();
      await expect(
        buyer.getByRole('heading', {
          name: 'Воронеж, Проспект Революции, 38',
          exact: true,
        }),
      ).toBeVisible();
      await buyer.screenshot({
        path: testInfo.outputPath('shop-demo.png'),
        animations: 'disabled',
      });
    }
  } finally {
    await guest.close();
  }

  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
  await page.goto('/#admin');
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  const settings = page.getByRole('region', {
    name: 'Настройки магазина',
    exact: true,
  });
  await expect(settings.getByText('О магазине и контакты')).toBeVisible();
  await expect(settings.getByText('Подборки', { exact: true })).toHaveCount(0);
  await expect(
    settings.getByRole('button', { name: 'Собрать образ', exact: true }),
  ).toHaveCount(0);
  await settings.getByText('О магазине и контакты').click();
  await expect(
    settings.getByRole('textbox', { name: 'Город', exact: true }),
  ).toBeVisible();
  await expect(
    settings.getByRole('button', { name: 'Сохранить настройки', exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Заявки', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('form', { name: 'Принятая заявка', exact: true }),
  ).toHaveCount(0);
  if (process.env.VITRINA_CAPTURE_RELEASE === '1') {
    await page.goto('/#admin');
    await expect(
      page.getByRole('heading', { name: 'Управление', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Проверить ассортимент' }),
    ).toBeEnabled();
    await page.getByLabel('Поиск в админ-панели').fill(product.sku);
    const save = async (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(name + '-demo.png'),
        animations: 'disabled',
      });
    await save('admin');
    await page
      .getByRole('button', { name: 'Выбрать товары', exact: true })
      .click();
    await expect(
      page.getByText('Выбрано: 0', { exact: true }).first(),
    ).toBeVisible();
    await save('admin-bulk');
    await page.getByRole('button', { name: 'Товары', exact: true }).click();
    await page
      .getByRole('button', { name: 'Проверить ассортимент', exact: true })
      .click();
    await page.getByRole('button', { name: 'Проверить', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Проверка ассортимента', exact: true }),
    ).toBeVisible();
    await save('admin-review');
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await page.getByRole('button', { name: 'Аналитика', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Аналитика магазина', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Просмотры каталога', { exact: true }).first(),
    ).toBeVisible();
    await save('analytics');
  }
});
