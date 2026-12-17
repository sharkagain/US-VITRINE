import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.abort(),
  );
});
test('поиск, фильтрация, размер, избранное, корзина и сохранение', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Каталог' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Поиск товаров' }).fill('Court');
  await expect(page.locator('.product-card')).toHaveCount(1);
  await page
    .getByRole('button', { name: 'Открыть Кроссовки Court Low' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Выберите размер', exact: true }),
  ).toBeDisabled();
  await page
    .getByRole('button', { name: 'Сохранить в избранное', exact: true })
    .click();
  await page.getByRole('button', { name: '42', exact: true }).click();
  await page
    .getByRole('button', { name: 'Добавить в корзину', exact: true })
    .click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(page.locator('.cart-item')).toHaveCount(1);
  await page
    .getByRole('button', { name: 'Увеличить количество Кроссовки Court Low' })
    .click();
  await expect(page.locator('.summary-total')).toContainText('49');
  await expect(
    page.getByRole('button', { name: 'Оформить заказ с менеджером' }),
  ).toBeDisabled();
  await page.reload();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: /Корзина/ })
    .click();
  await expect(page.locator('.quantity span')).toHaveText('2');
  await page
    .getByRole('button', { name: 'Уменьшить количество Кроссовки Court Low' })
    .click();
  await expect(page.locator('.quantity span')).toHaveText('1');
  await page
    .getByRole('button', { name: 'Удалить Кроссовки Court Low' })
    .click();
  await expect(page.locator('.cart-item')).toHaveCount(0);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Избранное', exact: true })
    .click();
  await expect(page.locator('.product-card')).toHaveCount(1);
  await page.getByRole('button', { name: /Убрать из избранного/ }).click();
  await expect(page.locator('.product-card')).toHaveCount(0);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Каталог', exact: true })
    .click();
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('Бренд', { exact: true }).selectOption('FJÄLLRÄVEN');
  await page.getByRole('button', { name: /^Показать \(\d+\)$/ }).click();
  await expect(page.locator('.product-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Фильтры 1', exact: true }).click();
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await page.getByRole('button', { name: 'Показать (8)' }).click();
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('Только со скидкой').check();
  await page.getByRole('button', { name: 'Показать (2)' }).click();
  await expect(
    page.getByRole('button', { name: 'Фильтры 1', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('body')).toHaveJSProperty(
    'scrollWidth',
    await page.evaluate(() => window.innerWidth),
  );
  await page.screenshot({
    path: `test-results/catalog-${test.info().project.name}.png`,
    fullPage: true,
  });
});
