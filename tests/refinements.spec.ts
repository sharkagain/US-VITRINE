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
  await page.getByLabel('Бренд', { exact: true }).selectOption('JOHN HARDY');
  await page.getByLabel('Сортировка').selectOption('desc');
  await page.getByRole('button', { name: 'Закрыть фильтры' }).click();
  await expect(page.locator('.product-card')).toHaveCount(8);
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await expect(page.getByLabel('Бренд', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Сортировка')).toHaveValue('edit');
  await page.getByLabel('Бренд', { exact: true }).selectOption('JOHN HARDY');
  await page.getByRole('button', { name: 'Показать (1)' }).click();
  await expect(page.locator('.product-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Фильтры 1', exact: true }).click();
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await page.getByLabel('Сортировка').selectOption('asc');
  await page.getByRole('button', { name: /^Показать \(\d+\)$/ }).click();
  await expect(page.locator('.product-info h3').first()).toHaveText(
    'Лонгслив с V-вырезом',
  );
  await page.getByLabel('Поиск товаров').fill('ничего не существует');
  await expect(
    page.getByRole('heading', { name: 'Не нашли то, что искали❓' }),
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

test('галерея и два размера сохраняются в корзине без текста заявки', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  const gallery = page.getByRole('region', { name: 'Фотографии товара' });
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
  await gallery.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(gallery.locator('img')).toHaveAttribute(
    'src',
    '/images/shoe-white1.png',
  );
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
  await expect(page.getByText('Текст заказа', { exact: true })).toHaveCount(0);
  await expect(page.locator('.cart-item').first()).toContainText('42');
  await expect(page.locator('.cart-item').last()).toContainText('43');
});

test('повреждённое хранилище и недоступное изображение не ломают каталог', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('vitrina:cart:v1', '{broken');
    localStorage.setItem('vitrina:favorites:v1', JSON.stringify(['missing']));
  });
  await page.route('**/images/shoe-white1.png', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(8);
  await expect(
    page
      .getByRole('button', { name: 'Открыть Кроссовки Court Low', exact: true })
      .locator('img'),
  ).toHaveAttribute('src', '/placeholder.svg');
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Корзина пуста' }),
  ).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Магазин', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Воронеж, Проспект Революции, 38' }),
  ).toBeVisible();
  await expect(page.getByText('Гостевой режим')).toHaveCount(0);
  await page
    .getByRole('button', {
      name: 'Воронеж, Проспект Революции, 38',
      exact: true,
    })
    .click();
  await expect(page.getByRole('dialog', { name: 'US?' })).toContainText(
    'Проспект Революции, 38',
  );
});

test('аксессуар без размера: фильтр, избранное, корзина и сохранение', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('vitrina:cart:v1') === null)
      localStorage.setItem(
        'vitrina:cart:v1',
        JSON.stringify([
          { id: 'ac-06', size: 'Единый', quantity: 1, unitPrice: 13900 },
        ]),
      );
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Аксессуары', exact: true }).click();
  await expect(page.locator('.product-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('Размер', { exact: true }).selectOption('Без размера');
  await page.getByRole('button', { name: /^Показать \(\d+\)$/ }).click();
  await expect(page.locator('.product-card')).toHaveCount(2);
  await page
    .getByRole('button', {
      name: 'Добавить в избранное: Плетёный браслет',
      exact: true,
    })
    .click();
  await page
    .getByRole('button', {
      name: 'Открыть Плетёный браслет',
      exact: true,
    })
    .click();
  await expect(page.locator('.size-options')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Добавить в корзину', exact: true }),
  ).toBeEnabled();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(page.locator('.cart-item')).toHaveCount(1);
  await expect(page.locator('.cart-item')).toContainText('Без размера');
  await page
    .getByRole('button', { name: 'Увеличить количество Плетёный браслет' })
    .click();
  await expect(page.getByText('Текст заказа', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.quantity span')).toHaveText('3');
});
