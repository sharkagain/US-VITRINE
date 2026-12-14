import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
});

test('отмена фильтров, сортировка, пустой поиск и независимое избранное', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('button', {
      name: 'Добавить в избранное: Кроссовки Court Low',
    })
    .click();
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('Бренд', { exact: true }).selectOption('НЕ УКАЗАН');
  await page.getByLabel('Размер', { exact: true }).selectOption('M');
  await page.getByRole('button', { name: 'Закрыть фильтры' }).click();
  await expect(page.locator('.product-card')).toHaveCount(8);
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await expect(page.getByLabel('Бренд', { exact: true })).toHaveValue('');
  await page.getByLabel('Бренд', { exact: true }).selectOption('НЕ УКАЗАН');
  await page.getByRole('button', { name: 'Показать товары' }).click();
  await expect(page.locator('.product-card')).toHaveCount(6);
  await page.getByRole('button', { name: 'Фильтры (1)', exact: true }).click();
  await page.getByLabel('Сортировка').selectOption('asc');
  await page.getByRole('button', { name: 'Показать товары' }).click();
  await expect(page.locator('.product-info h3').first()).toHaveText(
    'Лонгслив с V-вырезом',
  );
  await page.getByLabel('Поиск товаров').fill('ничего не существует');
  await expect(
    page.getByRole('heading', { name: 'Ничего не найдено' }),
  ).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Избранное', exact: true })
    .click();
  await expect(page.locator('.product-card')).toHaveCount(1);
  await expect(page.locator('.product-info h3')).toHaveText(
    'Кроссовки Court Low',
  );
});

test('галерея, два размера и копирование заказа без потери корзины', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  const gallery = page.getByRole('region', { name: 'Фотографии товара' });
  await page.getByRole('button', { name: 'Следующее фото' }).click();
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-2.jpg',
  );
  if (test.info().project.name === 'mobile') {
    await gallery.evaluate((element) => {
      const start = new Touch({
        identifier: 1,
        target: element,
        clientX: 240,
        clientY: 100,
      });
      const end = new Touch({
        identifier: 1,
        target: element,
        clientX: 330,
        clientY: 105,
      });
      element.dispatchEvent(
        new TouchEvent('touchstart', { bubbles: true, touches: [start] }),
      );
      element.dispatchEvent(
        new TouchEvent('touchend', { bubbles: true, changedTouches: [end] }),
      );
    });
    await expect(gallery.locator('img')).toHaveAttribute(
      'src',
      '/images/shoe-1.jpg',
    );
    await page.getByRole('button', { name: 'Следующее фото' }).click();
  }
  await gallery.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-1.jpg',
  );
  await page.getByRole('button', { name: 'Фото 2', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Фото 2', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  await page.getByRole('button', { name: '43', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(page.locator('.cart-item')).toHaveCount(2);
  await page.getByRole('button', { name: 'Скопировать текст заказа' }).click();
  await expect(page.locator('.toast')).toContainText('Текст заказа скопирован');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('размер 42');
  expect(copied).toContain('размер 43');
  await page.getByText('Посмотреть текст заказа', { exact: true }).click();
  await expect(page.getByLabel('Текст заказа')).toHaveValue(copied);
  await expect(page.locator('.cart-item')).toHaveCount(2);
});

test('повреждённое хранилище и недоступное изображение не ломают каталог', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('vitrina:cart:v1', '{broken');
    localStorage.setItem('vitrina:favorites:v1', JSON.stringify(['missing']));
  });
  await page.route('**/images/shoe-1.jpg', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(8);
  await expect(page.locator('.product-card img').first()).toHaveAttribute(
    'src',
    '/placeholder.svg',
  );
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Корзина пуста' }),
  ).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Профиль', exact: true })
    .click();
  await page.getByText('Как оформить заказ?', { exact: true }).click();
  await expect(
    page.getByText(/Отправьте сообщение самостоятельно/),
  ).toBeVisible();
});

test('запрет буфера обмена оставляет доступный текст заказа', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('Permission denied');
        },
      },
    });
  });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await page.getByRole('button', { name: 'Скопировать текст заказа' }).click();
  await expect(page.locator('.toast')).toContainText('Копирование недоступно');
  await page.getByText('Посмотреть текст заказа', { exact: true }).click();
  await expect(page.getByLabel('Текст заказа')).toHaveValue(/размер 42/);
});
