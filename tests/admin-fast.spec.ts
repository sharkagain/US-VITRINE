import { test, expect } from '@playwright/test';
import { testInitData } from './telegram-fixture';

for (const width of [320, 393]) {
  test(
    'Быстрая карточка, ручная категория и публикация только готовых · ' + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 852 });
      await page.route('https://telegram.org/js/telegram-web-app.js', (r) =>
        r.abort(),
      );
      await page.addInitScript(
        (initData) =>
          Object.assign(window, {
            Telegram: { WebApp: { initData, ready() {}, expand() {} } },
          }),
        testInitData(),
      );
      const sample = {
        name: 'STONE ISLAND "TIGER CAMO" СВИТШОТ',
        brand: 'STONE ISLAND',
        id: 'quick-1',
        sku: 'US-009001',
        category: 'Свитшоты',
        hasSizes: true,
        sizes: ['M'],
        stock: { M: 1 },
        price: 24990,
        images: ['/images/shirt.jpg'],
        stockConfirmed: true,
        published: false,
        version: 2,
        isDemo: false,
        availability: 'available',
      };
      const missing = {
        ...sample,
        id: 'quick-2',
        sku: 'US-009002',
        name: 'КУРТКА',
        category: 'Верхняя одежда',
        images: [],
      };
      let body: unknown;
      await page.route('**/api/admin/products**', async (r) => {
        if (r.request().method() === 'GET')
          return r.fulfill({
            json: {
              products: [sample, missing],
              brands: ['NIKE'],
              categories: [],
              autoPhotos: true,
              manager: 'test_manager',
            },
          });
        body = r.request().postDataJSON();
        sample.published = true;
        return r.fulfill({ json: { done: 1, skipped: {} } });
      });
      let calls = 0;
      await page.route('**/api/admin/images', (r) =>
        r.fulfill({ json: { url: '/images/shirt.jpg' } }),
      );
      await page.route('**/api/admin/images/editor-batch', (r) => {
        calls++;
        return r.fulfill({
          json: {
            results: [{ image: '/images/shirt.jpg', url: '/images/coat.jpg' }],
          },
        });
      });
      await page.goto('/#admin');
      const admin = page.locator('.admin');
      await expect(admin.locator('.quick-publish')).toHaveCount(1);
      const fit = async () => {
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
        for (const group of await admin
          .locator(
            '.tabs,.admin-quick-actions,.admin-bulk-grid,.editor-photos,.admin-editor-save-actions',
          )
          .all()) {
          const boxes = await group
            .locator('button,select')
            .evaluateAll((nodes) =>
              nodes.map((el) => {
                const b = el.getBoundingClientRect();
                return {
                  x: b.x,
                  y: b.y,
                  r: b.right,
                  b: b.bottom,
                  overflow: el.scrollWidth > el.clientWidth + 1,
                };
              }),
            );
          for (const [i, box] of boxes.entries()) {
            expect(box.overflow).toBeFalsy();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.r).toBeLessThanOrEqual(width + 1);
            for (const other of boxes.slice(0, i))
              expect(
                box.x >= other.r ||
                  other.x >= box.r ||
                  box.y >= other.b ||
                  other.y >= box.b,
              ).toBeTruthy();
          }
        }
      };
      await page.screenshot({
        path: info.outputPath('admin-' + width + '.png'),
        animations: 'disabled',
      });
      await fit();
      await admin
        .getByRole('button', { name: 'Настройки', exact: true })
        .click();
      await expect(admin.locator('.tabs button')).toHaveCount(6);
      await fit();
      await admin.getByRole('button', { name: 'Товары', exact: true }).click();
      let selection: unknown;
      const job = {
        id: 'check-picked',
        total: 1,
        done: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        finished: false,
      };
      await page.route('**/api/admin/images/selected', (r) => {
        selection = r.request().postDataJSON();
        return r.fulfill({ status: 202, json: job });
      });
      await page.route('**/api/admin/images/selected/check-picked', (r) =>
        r.fulfill({ json: { ...job, done: 1, updated: 1, finished: true } }),
      );
      await admin.getByRole('button', { name: 'Выбрать товары' }).click();
      await admin.getByLabel('Выбрать ' + sample.sku).check();
      await expect(admin.getByText('Снять выделение с показанных')).toHaveCount(
        0,
      );
      await fit();
      await admin
        .getByRole('button', { name: 'Обработать фото', exact: true })
        .click();
      await expect(admin.getByText(/Готово · обновлено фото 1/)).toBeVisible();
      expect(selection).toEqual({
        items: [{ id: sample.id, version: sample.version }],
      });
      await admin.getByRole('button', { name: 'Добавить товар' }).click();
      const title = admin.getByLabel('Название', { exact: true });
      await title.evaluate((el) => {
        const contents = new DataTransfer();
        contents.setData('text/plain', 'nike dunk low | 44 | 15 990');
        el.dispatchEvent(
          new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: contents,
          }),
        );
      });
      await expect(admin.getByLabel('Категория', { exact: true })).toHaveValue(
        'Кроссовки',
      );
      await expect(admin.getByLabel('Бренд', { exact: true })).toHaveValue(
        'NIKE',
      );
      await expect(admin.getByLabel('Размер', { exact: true })).toHaveValue(
        '44',
      );
      await expect(admin.getByLabel('Цена, ₽', { exact: true })).toHaveValue(
        '15990',
      );
      await admin
        .getByLabel('Фотографии товара')
        .setInputFiles('public/images/shirt.jpg');
      await expect(admin.locator('.photo-list img')).toHaveAttribute(
        'src',
        /coat\.jpg/,
      );
      expect(calls).toBe(1);
      await fit();
      await page.screenshot({
        path: info.outputPath('editor-' + width + '.png'),
        animations: 'disabled',
        fullPage: true,
      });
      await admin.getByLabel('Категория', { exact: true }).fill('Кеды');
      await title.fill('nike dunk low black');
      await expect(admin.getByLabel('Категория', { exact: true })).toHaveValue(
        'Кеды',
      );
      await admin.getByRole('button', { name: 'Отмена', exact: true }).click();
      await admin
        .getByRole('button', { name: 'Выбрать товары', exact: true })
        .click();
      await admin.getByRole('button', { name: /^Выбрать всё/ }).click();
      await admin
        .getByRole('button', { name: 'Опубликовать выбранные', exact: true })
        .click();
      await admin
        .getByRole('button', { name: 'Подтвердить публикацию' })
        .click();
      await expect(
        admin.getByText('Опубликовано: 1 · Пропущено: 1 (без фото — 1)'),
      ).toBeVisible();
      expect(body).toMatchObject({
        action: 'publish',
        readyOnly: true,
        items: [{ id: 'quick-1', version: 2 }],
      });
      await expect(admin.locator('.product-admin-card')).toHaveCount(1);
      await expect(
        admin.locator('.product-admin-card').filter({ hasText: 'КУРТКА' }),
      ).toContainText('КУРТКА');
    },
  );
}
