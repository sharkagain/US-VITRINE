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
      name: 'Фотографии и публикация',
    });
    const select = page.getByRole('button', {
      name: 'Выбрать товары',
      exact: true,
    });
    await expect(galleryFilters).toBeVisible();
    await expect(galleryFilters.getByRole('button')).toHaveCount(4);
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
