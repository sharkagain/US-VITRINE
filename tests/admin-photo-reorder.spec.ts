import { test, expect } from '@playwright/test';
import sharp from 'sharp';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app';
import { testBotToken, testInitData } from './telegram-fixture';

test('галерея СБИС: смена первого фото и перенос между рядами сохраняются без потери кадров', async ({
  page,
  baseURL,
  isMobile,
}) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'photo-order-'));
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
    const backend =
      'http://127.0.0.1:' + (server.address() as { port: number }).port;
    saby.saveConfig({
      ...saby.config(),
      inventoryMode: 'catalogue',
      autoPublish: false,
    });
    const images = Array.from(
      { length: 5 },
      (_, i) => '/uploads/' + String(i + 1).repeat(32) + '.webp',
    );
    for (const [index, image] of images.entries()) {
      await sharp({
        create: {
          width: 96,
          height: 96,
          channels: 3,
          background: { r: 120, g: index * 50, b: 60 },
        },
      })
        .webp()
        .toFile(path.join(dataDir, image.slice(1)));
      store.db
        .prepare('INSERT INTO media VALUES(?,?)')
        .run(image, new Date().toISOString());
    }
    const item = store.write({
      name: 'ФОТО ТИГР',
      brand: 'STONE ISLAND',
      category: 'Свитшоты',
      price: 24990,
      images,
      modelImages: [images[4]],
      hasSizes: true,
      stock: { M: 1 },
      stockConfirmed: true,
      published: true,
      isDemo: false,
    });
    store.db
      .prepare('INSERT INTO saby_groups(key,product_id,hidden) VALUES(?,?,0)')
      .run('source:' + item.id, item.id);
    await page.setViewportSize({ width: 393, height: 852 });
    await page.addInitScript(
      (initData) =>
        Object.assign(window, {
          Telegram: { WebApp: { initData, ready() {}, expand() {} } },
        }),
      testInitData(),
    );
    await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
      r.abort(),
    );
    await page.route(/\/(?:api|uploads)\//, async (route) => {
      const url = new URL(route.request().url());
      await route.fulfill({
        response: await route.fetch({
          url: backend + url.pathname + url.search,
        }),
      });
    });
    await page.goto('/#admin');
    await page
      .getByRole('button', { name: 'Опубликованные', exact: true })
      .click();
    const edit = page
      .locator('.admin-card')
      .filter({ hasText: item.name })
      .getByRole('button', { name: 'Редактировать', exact: true });
    await edit.click();
    const previews = page.locator('.admin-photo-preview');
    await expect(previews).toHaveCount(5);
    const order = () =>
      previews
        .locator('img')
        .evaluateAll((nodes) => nodes.map((el) => el.getAttribute('src')));
    const cdp = await page.context().newCDPSession(page);
    const drag = async (from: number, to: number) => {
      await page
        .locator('.photo-list')
        .evaluate((el) =>
          el.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
      const center = async (index: number) =>
        previews.nth(index).evaluate((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        });
      const a = await center(from),
        b = await center(to);
      if (isMobile) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [a],
        });
        await expect(page.locator('.photo-lifted')).toHaveCount(1);
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [b],
        });
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        });
      } else {
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 6 });
        await page.mouse.up();
      }
      await expect(page.locator('.admin-photo-dialog')).toHaveCount(0);
    };
    await drag(1, 0);
    await expect
      .poll(order)
      .toEqual([images[1], images[0], ...images.slice(2)]);
    await drag(4, 0);
    await expect(
      page.getByText('Первым оставьте фото продаваемой вещи.'),
    ).toBeVisible();
    await drag(3, 1);
    const ordered = [images[1], images[3], images[0], images[2], images[4]];
    await expect.poll(order).toEqual(ordered);
    await previews.first().click();
    await expect(page.locator('.admin-photo-dialog img')).toHaveAttribute(
      'src',
      images[1],
    );
    await page.getByRole('button', { name: 'Закрыть фото' }).click();
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'Удалить фото 2' }).click();
    await expect.poll(order).toEqual(ordered);
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect.poll(() => store.get(item.id)?.images).toEqual(ordered);
    await edit.click();
    await expect.poll(order).toEqual(ordered);
    expect(store.get(item.id)).toMatchObject({
      published: true,
      stock: { M: 1 },
      price: 24990,
      modelImages: [images[4]],
    });
    if (isMobile) {
      await page
        .locator('.photo-list')
        .evaluate((el) =>
          el.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
      const before = await page.evaluate(() => window.scrollY);
      const touch = await previews.nth(2).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [touch],
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: touch.x, y: touch.y - 70 }],
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(before);
      await expect.poll(order).toEqual(ordered);
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: 'instant' }),
      );
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
