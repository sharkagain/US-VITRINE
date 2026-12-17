import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

for (const width of [320, 385, 393]) {
  test(`админка ${width}px: фильтры, выбор и размеры не слипаются`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 852 });
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    const initData = testInitData();
    await page.addInitScript((data) => {
      let keyboard = false;
      const events = new Map<string, () => void>();
      document.addEventListener('simulate-keyboard', () => {
        keyboard = !keyboard;
        events.get('viewportChanged')?.();
      });
      Object.defineProperty(window, 'Telegram', {
        value: {
          WebApp: {
            initData: data,
            safeAreaInset: { top: 28, bottom: 13, left: 0, right: 0 },
            contentSafeAreaInset: { top: 12, bottom: 7, left: 0, right: 0 },
            get viewportHeight() {
              return keyboard ? 403 : 852;
            },
            viewportStableHeight: 852,
            ready() {},
            expand() {},
            onEvent(name: string, fn: () => void) {
              events.set(name, fn);
            },
            offEvent(name: string) {
              events.delete(name);
            },
          },
        },
      });
    }, initData);
    await page.goto('/#admin');
    const galleryFilters = page.getByRole('group', {
      name: 'Фильтры черновиков',
    });
    const select = page.getByRole('button', {
      name: 'Выбрать товары',
      exact: true,
    });
    await expect(galleryFilters).toBeVisible();
    await expect(galleryFilters.getByRole('button')).toHaveCount(3);
    const views = page.getByRole('group', { name: 'Статус публикации' });
    await expect(views.getByRole('button')).toHaveCount(2);
    await expect(
      views.getByRole('button', { name: 'Неопубликованные', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    const [tabs, filters] = await Promise.all([
      views.boundingBox(),
      galleryFilters.boundingBox(),
    ]);
    expect(tabs!.y + tabs!.height).toBeLessThan(filters!.y);
    await expect(
      page.getByRole('button', {
        name: /Открыть архив|На проверку|Проверить ассортимент/,
      }),
    ).toHaveCount(0);
    await expect(select).toBeVisible();
    const [filtersBox, selectBox] = await Promise.all([
      galleryFilters.boundingBox(),
      select.boundingBox(),
    ]);
    expect(
      selectBox!.y - filtersBox!.y - filtersBox!.height,
    ).toBeGreaterThanOrEqual(10);
    expect(
      Math.abs(
        selectBox!.x +
          selectBox!.width / 2 -
          filtersBox!.x -
          filtersBox!.width / 2,
      ),
    ).toBeLessThan(2);
    await page
      .getByRole('button', { name: 'Добавить товар', exact: true })
      .click();
    const chrome = page.locator('.admin-chrome');
    await expect(chrome).toHaveCSS('position', 'sticky');

    const variant = page.locator('.admin-variant-row').first();
    const deleteSize = variant.getByRole('button', {
      name: 'Удалить размер 1',
    });
    const size = variant.getByLabel('Размер', { exact: true });
    const quantity = variant.getByLabel('Количество', { exact: true });
    await expect(deleteSize).toHaveCSS('width', '44px');
    await expect(deleteSize).toHaveCSS('height', '44px');
    const boxes = (
      await Promise.all(
        [size, quantity, deleteSize].map((control) => control.boundingBox()),
      )
    ).map((b) => b!);
    expect(boxes[1].x - (boxes[0].x + boxes[0].width)).toBeGreaterThanOrEqual(
      7,
    );
    expect(boxes[2].x - (boxes[1].x + boxes[1].width)).toBeGreaterThanOrEqual(
      7,
    );
    expect(
      Math.abs(boxes[2].y + boxes[2].height - (boxes[1].y + boxes[1].height)),
    ).toBeLessThan(2);

    await size.focus();
    await size.fill('44.5');
    await page.evaluate(() =>
      document.dispatchEvent(new Event('simulate-keyboard')),
    );
    await expect(page.locator('html')).toHaveAttribute(
      'data-keyboard-open',
      'true',
    );
    await expect(chrome).toHaveCSS('position', 'static');
    await expect(size).toBeFocused();
    await expect(size).toHaveValue('44.5');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
    await page.evaluate(() =>
      document.dispatchEvent(new Event('simulate-keyboard')),
    );
    await expect(chrome).toHaveCSS('position', 'sticky');

    const actions = page.locator('.admin-editor-save-actions');
    const save = actions.getByRole('button', {
      name: 'Сохранить',
      exact: true,
    });
    const publish = actions.getByRole('button', {
      name: 'Опубликовать',
      exact: true,
    });
    await expect(save).toBeVisible();
    await expect(publish).toBeVisible();
    const [saveBox, publishBox] = (
      await Promise.all([save.boundingBox(), publish.boundingBox()])
    ).map((box) => box!);
    expect(saveBox.height).toBeGreaterThanOrEqual(44);
    expect(publishBox.height).toBeGreaterThanOrEqual(44);
    expect(publishBox.x - (saveBox.x + saveBox.width)).toBeGreaterThanOrEqual(
      8,
    );
    expect(Math.abs(saveBox.height - publishBox.height)).toBeLessThan(2);
  });
}

