import { expect, test } from '@playwright/test';
import { testInitData } from './telegram-fixture';

for (const width of [320, 393]) {
  test(`редактор ${width}px: поля, галерея и основные действия компактны`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 852 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.abort(),
    );
    const auth = await page.request.post('/api/auth/telegram', {
      data: { initData: testInitData() },
    });
    expect(auth.ok()).toBe(true);
    const id = 'compact-fixture';
    const name = 'КРОССОВКИ COURT LOW';
    const images = [
      '/uploads/c1179ad3-6bd9-43ed-a98e-7760518db031.webp',
      '/uploads/c147ecec-5863-4bdd-8516-531efa863e96.webp',
    ];
    await page.route(`**${images[0]}`, (route) =>
      route.fulfill({
        path: 'public/images/shoe-3.jpg',
        contentType: 'image/jpeg',
      }),
    );
    await page.route(`**${images[1]}`, (route) =>
      route.fulfill({
        path: 'public/images/shoe-2.jpg',
        contentType: 'image/jpeg',
      }),
    );
    await page.route('**/api/admin/products', (route) =>
      route.fulfill({
        json: {
          products: [
            {
              id,
              name,
              sku: 'US-000318',
              brand: 'Не указан',
              category: '',
              color: 'Светлый',
              price: 14990,
              oldPrice: 16990,
              images,
              hasSizes: true,
              sizes: ['44'],
              stock: { '44': 1 },
              stockConfirmed: true,
              published: false,
              isDemo: false,
              version: 1,
            },
          ],
          brands: ['Не указан'],
          categories: ['Кроссовки'],
          sources: { [id]: { source: 'saby', localStock: true } },
          manager: 'test_manager',
        },
      }),
    );

    await page.goto('/#admin');
    await page
      .locator('.product-admin-card')
      .filter({ hasText: name })
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    const editor = page.locator('.quick-editor');
    await expect(editor.getByLabel('Название', { exact: true })).toHaveValue(
      name,
    );
    await expect(
      editor.getByLabel('Цена, ₽', { exact: true }),
    ).toHaveJSProperty('readOnly', true);
    await expect(
      editor.getByLabel('Старая цена, ₽', { exact: true }),
    ).toHaveJSProperty('readOnly', true);
    const category = editor.getByRole('combobox', { name: 'Категория' });
    const details = editor.locator('.editor-extra');
    await expect(details).not.toHaveAttribute('open', '');
    await details.locator('summary').click();
    await expect(details.getByLabel('Цвет', { exact: true })).toHaveValue(
      'Светлый',
    );
    await expect(details.getByLabel('Артикул производителя')).toBeEditable();
    await details.locator('summary').click();
    await expect(details).not.toHaveAttribute('open', '');

    const publish = editor.getByRole('button', {
      name: 'Опубликовать',
      exact: true,
    });
    const save = editor.getByRole('button', { name: 'Сохранить', exact: true });
    await publish.click();
    await expect(
      editor.getByText('Не опубликовано: выберите категорию товара.'),
    ).toBeVisible();
    await expect(editor.getByRole('alert')).toHaveCount(1);
    await expect(category).toBeFocused();
    await category.fill('Кроссовки');
    await expect(editor.getByRole('alert')).toHaveCount(0);

    const photo = editor.getByRole('button', {
      name: 'Из галереи',
      exact: true,
    });
    const process = editor.getByRole('button', {
      name: 'Обработать',
      exact: true,
    });
    const tiles = editor.locator('.photo-list .admin-photo-tile');
    await expect(tiles).toHaveCount(2);
    await expect(tiles.first().locator('.admin-photo-preview')).toHaveCSS(
      'background-image',
      /linear-gradient/,
    );
    const horizontalGap = async (left: typeof save, right: typeof save) => {
      const [a, b] = await Promise.all([
        left.boundingBox(),
        right.boundingBox(),
      ]);
      expect(b!.x - a!.x - a!.width).toBeGreaterThanOrEqual(7.5);
      expect(Math.abs(a!.y - b!.y)).toBeLessThan(1.5);
      expect(Math.min(a!.height, b!.height)).toBeGreaterThanOrEqual(44);
    };
    await horizontalGap(photo, process);
    await horizontalGap(save, publish);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await category.blur();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: info.outputPath(`admin-editor-compact-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
  });
}
