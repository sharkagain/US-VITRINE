import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../server/app';
import { testBotToken, testInitData } from './telegram-fixture';

test('мобильная админка реально публикует импорт из СБИС из редактора и списка', async ({
  page,
  baseURL,
}) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'publish-v3-'));
  const { app, store, saby } = createApp({
    dataDir,
    publicUrl: baseURL!,
    botToken: testBotToken,
    adminIds: [1001],
    manager: 'usmanagerus',
    allowDemo: false,
    production: false,
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address() as { port: number };
    const backend = 'http://127.0.0.1:' + address.port;
    const image = '/uploads/abcd.webp';
    await writeFile(
      path.join(dataDir, image.slice(1)),
      await sharp({
        create: { width: 72, height: 72, channels: 3, background: '#74554d' },
      })
        .webp()
        .toBuffer(),
    );
    store.db
      .prepare('INSERT INTO media VALUES(?,?)')
      .run(image, new Date().toISOString());
    saby.saveConfig({
      ...saby.config(),
      inventoryMode: 'catalogue',
      autoPublish: false,
    });
    const add = (
      name: string,
      stock: number,
      stockConfirmed: boolean,
      shoes = false,
    ) => {
      const item = store.write({
        name,
        brand: 'STONE ISLAND',
        category: shoes ? 'Без категории' : 'Свитшоты',
        price: 24990.75,
        images: [image],
        hasSizes: true,
        stock: { [shoes ? '44.5' : 'L']: stock },
        stockConfirmed,
        published: false,
        isDemo: false,
      });
      store.db
        .prepare('INSERT INTO saby_groups(key,product_id,hidden) VALUES(?,?,1)')
        .run('source:' + item.id, item.id);
      return item;
    };
    const pending = add('ПОЗИЦИЯ СБИС БЕЗ КАТЕГОРИИ', 1, false, true);
    const ready = add('Свитшот из СБИС — готов', 1, true);
    store.setSetting('gap-review:' + image, '1');
    // A migrated card can retain informational JSON fields. A status-only
    // change must not send them through the strict full editor schema.
    store.db.prepare('UPDATE products SET data=? WHERE id=?').run(
      JSON.stringify({
        ...ready,
        legacyReference: 'synthetic-adoption-data',
      }),
      ready.id,
    );

    const zero = add('Свитшот из СБИС — ноль', 0, false);
    await page.setViewportSize({ width: 393, height: 852 });
    await page.addInitScript((initData) => {
      Object.assign(window, {
        Telegram: { WebApp: { initData, ready() {}, expand() {} } },
      });
    }, testInitData());
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    await page.route(/\/(?:api|uploads)\//, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const response = await route.fetch({
        url: backend + url.pathname + url.search,
        method: req.method(),
        postData: req.postDataBuffer() ?? undefined,
      });
      await route.fulfill({ response });
    });
    await page.goto('/#admin');
    const card = (name: string) =>
      page.locator('.admin-card').filter({ hasText: name });
    await expect(card(pending.name)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Проверить ассортимент' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Выбрать товары' }),
    ).toBeEnabled();
    await card(pending.name)
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    const publish = page.getByRole('button', {
      name: 'Опубликовать',
      exact: true,
    });
    await expect(publish).toBeEnabled();
    await publish.click();
    await expect(page.getByRole('alert')).toHaveText(
      /выберите категорию товара/,
    );
    await expect(
      page.getByRole('combobox', { name: /^Категория/ }),
    ).toBeFocused();
    expect(store.get(pending.id)?.published).toBe(false);
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(card(pending.name)).toBeVisible();
    expect(store.get(pending.id)).toMatchObject({
      published: false,
      category: 'Без категории',
      stock: { '44.5': 1 },
    });
    await card(pending.name)
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    await page.getByRole('combobox', { name: /^Категория/ }).fill('Кроссовки');
    const addSize = await page
      .getByRole('button', { name: 'Добавить размер' })
      .boundingBox();
    const confirmStock = await page
      .getByRole('button', { name: 'Подтвердить введённое наличие' })
      .boundingBox();
    expect(
      confirmStock!.y - (addSize!.y + addSize!.height),
    ).toBeGreaterThanOrEqual(8);
    if (process.env.VITRINA_CAPTURE_PUBLISH === '1') {
      await publish.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: '/tmp/vitrina-admin-publish-ready-393.png',
        animations: 'disabled',
      });
    }
    await publish.click();
    await expect(
      page.getByText('Товар опубликован', { exact: true }),
    ).toBeVisible();
    expect(store.get(pending.id)).toMatchObject({
      published: true,
      stockConfirmed: true,
      stock: { '44.5': 1 },
      price: 24990.75,
    });
    expect(JSON.parse(store.setting('saby_local_' + pending.id))).toMatchObject(
      { stockConfirmed: true, stock: { '44.5': 1 } },
    );

    const list = card(ready.name);
    await expect(
      list.getByText('Рекомендация: Проверить фото № 1'),
    ).toBeVisible();
    const response = page.waitForResponse(
      '**/api/admin/products/' + ready.id + '/publication',
    );
    await list
      .getByRole('button', { name: 'Опубликовать', exact: true })
      .click();
    expect((await response).status()).toBe(200);
    expect(store.get(ready.id)).toMatchObject({
      published: true,
      images: [image],
      stock: { L: 1 },
      price: 24990.75,
    });

    await page.getByRole('button', { name: /Добавить товар/ }).click();
    await page.getByLabel('Название', { exact: true }).fill('Новые кроссовки');
    await page.getByLabel('Цена, ₽', { exact: true }).fill('12900');
    await expect(
      page.getByRole('combobox', { name: /^Категория/ }),
    ).toHaveValue('Кроссовки');
    await page.getByRole('textbox', { name: 'Размер', exact: true }).fill('M');
    await page
      .getByRole('button', { name: 'Опубликовать', exact: true })
      .click();
    await expect(
      page.getByText('Товар опубликован', { exact: true }),
    ).toBeVisible();
    const publishedView = page.getByRole('button', {
      name: 'Опубликованные',
      exact: true,
    });
    await expect(card('НОВЫЕ КРОССОВКИ')).toHaveCount(0);
    await publishedView.click();
    await expect(card('НОВЫЕ КРОССОВКИ')).toBeVisible();
    expect(
      store.list().find((p) => p.name === 'НОВЫЕ КРОССОВКИ'),
    ).toMatchObject({
      published: true,
      images: [],
    });
    await card('НОВЫЕ КРОССОВКИ')
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    await page
      .getByRole('textbox', { name: 'Размер', exact: true })
      .fill('44.5');
    const uploadResult = page.waitForResponse('**/api/admin/images');
    await page.getByLabel('Фотографии товара').setInputFiles({
      name: 'shoe-1.jpg',
      mimeType: 'image/jpeg',
      buffer: await readFile('public/images/shoe-1.jpg'),
    });
    const uploaded = await uploadResult;
    expect(uploaded.ok(), await uploaded.text()).toBe(true);
    await expect(page.locator('.photo-list img')).toHaveCount(1);
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(
      page.getByText('Товар сохранён', { exact: true }),
    ).toBeVisible();
    expect(
      store.list().find((p) => p.name === 'НОВЫЕ КРОССОВКИ'),
    ).toMatchObject({
      published: true,
      category: 'Кроссовки',
      stock: { '44.5': 1 },
    });
    await page.getByRole('button', { name: 'Черновики', exact: true }).click();
    await card(zero.name)
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Опубликовать', exact: true })
      .click();
    await expect(page.getByRole('alert')).toHaveText(/нет в наличии/);
    expect(store.get(zero.id)?.published).toBe(false);
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await publishedView.click();
    await expect(
      list.getByText('Рекомендация: Проверить фото № 1'),
    ).toBeVisible();
    await list.locator('.admin-more > summary').click();
    const menu = list.locator('.admin-more-menu');
    const unpublish = menu.getByRole('button', {
      name: 'Скрыть',
      exact: true,
    });
    await expect(menu.locator('button').first()).toHaveText('Скрыть');
    await expect(unpublish).toHaveCount(1);
    await expect(
      menu.getByText('Размеры и остатки', { exact: true }),
    ).toHaveCount(0);
    await expect(
      menu.getByText('Снять с публикации', { exact: true }),
    ).toHaveCount(0);
    const beforeUnpublish = store.get(ready.id)!;
    expect((await fetch(backend + '/api/products/' + ready.id)).ok).toBe(true);
    const patch = page.waitForRequest((req) =>
      req.url().endsWith('/' + ready.id + '/publication'),
    );
    await unpublish.click();
    expect((await patch).postDataJSON()).toEqual({
      version: beforeUnpublish.version,
      published: false,
    });
    await expect(page.getByText('Товар скрыт', { exact: true })).toBeVisible();
    await expect(list).toHaveCount(0);
    await page.getByRole('button', { name: 'Черновики', exact: true }).click();
    await expect(list.getByText(/Черновик/)).toBeVisible();
    expect((await fetch(backend + '/api/products/' + ready.id)).status).toBe(
      404,
    );
    expect(store.get(ready.id)).toMatchObject({
      published: false,
      images: [image],
      stock: { L: 1 },
      price: 24990.75,
    });
    await page
      .getByRole('button', { name: 'Выбрать товары', exact: true })
      .click();
    await page.getByRole('button', { name: /^Выбрать всё/ }).click();
    await page
      .getByRole('button', { name: 'Опубликовать выбранные', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Подтвердить публикацию', exact: true })
      .click();
    await expect(page.getByText(/Опубликовано: 1/)).toBeVisible();
    expect(store.get(ready.id)).toMatchObject({
      published: true,
      images: [image],
      stock: { L: 1 },
      price: 24990.75,
    });
    expect(store.get(zero.id)?.published).toBe(false);
    const publicResponse = await fetch(backend + '/api/products/' + pending.id);
    expect(publicResponse.ok).toBe(true);
    expect(await publicResponse.json()).toMatchObject({
      published: true,
      stock: { '44.5': 1 },
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