for (const width of [320, 390]) {
  test(`админка ${width}px: действия карточки и панель остатков разделены`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 852 });
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    const auth = await page.request.post('/api/auth/telegram', {
      data: { initData: testInitData() },
    });
    expect(auth.ok()).toBe(true);
    const draftId = 'layout-stock-draft';
    const name = 'GIVENCHY «DISTRESS» ХУДИ';
    const image = '/uploads/e72fc7ca-c9d1-4467-aba2-54f83e64fe88-a5.webp';
    await page.route(`**${image}`, (route) =>
      route.fulfill({
        path: 'public/images/coat.jpg',
        contentType: 'image/jpeg',
      }),
    );
    await page.route('**/api/admin/products', (route) =>
      route.fulfill({
        json: {
          products: [
            {
              id: draftId,
              sku: 'US-LAYOUT',
              name,
              brand: 'GIVENCHY',
              category: 'Худи',
              price: 23990,
              images: [image],
              hasSizes: true,
              sizes: ['M', 'XL'],
              stock: { M: 0, XL: 1 },
              stockConfirmed: true,
              published: false,
              isDemo: false,
              availability: 'available',
              version: 1,
            },
          ],
          brands: ['GIVENCHY'],
          categories: ['Худи'],
          manager: 'test_manager',
          sources: {
            [draftId]: {
              source: 'saby',
              localStock: true,
              hidden: 0,
              archived: 0,
              issue: null,
            },
          },
        },
      }),
    );
    await page.goto('/#admin');
    const card = page.locator('.product-admin-card').filter({ hasText: name });
    const details = card.locator('.admin-more');
    const more = details.locator('summary');
    const edit = card.getByRole('button', {
      name: 'Редактировать',
      exact: true,
    });
    const publish = card.getByRole('button', {
      name: 'Опубликовать',
      exact: true,
    });
    const stock = card.getByRole('button', {
      name: 'Размеры и остатки',
      exact: true,
    });
    await expect(stock).toBeVisible();
    const cover = card.locator('.stone-photo');
    await expect(cover).toBeVisible();
    await expect(cover).toHaveCSS('width', '64px');
    await expect(cover).toHaveCSS('height', '64px');
    const [editBox, publishBox, moreBox, stockBox] = (
      await Promise.all(
        [edit, publish, more, stock].map((node) => node.boundingBox()),
      )
    ).map((box) => box!);
    expect(publishBox.x - editBox.x - editBox.width).toBeGreaterThanOrEqual(
      7.5,
    );
    expect(moreBox.x - publishBox.x - publishBox.width).toBeGreaterThanOrEqual(
      7.5,
    );
    expect(stockBox.y - editBox.y - editBox.height).toBeGreaterThanOrEqual(
      11.5,
    );
    await more.click();
    const remove = details.getByRole('button', {
      name: 'Удалить',
      exact: true,
    });
    await expect(remove).toBeVisible();
    const [removeBox, afterMenu] = await Promise.all([
      remove.boundingBox(),
      stock.boundingBox(),
    ]);
    expect(
      afterMenu!.y - removeBox!.y - removeBox!.height,
    ).toBeGreaterThanOrEqual(11.5);
    await more.click();
    await stock.click();
    const panel = card.getByRole('region', {
      name: 'Размеры и остатки: ' + name,
    });
    await expect(panel).toBeVisible();
    const [afterStock, panelBox] = await Promise.all([
      stock.boundingBox(),
      panel.boundingBox(),
    ]);
    expect(
      panelBox!.y - afterStock!.y - afterStock!.height,
    ).toBeGreaterThanOrEqual(11.5);
    await expect(
      panel.getByRole('button', { name: 'Закрыть остатки' }),
    ).toHaveCount(0);
    const firstAmount = panel.getByLabel('Остаток US-LAYOUT M');
    const save = panel.getByRole('button', {
      name: 'Сохранить остатки',
      exact: true,
    });
    await expect(
      panel.getByRole('button', { name: 'Отметить продажу' }),
    ).toHaveCount(0);
    const [firstBox, saveBox] = (
      await Promise.all([firstAmount, save].map((node) => node.boundingBox()))
    ).map((box) => box!);
    expect(saveBox.y - firstBox.y - firstBox.height).toBeGreaterThanOrEqual(
      7.5,
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await card.screenshot({
      path: testInfo.outputPath(`admin-card-stock-${width}.png`),
      animations: 'disabled',
    });
    await stock.click();
    await expect(panel).toHaveCount(0);
  });
}
